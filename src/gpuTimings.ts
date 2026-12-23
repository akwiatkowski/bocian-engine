import type { Camera, WebGPURenderer } from 'three/webgpu'

// GPU milliseconds, not the wall time enclosing nested renderer.render calls.
export type GpuFrame = { shadows:number; reflections:number; scene:number; postprocess:number }
export type GpuStats = GpuFrame & {samples:number}
type Pass = keyof GpuFrame

// A capture owns its accumulator. Late reads from one route must never be
// attributed to the next. Only the lab waits for the final in-flight result.
export class GpuSamples {
  private total:GpuFrame={shadows:0,reflections:0,scene:0,postprocess:0}
  private count=0
  private pending?:Promise<void>

  record(result:Promise<GpuFrame|null>) {
    this.pending=result.then(frame=>{
      if (!frame) return
      this.count++
      this.total.shadows+=frame.shadows
      this.total.reflections+=frame.reflections
      this.total.scene+=frame.scene
      this.total.postprocess+=frame.postprocess
    })
  }

  average():GpuStats|null {
    const n=this.count
    if (!n) return null
    return {samples:n,shadows:this.total.shadows/n,reflections:this.total.reflections/n,
      scene:this.total.scene/n,postprocess:this.total.postprocess/n}
  }

  async finish() {
    await this.pending
    return this.average()
  }
}

// Three r180 sets camera just before beginRender; its declaration omits it.
type RenderPass = WebGPURenderer['_currentRenderContext'] & { camera:Camera }

export function gpuPass(context:RenderPass,view:Camera,quad:Camera):Pass {
  if (context.clippingContext!.shadowPass) return 'shadows'
  if (context.camera===view) return 'scene'
  // All QuadMesh instances share one camera, including the output transform.
  if (context.camera===quad) return 'postprocess'
  // In this render graph only ReflectorNode draws with a clone of the view.
  return 'reflections'
}

export function gpuFrame(passes:readonly Pass[],timestamps:BigUint64Array):GpuFrame|null {
  const ms = {shadows:0,reflections:0,scene:0,postprocess:0}
  for (let i=0;i<passes.length;i++) {
    // WebGPU timestamps are nanoseconds. Subtract before Number conversion:
    // the absolute clock can exceed Number.MAX_SAFE_INTEGER.
    const start = timestamps[2*i], end = timestamps[2*i+1]
    if (end<start || end===0n) return null
    ms[passes[i]] += Number(end-start)/1e6
  }
  return ms
}

// Enough for the bloom pyramid, GTAO, depth of field and all scene passes.
const MAX_PASSES = 64
const BYTES_PER_PASS = 2*BigUint64Array.BYTES_PER_ELEMENT

export function gpuTimings(renderer:WebGPURenderer) {
  // Three r180 asks for all supported features at init. Its built-in timer
  // reports only a total; use its descriptor hook on this instance instead.
  const backend = renderer.backend as typeof renderer.backend & {
    isWebGPUBackend:boolean
    device:GPUDevice
    initTimestampQuery(type:string,uid:string,descriptor:GPURenderPassDescriptor):void
  }
  const {device,initTimestampQuery} = backend
  let available = backend.isWebGPUBackend===true && device.features.has('timestamp-query')
  let queries:GPUQuerySet, resolved:GPUBuffer, readback:GPUBuffer
  const writes:GPURenderPassTimestampWrites[] = []
  const descriptors:GPURenderPassDescriptor[] = []
  const passes:Pass[] = []
  let view:Camera|null = null
  let sample:Promise<GpuFrame|null>|null = null

  function begin(camera:Camera) {
    // Never wait on the live path or reuse labels while a sample is mapping.
    if (!available || renderer._isDeviceLost || view || (readback && readback.mapState!=='unmapped')) return false
    if (!queries) {
      const size = MAX_PASSES*BYTES_PER_PASS
      queries = device.createQuerySet({type:'timestamp',count:2*MAX_PASSES})
      resolved = device.createBuffer({size,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})
      readback = device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})
    }
    view = camera
    passes.length = 0
    sample = null
    backend.initTimestampQuery = stamp
    return true
  }

  function stamp(type:string,_uid:string,descriptor:GPURenderPassDescriptor) {
    if (type!=='render' || passes.length>MAX_PASSES) return
    const i = passes.length
    passes.push(gpuPass(renderer._currentRenderContext as RenderPass,view!,renderer._quad.camera))
    if (i===MAX_PASSES) return // discard an overflowing frame, never report a partial total
    descriptors.push(descriptor)
    descriptor.timestampWrites = writes[i] ??= {
      querySet:queries,beginningOfPassWriteIndex:2*i,endOfPassWriteIndex:2*i+1
    }
  }

  function detach() {
    backend.initTimestampQuery = initTimestampQuery
    // Three reuses the canvas pass descriptor even when sampling is off.
    for (const descriptor of descriptors) descriptor.timestampWrites = undefined
    descriptors.length = 0
    view = null
  }

  function end() {
    if (!view) return
    detach()
    if (passes.length && passes.length<=MAX_PASSES) sample = resolve()
  }

  async function resolve() {
    const bytes = passes.length*BYTES_PER_PASS
    const encoder = device.createCommandEncoder()
    encoder.resolveQuerySet(queries,0,2*passes.length,resolved,0)
    encoder.copyBufferToBuffer(resolved,0,readback,0,bytes)
    device.queue.submit([encoder.finish()])
    try {
      await readback.mapAsync(GPUMapMode.READ,0,bytes)
    } catch {
      // Device loss or disposal cancels the outstanding map.
      available = false
      return null
    }
    if (!available) return null
    const frame = gpuFrame(passes,new BigUint64Array(readback.getMappedRange(0,bytes)))
    readback.unmap()
    return frame
  }

  function dispose() {
    available = false
    if (view) detach()
    queries?.destroy()
    resolved?.destroy()
    readback?.destroy()
    sample = null
  }

  return {begin,end,read:()=>sample ?? Promise.resolve(null),dispose,
    get available() { return available && !renderer._isDeviceLost }}
}
