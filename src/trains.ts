import * as T from 'three/webgpu'
import type { District } from './generate'
import type { TrainRoute } from './land/rail'
import { cell, type WorldState } from './simulation/contracts'
import { bogie, carriage, stock, type Series } from './rollingStock'

// A regional shuttle, not a live timetable. The turnback at either map edge
// keeps the complete unit on the mapped line even when viewed from above.
const SPEED = 20 // m/s (72 km/h), model speed on the station approach
const ACCELERATION = 1 // m/s², EN76 starting acceleration (Kolejowy KOMIS, EN76)
const DWELL = 12 // s, compressed stop to keep the diorama moving

function leg(distance:number) {
  // Constant acceleration, cruise, braking (OpenStax University Physics I, 3.4).
  // Short legs start braking halfway, never reaching the speed limit.
  const speed = Math.min(SPEED,Math.sqrt(distance*ACCELERATION))
  const ramp = speed/ACCELERATION
  const duration = distance/speed+ramp
  function at(seconds:number) {
    if (seconds < ramp) return ACCELERATION*seconds*seconds/2
    if (seconds < duration-ramp) return speed*(seconds-ramp/2)
    return distance-ACCELERATION*Math.max(0,duration-seconds)**2/2
  }
  return {duration,at}
}

// Signed chainage: the sign selects the active cab, never the order of the cars.
function timetable(length:number, half:number, stop:number, reverse:boolean) {
  const end = length-half
  const calls = stop>half && stop<end
  const first = leg(calls ? stop-half : end-half)
  const second = calls ? leg(end-stop) : undefined
  const departure = first.duration+DWELL
  const duration = second ? departure+second.duration : first.duration
  const turn = duration+DWELL
  // Start close to the platform; the two services approach from opposite ends.
  const arrival = second ? first.duration : duration/2
  const phase = reverse ? turn+duration-arrival-Math.min(8, duration-arrival) : Math.max(0,arrival-12)
  return (seconds:number) => {
    const t = (seconds+phase)%(2*turn)
    const time = t<turn ? t : Math.max(0,duration-(t-turn))
    const distance = second && time>departure ? stop+second.at(time-departure) : half+first.at(time)
    return t<turn ? distance : -distance
  }
}

export function railTraffic(scene:T.Scene, district:District) {
  const services: ((seconds:number,state?:WorldState)=>void)[] = []
  for (const route of district.routes) {
    const series = services.length ? 'EN57' : 'EN76'
    const train = service(scene,district,route,series)
    if (train) services.push(train)
  }
  return (seconds:number,state?:WorldState) => {
    for (const drive of services) drive(seconds,state)
  }
}

