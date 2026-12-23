import * as T from 'three/webgpu'
import { equatorialFrame, skyDome, sunlightThroughAir } from './sky'
import type { Vec } from './batch'
import { SpatialIndex } from './spatial'
import { powerOut } from './infrastructure'
import { astronomy } from './simulation/astronomy'
import { cell, type WorldState } from './simulation/contracts'

// The three manual lighting buttons are also the colour keys for clock playback.
const grades = [
  { sun:0xfff0d7, strength:2.05, elevation:0.92, sky:0x538ec1, air:0xe1ecdf, bounce:0xf0d4ac, fill:1.75, cloud:0xfffdf6 },
  { sun:0xffac60, strength:2.6, elevation:0.38, sky:0x677aaf, air:0xffcea0, bounce:0xd9a59b, fill:1.16, cloud:0xffdabf },
  { sun:0x91bcff, strength:0.5, elevation:0.68, sky:0x08112c, air:0x354968, bounce:0x535283, fill:0.66, cloud:0x303d5c }
]
export const AUTO_LIGHT = grades.length
const dawn = Math.sin(T.MathUtils.degToRad(8))
const civil = Math.sin(T.MathUtils.degToRad(6))
const astronomical = Math.sin(T.MathUtils.degToRad(18))

export interface Sunlight {
  direction:T.Vector3
  moonlight:T.Vector4 // unit direction, visible lunar strength
  lamplight:number
  dusk:number // orange light at either horizon
  dark:number // fully blue night sky
  night:number // fraction of artificial light, including dusk
}

