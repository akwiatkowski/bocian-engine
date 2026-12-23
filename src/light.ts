import * as T from 'three/webgpu'
import { mix, mx_noise_float, positionLocal, time as elapsed, uniform, varying } from 'three/tsl'
import type { Vec } from './batch'
import type { WorldState } from './simulation/contracts'
import { DAY, daylight, dayOfYear } from './simulation/models'

// The three manual lighting buttons are also the colour keys for clock playback.
const grades = [
  { sun:0xfff0d7, strength:2.05, elevation:0.92, sky:0x538ec1, air:0xe1ecdf, bounce:0xf0d4ac, fill:1.75, cloud:0xfffdf6 },
  { sun:0xffac60, strength:2.6, elevation:0.38, sky:0x677aaf, air:0xffcea0, bounce:0xd9a59b, fill:1.16, cloud:0xffdabf },
  { sun:0x91bcff, strength:0.5, elevation:0.68, sky:0x08112c, air:0x354968, bounce:0x535283, fill:0.66, cloud:0x303d5c }
]
export const AUTO_LIGHT = grades.length
const latitude = T.MathUtils.degToRad(52) // representative Polish lowland latitude, matching the stylised annual model
const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude)
const twilight = 1 // simulated hour on each side of the horizon, matching the original dusk window

export interface Sunlight {
  direction:T.Vector3
  dusk:number // orange light at either horizon
  dark:number // fully blue night sky
  night:number // fraction of artificial light, including dusk
}

// NOAA Solar Calculation Details: invert the sunrise hour angle at the geometric
// horizon to match the engine's day length, then resolve into east/up/south.
// Local noon is 12:00; this is not civil time or a location-specific ephemeris.
function solarPosition(direction:T.Vector3, hour:number, dayLength:number) {
  const angle = (hour-DAY/2)*2*Math.PI/DAY
  const declination = Math.atan(-Math.cos(dayLength*Math.PI/DAY)*cosLat/sinLat)
  const north = Math.sin(declination), meridian = Math.cos(declination)*Math.cos(angle)
  direction.set(-Math.cos(declination)*Math.sin(angle),sinLat*north+cosLat*meridian,sinLat*meridian-cosLat*north)
}

