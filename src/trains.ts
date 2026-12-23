import * as T from 'three/webgpu'
import type { District } from './generate'
import type { TrainRoute } from './land/rail'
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
  const services: ((seconds:number)=>void)[] = []
  for (const route of district.routes) {
    const series = services.length ? 'EN57' : 'EN76'
    const train = service(scene,district,route,series)
    if (train) services.push(train)
  }
  return (seconds:number) => {
    for (const drive of services) drive(seconds)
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
  const truck = bogie()
  const bogies: {mesh:T.Mesh; offset:number}[] = []
  const bodies: {mesh:T.Mesh; rear:T.Mesh; front:T.Mesh; center:number}[] = []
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
    const mesh = carriage(series,first || last,i===1,first ? rearLights : frontLights)
    if (first) {
      mesh.geometry.rotateY(Math.PI)
      for (const light of mesh.children) light.position.z *= -1
    }
    train.add(mesh)
    const center = elf && (first || last) ? (pitch/2-(first ? overhang : 0))/(pitch-overhang) : 0.5
    bodies.push({mesh,rear,front,center})
  }
  scene.add(train)
  const view: District['views'][number] = {name:series,moving:true,target:[0,0],feet:[0,0],yaw:0,distance:48}
  district.views.push(view)
  const point = new T.Vector3(), tangent = new T.Vector3()
  let start: number | undefined
  return (seconds:number) => {
    start ??= seconds
    const signed = schedule(seconds-start)
    const tail = Math.abs(signed)-unit.length/2
    frontLights.color.setHex(signed>0 ? 0xfff0cc : 0xff1909)
    rearLights.color.setHex(signed>0 ? 0xff1909 : 0xfff0cc)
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
    for (const {mesh,rear,front,center} of bodies) {
      mesh.position.lerpVectors(rear.position,front.position,center)
      tangent.subVectors(front.position,rear.position).normalize()
      mesh.rotation.set(-Math.asin(tangent.y),Math.atan2(tangent.x,tangent.z),0,'YXZ')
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
