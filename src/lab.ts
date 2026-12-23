import type * as T from 'three/webgpu'
import type { District } from './generate'
import type { Mode, Navigation, Pose } from './navigation'
import type { Memory, Weather } from './simulation/contracts'
import type { Simulation } from './simulation/engine'
import type { LiveClock } from './simulation/live'
import { DAY, YEAR } from './simulation/models'
import { changedPercent, compareAt, trial, type Route } from './scenarios'
import { LayerTimings } from './layerTimings'
import { flightPose, timings, traverses } from './benchmark'
import './lab.css'

// A rendered frame, not just a browser animation tick. Resolve before the
// compositor clears the WebGPU/WebGL drawing buffer so we can copy its pixels.
export let sample:{simulation:Simulation; afterRender():void}|undefined
export let livePose:Pose|undefined
export let layers:LayerTimings|undefined

// Capture CPU costs from the actual publication, not from a subsequent idle
// frame or the async PNG encoder. Supplied by the live renderer and lab.
export const terrainCosts = {milliseconds:0,patches:0,total:0}

function frame(simulation:Simulation,signal:AbortSignal) {
  signal.throwIfAborted()
  const {promise,resolve,reject} = Promise.withResolvers<void>()
  const cancel = ()=>reject(signal.reason)
  const timer = setTimeout(()=>reject(new Error('No rendered frame in 20 seconds')),20000)
  signal.addEventListener('abort',cancel,{once:true})
  sample = {simulation,afterRender:resolve}
  return promise.finally(()=>{
    clearTimeout(timer)
    signal.removeEventListener('abort',cancel)
  })
}

function memory(renderer:T.WebGPURenderer) {
  const browser = performance as Performance & {memory?:{usedJSHeapSize:number}}
  return {...renderer.info.memory,heapBytes:browser.memory?.usedJSHeapSize ?? null}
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
  const {width,height} = image.canvas
  image.drawImage(renderer.domElement,0,0,width,height)
  const pixels = image.getImageData(0,0,width,height).data
  let flat = true
  for (let i=4;flat && i<pixels.length;i+=4) {
    flat = pixels[i]===pixels[0] && pixels[i+1]===pixels[1] && pixels[i+2]===pixels[2]
  }
  if (flat) throw new Error('Empty frame: the renderer produced a single colour')
  const {drawCalls,triangles} = renderer.info.render
  return {pixels,shot:{png:image.canvas.toDataURL(),pose:nav.pose(),intervals,drawCalls,triangles,memory:memory(renderer),
    simulationMs:{...simulation.costs},terrain:{...terrainCosts},layerMs:layers.average()}}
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

const WARM_FRAMES=12 // let visibility buffers and render pipelines settle
const RUN_FRAMES=90 // identical poses across GPUs, about 1.5 s at 60 Hz
async function benchmark(simulation:Simulation,nav:Navigation,district:District,renderer:T.WebGPURenderer,
                         signal:AbortSignal,table:HTMLElement,progress:HTMLProgressElement,status:HTMLElement) {
  const routes=traverses(district)
  const runs=[]
  const landmark=nav.pose().landmark
  const rows=document.createElement('dl')
  rows.className='readings'
  table.hidden=false
  table.append(rows)
  progress.max=routes.length
  for (const route of routes) {
    status.textContent=`Flying over ${route.name.toLowerCase()}…`
    nav.restore(flightPose(route,0,district.size,landmark),true)
    nav.resize(innerWidth,innerHeight)
    for (let i=0;i<WARM_FRAMES;i++) await frame(simulation,signal)
    const intervals:number[]=[]
    let maxTriangles=0, maxDraws=0, peakHeap=memory(renderer).heapBytes
    layers=new LayerTimings()
    let last=performance.now()
    for (let i=1;i<=RUN_FRAMES;i++) {
      nav.restore(flightPose(route,i/RUN_FRAMES,district.size,landmark),true)
      await frame(simulation,signal)
      const now=performance.now()
      intervals.push(now-last)
      last=now
      const {triangles,drawCalls}=renderer.info.render
      maxTriangles=Math.max(maxTriangles,triangles)
      maxDraws=Math.max(maxDraws,drawCalls)
      if (peakHeap!==null) peakHeap=Math.max(peakHeap,memory(renderer).heapBytes ?? 0)
    }
    const stats=timings(intervals)
    runs.push({route,stats,intervals,maxTriangles,maxDraws,peakHeap,memory:memory(renderer),layerMs:layers.average()})
    const title=document.createElement('dt'), result=document.createElement('dd')
    title.textContent=route.name
    result.textContent=`${stats.fps.toFixed(1)} fps · p95 ${stats.p95Ms.toFixed(1)} ms · worst ${stats.worstMs.toFixed(1)} ms`
    rows.append(title,result)
    const count=document.createElement('dt'), heap=document.createElement('dd')
    count.textContent=`${(maxTriangles/1e6).toFixed(2)} M triangles`
    heap.textContent=`${maxDraws} draws · ${peakHeap===null ? 'Heap unavailable' : (peakHeap/1048576).toFixed(1)+' MiB heap'}`
    rows.append(count,heap)
    progress.value=runs.length
  }
  status.textContent=`${runs.length} routes · ${RUN_FRAMES} frames each · generation ${district.generationMs?.toFixed(0) ?? 'n/a'} ms`
  return runs
}

function download(report:object) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(report)],{type:'application/json'}))
  link.download = 'bocian-lab.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

export function openLab(engine:LiveClock,nav:Navigation,district:District,renderer:T.WebGPURenderer):void {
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
    if (route.value==='benchmark') {
      description.textContent='Repeatable flyovers on the loaded map. Import a city survey for an urban run. The camera and clock return after measurement.'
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
    const report = {
      district:district.name,location:engine.state.location,route:routeName,views,
      backend:'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL',width:canvas.width,height:canvas.height,
      style:document.querySelector<HTMLSelectElement>('#style')!.value,
      light:document.querySelector('#light [aria-pressed=true]')?.getAttribute('aria-label'),
      timeline:engine.timeline,fog:engine.fog,rewildSince:engine.state.rewildSince,
      gridBytes,initialMemory:memory(renderer),pairs,status:'',generationMs:district.generationMs,
    }
    try {
      watchRenderer(renderer,stop)
      await engine.whenSettled()
      signal.throwIfAborted()
      save.textContent=routeName==='benchmark' ? 'Download benchmark JSON' : 'Download JSON + images'
      if (routeName==='benchmark') {
        const runs=await benchmark(engine.fork(),nav,district,renderer,signal,table,progress,status)
        Object.assign(report,{runs})
        return
      }
      const {playback,seek,stops} = trial(engine,routeName)
      report.timeline = playback.timeline
      report.fog = playback.fog
      progress.max = stops.length*views.length
      const buffer = document.createElement('canvas')
      const scale = Math.min(1,480/Math.max(canvas.width,canvas.height))
      buffer.width = Math.round(canvas.width*scale)
      buffer.height = Math.round(canvas.height*scale)
      const image = buffer.getContext('2d',{willReadFrequently:true})!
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
      nav.restore(pose,true)
      livePose=undefined
      layers=undefined
      nav.resize(innerWidth/innerHeight)
      sample = undefined
      running = undefined
      run.textContent = 'Run again'
      route.disabled = landmark.disabled = save.hidden = false
      report.status = status.textContent ?? ''
      save.onclick = ()=>download(report)
      if (closing) dialog.close()
    }
  }
  dialog.showModal()
}
