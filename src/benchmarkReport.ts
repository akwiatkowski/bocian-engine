import { timings, type FrameStats } from './benchmark'
import type { Quality } from './quality'
import type { GpuStats } from './gpuTimings'

export interface BenchmarkRun {
  route:{name:string}
  gpuMs:GpuStats|null
  stats:FrameStats
  intervals:number[]
  maxTriangles:number
  maxDraws:number
  peakHeap:number|null
  samples:{png:string; x:number; y:number; z:number}[]
}

export interface BenchmarkReport {
  route:string
  district:string
  location:object
  size:number
  backend:string
  width:number
  height:number
  style:string
  light:string|null
  torch:boolean
  quality:Quality
  adaptive:boolean
  profileGpu:boolean
  hours:number
  timeline:readonly object[]
  fog:number|null
  rewildSince:number|null
  warmFrames:number
  runFrames:number
  imageWidth:number
  imageHeight:number
  runs:BenchmarkRun[]
  comparison?:{baseline:string; routes:object[]}
}

// Follow the local report's structure, never the depth or key order of imported JSON.
function same(expected:unknown,actual:unknown):boolean {
  if (expected===actual) return true
  if (!expected || !actual || typeof expected!=='object' || typeof actual!=='object') return false
  if (Array.isArray(expected)!==Array.isArray(actual)) return false
  const keys=Object.keys(expected)
  return keys.length===Object.keys(actual).length && keys.every(key=>same(Reflect.get(expected,key),Reflect.get(actual,key)))
}

// Check the PNG signature and IHDR dimensions before asking the browser to
// decode an imported image. Never load a remote URL or an arbitrary data URI.
function checkImage(png:string,width:number,height:number) {
  const prefix='data:image/png;base64,'
  if (typeof png!=='string' || !png.startsWith(prefix+'iVBORw0KGgoAAAANSUhEUg')) throw new Error('Invalid baseline PNG')
  const header=atob(png.slice(prefix.length,prefix.length+32))
  const bytes=new DataView(Uint8Array.from(header,c=>c.charCodeAt(0)).buffer)
  if (bytes.getUint32(16)!==width || bytes.getUint32(20)!==height) throw new Error('Baseline image dimensions changed')
}

export function compareReports(current:BenchmarkReport,json:string) {
  const before:BenchmarkReport=JSON.parse(json)
  if (before?.route!=='benchmark' || !Array.isArray(before.runs)) throw new Error('Choose a completed benchmark JSON')
  for (const key of ['district','location','size','backend','width','height','style','light','torch','quality','adaptive',
    'profileGpu','hours','timeline','fog','rewildSince','warmFrames','runFrames','imageWidth','imageHeight'] as const) {
    if (!same(current[key],before[key])) throw new Error(`Baseline mismatch: ${key}`)
  }
  if (current.runs.length!==before.runs.length) throw new Error('Baseline route count changed')
  return current.runs.map((run,i)=>{
    const base=before.runs[i]
    const name=run.route.name
    if (!same(run.route,base?.route)) throw new Error(`Baseline route mismatch: ${name}`)
    if (!Array.isArray(base.intervals) || base.intervals.length!==current.runFrames ||
        !base.intervals.every(ms=>Number.isFinite(ms) && ms>0) || !same(timings(base.intervals),base.stats) ||
        ![base.maxDraws,base.maxTriangles,base.peakHeap ?? 0].every(n=>Number.isSafeInteger(n) && n>=0) ||
        base.peakHeap===undefined) throw new Error(`Invalid baseline metrics: ${name}`)
    if (!Array.isArray(base.samples) || base.samples.length!==run.samples.length) throw new Error(`Missing baseline images: ${name}`)
    for (const [j,sample] of run.samples.entries()) {
      const previous=base.samples[j]
      if (previous?.x!==sample.x || previous.y!==sample.y || previous.z!==sample.z) throw new Error(`Baseline camera mismatch: ${name}`)
      checkImage(previous.png,current.imageWidth,current.imageHeight)
    }
    const gpu=base.gpuMs, now=run.gpuMs
    if (current.profileGpu && gpu && (!Number.isInteger(gpu.samples) || gpu.samples<1 || gpu.samples>current.runFrames ||
      ![gpu.scene,gpu.shadows,gpu.reflections,gpu.postprocess].every(n=>Number.isFinite(n) && n>=0))) {
      throw new Error(`Invalid GPU timings: ${name}`)
    }
    return {samples:base.samples,delta:{
      fps:run.stats.fps-base.stats.fps,p95Ms:run.stats.p95Ms-base.stats.p95Ms,worstMs:run.stats.worstMs-base.stats.worstMs,
      maxDraws:run.maxDraws-base.maxDraws,maxTriangles:run.maxTriangles-base.maxTriangles,
      gpuMs:current.profileGpu && gpu && now ? {scene:now.scene-gpu.scene,shadows:now.shadows-gpu.shadows,
        reflections:now.reflections-gpu.reflections,postprocess:now.postprocess-gpu.postprocess} : null,
      peakHeap:run.peakHeap===null || base.peakHeap===null ? null : run.peakHeap-base.peakHeap,
    }}
  })
}
