import type * as T from 'three/webgpu'
import type { District } from './generate'
import type { Mode, Navigation, Pose } from './navigation'
import type { Memory, Weather } from './simulation/contracts'
import type { Simulation } from './simulation/engine'
import type { LiveClock } from './simulation/live'
import { DAY, YEAR } from './simulation/models'
import { changedPercent, compareAt, trial, type Route } from './scenarios'
import { LayerTimings } from './layerTimings'
import type { GpuStats } from './gpuTimings'
import { benchmarkRoutes, timings } from './benchmark'
import { compareReports, type BenchmarkReport } from './benchmarkReport'
import type { Quality } from './quality'
import './lab.css'

// A rendered frame, not just a browser animation tick. Resolve before the
// compositor clears the WebGPU/WebGL drawing buffer so we can copy its pixels.
export let sample:{simulation:Simulation; motionSeconds?:number; afterRender():void}|undefined
export let livePose:Pose|undefined
export let layers:LayerTimings|undefined

// Capture CPU costs from the actual publication, not from a subsequent idle
// frame or the async PNG encoder. Supplied by the live renderer and lab.
export const terrainCosts = {milliseconds:0,patches:0,total:0}

function frame(simulation:Simulation,signal:AbortSignal,motionSeconds?:number) {
  signal.throwIfAborted()
  const {promise,resolve,reject} = Promise.withResolvers<void>()
  const cancel = ()=>reject(signal.reason)
  const timer = setTimeout(()=>reject(new Error('No rendered frame in 20 seconds')),20000)
  signal.addEventListener('abort',cancel,{once:true})
  sample = {simulation,motionSeconds,afterRender:resolve}
  return promise.finally(()=>{
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
  })
}

function memory(renderer:T.WebGPURenderer) {
  const browser = performance as Performance & {memory?:{usedJSHeapSize:number}}
  return {...renderer.info.memory,heapBytes:browser.memory?.usedJSHeapSize ?? null}
}

function gpuLabel(stats:GpuStats|null) {
  if (!stats) return 'GPU timestamps unavailable'
  return `GPU ms · Scene ${stats.scene.toFixed(2)} · Shadows ${stats.shadows.toFixed(2)} · Reflections ${stats.reflections.toFixed(2)} · Post ${stats.postprocess.toFixed(2)} (${stats.samples} frames)`
}
const REVIEW_PERCENT = 5
const modes:Record<Mode,string> = {orbit:'Orbit',plan:'Iso',walk:'Walk'}
type View = {index:number; mode:Mode}

async function photograph(simulation:Simulation,nav:Navigation,view:View,renderer:T.WebGPURenderer,
                          image:CanvasRenderingContext2D,signal:AbortSignal) {
  layers=new LayerTimings()
  // The new shoreline must be applied before Navigation looks for dry footing.
  await frame(simulation,signal)
  nav.mode = view.mode
  nav.visit(view.index,true)
  nav.resize(innerWidth/innerHeight)
  await frame(simulation,signal)
  await frame(simulation,signal)
  const intervals:number[] = []
  let previous = performance.now()
  for (let i=0;i<8;i++) {
    await frame(simulation,signal)
    const now = performance.now()
    intervals.push(now-previous)
    previous = now
  }
  if (nav.mode!==view.mode) throw new Error(`No dry landing at ${nav.pose().landmark}`)
  const pixels=capture(renderer,image)
  const {drawCalls,triangles} = renderer.info.render
  return {pixels,shot:{png:image.canvas.toDataURL(),pose:nav.pose(),intervals,drawCalls,triangles,memory:memory(renderer),
    simulationMs:{...simulation.costs},terrain:{...terrainCosts},layerMs:layers.average(),gpuMs:await layers.gpu?.finish() ?? null}}
}

