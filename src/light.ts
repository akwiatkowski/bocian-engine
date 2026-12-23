import * as T from 'three/webgpu'
import type { Vec } from './batch'

// Art direction: pale northern daylight, amber low sun, ink-blue moonlit shadows.
const grades = [
  { sun:0xfff0d7, strength:2.05, elevation:0.92, sky:0x538ec1, air:0xe1ecdf, bounce:0xf0d4ac, fill:1.75, night:0 },
  { sun:0xffac60, strength:2.6, elevation:0.38, sky:0x677aaf, air:0xffcea0, bounce:0xd9a59b, fill:1.16, night:0.43 },
  { sun:0x91bcff, strength:0.5, elevation:0.68, sky:0x08112c, air:0x354968, bounce:0x535283, fill:0.66, night:1 }
]

export function lighting(scene: T.Scene, lamps: Vec[]) {
  const sky = new T.SphereGeometry(1300,48,36)
  const tint = new T.BufferAttribute(new Float32Array(sky.attributes.position.count*3),3)
  sky.setAttribute('color',tint)
  const dome = new T.Mesh(sky,new T.MeshBasicMaterial({side:T.BackSide,vertexColors:true,fog:false,depthWrite:false}))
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
  let previous = -1, reach = -1
  const oldEye = new T.Vector3(Infinity,0,Infinity)
  const low = new T.Color(), high = new T.Color(), band = new T.Color()
  return (eye: T.Vector3, center: T.Vector3, distance: number, time: number) => {
    const grade = grades[time]
    dome.position.copy(eye)
    if (time !== previous) {
      ambient.color.set(time === 2 ? 0x9ab8e9 : 0xe4efff)
      ambient.groundColor.set(grade.bounce)
      ambient.intensity = grade.fill
      sun.color.set(grade.sun)
      sun.intensity = grade.strength
      fog.color.set(grade.air)
      high.set(grade.sky); low.set(grade.air)
      for (let i=0; i<tint.count; i++) {
        const t = Math.sqrt(Math.max(0,sky.attributes.position.getY(i)/sky.parameters.radius))
        band.copy(low).lerp(high,t)
        tint.setXYZ(i,band.r,band.g,band.b)
      }
      tint.needsUpdate = true
    }
    const span = Math.min(290,Math.max(52,Math.ceil(distance/20)*20))
    const refresh = warmup > 0 || time !== previous || span !== reach || center.distanceToSquared(anchor) >= 1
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
      sun.position.set(x+325,center.y+grade.elevation*365,z-90)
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