export function lighting(scene: T.Scene, lamps: Vec[]) {
  const low = uniform(new T.Color()), high = uniform(new T.Color()), clouds = uniform(new T.Color())
  const cover = uniform(0), wind = uniform(new T.Vector2())
  const disk = uniform(new T.Vector3()), glow = uniform(new T.Color())
  const skyLight:Sunlight = {direction:new T.Vector3(),dusk:0,dark:0,night:0}
  // Project the sky onto a drifting cloud deck. Sample the two noise octaves
  // at dome vertices, not at every screen pixel or reflection texel.
  const radius = 1300 // m, inside the perspective far plane and beyond the local terrain
  const altitude = positionLocal.y.max(0)
  const deck = positionLocal.xz.div(altitude.add(220)).mul(2).sub(wind.mul(elapsed).mul(0.008))
  const noise = varying(mx_noise_float(deck).add(mx_noise_float(deck.mul(2.7)).mul(0.42)))
  const gradient = varying(altitude.div(radius).sqrt())
  const sky = mix(low,high,gradient)
  const cloud = noise.add(cover.mul(2).sub(1)).smoothstep(-0.2,0.2).mul(gradient.smoothstep(0,0.52))
  // Slightly oversized solar disc and a soft aureole for the miniature landscape.
  const alignment = positionLocal.normalize().dot(disk)
  const halo = alignment.smoothstep(0.94,1).pow(4).mul(0.32).add(alignment.smoothstep(0.9998,0.9999).mul(3))
  const material = new T.MeshBasicNodeMaterial({side:T.BackSide,fog:false,depthWrite:false})
  material.colorNode = mix(sky.add(glow.mul(halo)),clouds.mul(noise.mul(0.26).add(0.96)),cloud)
  const dome = new T.Mesh(new T.SphereGeometry(radius,112,64),material)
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
  let previous = -1, revision = -1, reach = -1, previousHour = -1
  const tint = new T.Color(), weatherTint = new T.Color()
  return (eye:T.Vector3, center:T.Vector3, distance:number, mode:number, state:WorldState, hours:number) => {
    dome.position.copy(eye)
    const {direction} = skyLight
    if (mode!==previous || revision!==state.revision || mode===AUTO_LIGHT && previousHour!==hours) {
      previous = mode
      previousHour = hours
      revision = state.revision
      const {cloud,windX,windZ} = state.weather
      const dayLength = daylight(dayOfYear(hours))
      const winter = 1-T.MathUtils.smoothstep(dayLength,8,16)
      const snow = T.MathUtils.smoothstep(state.memory.snow,0,0.13)
      if (mode===AUTO_LIGHT) {
        const hour = hours%DAY
        const pastHorizon = Math.abs(hour-DAY/2)-dayLength/2
        skyLight.dusk = 1-T.MathUtils.smoothstep(Math.abs(pastHorizon),0,twilight)
        skyLight.dark = T.MathUtils.smoothstep(pastHorizon,0,twilight)
        solarPosition(disk.value,hour,dayLength)
        direction.copy(disk.value)
        // Below the horizon the blue night key takes over. Keep a small grazing
        // angle so long shadows do not flip across the ground at sunset.
        direction.y = Math.hypot(direction.y,0.075)
        direction.normalize()
      } else {
        skyLight.dusk = mode===1 ? 1 : 0
        skyLight.dark = mode===2 ? 1 : 0
        direction.set(325,365*grades[mode].elevation*(1-0.45*winter),-90).normalize()
        disk.value.copy(direction)
      }
      const {dusk,dark} = skyLight
      skyLight.night = dark+0.43*dusk // existing lamp brightness at dusk
      const a = grades[dark>0 ? 2 : 0], b = grades[1]
      cover.value = cloud
      wind.value.set(windX,windZ)
      ambient.color.setHex(0xe4efff).lerp(tint.setHex(0x9ab8e9),dark)
      weatherTint.setHex(0xdce9ff).lerp(tint.setHex(0x8192bc),dark)
      ambient.groundColor.setHex(a.bounce).lerp(tint.setHex(b.bounce),dusk).lerp(weatherTint,snow*0.8)
      ambient.intensity = T.MathUtils.lerp(a.fill,b.fill,dusk)*(1-0.15*cloud+0.08*snow)
      sun.color.setHex(a.sun).lerp(tint.setHex(b.sun),dusk)
      sun.color.lerp(weatherTint.setHex(0xffdbac).lerp(tint.setHex(0xb9cafa),dark),winter*0.4)
      sun.intensity = T.MathUtils.lerp(a.strength,b.strength,dusk)*(1-0.88*cloud*cloud)*(1-0.24*winter)
      glow.value.copy(sun.color).multiplyScalar((1-dark)*(1-cloud*cloud))
      high.value.setHex(a.sky).lerp(tint.setHex(b.sky),dusk)
      high.value.lerp(weatherTint.setHex(0x99b2ce).lerp(tint.setHex(0x192344),dark),winter*0.33)
      low.value.setHex(a.air).lerp(tint.setHex(b.air),dusk)
      low.value.lerp(weatherTint.setHex(0xb7c3d0).lerp(tint.setHex(0x253148),dark),cloud)
      clouds.value.setHex(a.cloud).lerp(tint.setHex(b.cloud),dusk)
      clouds.value.lerp(weatherTint.setHex(0x8394a6).lerp(tint.setHex(0x182338),dark),cloud*cloud)
      fog.color.copy(low.value)
      for (const point of points) point.intensity = skyLight.night*66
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
    if (skyLight.night && points.length && eye.distanceToSquared(oldEye)>4) {
      oldEye.copy(eye)
      const nearest = lamps.slice().sort((a,b) => (a[0]-eye.x)**2+(a[2]-eye.z)**2 - (b[0]-eye.x)**2-(b[2]-eye.z)**2)
      points.forEach((point,i) => point.position.fromArray(nearest[i]))
    }
    return skyLight
  }
}