function capture(renderer:T.WebGPURenderer,image:CanvasRenderingContext2D) {
  const {width,height} = image.canvas
  image.drawImage(renderer.domElement,0,0,width,height)
  const pixels = image.getImageData(0,0,width,height).data
  let flat = true
  for (let i=4;flat && i<pixels.length;i+=4) {
    flat = pixels[i]===pixels[0] && pixels[i+1]===pixels[1] && pixels[i+2]===pixels[2]
  }
  if (flat) throw new Error('Empty frame: the renderer produced a single colour')
  return pixels
}

async function compareView(playback:Simulation,seek:Simulation,nav:Navigation,view:View,
                           renderer:T.WebGPURenderer,image:CanvasRenderingContext2D,signal:AbortSignal) {
  const a = await photograph(playback,nav,view,renderer,image,signal)
  const b = await photograph(seek,nav,view,renderer,image,signal)
  const changed = changedPercent(a.pixels,b.pixels)
  const poseChanged = JSON.stringify(a.shot.pose)!==JSON.stringify(b.shot.pose)
  const timing = timings([...a.shot.intervals,...b.shot.intervals])
  return {playback:a.shot,seek:b.shot,changed,poseChanged,timing}
}

interface Shot {
  gpuMs:GpuStats|null
  layerMs:Record<string,number>
  simulationMs:Simulation['costs']
  terrain:typeof terrainCosts
  png:string
  intervals:number[]
  memory:{geometries:number; textures:number; heapBytes:number|null}
}

interface Pair {
  label:string
  hours:number
  scenario:string
  weather:Readonly<Weather>
  reservoirs:Readonly<Memory>
  mismatch:string|null
  playback:Shot
  seek:Shot
  changed:number
  poseChanged:boolean
  timing:{meanMs:number; fps:number; p95Ms:number}
}

function watchRenderer(renderer:T.WebGPURenderer,stop:AbortController) {
  const {signal} = stop
  const fail = (message:string)=>stop.abort(new Error(message))
  const backend = renderer.backend as {device?:EventTarget}
  backend.device?.addEventListener('uncapturederror',event=>{
    fail(`WebGPU: ${(event as Event & {error:Error}).error.message}`)
  },{signal})
  renderer.domElement.addEventListener('webglcontextlost',()=>fail('WebGL context lost'),{signal})
  window.addEventListener('error',event=>fail(event.message),{signal})
  window.addEventListener('unhandledrejection',event=>fail(String(event.reason)),{signal})
  window.addEventListener('resize',()=>fail('Viewport changed. Run again at a fixed size.'),{signal})
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) fail('Tab hidden. Keep the landscape visible while measuring frames.')
  },{signal})
  const onDeviceLost = renderer.onDeviceLost
  renderer.onDeviceLost = info=>{
    fail(`${info.api} device lost: ${info.message || info.reason}`)
    onDeviceLost.call(renderer,info)
  }
  signal.addEventListener('abort',()=>{renderer.onDeviceLost=onDeviceLost},{once:true})
  if (renderer._isDeviceLost) fail('Graphics device lost. Reload the landscape.')
}

function benchmarkSample(nav:Navigation,renderer:T.WebGPURenderer,image:CanvasRenderingContext2D) {
  capture(renderer,image)
  const {x,y,z}=nav.target
  return {x,y,z,png:image.canvas.toDataURL()}
}