function service(scene:T.Scene, district:District, route:TrainRoute, series:Series) {
  const points: T.Vector3[] = []
  for (let i=0; i<route.points.length; i+=3) points.push(new T.Vector3().fromArray(route.points,i))
  const curve = new T.CatmullRomCurve3(points,false,'centripetal')
  curve.arcLengthDivisions = points.length*2 // sub-metre distance lookup on the baked centreline
  const length = curve.getLength()
  const unit = stock[series]
  if (length <= unit.length) return
  const elf = series==='EN76'
  const schedule = timetable(length,unit.length/2,route.stop,!elf)
  const train = new T.Group()
  train.name = series
  const frontLights = new T.MeshBasicMaterial()
  const rearLights = new T.MeshBasicMaterial()
  const body = new T.MeshPhongMaterial({vertexColors:true,side:T.DoubleSide,shininess:54})
  const haze = new T.MeshBasicMaterial({color:0xffe6b7,vertexColors:true,transparent:true,
    depthWrite:false,blending:T.AdditiveBlending,visible:false})
  const reverseHaze = haze.clone()
  const truck = bogie()
  const bogies: {mesh:T.Mesh; offset:number}[] = []
  const bodies: {mesh:T.Mesh; snow:T.Mesh; rear:T.Mesh; front:T.Mesh; center:number; first:boolean}[] = []
  const pitch = unit.length/unit.cars
  // In metres: the Elf uses a shared Jacobs bogie at each joint. EN57 cars
  // have two independent pivots inset from the ends, including the motor car.
  const overhang = elf ? 3.7 : 3.1
  function addBogie(offset:number) {
    const mesh = truck.clone()
    train.add(mesh)
    bogies.push({mesh,offset})
    return mesh
  }
  for (let i=0; i<unit.cars; i++) {
    const first = i===0, last = i===unit.cars-1
    const rear = elf && !first ? bogies.at(-1)!.mesh : addBogie(i*pitch+overhang)
    const front = addBogie((i+1)*pitch-(elf && !last ? 0 : overhang))
    const {mesh,snow} = carriage(series,first || last,i===1,body,first ? rearLights : frontLights,first ? reverseHaze : haze)
    train.add(mesh)
    const center = elf && (first || last) ? (pitch/2-(first ? overhang : 0))/(pitch-overhang) : 0.5
    bodies.push({mesh,snow,rear,front,center,first})
  }
  const spray = new T.InstancedMesh(new T.IcosahedronGeometry(),
    new T.MeshBasicMaterial({transparent:true,depthWrite:false}),28)
  spray.frustumCulled = false
  spray.visible = false
  train.add(spray)
  scene.add(train)
  // Kolejowy KOMIS: EN76 has powered end cars, EN57 a powered centre car.
  // Keep the emitter on one physical car even when the unit reverses.
  const motor = {position:bodies[elf ? 0 : 1].mesh.position,speed:0}
  const view: District['views'][number] = {name:series,moving:true,motor,target:[0,0],feet:[0,0],yaw:0,distance:48}
  district.views.push(view)
  const point = new T.Vector3(), tangent = new T.Vector3()
  const matrix = new T.Matrix4(), sheen = new T.Color(0x9caec2)
  let start: number | undefined
  let previous = 0, lastTail = 0, revision = -1
  return (seconds:number,state?:WorldState) => {
    start ??= seconds
    const signed = schedule(seconds-start)
    const tail = Math.abs(signed)-unit.length/2
    const speed = seconds>previous && seconds!==start ? Math.min(SPEED,Math.abs(tail-lastTail)/(seconds-previous)) : 0
    motor.speed = speed
    lastTail = tail
    previous = seconds
    if (state && state.revision!==revision) {
      revision = state.revision
      body.specular.setHex(0x13181e).lerp(sheen,state.memory.wetness)
      body.color.setScalar(1-state.memory.wetness*0.15)
      haze.opacity = reverseHaze.opacity = state.weather.fog*0.33
      const depth = Math.min(0.13,state.memory.snow*0.45)
      for (const {snow} of bodies) {
        snow.visible = depth>0.004
        snow.scale.y = depth
        snow.position.y = 3.66+depth/2
      }
    }
    const fog = state?.weather.fog ?? 0
    haze.visible = fog>0.01 && signed>0
    reverseHaze.visible = fog>0.01 && signed<0
    frontLights.color.setHex(signed>0 ? 0xfff0cc : 0xff1909).multiplyScalar(1+2*fog)
    rearLights.color.setHex(signed>0 ? 0xff1909 : 0xfff0cc).multiplyScalar(1+2*fog)
    for (const {mesh,offset} of bogies) {
      const u = (tail+offset)/length
      // Align both axles (model wheelbase 2.24 m), including on grades.
      const axle = 1.12/length
      curve.getPointAt(u-axle,point)
      curve.getPointAt(u+axle,tangent)
      mesh.position.lerpVectors(point,tangent,0.5)
      tangent.sub(point).normalize()
      mesh.rotation.set(-Math.asin(tangent.y),Math.atan2(tangent.x,tangent.z),0,'YXZ')
    }
    for (const {mesh,rear,front,center,first} of bodies) {
      mesh.position.lerpVectors(rear.position,front.position,center)
      tangent.subVectors(front.position,rear.position).normalize()
      if (first) tangent.negate()
      mesh.rotation.set(-Math.asin(tangent.y),Math.atan2(tangent.x,tangent.z),0,'YXZ')
    }
    // Both end cars face outwards. A reversal moves the wake, not the camera.
    spray.visible = false
    if (state && speed>1) {
      const trailing = signed>0 ? bodies[0].mesh : bodies.at(-1)!.mesh
      const site = cell(state.environment,trailing.position.x,trailing.position.z)
      const powder = state.environment.snow[site]>0.02
      const moisture = powder ? 1 : state.memory.wetness
      spray.visible = moisture>0.18
      if (spray.visible) {
        spray.position.copy(trailing.position)
        spray.quaternion.copy(trailing.quaternion)
        spray.material.color.setHex(powder ? 0xf1f6ff : 0xb9d7ec)
        spray.material.opacity = moisture*(speed/SPEED)*(powder ? 0.41 : 0.27)
        for (let i=0;i<spray.count;i++) {
          const t = (seconds*1.6+i*0.618)%1
          const radius = (powder ? 0.36 : 0.2)*Math.sin(t*Math.PI)
          const side = i%2 ? 1 : -1
          matrix.makeScale(radius,radius,radius*1.7)
          matrix.setPosition(side*(1.15+t*(1+0.4*Math.sin(i))),0.25+4*t*(1-t),pitch/2-2+t*speed*0.48)
          spray.setMatrixAt(i,matrix)
        }
        spray.instanceMatrix.needsUpdate = true
      }
    }
    // Keep the same cab through a reversal so the camera never jumps a train length.
    const cab = elf ? bodies.at(-1)! : bodies[0]
    point.copy(cab.mesh.position)
    tangent.subVectors(cab.front.position,cab.rear.position).normalize().multiplyScalar(elf ? 1 : -1)
    view.target[0]=point.x; view.target[1]=point.z
    view.feet[0]=point.x+5*tangent.z; view.feet[1]=point.z-5*tangent.x
    view.yaw = Math.atan2(tangent.x,tangent.z)+0.68
  }
}
