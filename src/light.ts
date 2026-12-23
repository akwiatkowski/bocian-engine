import * as T from 'three/webgpu'
import { mix, mx_noise_float, positionLocal, texture, time as elapsed, uniform, varying, vec3 } from 'three/tsl'
import type { Vec } from './batch'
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
  dusk:number // orange light at either horizon
  dark:number // fully blue night sky
  night:number // fraction of artificial light, including dusk
}

// Rotate the same star field around the celestial pole, not the zenith.
function equatorialFrame(frame:T.Matrix3, latitude:number, sidereal:number) {
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude)
  const sinTime = Math.sin(sidereal), cosTime = Math.cos(sidereal)
  frame.set(-sinTime,cosTime*cosLat,cosTime*sinLat,
             cosTime,sinTime*cosLat,sinTime*sinLat,
             0,sinLat,-cosLat)
}

export function lighting(scene: T.Scene, lamps: Vec[]) {
  const low = uniform(new T.Color()), high = uniform(new T.Color()), clouds = uniform(new T.Color())
  const wind = uniform(new T.Vector2())
  const cloudMap = new T.DataTexture()
  cloudMap.format = T.RedFormat
  cloudMap.magFilter = cloudMap.minFilter = T.LinearFilter
  const uvScale = uniform(new T.Vector2()), origin = uniform(new T.Vector2())
  let cloudMinute = -1
  const disk = uniform(new T.Vector3()), glow = uniform(new T.Color())
  const moon = uniform(new T.Vector3()), starFrame = uniform(new T.Matrix3()), stars = uniform(0)
  const skyLight:Sunlight = {direction:new T.Vector3(),dusk:0,dark:0,night:0}
  // Project the sky onto a drifting cloud deck. Sample the two noise octaves
  // at dome vertices, not at every screen pixel or reflection texel.
  const radius = 1300 // m, inside the perspective far plane and beyond the local terrain
  const altitude = positionLocal.y.max(0)
  const deck = positionLocal.xz.div(altitude.add(220)).mul(2).sub(wind.mul(elapsed).mul(0.008))
  const noise = varying(mx_noise_float(deck).add(mx_noise_float(deck.mul(2.7)).mul(0.42)))
  const gradient = varying(altitude.div(radius).sqrt())
  const sky = mix(low,high,gradient)
  // Project the sky ray onto the rain deck, not the observer's own cell.
  // Limit the footprint near the horizon to the surrounding kilometre.
  const projected = positionLocal.xz.mul(125).div(altitude.max(radius*0.125))
  const cover = texture(cloudMap,projected.add(origin).mul(uvScale).add(0.5)).r
  const cloud = noise.add(cover.mul(2).sub(1)).smoothstep(-0.2,0.2).mul(gradient.smoothstep(0,0.52))
  // Slightly oversized solar disc and a soft aureole for the miniature landscape.
  const ray = positionLocal.normalize()
  const alignment = ray.dot(disk)
  const halo = alignment.smoothstep(0.94,1).pow(4).mul(0.32).add(alignment.smoothstep(0.9998,0.9999).mul(3))
  // Shade the visible hemisphere from the actual sun vector. The bright limb
  // then points toward the sun even as the crescent tilts near the horizon.
  const offset = ray.sub(moon).div(0.018)
  const radiusSquared = offset.dot(offset)
  const lunarDisc = radiusSquared.smoothstep(0.86,1.08).oneMinus()
  const normal = offset.sub(moon.mul(radiusSquared.oneMinus().max(0).sqrt()))
  const incidence = normal.dot(disk)
  const moonlight = incidence.smoothstep(-0.06,0.06).mul(incidence.max(0).mul(0.5).add(0.6))
  const lunar = vec3(1.3,1.47,1.75).mul(lunarDisc).mul(moonlight)
  // Sparse points in equatorial coordinates, beneath the same clouds as the discs.
  const tile = varying(starFrame.mul(positionLocal)).normalize().mul(110)
  const magnitude = tile.floor().dot(vec3(127.1,311.7,74.7)).sin().mul(43758.545).fract()
  const point = tile.fract().sub(0.5).length().smoothstep(0.02,0.14).oneMinus()
  const starlight = point.mul(magnitude.smoothstep(0.91,1)).mul(stars).mul(gradient).mul(lunarDisc.oneMinus())
  const celestial = glow.mul(halo).add(lunar).add(starlight).mul(ray.y.smoothstep(-0.002,0.002))
  const material = new T.MeshBasicNodeMaterial({side:T.BackSide,fog:false,depthWrite:false})
  material.colorNode = mix(sky.add(celestial),clouds.mul(noise.mul(0.26).add(0.96)),cloud)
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
  const nearest = new Float64Array(points.length)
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
      if (!cloudMap.image.data) {
        cloudMap.image = {data:new Uint8Array(env.cloud.length),width:env.cols,height:env.rows}
        uvScale.value.set(1/(env.cols*env.spacing),1/(env.rows*env.spacing))
      }
      for (let k=0;k<env.cloud.length;k++) cloudMap.image.data[k]=255*env.cloud[k]
      cloudMap.needsUpdate = true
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
      if (mode===AUTO_LIGHT) {
        const ephemeris = astronomy(hours,state.location)
        disk.value.copy(ephemeris.sun)
        moon.value.copy(ephemeris.moon)
        equatorialFrame(starFrame.value,T.MathUtils.degToRad(state.location.latitude),ephemeris.sidereal)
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
        starFrame.value.identity()
        stars.value = skyLight.dark*1.6
        strength = grades[mode].strength
      }
      const {dusk,dark} = skyLight
      skyLight.night = dark+0.43*dusk // existing lamp brightness at dusk
      const a = grades[dark>0 ? 2 : 0], b = grades[1]
      wind.value.set(env.windX[site],env.windZ[site])
      ambient.color.setHex(0xe4efff).lerp(tint.setHex(0x9ab8e9),dark)
      weatherTint.setHex(0xdce9ff).lerp(tint.setHex(0x8192bc),dark)
      ambient.groundColor.setHex(a.bounce).lerp(tint.setHex(b.bounce),dusk).lerp(weatherTint,snow*0.8)
      ambient.intensity = T.MathUtils.lerp(a.fill,b.fill,dusk)*(1-0.15*cloud+0.08*snow)
      sun.color.setHex(a.sun).lerp(tint.setHex(b.sun),dusk)
      sun.color.lerp(weatherTint.setHex(0xffdbac).lerp(tint.setHex(0xb9cafa),dark),winter*0.4)
      sun.intensity = strength*(1-0.88*cloud*cloud)*(1-0.24*winter)
      glow.value.copy(sun.color).multiplyScalar((1-dark)*(1-cloud*cloud))
      high.value.setHex(a.sky).lerp(tint.setHex(b.sky),dusk)
      high.value.lerp(weatherTint.setHex(0x99b2ce).lerp(tint.setHex(0x192344),dark),winter*0.33)
      low.value.setHex(a.air).lerp(tint.setHex(b.air),dusk)
      low.value.lerp(weatherTint.setHex(0xb7c3d0).lerp(tint.setHex(0x253148),dark),cloud)
      clouds.value.setHex(a.cloud).lerp(tint.setHex(b.cloud),dusk)
      clouds.value.lerp(weatherTint.setHex(0x8394a6).lerp(tint.setHex(0x182338),dark),cloud*cloud)
      fog.color.copy(low.value)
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
    if (skyLight.night && points.length && eye.distanceToSquared(oldEye)>4) {
      oldEye.copy(eye)
      nearest.fill(Infinity)
      active = 0
      for (const lamp of lamps) {
        const [x,,z] = lamp
        const d = (x-eye.x)**2+(z-eye.z)**2
        let i = points.length-1
        if (d>=nearest[i] || powerOut(state,x,z)) continue
        while (i>0 && d<nearest[i-1]) {
          nearest[i] = nearest[i-1]
          points[i].position.copy(points[i-1].position)
          i--
        }
        nearest[i] = d
        points[i].position.fromArray(lamp)
        if (active<points.length) active++
      }
    }
    for (let i=0;i<points.length;i++) points[i].intensity = i<active ? skyLight.night*66 : 0
    return skyLight
  }
}
