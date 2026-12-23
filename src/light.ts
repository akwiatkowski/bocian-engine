 import * as T from 'three/webgpu'
import { mix, mx_noise_float, positionLocal, time as elapsed, uniform, varying } from 'three/tsl'
import type { Vec } from './batch'
import type { WorldState } from './simulation/contracts'

// Art direction: pale northern daylight, amber low sun, ink-blue moonlit shadows.
const grades = [
  { sun:0xfff0d7, strength:2.05, elevation:0.92, sky:0x538ec1, air:0xe1ecdf, bounce:0xf0d4ac, fill:1.75, night:0 },
  { sun:0xffac60, strength:2.6, elevation:0.38, sky:0x677aaf, air:0xffcea0, bounce:0xd9a59b, fill:1.16, night:0.43 },
  { sun:0x91bcff, strength:0.5, elevation:0.68, sky:0x08112c, air:0x354968, bounce:0x535283, fill:0.66, night:1 }
]

// Same sun direction for shadows and the shafts through gaps in the canopy.
export function sunHeight(time:number, daylight:number) {
  return 365*grades[time].elevation*(0.55+0.45*T.MathUtils.smoothstep(daylight,8,16))
}

export function lighting(scene: T.Scene, lamps: Vec[]) {
  const low = uniform(new T.Color()), high = uniform(new T.Color()), clouds = uniform(new T.Color())
  const cover = uniform(0), wind = uniform(new T.Vector2())
  const radius = 1300
  // Project the sky onto a drifting cloud deck. Sample the two noise octaves
  // at dome vertices, not at every screen pixel or reflection texel.
  const altitude = positionLocal.y.max(0)
  const deck = positionLocal.xz.div(altitude.add(220)).mul(2).sub(wind.mul(elapsed).mul(0.008))
  const noise = varying(mx_noise_float(deck).add(mx_noise_float(deck.mul(2.7)).mul(0.42)))
  const gradient = varying(altitude.div(radius).sqrt())
  const sky = mix(low,high,gradient)
  const cloud = noise.add(cover.mul(2).sub(1)).smoothstep(-0.2,0.2).mul(gradient.smoothstep(0,0.52))
  const material = new T.MeshBasicNodeMaterial({side:T.BackSide,fog:false,depthWrite:false})
  material.colorNode = mix(sky,clouds.mul(noise.mul(0.26).add(0.96)),cloud)
  const dome = new T.Mesh(new T.SphereGeometry(radius,112,64),material)
  const fog = new T.FogExp2(0xe1ecdf,0.0028)
  scene.fog = fog
  const sun = new T.DirectionalLight()
  const ambient = new T.HemisphereLight()
  sun.castShadow = true
  sun.shadow.autoUpdate = false
  let warmup = 2 // initial pipeline compilation, then first populated depth pass
  const anchor = new T.Vector3()
  sun.shadow.mapSize.set(2048,2048)
  sun.shadow.bias = -0.00025 // fraction of the shadow camera depth, prevents acne on roof slopes
  sun.shadow.normalBias = 0.075 // metres, below the depth of a door casing
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 900
  scene.add(sun,sun.target,ambient,dome)
  // Only nearby lamps illuminate actual walls. Distant lamps retain their pool and glass.
  const points = Array.from({length:4},()=>new T.PointLight(0xffbb69,0,16))
  scene.add(...points)
  let previous = -1, revision = -1, reach = -1, elevation = 0
  const oldEye = new T.Vector3(Infinity,0,Infinity)
  const tint = new T.Color()
  return (eye: T.Vector3, center: T.Vector3, distance: number, time: number, state: WorldState) => {
    const grade = grades[time]
    dome.position.copy(eye)
    if (time !== previous || revision !== state.revision) {
      revision = state.revision
      const {cloud,windX,windZ} = state.weather
      const winter = 1-T.MathUtils.smoothstep(state.daylight,8,16)
      const snow = T.MathUtils.smoothstep(state.memory.snow,0,0.13)
      const night = time===2
      cover.value = cloud
      wind.value.set(windX,windZ)
      ambient.color.set(night ? 0x9ab8e9 : 0xe4efff)
      ambient.groundColor.set(grade.bounce).lerp(tint.set(night ? 0x8192bc : 0xdce9ff),snow*0.8)
      ambient.intensity = grade.fill*(1-0.15*cloud+0.08*snow)
      sun.color.set(grade.sun).lerp(tint.set(night ? 0xb9cafa : 0xffdbac),winter*0.4)
      sun.intensity = grade.strength*(1-0.88*cloud*cloud)*(1-0.24*winter)
      high.value.set(grade.sky).lerp(tint.set(night ? 0x192344 : 0x99b2ce),winter*0.33)
      low.value.set(grade.air).lerp(tint.set(night ? 0x253148 : 0xb7c3d0),cloud)
      clouds.value.set(night ? 0x303d5c : time===1 ? 0xffdabf : 0xfffdf6)
        .lerp(tint.set(night ? 0x182338 : 0x8394a6),cloud*cloud)
      fog.color.copy(low.value)
    }
    const span = Math.min(290,Math.max(52,Math.ceil(distance/20)*20))
    const height = sunHeight(time,state.daylight)
    const refresh = warmup > 0 || height !== elevation || span !== reach || center.distanceToSquared(anchor) >= 1
    if (reach !== span) {
      reach = span
      Object.assign(sun.shadow.camera,{left:-span,right:span,top:span,bottom:-span})
      sun.shadow.camera.updateProjectionMatrix()
    }
    // Stable anchor in world metres reduces shadow shimmer as the player walks.
    if (refresh) {
      if (warmup > 0) warmup--
      anchor.copy(center)
      const x = Math.round(center.x), z = Math.round(center.z)
      sun.target.position.set(x,center.y,z)
      // Side lighting keeps the relief of roof edges readable in the aerial view.
      elevation = height
      sun.position.set(x+325,center.y+height,z-90)
      sun.shadow.needsUpdate = true
    }
    if (previous !== time || (grade.night && eye.distanceToSquared(oldEye)>4)) {
      oldEye.copy(eye)
      const nearest = lamps.slice().sort((a,b) => (a[0]-eye.x)**2+(a[2]-eye.z)**2 - (b[0]-eye.x)**2-(b[2]-eye.z)**2)
      points.forEach((point,i) => {
        if (nearest[i]) point.position.fromArray(nearest[i])
        point.intensity = nearest[i] ? grade.night*66 : 0
      })
    }
    previous = time
    return grade.night
  }
}
