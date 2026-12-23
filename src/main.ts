import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { District } from './generate'
import { geography } from './geography'
import { Navigation, type Mode } from './navigation'
import { scenery } from './scenery'
import { AUTO_LIGHT, lighting, type Sunlight } from './light'
import { soundscape } from './sound'
import { atmosphere } from './air'
import { photoMode, readPostcard } from './photo'
import { options } from './options'
import { panorama } from './panorama'
import { life } from './life'
import { exploration } from './explore'
import { wildlife } from './wildlife'
import { smallFauna } from './smallFauna'
import { foreground } from './foreground'
import { nightVision } from './night'
import { beavers } from './beavers'
import { waterMotion } from './waterMotion'
import { journal,readJournal,writeJournal,validateJournal } from './journal'
import { experimentPanel,experimentScene,experimentClock,restored } from './experiment'
import { railTraffic } from './trains'
import { graphics } from './quality'
import { recoveryHandler, takeRecovery } from './recovery'
import { fitInstanceBlocks } from './webglInstances'
import { SEASON_DAY } from './simulation/engine'
import { LiveClock } from './simulation/live'
import type { InitialClock } from './simulation/protocol'
import { DETAIL_RADIUS } from './simulation/detail'
import { LAST_HOUR } from './simulation/calendar'
import { stormEffects } from './storm'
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
  const scene = new T.Scene()
  const engine = await LiveClock.start(geography(district),initialClock())
  const {environment,detail,illumination,refresh} = scenery(scene,district,engine.state)
  Object.assign(lab.terrainCosts,environment(engine.state))
  let displayed = engine.state
  const storm = stormEffects(scene,district)
  const light = lighting(scene,district.lights)
  let sky:Sunlight
  const air = atmosphere(scene,district)
  let motionSeconds = recovery?.motionSeconds ?? postcard?.motionSeconds ?? 0
  weather.onclick = () => engine.setScenario(engine.state.scenario==='rain' ? 'natural' : 'rain')
  const colony = beavers(scene,district)
  const dam = engine.state.environment.beaverDams?.[0]
  if (dam) {
    // Look across the channel from the downstream bank, even before construction.
    const {x,z,dx,dz,width} = dam
    const bank=width/2+5 // metres beyond the water's edge
    district.views.push({name:'Beaver bend',target:[x,z],feet:[x+dz*bank,z-dx*bank],
      yaw:Math.atan2(dz,-dx)+0.4,distance:22})
  }
  const drive = railTraffic(scene,district)
  nav = new Navigation(canvas,district,scene)
  const explore = exploration(nav,district)
  const vision=nightVision(scene)
  const torch=document.querySelector<HTMLButtonElement>('#torch')!
  let on=false
  torch.onclick=()=>{
    on=!on
    torch.setAttribute('aria-pressed',String(on))
    dirty=true
  }
  const animals = wildlife(scene,district)
  const fauna = smallFauna(scene,district)
  const grass = foreground(scene,district)
  const water = waterMotion(scene,district)
  const animate = life(scene,nav,district)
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
    lighting:()=>lightingMode,motion:()=>motionSeconds,optics:recovery?.optics,redraw:()=>{dirty=true}})
  const notes = journal(district,nav,engine)
  document.querySelector<HTMLButtonElement>('#lab')!.onclick = () => lab.openLab(engine,nav,district,renderer)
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
  const oldPosition = new T.Vector3(), oldRotation = new T.Quaternion()
  let previous = performance.now(), since = previous, count = 0, oldRange = 0
  let first = true
  let lastFrame = 0, night = 0, lastHours = -1
  if (recovery || postcard) drive(0,engine.state)
  const recover = recoveryHandler(sessionStorage,location.href,!!recovery,()=>{
    const saved=snapshot()
    if (lab.livePose) saved.pose=lab.livePose
    return {...saved,motionSeconds,optics:photo.optics}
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
  renderer.onDeviceLost=info=>{
    renderer._isDeviceLost=true
    recover(info.message || info.reason || 'Graphics device lost')
  }
  let previewing = false
  function frame(now: number) {
    if (renderer._isDeviceLost) return
    const elapsed = (now-previous)/1000
    const shot = lab.sample
    const layers=shot && lab.layers
    layers?.begin()
    const paused = document.hidden || !!document.querySelector('dialog[open]')
    const clock = shot?.simulation ?? engine
    const state = shot ? clock.state : engine.update(paused ? 0 : elapsed)
    if (displayed!==state) {
      displayed = state
      Object.assign(lab.terrainCosts,environment(state))
      dirty = true
    }
    if (previewing!==!!shot) {
      previewing=!!shot
      dirty=true
    }
    layers?.mark('terrain')
    if (!shot) motionSeconds+=elapsed
    drive(motionSeconds,state)
    const camera = nav.update(paused || shot ? 0 : Math.min(elapsed,0.06),!!shot)
    photo.prepare(camera,!!shot)
    if (!shot) explore(now)
    previous = now
    const range = nav.mode === 'walk' ? 0 : nav.distance
    const anchor = nav.target
    const moving = !camera.position.equals(oldPosition) || !camera.quaternion.equals(oldRotation) || range !== oldRange
    const skyChanged = lastHours!==clock.hours
    const near = nav.mode!=='plan' && range<DETAIL_RADIUS
    if (clock.focus(anchor.x,anchor.z,near)) refresh(state,anchor.x,anchor.z,DETAIL_RADIUS+20)
    // Only measure full-rate rendering. Idle smoke and ripples deliberately run at 15 Hz.
    const active = moving || !stats.hidden || (skyChanged && engine.speed>0)
    if (!shot) adapt(elapsed,!first && !paused && active)
    const changed = dirty || moving
    if (shot || changed || skyChanged || !stats.hidden || now-lastFrame>=1000/15) {
      const elapsedDraw=lastFrame && !paused && !shot ? (now-lastFrame)/1000 : 0
      lastFrame=now
      const plan = nav.mode === 'plan'
      layers?.mark('navigation')
      if (changed || skyChanged) {
        lastHours = clock.hours
        sky = light(camera.position,anchor,range,lightingMode,state,lastHours)
        night = sky.night
        illumination(night,state,lastHours,sky.moonlight)
        const fog = scene.fog as T.FogExp2
        fog.density = plan ? 0.00032 : (0.0028+0.0017*sky.dark)*Math.min(1,150/Math.max(1,range))
        // At full fog the footprint of a nearby street remains legible from above.
        fog.density += state.weather.fog*(plan ? 0.0011 : 0.016*Math.min(1,90/Math.max(1,range)))
        air(camera.position,anchor,sky,state)
      }
      layers?.mark('lighting')
      if (changed) {
        weather.setAttribute('aria-pressed',String(state.scenario==='rain'))
        detail(camera,plan ? anchor : camera.position,plan ? range*0.55 : camera.position.y-anchor.y,state,quality)
        oldPosition.copy(camera.position)
        oldRotation.copy(camera.quaternion)
        oldRange = range
        dirty = false
      }
      const below=nav.underground.active, walking=nav.mode==='walk' && !shot
      const hideTorch=!walking || (!below && !night && !on)
      if (torch.hidden!==hideTorch) torch.hidden=hideTorch
      vision(camera,walking,on,sky.dark,nav.doors.indoors ? 1 : sky.lamplight,elapsedDraw,below ? nav.underground.scene : scene)
      if (nav.underground.active) {
        nav.underground.daylight=1-night
        sound(camera,state,night,clock.hours,[])
        renderer.render(nav.underground.scene,camera)
      } else {
        nav.doors.illuminate(sky,state)
        layers?.mark('landscape')
        if (!shot) controls(camera)
        storm(state,clock.hours,motionSeconds,camera.position,anchor,night,!!shot)
        animate(motionSeconds,night,state)
        layers?.mark('weather')
        const outside=nav.mode==='walk' && !nav.doors.indoors
        grass(camera,outside,motionSeconds,state,quality)
        // Orthographic zoom changes the frustum, not its 800 m camera offset.
        const voices=animals(elapsedDraw,state,plan ? anchor : camera.position,outside,outside && nav.sprinting)
        fauna(state,clock.hours,motionSeconds,camera.position,lightingMode===2)
        colony(state,motionSeconds,camera.position)
        layers?.mark('fauna')
        water(state,motionSeconds,camera.position,voices)
        layers?.mark('water')
        if (!shot) {
          notes.observe(voices,state)
          sound(camera,state,night,clock.hours,voices)
        }
        photo.render(camera,quality.effects,!!shot)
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
          count = 0; since = now
        }
      } else since = now
    }
    requestAnimationFrame(frame)
  }
  frame(performance.now())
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