async function benchmark(simulation:Simulation,nav:Navigation,district:District,renderer:T.WebGPURenderer,
                         signal:AbortSignal,table:HTMLElement,progress:HTMLProgressElement,status:HTMLElement,
                         image:CanvasRenderingContext2D,report:BenchmarkReport) {
  const {runs,warmFrames,runFrames}=report
  const q=report.quality
  const settings=document.createElement('p')
  settings.textContent=`${report.backend} · ${report.width} × ${report.height} · ${report.adaptive ? 'Auto' : 'Manual'} · ${q.resolution*100}% · Leaves ${q.foliage} m · Wind ${q.wind ? 'on' : 'off'} · Reflections ${q.reflections ? 'on' : 'off'} · Effects ${q.effects ? 'on' : 'off'}`
  table.hidden=false
  table.append(settings)
  progress.removeAttribute('value')
  for (const {route,step} of benchmarkRoutes(nav,district,runFrames)) {
    status.textContent=`Measuring ${route.name}…`
    nav.resize(innerWidth/innerHeight)
    layers=undefined
    for (let i=0;i<warmFrames-1;i++) await frame(simulation,signal,0)
    // Keep encoding outside the timed interval, with a settling frame after readback.
    const start=benchmarkSample(nav,renderer,image)
    await frame(simulation,signal,0)
    const intervals:number[]=[]
    let maxTriangles=0, maxDraws=0, peakHeap=memory(renderer).heapBytes
    layers=new LayerTimings(report.profileGpu)
    let last=performance.now()
    for (let i=1;i<=runFrames;i++) {
      await frame(simulation,signal,step(i))
      const now=performance.now()
      intervals.push(now-last)
      last=now
      const {triangles,drawCalls}=renderer.info.render
      maxTriangles=Math.max(maxTriangles,triangles)
      maxDraws=Math.max(maxDraws,drawCalls)
      if (peakHeap!==null) peakHeap=Math.max(peakHeap,memory(renderer).heapBytes ?? 0)
    }
    const stats=timings(intervals)
    const run={route,stats,intervals,maxTriangles,maxDraws,peakHeap,memory:memory(renderer),layerMs:layers.average(),
      samples:[start,benchmarkSample(nav,renderer,image)],gpuMs:await layers.gpu?.finish() ?? null}
    signal.throwIfAborted()
    runs.push(run)
    const row=document.createElement('details')
    const summary=document.createElement('summary')
    summary.textContent=`${route.name} · ${stats.fps.toFixed(1)} fps · p95 ${stats.p95Ms.toFixed(1)} ms · worst ${stats.worstMs.toFixed(1)} ms`
    const counts=document.createElement('p')
    counts.textContent=`${maxTriangles.toLocaleString()} triangles · ${maxDraws} draws · ${peakHeap===null ? 'Heap unavailable' : (peakHeap/1048576).toFixed(1)+' MiB heap'}`
    const prints=document.createElement('div')
    prints.className='prints'
    prints.append(printLink(start.png,'Start'),printLink(run.samples[1].png,'Finish'))
    row.append(summary,counts)
    if (report.profileGpu) {
      const gpu=document.createElement('p')
      gpu.textContent=gpuLabel(run.gpuMs)
      row.append(gpu)
    }
    row.append(prints)
    table.append(row)
  }
  progress.max=progress.value=runs.length
  status.textContent=`${runs.length} routes · ${warmFrames} warm-up + ${runFrames} timed frames each · generation ${district.generationMs?.toFixed(0) ?? 'n/a'} ms`
}

function printLink(png:string,label:string) {
  const link=document.createElement('a')
  link.download=label+'.png'
  link.href=png
  const image=new Image()
  image.alt=label
  image.src=png
  link.append(image,label)
  return link
}

function signed(n:number,digits=1) {
  return (n>0 ? '+' : '')+n.toFixed(digits)
}

