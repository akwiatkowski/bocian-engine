import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { District } from './generate'
import { geography } from './geography'
import type { Navigation, Mode } from './navigation'
import { Frame } from './frame'
import { GpuSamples, gpuTimings } from './gpuTimings'
import { landscape } from './landscape'
import { AUTO_LIGHT } from './light'
import { soundscape } from './sound'
import { photoMode, readPostcard } from './photo'
import { options } from './options'
import { panorama } from './panorama'
import { exploration } from './explore'
import { journal,readJournal,writeJournal,validateJournal } from './journal'
import { experimentPanel,experimentScene,experimentClock,restored } from './experiment'
import { graphics } from './quality'
import { recoveryHandler, takeRecovery } from './recovery'
import { resources, releaseResources } from './resources'
import { fitInstanceBlocks } from './webglInstances'
import { SEASON_DAY } from './simulation/engine'
import { LiveClock } from './simulation/live'
import type { InitialClock } from './simulation/protocol'
import { DETAIL_RADIUS } from './simulation/detail'
import { LAST_HOUR } from './simulation/calendar'
import * as lab from './lab'
import { DAY, SCENARIO_HOURS } from './simulation/models'
import type { Scenario } from './simulation/contracts'

const canvas = document.querySelector('canvas')!
const main = document.querySelector('main')!
const loading = document.querySelector<HTMLElement>('#loading')!
const help = document.querySelector('dialog')!
const stats = document.querySelector<HTMLOutputElement>('#stats')!
const recovery = takeRecovery(sessionStorage,location.href)
const query = new URLSearchParams(location.search)
const postcard = recovery ? undefined : readPostcard(new URL(location.href))
const forceWebGL = !!recovery || query.get('backend')==='webgl2'
const renderer = new T.WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance',forceWebGL})
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
const places = document.querySelector<HTMLElement>('#places')!
const modes = document.querySelectorAll<HTMLButtonElement>('#modes button')
const lights = document.querySelectorAll<HTMLButtonElement>('#light button')
const weather = document.querySelector<HTMLButtonElement>('#wet')!
const settings = options(query)
let lightingMode = recovery?.light ?? (query.has('light') ? Number(query.get('light')) : AUTO_LIGHT)

function initialClock():InitialClock {
  if (postcard) return postcard.clock
  if (restored) return experimentClock(restored)
  const saved = sessionStorage.getItem('bocian-timeline')
  sessionStorage.removeItem('bocian-timeline')
  const hours = Number(query.get('hours') ?? NaN)
  const start = Number.isFinite(hours) ? hours : SEASON_DAY[settings.season]*DAY+DAY/2
  const abandoned = Number(query.get('rewild') ?? NaN)
  const scenario = query.get('weather') ?? (settings.wet ? 'rain' : 'natural')
  const fog = Number(query.get('fog') ?? NaN)
  return {hours:start,speed:0,timeline:saved ? JSON.parse(saved) : [],
    rewildSince:abandoned>=0 && abandoned<=LAST_HOUR ? abandoned : null,
    scenario:!saved && Object.hasOwn(SCENARIO_HOURS,scenario) ? scenario as Scenario : undefined,
    fog:Number.isFinite(fog) ? fog : null}
}

let nav: Navigation
let dirty = true
const {quality,dialog:graphicsDialog,adapt} = graphics(()=>{
  if (renderer.getPixelRatio()!==quality.resolution) resize()
  dirty=true
})
function select(buttons: ArrayLike<Element>, selected: number) {
  for (let i=0; i<buttons.length; i++) buttons[i].setAttribute('aria-pressed',String(i===selected))
  dirty = true
}

function resize() {
  renderer.setPixelRatio(quality.resolution)
  renderer.setSize(innerWidth,innerHeight,false)
  nav.resize(innerWidth/innerHeight)
  dirty = true
}

function load(source:string,search=location.search) {
  const {promise,resolve,reject} = Promise.withResolvers<District>()
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})
  worker.onmessage = ({data}) => {
    worker.terminate()
    if (data.error) reject(new Error(data.error))
    else resolve(data)
  }
  worker.onerror = event => { worker.terminate(); reject(new Error(event.message)) }
  worker.postMessage({url:source,search})
  return promise
}