export function lighting(scene: T.Scene, lamps: Vec[]) {
  const {dome,low,high,clouds,origin,drift,disk,moon,glow,sunlight,starFrame,stars,updateWeather,town} = skyDome()
  const centre=new T.Vector2()
  for (const [x,,z] of lamps) { centre.x+=x; centre.y+=z }
  if (lamps.length) centre.divideScalar(lamps.length)
  let cloudMinute = -1
  const skyLight:Sunlight = {direction:new T.Vector3(),moonlight:new T.Vector4(0,0,0,0),lamplight:0,dusk:0,dark:0,night:0}
  const fog = new T.FogExp2(0xe1ecdf,0.0028)
  scene.fog = fog
  const sun = new T.DirectionalLight()
  const ambient = new T.HemisphereLight()
  sun.castShadow = true
  sun.shadow.autoUpdate = false
  let warmup = 2 // initial pipeline compilation, then first populated depth pass
  const anchor = new T.Vector3(), shadowDirection = new T.Vector3()
  sun.shadow.mapSize.set(2048,2048)
  sun.shadow.bias = -0.00025 // fraction of the shadow camera depth, prevents acne on roof slopes
  sun.shadow.normalBias = 0.075 // metres, below the depth of a door casing
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 900
  scene.add(sun,sun.target,ambient,dome)
  const points = Array.from({length:Math.min(4,lamps.length)},()=>new T.PointLight(0xffbb69,0,16))
  for (const point of points) scene.add(point)
  const oldEye = new T.Vector3(Infinity,0,Infinity)
  const nearest = new Float64Array(points.length)
  const fixtures=new SpatialIndex<Vec>(64)
  for (const lamp of lamps) fixtures.add(lamp[0],lamp[2],lamp)
  let active = 0
  let previous = -1, revision = -1, reach = -1, previousHour = -1, previousCell = -1
  const tint = new T.Color(), weatherTint = new T.Color()
  return (eye:T.Vector3, center:T.Vector3, distance:number, mode:number, state:WorldState, hours:number) => {
    dome.position.copy(eye)
    const {direction} = skyLight
    const env = state.environment
    const site = cell(env,center.x,center.z)
    origin.value.set(center.x,center.z)
    const minute = Math.floor(hours*60)
    const weatherChanged = revision!==state.revision || minute!==cloudMinute
    if (weatherChanged) {
      cloudMinute = minute
      updateWeather(env)
    }
    if (mode!==previous || revision!==state.revision || site!==previousCell || previousHour!==hours) {
      previous = mode
      previousHour = hours
      previousCell = site
      revision = state.revision
      const cloud = env.cloud[site]
      const winter = 1-T.MathUtils.smoothstep(state.daylight,8,16)
      const snow = T.MathUtils.smoothstep(state.memory.snow,0,0.13)
      let strength:number
      const ephemeris = mode===AUTO_LIGHT || mode===2 ? astronomy(hours,state.location) : null
      if (ephemeris) equatorialFrame(starFrame.value,T.MathUtils.degToRad(state.location.latitude),ephemeris.sidereal)
      if (mode===AUTO_LIGHT && ephemeris) {
        disk.value.copy(ephemeris.sun)
        moon.value.copy(ephemeris.moon)
        const height = disk.value.y
        // Civil twilight loses most of the light. The remaining blue hour can
        // last all night in summer when the sun never reaches -18 degrees.
        skyLight.dark = 0.75*T.MathUtils.smoothstep(-height,0,civil)+0.25*T.MathUtils.smoothstep(-height,civil,astronomical)
        skyLight.dusk = 1-skyLight.dark-T.MathUtils.smoothstep(height,0,dawn)
        stars.value = T.MathUtils.smoothstep(-height,0.06,0.22)*1.6
        // Use one shadow map. Hand off at grazing incidence while direct
        // sunlight fades out, before the moon starts casting shadows.
        const handoff = T.MathUtils.smoothstep(-height,0.02,civil)
        direction.copy(disk.value)
        direction.y = Math.hypot(height,0.025)
        direction.lerp(moon.value,handoff)
        direction.y = Math.max(direction.y,0.025)
        direction.normalize()
        const sunlight = T.MathUtils.lerp(grades[0].strength,grades[1].strength,skyLight.dusk)
        const moonlight = grades[2].strength*ephemeris.moonIllumination*T.MathUtils.smoothstep(moon.value.y,0,0.1)
        strength = sunlight*T.MathUtils.smoothstep(height,-0.05,0)+moonlight*T.MathUtils.smoothstep(-height,civil,0.18)
      } else {
        skyLight.dusk = mode===1 ? 1 : 0
        skyLight.dark = mode===2 ? 1 : 0
        direction.set(325,365*grades[mode].elevation*(1-0.45*winter),-90).normalize()
        disk.value.copy(direction)
        moon.value.set(0,0,0)
        if (mode===2) {
          moon.value.copy(direction)
          disk.value.negate()
        }
        stars.value = skyLight.dark*1.6
        strength = grades[mode].strength
      }
      const {dusk,dark} = skyLight
      skyLight.night = dark+0.43*dusk // existing lamp brightness at dusk
      const a = grades[dark>0 ? 2 : 0], b = grades[1]
      // Match the simulated front's 1100 m / 5 h advance. A bounded wind
      // displacement keeps a seek deterministic even many years into a run.
      const gust = 4*Math.sin(hours*1.7)
      drift.value.set((hours*220)%1050+gust*env.windX[site],gust*env.windZ[site])
      ambient.color.setHex(0xe4efff).lerp(tint.setHex(0x9ab8e9),dark)
      weatherTint.setHex(0xdce9ff).lerp(tint.setHex(0x8192bc),dark)
      ambient.groundColor.setHex(a.bounce).lerp(tint.setHex(b.bounce),dusk).lerp(weatherTint,snow*0.8)
      ambient.intensity = T.MathUtils.lerp(a.fill,b.fill,dusk)*(1-0.15*cloud+0.08*snow)
      sun.color.setHex(a.sun).lerp(tint.setHex(b.sun),dusk)
      sun.color.lerp(weatherTint.setHex(0xffdbac).lerp(tint.setHex(0xb9cafa),dark),winter*0.4)
      sun.intensity = strength*(1-0.88*cloud*cloud)*(1-0.24*winter)
      glow.value.copy(sun.color).multiplyScalar((1-dark)*(1-cloud*cloud))
      sunlightThroughAir(sunlight.value,disk.value.y).multiplyScalar((1-dark)*(1-cloud*cloud))
      high.value.setHex(a.sky).lerp(tint.setHex(b.sky),dusk)
      high.value.lerp(weatherTint.setHex(0x99b2ce).lerp(tint.setHex(0x192344),dark),winter*0.33)
      low.value.setHex(a.air).lerp(tint.setHex(b.air),dusk)
      low.value.lerp(weatherTint.setHex(0xb7c3d0).lerp(tint.setHex(0x253148),dark),cloud)
      clouds.value.setHex(a.cloud).lerp(tint.setHex(b.cloud),dusk)
      clouds.value.lerp(weatherTint.setHex(0x8394a6).lerp(tint.setHex(0x182338),dark),cloud*cloud)
      fog.color.copy(low.value)
      skyLight.moonlight.set(moon.value.x,moon.value.y,moon.value.z,
        dark*(mode===2 ? 1 : ephemeris?.moonIllumination ?? 0)*T.MathUtils.smoothstep(moon.value.y,0,0.12)*(1-cloud*cloud))
    }
    const span = Math.min(290,Math.max(52,Math.ceil(distance/20)*20))
    // Reuse cached shadows until the sun moves about a tenth of a degree or the viewer moves a metre.
    const refresh = warmup>0 || direction.distanceToSquared(shadowDirection)>0.002**2 || span!==reach || center.distanceToSquared(anchor)>=1
    if (reach!==span) {
      reach = span
      Object.assign(sun.shadow.camera,{left:-span,right:span,top:span,bottom:-span})
      sun.shadow.camera.updateProjectionMatrix()
    }
    if (refresh) {
      if (warmup>0) warmup--
      anchor.copy(center)
      shadowDirection.copy(direction)
      sun.target.position.set(Math.round(center.x),center.y,Math.round(center.z))
      sun.position.copy(sun.target.position).addScaledVector(direction,sun.shadow.camera.far/2)
      sun.shadow.needsUpdate = true
    }
    // Keep at most four live sources. Reassign them even at a stationary
    // camera when a circuit trips or comes back on under a moving front.
    if (weatherChanged) oldEye.x = Infinity
    if (skyLight.night && points.length && center.distanceToSquared(oldEye)>4) {
      oldEye.copy(center)
      nearest.fill(Infinity)
      active = 0
      // Search around the subject, not the orthographic camera 800 m away.
      // Keep at most four sources; distant streets retain their baked pools.
      fixtures.within(center.x,center.z,128,(lamp,d)=>{
        const [x,,z] = lamp
        let i = points.length-1
        if (d>=nearest[i] || powerOut(state,x,z)) return
        while (i>0 && d<nearest[i-1]) {
          nearest[i] = nearest[i-1]
          points[i].position.copy(points[i-1].position)
          i--
        }
        nearest[i] = d
        points[i].position.fromArray(lamp)
        if (active<points.length) active++
      })
    }
    for (let i=0;i<points.length;i++) points[i].intensity = i<active ? skyLight.night*66 : 0
    skyLight.lamplight=active ? skyLight.night*(1-T.MathUtils.smoothstep(nearest[0],4,100)) : 0
    const dx=centre.x-center.x, dz=centre.y-center.z, length=Math.max(1,Math.hypot(dx,dz))
    town.value.set(dx/length,dz/length,skyLight.dark*Math.min(1,lamps.length/32)
      *T.MathUtils.smoothstep(length,0,90)/(1+length/900))
    return skyLight
  }
}
