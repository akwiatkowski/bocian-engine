import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { OrthographicCamera, PerspectiveCamera, QuadMesh } from 'three/webgpu'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false, watch: null } })
after(() => vite.close())
const { gpuTimings, gpuPass, gpuFrame, GpuSamples } = await vite.ssrLoadModule('/src/gpuTimings.ts')

test('a late read is attributed to its own route and unavailable samples do not dilute the mean',async()=>{
  const first=new GpuSamples(), second=new GpuSamples()
  const pending=Promise.withResolvers()
  first.record(pending.promise)
  second.record(Promise.resolve(null))
  assert.equal(await second.finish(),null)
  pending.resolve({scene:4,reflections:3,postprocess:2,shadows:1})
  await first.finish()
  first.record(Promise.resolve({scene:2,reflections:0,postprocess:1,shadows:0}))
  assert.deepEqual(await first.finish(),{samples:2,scene:3,reflections:1.5,postprocess:1.5,shadows:0.5})
  assert.equal(second.average(),null)
})

test('nested shadow, mirror and scene work is charged once regardless of pass order', () => {
  const view = new OrthographicCamera(), mirror = view.clone()
  const output = new QuadMesh(), bloom = new QuadMesh()
  const pass = (camera,shadowPass=false) => gpuPass({camera,clippingContext:{shadowPass}},view,output.camera)
  // Synthetic GPU ticks in ns. Query indices follow encoding, not execution:
  // the scene's encoder can be opened before shadow and mirror submissions.
  const passes = [pass(view),pass(mirror),pass(new OrthographicCamera(),true),pass(bloom.camera),pass(output.camera)]
  const origin = 2n ** 60n
  const ticks = BigUint64Array.from([8000000,11000001, 3000000,7000000, 0,2000000,
    12000000,12500000, 13000000,14000000],ns=>origin+BigInt(ns))
  assert.deepEqual(gpuFrame(passes,ticks),{shadows:2,reflections:4,scene:3.000001,postprocess:1.5})
})

test('a cached shadow and a skipped reflection cost zero, not the next pass', () => {
  const view = new PerspectiveCamera(), quad = new QuadMesh()
  const scene = gpuPass({camera:view,clippingContext:{shadowPass:false}},view,quad.camera)
  assert.deepEqual(gpuFrame([scene],new BigUint64Array([5n,1500005n])),
    {shadows:0,reflections:0,scene:1.5,postprocess:0})
  assert.equal(gpuFrame([scene],new BigUint64Array([5n,4n])),null)
  assert.equal(gpuFrame([scene],new BigUint64Array(2)),null)
})

test('WebGL2 and WebGPU without timestamp-query do not produce readings', async () => {
  for (const backend of [{isWebGLBackend:true},{isWebGPUBackend:true,device:{features:new Set()}}]) {
    const timer = gpuTimings({backend})
    assert.equal(timer.available,false)
    assert.equal(timer.begin(new PerspectiveCamera()),false)
    timer.end()
    assert.equal(await timer.read(),null)
    timer.dispose()
  }
})
