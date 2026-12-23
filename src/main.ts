import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { District } from './generate'
import { Navigation, type Mode } from './navigation'
import { scenery } from './scenery'
import { lighting } from './light'
import { atmosphere, lens } from './air'
import { options } from './options'
import { panorama } from './panorama'
import { life } from './life'
import { railTraffic } from './trains'
import { graphics } from './quality'
import { SEASON_DAY, Simulation } from './simulation/engine'
import { DAY, SCENARIO_HOURS } from './simulation/models'
import type { Scenario } from './simulation/contracts'

const canvas = document.querySelector('canvas')!
const main = document.querySelector('main')!
const loading = document.querySelector<HTMLElement>('#loading')!
const help = document.querySelector('dialog')!
const stats = document.querySelector<HTMLOutputElement>('#stats')!
const renderer = new T.WebGPURenderer({canvas,antialias:true,powerPreference:'high-performance'})
renderer.shadowMap.enabled = true
renderer.shadowMap.type = T.PCFShadowMap
const places = document.querySelector<HTMLElement>('#places')!
const modes = document.querySelectorAll<HTMLButtonElement>('#modes button')
const lights = document.querySelectorAll<HTMLButtonElement>('#light button')
const weather = document.querySelector<HTMLButtonElement>('#wet')!
const query = new URLSearchParams(location.search)
const settings = options(query)
const AUTO_LIGHT = 3 // fourth button follows simulation hours
let lightingMode = query.has('light') ? Number(query.get('light')) : AUTO_LIGHT

function simulation(district:District) {
  const saved = sessionStorage.getItem('bocian-timeline')
  sessionStorage.removeItem('bocian-timeline')
  const hours = Number(query.get('hours') ?? NaN)
  const start = Number.isFinite(hours) ? hours : SEASON_DAY[settings.season]*DAY+DAY/2
  const engine = new Simulation({...district.ground,zones:district.zones},start,undefined,{},saved ? JSON.parse(saved) : [])
  const scenario = query.get('weather') ?? (settings.wet ? 'rain' : 'natural')
  if (!saved && Object.hasOwn(SCENARIO_HOURS,scenario)) engine.setScenario(scenario as Scenario)
  const fog = Number(query.get('fog') ?? NaN)
  if (Number.isFinite(fog)) engine.setFog(fog)
  return engine
}

let nav: Navigation
let time = 0
let dirty = true
const {quality,dialog:graphicsDialog} = graphics(()=>{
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

function load(source: string) {
  const {promise,resolve,reject} = Promise.withResolvers<District>()
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})
  worker.onmessage = ({data}) => {
    worker.terminate()
    if (data.error) reject(new Error(data.error))
    else resolve(data)
  }
  worker.onerror = event => { worker.terminate(); reject(new Error(event.message)) }
  worker.postMessage({url:source, search:location.search})
  return promise
}

function show(district: District) {
  const scene = new T.Scene()
  const engine = simulation(district)
  const {environment,detail} = scenery(scene,district,engine.state)
  environment(engine.state)
  let revision = engine.state.revision
  const light = lighting(scene,district.lights)
  const air = atmosphere(scene,district)
  const lenses = new Map<T.Camera,T.PostProcessing>()
  weather.onclick = () => engine.setScenario(engine.state.scenario==='rain' ? 'natural' : 'rain')
  const drive = railTraffic(scene,district)
  nav = new Navigation(canvas,district)
  const animate = life(scene,nav,district)
  const pose = sessionStorage.getItem('bocian-pose')
  if (pose) {
    sessionStorage.removeItem('bocian-pose')
    nav.restore(JSON.parse(pose))
  }
  const controls = panorama(nav,district,engine,settings.style,()=>lightingMode)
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
    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || help.open || graphicsDialog.open || e.target instanceof HTMLSelectElement) return
    switch (e.code) {
      case 'KeyG':
        if (document.pointerLockElement) document.exitPointerLock()
        graphicsDialog.showModal()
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
  let lastFrame = 0, night = 0
  function frame(now: number) {
    const elapsed = (now-previous)/1000
    const state = engine.update(document.hidden || help.open || graphicsDialog.open ? 0 : elapsed)
    if (revision !== state.revision) {
      revision = state.revision
      environment(state)
      dirty = true
    }
    drive(now/1000,state)
    const camera = nav.update(help.open || graphicsDialog.open ? 0 : Math.min(elapsed,0.06))
    previous = now
    const range = nav.mode === 'walk' ? 0 : nav.distance
    const anchor = nav.target
    const changed = dirty || !camera.position.equals(oldPosition) || !camera.quaternion.equals(oldRotation) || range !== oldRange
    // Smoke and ripples need only 15 Hz while idle. Input always redraws immediately.
    if (changed || !stats.hidden || now-lastFrame>=1000/15) {
      lastFrame=now
      if (changed) {
        const fromSunset = Math.abs(state.hours%DAY-DAY/2)-state.daylight/2
        // Blend the clock with the viewer's three existing art-directed grades:
        // dawn and dusk occupy the hour either side of sunrise and sunset.
        time = lightingMode===AUTO_LIGHT ? (fromSunset < -1 ? 0 : fromSunset > 1 ? 2 : 1) : lightingMode
        weather.setAttribute('aria-pressed',String(state.scenario==='rain'))
        night = light(camera.position,anchor,range,time,state)
        const plan = nav.mode === 'plan'
        const fog = scene.fog as T.FogExp2
        fog.density = plan ? 0.00032 : (time===2 ? 0.0045 : 0.0028)*Math.min(1,150/Math.max(1,range))
        // At full fog the footprint of a nearby street remains legible from above.
        fog.density += state.weather.fog*(plan ? 0.0011 : 0.016*Math.min(1,90/Math.max(1,range)))
        air(camera.position,anchor,time,state)
        detail(camera,plan ? anchor : camera.position,plan ? range*0.55 : camera.position.y-anchor.y,night,state,quality)
        oldPosition.copy(camera.position)
        oldRotation.copy(camera.quaternion)
        oldRange = range
        dirty = false
      }
      controls(camera)
      animate(now/1000,night,state)
      if (quality.effects) {
        let post = lenses.get(camera)
        if (!post) {
          post = lens(renderer,scene,camera)
          lenses.set(camera,post)
        }
        post.render()
      } else renderer.render(scene,camera)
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
  let url = new URL(query.get('scene') || './mialy.json.gz',location.href).href
  if (query.has('local')) {
    const scene = await (await caches.open('bocian-scenes')).match('./local-scene')
    if (!scene) throw new Error('Local map is no longer available. Open the default map to import it again.')
    url = URL.createObjectURL(await scene.blob())
  }
  const [district] = await Promise.all([load(url),renderer.init(),RAPIER.init()])
  if (url.startsWith('blob:')) URL.revokeObjectURL(url)
  show(district)
}
start().catch(error => {
  console.error(error)
  loading.querySelector('span')!.textContent = `Unable to open landscape: ${error.message}`
  const link = document.createElement('a')
  link.href = './'
  link.textContent = 'Open default map'
  loading.appendChild(link)
})