async function showComparison(report:BenchmarkReport,file:File,table:HTMLElement) {
  if (file.size>24*1048576) throw new Error('Baseline exceeds 24 MiB')
  const comparisons=compareReports(report,await file.text())
  const canvas=document.createElement('canvas')
  canvas.width=report.imageWidth
  canvas.height=report.imageHeight
  const image=canvas.getContext('2d',{willReadFrequently:true})!
  async function pixels(link:HTMLAnchorElement) {
    const img=link.querySelector('img')!
    await img.decode()
    image.drawImage(img,0,0)
    return image.getImageData(0,0,canvas.width,canvas.height).data
  }
  const rows=table.querySelectorAll('details')
  const routes=[]
  const displays=[]
  for (const [i,{samples,delta}] of comparisons.entries()) {
    const run=report.runs[i]
    const prints=document.createElement('div')
    prints.className='prints'
    const changed=[]
    for (const [j,shot] of samples.entries()) {
      const label=j===0 ? 'start' : 'finish'
      const before=printLink(shot.png,'Baseline · '+label)
      const now=printLink(run.samples[j].png,'Current · '+label)
      changed.push(changedPercent(await pixels(before),await pixels(now)))
      prints.append(before,now)
    }
    const heap=delta.peakHeap===null ? 'Heap unavailable' : signed(delta.peakHeap/1048576)+' MiB heap'
    const line=document.createElement('div')
    line.className='delta'
    line.textContent=`Δ ${signed(delta.fps)} fps · p95 ${signed(delta.p95Ms)} ms · worst ${signed(delta.worstMs)} ms · ${signed(delta.maxDraws,0)} draws · ${signed(delta.maxTriangles,0)} triangles · ${heap} · Pixels changed ${changed.map(n=>n.toFixed(2)+'%').join(' / ')}`
    const gpu=delta.gpuMs
    if (gpu) line.textContent+=` · Δ GPU ms: scene ${signed(gpu.scene,2)}, shadows ${signed(gpu.shadows,2)}, reflections ${signed(gpu.reflections,2)}, post ${signed(gpu.postprocess,2)}`
    line.classList.toggle('warn',changed.some(n=>n>REVIEW_PERCENT))
    displays.push({line,prints})
    routes.push({route:run.route.name,delta,changed})
  }
  for (const [i,{line,prints}] of displays.entries()) {
    rows[i].querySelector('summary')!.append(line)
    rows[i].querySelector('.prints')!.replaceWith(prints)
  }
  report.comparison={baseline:file.name,routes}
}

function download(report:object) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}))
  link.download = 'bocian-lab.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