async function show(district:District,survey:Blob) {
  const engine = await LiveClock.start(geography(district),initialClock())
  const world = landscape(canvas,district,engine.state,quality)
  const {scene} = world
  const gpu=gpuTimings(renderer)
  let liveGpu=new GpuSamples()
  nav = world.nav
  Object.assign(lab.terrainCosts,world.costs)
  weather.onclick = () => engine.setScenario(engine.state.scenario==='rain' ? 'natural' : 'rain')
  const explore = exploration(nav,district)
  const torch=document.querySelector<HTMLButtonElement>('#torch')!
  let on=false
  torch.onclick=()=>{
    on=!on
    torch.setAttribute('aria-pressed',String(on))
    dirty=true
  }
  const sound = soundscape(district,document.querySelector<HTMLButtonElement>('#sound')!,nav)
  const pose = sessionStorage.getItem('bocian-pose')
  if (pose) {
    sessionStorage.removeItem('bocian-pose')
    nav.restore(JSON.parse(pose))
  }
  const controls = panorama(nav,district,engine,settings.style,()=>lightingMode)
  const snapshot = experimentPanel({scene:survey,engine,nav,explore,style:settings.style,lighting:()=>lightingMode,load,
    journal:{snapshot:()=>readJournal(district),validate:validateJournal,restore:value=>writeJournal(district,value)}})
  const photo = photoMode({renderer,scene,survey,engine,nav,style:settings.style,postcard,
    lighting:()=>lightingMode,motion:()=>frame.motionSeconds,optics:recovery?.optics,redraw:()=>{dirty=true}})
  const notes = journal(district,nav,engine)
  document.querySelector<HTMLButtonElement>('#lab')!.onclick = () => lab.openLab(engine,nav,district,renderer,quality,gpu.available)
  document.querySelector('h1')!.textContent = district.name
  document.title = `Bocian · ${district.name}`
  district.views.forEach((v,i) => {
    const button = document.createElement('button')
    button.textContent = v.name
    button.onclick = () => { nav.visit(i); select(places.children,i) }
    places.appendChild(button)
  })
  select(places.children,nav.view)
  modes.forEach((button,i) => button.onclick = () => {
    nav.switchTo(button.dataset.mode as Mode)
    select(modes,i)
    document.querySelector<HTMLElement>('#in')!.hidden = nav.mode === 'walk'
    document.querySelector<HTMLElement>('#out')!.hidden = nav.mode === 'walk'
  })
  lights.forEach((button,i) => button.onclick = () => { lightingMode=i; select(lights,i) })
  for (const button of modes) if (button.dataset.mode===nav.mode) button.click()
  const initialLight = lights[lightingMode] ?? lights[AUTO_LIGHT]
  initialLight.click()
  document.querySelector<HTMLElement>('#in')!.onclick = () => nav.zoom(0.75)
  document.querySelector<HTMLElement>('#out')!.onclick = () => nav.zoom(1/0.75)
  document.querySelector<HTMLElement>('#help')!.onclick = () => help.showModal()
  window.addEventListener('keydown', e => {
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || e.target instanceof HTMLSelectElement) return
    switch (e.code) {
      case 'KeyG':
        if (document.pointerLockElement) document.exitPointerLock()
        graphicsDialog.showModal()
        break
      case 'KeyX':
        if (nav.mode==='walk' && !nav.underground.active) nav.doors.toggle()
        break
      case 'KeyL':
        if (nav.mode==='walk') torch.click()
        break
      case 'KeyU':
        if (nav.mode==='walk') nav.underground.use()
        break
      case 'KeyR': weather.click(); break
      case 'KeyO': modes[0].click(); break
      case 'KeyI': modes[1].click(); break
      case 'KeyF': modes[nav.mode==='walk' ? 0 : 2].click(); break
      case 'Digit1': case 'Digit2': case 'Digit3': lights[Number(e.code.slice(-1))-1].click(); break
      case 'Slash': help.showModal(); break
      case 'KeyP': stats.hidden = !stats.hidden; break
      case 'KeyH': main.hidden = !main.hidden; break
    }
  })
  window.addEventListener('resize',resize)
  resize()
  let since = performance.now(), count = 0, first = true
  const frame = new Frame(since,recovery?.motionSeconds ?? postcard?.motionSeconds ?? 0)
  // Fix the timetable origin so lab flyovers and live train tracking can share it.
  world.drive(0,engine.state)
  const recover = recoveryHandler(sessionStorage,location.href,!!recovery,()=>{
    const saved=snapshot()
    if (lab.livePose) saved.pose=lab.livePose
    return {...saved,motionSeconds:frame.motionSeconds,optics:photo.optics}
  },()=>location.reload(),message=>{
    const notice=document.createElement('dialog')
    notice.textContent=message
    const retry=document.createElement('button')
    retry.textContent='Retry graphics'
    retry.onclick=()=>location.reload()
    notice.append(retry)
    document.body.append(notice)
    notice.showModal()
  })
  const room=nav.underground.scene
  resources(scene).capture()
  resources(room).capture()
  let disposed=false, scheduled=0
  function dispose() {
    if (disposed) return
    disposed=true
    cancelAnimationFrame(scheduled)
    gpu.dispose()
    // The walking torch can have moved to the underground scene.
    releaseResources(room)
    releaseResources(scene)
    renderer.dispose()
  }
  window.addEventListener('pagehide',event=>{ if (!event.persisted) dispose() })
  import.meta.hot?.dispose(dispose)
  renderer.onDeviceLost=info=>{
    if (disposed) return
    renderer._isDeviceLost=true
    recover(info.message || info.reason || 'Graphics device lost')
  }
  function tick(now:number) {
    if (renderer._isDeviceLost) return
    const shot=lab.sample
    const layers=shot && lab.layers
    layers?.begin()
    const paused=document.hidden || !!document.querySelector('dialog[open]')
    frame.begin(now,paused,!!shot,shot?.motionSeconds)
    const clock=shot?.simulation ?? engine
    const state=shot ? clock.state : engine.update(paused ? 0 : frame.elapsed)
    const costs=world.publish(state)
    if (costs) {
      Object.assign(lab.terrainCosts,costs)
      dirty=true
    }
    layers?.mark('terrain')
    world.drive(frame.seconds,state)
    const camera=nav.update(frame.navigationStep,frame.preview)
    photo.prepare(camera,frame.preview)
    if (!shot) explore(now)
    const range=nav.mode==='walk' ? 0 : nav.distance
    frame.inspect(camera,range,clock.hours)
    const {x,z}=nav.target
    if (clock.focus(x,z,nav.mode!=='plan' && range<DETAIL_RADIUS)) world.refresh(state,x,z,DETAIL_RADIUS+20)
    const active=frame.moving || !stats.hidden || (frame.skyChanged && engine.speed>0)
    if (!shot) adapt(frame.elapsed,!first && !paused && active)
    if (frame.shouldDraw(dirty,!stats.hidden)) {
      dirty=false
      layers?.mark('navigation')
      const walking=nav.mode==='walk' && (!shot || shot.motionSeconds!==undefined)
      const night=world.updateView(frame,camera,lightingMode,on,walking,layers)
      const below=nav.underground.active
      const hideTorch=!walking || (!below && !night && !on)
      if (torch.hidden!==hideTorch) torch.hidden=hideTorch
      if (frame.changed) weather.setAttribute('aria-pressed',String(state.scenario==='rain'))
      if (!shot && !below) controls(camera)
      const voices=below ? [] : world.updateSurface(frame,camera,lightingMode,layers)
      if (!shot) {
        if (!below) notes.observe(voices,state)
        sound(camera,state,night,frame.hours,voices)
      }
      const samples=shot ? layers?.gpu : stats.hidden ? undefined : liveGpu
      const measuring=samples && gpu.begin(camera)
      try {
        if (below) renderer.render(nav.underground.scene,camera)
        else photo.render(camera,quality.effects,frame.preview)
      } finally {
        if (measuring) {
          gpu.end()
          samples.record(gpu.read())
        }
      }
      layers?.mark('submit')
      shot?.afterRender()
      if (first) {
        first = false
        // WebGPU initialises shadow resources during the first pass.
        dirty = true
        loading.remove()
        main.hidden = false
      }
      if (!stats.hidden) {
        count++
        if (now-since >= 1000) {
          const info = renderer.info.render
          stats.textContent = `${Math.round(count*1000/(now-since))} fps · ${info.drawCalls} draws · ${Math.round(info.triangles/1000)}k tris · ${'isWebGPUBackend' in renderer.backend ? 'WebGPU' : 'WebGL'}`
          const ms=liveGpu.average()
          stats.textContent+=ms
            ? `\nGPU ms · Scene ${ms.scene.toFixed(2)} · Shadows ${ms.shadows.toFixed(2)} · Reflections ${ms.reflections.toFixed(2)} · Post ${ms.postprocess.toFixed(2)}`
            : gpu.available ? '\nGPU · Sampling…' : '\nGPU timestamps unavailable'
          liveGpu=new GpuSamples()
          count = 0; since = now
        }
      } else since = now
    }
    scheduled=requestAnimationFrame(tick)
  }
  tick(performance.now())
}

// Reloading the demo releases the old world's GPU resources, event handlers and
// physics heap together. Local files never leave this browser, even on refresh.
const filePicker = help.querySelector('input')!
filePicker.onchange = async () => {
  const file = filePicker.files?.[0]
  if (!file) return
  const cache = await caches.open('bocian-scenes')
  await cache.put('./local-scene',new Response(file))
  location.assign('?local')
}
async function start() {
  const scene = await experimentScene(query,recovery)
  const url = URL.createObjectURL(scene)
  try {
    const [district] = await Promise.all([load(url),renderer.init(),RAPIER.init()])
    fitInstanceBlocks(renderer)
    await show(district,scene)
  } finally {
    URL.revokeObjectURL(url)
  }
}
start().catch(error => {
  console.error(error)
  loading.querySelector('span')!.textContent = `Unable to open landscape: ${error.message}`
  const link = document.createElement('a')
  link.href = './'
  link.textContent = 'Open default map'
  loading.appendChild(link)
})
