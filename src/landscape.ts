import * as T from 'three/webgpu'
import { atmosphere } from './air'
import { beavers } from './beavers'
import { foreground } from './foreground'
import type { Frame } from './frame'
import type { District } from './generate'
import type { LayerTimings } from './layerTimings'
import { life } from './life'
import { motionTime } from './motionTime'
import { lighting, type Sunlight } from './light'
import { Navigation } from './navigation'
import { nightVision } from './night'
import type { Quality } from './quality'
import { scenery } from './scenery'
import type { WorldState } from './simulation/contracts'
import { smallFauna } from './smallFauna'
import { stormEffects } from './storm'
import { railTraffic } from './trains'
import { waterMotion } from './waterMotion'
import { wildlife } from './wildlife'

// Own the district's render layers, not its clock, DOM controls or lab. Terrain
// publication must precede navigation: a seek can melt the ice under the walker.
export function landscape(canvas:HTMLCanvasElement,district:District,initial:WorldState,quality:Quality) {
  const scene=new T.Scene()
  const animation=motionTime(scene)
  const {environment,detail,illumination,refresh}=scenery(scene,district,initial)
  const costs=environment(initial)
  let displayed=initial
  const storm=stormEffects(scene,district)
  const light=lighting(scene,district.lights)
  const air=atmosphere(scene,district)
  const colony=beavers(scene,district)
  const dam=initial.environment.beaverDams?.[0]
  if (dam) {
    const {x,z,dx,dz,width}=dam
    const bank=width/2+5 // metres beyond the water's edge
    district.views.push({name:'Beaver bend',target:[x,z],feet:[x+dz*bank,z-dx*bank],
      yaw:Math.atan2(dz,-dx)+0.4,distance:22})
  }
  const drive=railTraffic(scene,district)
  const nav=new Navigation(canvas,district,scene)
  const vision=nightVision(scene)
  const animals=wildlife(scene,district)
  const fauna=smallFauna(scene,district)
  const grass=foreground(scene,district)
  const water=waterMotion(scene,district)
  const animate=life(scene,nav,district)
  let sky:Sunlight

  function publish(state:WorldState) {
    if (displayed===state) return
    displayed=state
    return environment(state)
  }

  function updateView(frame:Frame,camera:T.Camera,mode:number,torch:boolean,walking:boolean,layers?:LayerTimings) {
    const anchor=nav.target, plan=nav.mode==='plan', range=nav.mode==='walk' ? 0 : nav.distance
    if (frame.changed || frame.skyChanged) {
      sky=light(camera.position,anchor,range,mode,displayed,frame.hours)
      illumination(sky.night,displayed,frame.hours,sky.moonlight)
      const fog=scene.fog as T.FogExp2
      fog.density=plan ? 0.00032 : (0.0028+0.0017*sky.dark)*Math.min(1,150/Math.max(1,range))
      fog.density+=displayed.weather.fog*(plan ? 0.0011 : 0.016*Math.min(1,90/Math.max(1,range)))
      air(camera.position,anchor,sky,displayed)
    }
    layers?.mark('lighting')
    if (frame.changed) detail(camera,plan ? anchor : camera.position,plan ? range*0.55 : camera.position.y-anchor.y,displayed,quality)
    const below=nav.underground.active
    const indoors=!frame.preview && nav.doors.indoors
    vision(camera,walking,torch,sky.dark,indoors ? 1 : sky.lamplight,frame.animationStep,below ? nav.underground.scene : scene)
    if (below) nav.underground.daylight=1-sky.night
    else nav.doors.illuminate(sky,displayed)
    layers?.mark('landscape')
    return sky.night
  }

  function updateSurface(frame:Frame,camera:T.Camera,mode:number,layers?:LayerTimings) {
    const {hours,seconds,preview,animationStep}=frame
    animation.value=seconds
    const anchor=nav.target
    storm(displayed,hours,seconds,camera.position,anchor,sky.night,preview)
    animate(seconds,sky.night,displayed)
    layers?.mark('weather')
    const outside=nav.mode==='walk' && (preview || !nav.doors.indoors)
    grass(camera,outside,seconds,displayed,quality)
    // In Iso the camera is 800 m away; use the subject for the wildlife range.
    const voices=animals(animationStep,displayed,nav.mode==='plan' ? anchor : camera.position,outside,outside && nav.sprinting)
    fauna(displayed,hours,seconds,camera.position,mode===2)
    colony(displayed,seconds,camera.position)
    layers?.mark('fauna')
    water(displayed,seconds,camera.position,voices)
    layers?.mark('water')
    return voices
  }

  return {scene,nav,costs,publish,drive,refresh,updateView,updateSurface}
}