export function openLab(engine:LiveClock,nav:Navigation,district:District,renderer:T.WebGPURenderer,quality:Quality,gpuAvailable:boolean):void {
  if (document.querySelector('#scenario-lab')) return
  if (document.pointerLockElement) document.exitPointerLock()
  const dialog = document.createElement('dialog')
  dialog.id = 'scenario-lab'
  dialog.setAttribute('aria-labelledby','lab-title')
  dialog.innerHTML = `
    <div class="line"><h2 id="lab-title">Scenario lab</h2><button aria-label="Close scenario lab">×</button></div>
    <div class="line">
      <select aria-label="Test route">
        <option value="year">One year · four seasons</option>
        <option value="years">Five years · summers &amp; winters</option>
        <option value="extremes">Weather extremes</option>
        <option value="views">Orbit, Iso &amp; Walk · all views</option>
        <option value="benchmark">Benchmark · moving camera</option>
      </select>
      <select aria-label="Fixed viewpoint"></select>
    </div>
    <p></p>
    <fieldset hidden>
      <label><input type="checkbox"> Quick sample · 3 warm-up + 10 timed frames</label>
      <label>Baseline JSON <input type="file" accept=".json,application/json"></label>
      <label><input type="checkbox" ${gpuAvailable ? '' : 'disabled'}> ${gpuAvailable ? 'Record GPU pass timings' : 'GPU timestamps unavailable'}</label>
    </fieldset>
    <div class="line"><button class="run">Run scenario</button><button class="save" hidden>Download JSON + images</button></div>
    <progress aria-label="Completed comparisons" value="0" hidden></progress>
    <p role="status"></p>
    <div class="benchmark" hidden></div>
    <section hidden>
      <select aria-label="Review comparison"></select>
      <div class="prints">
        <a download="playback.png"><img alt="Playback screenshot">Playback · PNG</a>
        <a download="seek.png"><img alt="Seek screenshot">Seek · PNG</a>
      </div>
      <div class="verdict"></div>
      <p class="gpu"></p>
      <dl class="readings">
        <dt>Render rate</dt><dd></dd>
        <dt>Frame time · mean / p95</dt><dd></dd>
        <dt>Geometries / textures</dt><dd></dd>
        <dt>Grid arrays per simulation</dt><dd></dd>
        <dt>JS heap</dt><dd></dd>
        <dt>Clock / fronts / shade</dt><dd></dd>
        <dt>Drainage / succession</dt><dd></dd>
        <dt>Terrain · updated patches</dt><dd></dd>
        <dt>CPU · terrain / navigation</dt><dd></dd>
        <dt>Lighting / landscape</dt><dd></dd>
        <dt>Weather / fauna / water</dt><dd></dd>
        <dt>Render submission</dt><dd></dd>
      </dl>
      <p>Layer costs are CPU milliseconds per seek frame including setup, not GPU timings. Frame intervals exclude warm-up and capture. A pixel counts as changed above 16/255 in any RGB channel. Moving water and wind can differ. Review changes over ${REVIEW_PERCENT}%.</p>
    </section>`
  document.body.append(dialog)
  const [route,landmark,review] = dialog.querySelectorAll('select')
  const [close,run,save] = dialog.querySelectorAll('button')
  const [description,status] = dialog.querySelectorAll('p')
  const progress = dialog.querySelector('progress')!
  const results = dialog.querySelector('section')!
  const table = dialog.querySelector<HTMLElement>('.benchmark')!
  const options=dialog.querySelector('fieldset')!
  const [quick,baseline,profileGpu]=options.querySelectorAll('input')
  const gpu=results.querySelector('.gpu')!
  let completed:BenchmarkReport|undefined
  async function compareBaseline() {
    if (!completed) return
    const file=baseline.files?.[0]
    if (completed.comparison) {
      delete completed.comparison
      table.querySelectorAll('details').forEach((row,i)=>{
        row.querySelector('.delta')!.remove()
        const [start,end]=completed!.runs[i].samples
        row.querySelector('.prints')!.replaceChildren(printLink(start.png,'Start'),printLink(end.png,'Finish'))
      })
    }
    status.classList.remove('warn')
    if (!file) { status.textContent='Showing current run'; return }
    run.disabled=save.disabled=route.disabled=options.disabled=true
    status.textContent='Comparing baseline…'
    try {
      await showComparison(completed,file,table)
      status.textContent=`Current minus ${file.name} · Pixel changes at start / finish (RGB difference above 16/255). Review changes over ${REVIEW_PERCENT}%.`
    } catch (error) {
      status.classList.add('warn')
      status.textContent=`Not compared: ${error instanceof Error ? error.message : String(error)}`
    } finally {
      run.disabled=save.disabled=route.disabled=options.disabled=false
    }
  }
  baseline.onchange=compareBaseline
  const verdict = dialog.querySelector<HTMLElement>('.verdict')!
  const [fps,time,counts,grid,heap,climate,ecology,terrain,world,light,effects,submit] = dialog.querySelectorAll('dd')
  let gridBytes = 0
  for (const layer of Object.values(engine.state.environment)) {
    if (ArrayBuffer.isView(layer)) gridBytes += layer.byteLength
  }
  grid.textContent = `${(gridBytes/1048576).toFixed(2)} MiB`
  const prints = dialog.querySelectorAll('a')
  const pairs:Pair[] = []
  const fixed:number[] = []
  district.views.forEach((view,index)=>{
    if (!view.moving) {
      fixed.push(index)
      landmark.add(new Option(view.name,String(index)))
    }
  })
  if (fixed.includes(nav.view)) landmark.value = String(nav.view)
  function describe() {
    landmark.hidden = route.value==='views' || route.value==='benchmark'
    options.hidden=route.value!=='benchmark'
    if (route.value==='benchmark') {
      description.textContent='Flyovers, walk, train follow and underground where available. Default: 12 warm-up + 90 timed frames per route. Load a matching baseline before or after a run.'
      return
    }
    const history = route.value==='extremes' ? 'Blizzard, thaw, drought, rain, flood and gale on a fresh timeline.' : 'Uses a copy of your weather history from 2026.'
    description.textContent = `${history} Compare weekly playback with direct seeks. Your view and clock return after the run.`
  }
  describe()
  route.onchange = describe
  function showPair() {
    const pair = pairs[review.selectedIndex]
    results.hidden = false
    const shots = [pair.playback,pair.seek]
    prints.forEach((link,i)=>{
      link.href = shots[i].png
      link.querySelector('img')!.src = shots[i].png
    })
    verdict.textContent = `${pair.mismatch ?? (pair.poseChanged ? 'Camera moved' : 'State matches')} · ${pair.changed.toFixed(2)}% of pixels changed`
    verdict.classList.toggle('warn',!!pair.mismatch || pair.poseChanged || pair.changed>REVIEW_PERCENT)
    const {timing} = pair
    fps.textContent = `${timing.fps.toFixed(1)} fps`
    time.textContent = `${timing.meanMs.toFixed(1)} / ${timing.p95Ms.toFixed(1)} ms`
    const memory = pair.seek.memory
    counts.textContent = `${memory.geometries} / ${memory.textures}`
    heap.textContent = memory.heapBytes===null ? 'Unavailable' : `${(memory.heapBytes/1048576).toFixed(1)} MiB`
    const ms=pair.seek.simulationMs, update=pair.seek.terrain
    climate.textContent=`${ms.integration.toFixed(2)} / ${ms.fronts.toFixed(2)} / ${ms.shade.toFixed(2)} ms`
    ecology.textContent=`${ms.drainage.toFixed(2)} / ${ms.succession.toFixed(2)} ms`
    terrain.textContent=`${update.milliseconds.toFixed(2)} ms · ${update.patches}/${update.total}`
    const cost=pair.seek.layerMs
    world.textContent=`${cost.terrain.toFixed(2)} / ${cost.navigation.toFixed(2)} ms`
    light.textContent=`${cost.lighting.toFixed(2)} / ${cost.landscape.toFixed(2)} ms`
    effects.textContent=`${cost.weather.toFixed(2)} / ${cost.fauna.toFixed(2)} / ${cost.water.toFixed(2)} ms`
    submit.textContent=`${cost.submit.toFixed(2)} ms`
    gpu.textContent=gpuLabel(pair.seek.gpuMs)
  }
  review.onchange = showPair
  let running:AbortController|undefined
  let closing = false
  function dismiss() {
    closing = true
    if (running) running.abort(new Error('Stopped'))
    else dialog.close()
  }
  close.onclick = dismiss
  dialog.oncancel = event=>{event.preventDefault(); dismiss()}
  dialog.onclose = ()=>dialog.remove()
  dialog.onkeydown = event=>event.stopPropagation()
  run.onclick = async ()=>{
    if (running) { running.abort(new Error('Stopped')); return }
    const stop = running = new AbortController()
    const {signal} = stop
    const pose = nav.pose()
    livePose=pose
    const canvas = renderer.domElement
    const routeName = route.value as Route | 'benchmark'
    completed=undefined
    save.onclick=null
    options.disabled=true
    table.hidden=true
    table.replaceChildren()
    const views:View[] = routeName==='views'
      ? fixed.flatMap(index=>(Object.keys(modes) as Mode[]).map(mode=>({index,mode})))
      : [{index:Number(landmark.value),mode:'orbit'}]
    pairs.length = 0
    review.replaceChildren()
    results.hidden = save.hidden = route.disabled = landmark.disabled = true
    status.classList.remove('warn')
    status.textContent = 'Preparing comparison…'
    progress.value = 0
    progress.hidden = false
    run.textContent = 'Stop'
    let finishBenchmark:(()=>void)|undefined
    const report = {
      district:district.name,location:engine.state.location,route:routeName,views,
      backend:'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL',width:canvas.width,height:canvas.height,
      style:document.querySelector<HTMLSelectElement>('#style')!.value,
      light:document.querySelector('#light [aria-pressed=true]')?.getAttribute('aria-label') ?? null,
      quality:{...quality},adaptive:document.querySelector<HTMLInputElement>('#adaptive')!.checked,
      torch:document.querySelector('#torch')?.getAttribute('aria-pressed')==='true',
      timeline:engine.timeline,fog:engine.fog,rewildSince:engine.state.rewildSince,
      gridBytes,initialMemory:memory(renderer),pairs,status:'',generationMs:district.generationMs,
    }
    try {
      watchRenderer(renderer,stop)
      await engine.whenSettled()
      signal.throwIfAborted()
      save.textContent=routeName==='benchmark' ? 'Download benchmark JSON' : 'Download JSON + images'
      const buffer = document.createElement('canvas')
      const scale = Math.min(1,480/Math.max(canvas.width,canvas.height))
      buffer.width = Math.max(1,Math.round(canvas.width*scale))
      buffer.height = Math.max(1,Math.round(canvas.height*scale))
      const image = buffer.getContext('2d',{willReadFrequently:true})!
      if (routeName==='benchmark') {
        const simulation=engine.fork()
        const measurement:BenchmarkReport=Object.assign(report,{
          size:district.size,hours:simulation.hours,timeline:simulation.timeline,fog:simulation.fog,rewildSince:simulation.state.rewildSince,
          profileGpu:profileGpu.checked,
          imageWidth:buffer.width,imageHeight:buffer.height,warmFrames:quick.checked ? 3 : 12,runFrames:quick.checked ? 10 : 90,runs:[],
        })
        finishBenchmark=nav.beginBenchmark()
        await benchmark(simulation,nav,district,renderer,signal,table,progress,status,image,measurement)
        completed=measurement
        return
      }
      const {playback,seek,stops} = trial(engine,routeName)
      report.timeline = playback.timeline
      report.fog = playback.fog
      progress.max = stops.length*views.length
      for (const hours of stops) {
        const year = 2026+Math.floor(hours/YEAR)
        const label = `${year} · day ${1+Math.floor(hours%YEAR/DAY)}`
        status.textContent = `Playing to ${label}`
        const mismatch = await compareAt(playback,seek,hours,()=>frame(playback,signal))
        for (const view of views) {
          const caption = `${label} · ${playback.state.scenario} · ${district.views[view.index].name} / ${modes[view.mode]}`
          status.textContent = `${pairs.length+1} of ${progress.max} · ${caption}`
          const comparison = await compareView(playback,seek,nav,view,renderer,image,signal)
          const {weather,memory:reservoirs,scenario} = playback.state
          pairs.push({...comparison,label:caption,hours,mismatch,scenario,weather,reservoirs})
          progress.value = pairs.length
          const check = mismatch || comparison.poseChanged || comparison.changed>REVIEW_PERCENT
          review.add(new Option((check ? 'Review · ' : '')+caption))
          review.selectedIndex = pairs.length-1
          showPair()
        }
      }
      const failures = pairs.filter(pair=>pair.mismatch || pair.poseChanged).length
      const changes = pairs.filter(pair=>pair.changed>REVIEW_PERCENT).length
      status.classList.toggle('warn',!!(failures || changes))
      status.textContent = `${report.backend} · ${pairs.length} comparisons · ${failures} state or camera errors · ${changes} images to review`
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : String(error)
      status.classList.add('warn')
    } finally {
      stop.abort()
      // The preview may have flooded a valid walking position. Restore exact
      // coordinates; navigation samples the live terrain on the next frame.
      finishBenchmark?.()
      if (sample || finishBenchmark) nav.restore(pose,true)
      livePose=undefined
      layers=undefined
      nav.resize(innerWidth/innerHeight)
      sample = undefined
      running = undefined
      run.textContent = 'Run again'
      route.disabled = landmark.disabled = options.disabled = false
      save.hidden = routeName==='benchmark' && !completed
      report.status = status.textContent ?? ''
      save.onclick = ()=>download(report)
      if (closing) dialog.close()
      else if (completed && baseline.files?.length) await compareBaseline()
    }
  }
  dialog.showModal()
}
