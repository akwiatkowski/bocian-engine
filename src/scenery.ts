import * as T from 'three/webgpu'
import { instanceIndex, uniform, vec3 } from 'three/tsl'
import { TILE, type Shape, type Tile } from './batch'
import type { District } from './generate'
import { horizon } from './horizon'
import { hierarchy } from './hierarchy'
import { reflection } from './reflection'
import { resources } from './resources'
import { vegetation, type Stand } from './foliage'
import type { Quality } from './quality'
import { surfaces } from './surfaces'
import { agriculture } from './fields'
import { lakeLife } from './lakeLife'
import { exposure } from './exposure'
import { coatWires, powerOut } from './infrastructure'
import type { WorldState } from './simulation/contracts'

// One upload per RGB value, including the sRGB -> linear colour conversion.
const colors = new Map<number,T.Color>()
function pigment(rgb: number) {
  let value = colors.get(rgb)
  if (!value) { value = new T.Color(rgb); colors.set(rgb,value) }
  return value
}

function faces(data: Float32Array, material: T.Material) {
  const positions = new Float32Array(data.length/10*9)
  const rgb = new Float32Array(positions.length)
  for (let i=0, p=0; i<data.length; i+=10, p+=9) {
    const color = pigment(data[i+9])
    for (let j=0; j<9; j++) positions[p+j]=data[i+j]
    for (let j=0; j<9; j+=3) color.toArray(rgb,p+j)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(positions,3))
  geo.setAttribute('color',new T.BufferAttribute(rgb,3))
  geo.computeVertexNormals()
  return new T.Mesh(geo,material)
}

function instances(data: Float32Array, geo: T.BufferGeometry, mat: T.Material) {
  const mesh = new T.InstancedMesh(geo,mat,data.length/13)
  const matrices = mesh.instanceMatrix.array
  for (let i=0, p=0, n=0; i<data.length; i+=13, p+=16, n++) {
    for (let j=0; j<4; j++) {
      matrices[p+4*j] = data[i+3*j]
      matrices[p+4*j+1] = data[i+3*j+1]
      matrices[p+4*j+2] = data[i+3*j+2]
    }
    mesh.setColorAt(n,pigment(data[i+12]))
  }
  mesh.computeBoundingSphere()
  return mesh
}

export function scenery(scene: T.Scene, district: District, initial:WorldState) {
  const climate = exposure(initial.environment)
  scene.add(new T.Mesh(horizon(district),climate.finish))
  const box = new T.BoxGeometry()
  const pool = new T.CircleGeometry(1,16).rotateX(-Math.PI/2)
  const fade = new Float32Array(pool.attributes.position.count*3)
  fade.set([1,1,1]) // interpolate from the lamp at the centre to zero at the rim
  pool.setAttribute('color',new T.BufferAttribute(fade,3))
  const blob=new T.IcosahedronGeometry(), cone=new T.ConeGeometry(1,1,6).toNonIndexed()
  cone.computeVertexNormals()
  const primitives = { box, window:box, lamp:box, vehicle:box, wire:box, pool, blob, cone, leaves:blob, needles:blob, spruce:cone,
    limb:box, bud:blob, garden:blob, pumpkin:blob, track:blob, rut:box }
  const lamp = new T.MeshLambertMaterial({emissive:0xffae51,emissiveIntensity:0})
  const pane = new T.MeshStandardNodeMaterial({roughness:0.38})
  const twilight = uniform(0), clock = uniform(0)
  // The occupied subset keeps a low hallway light when the main lights dim.
  const room = instanceIndex.toFloat().mul(2.39996)
  const phase = clock.mul(room.sin().mul(0.52).add(1.7)).add(room)
  const occupied = phase.sin().smoothstep(-0.74,-0.68).mul(0.8).add(0.2)
  pane.emissiveNode = vec3(1,0.42,0.095).mul(occupied).mul(twilight)
  const spill = new T.MeshBasicMaterial({vertexColors:true,transparent:true,blending:T.AdditiveBlending,depthWrite:false,fog:false})
  const matte = new T.MeshLambertMaterial()
  const dark = new T.MeshLambertMaterial({color:0x54605c})
  // An outage can leave either side of the circuit off the scene graph.
  resources(scene).own(dark,lamp,pane,climate.raster)
  const wire = new T.MeshPhongMaterial({shininess:48})
  const pavement = new T.MeshPhongMaterial({side:T.DoubleSide,vertexColors:true,shininess:27})
  const vehicle=new T.MeshBasicMaterial()
  const materials = {box:climate.solid, cone:climate.solid, blob:climate.solid, face:climate.finish, pavement, window:pane, vehicle,
    lamp, wire, pool:spill, leaves:matte, needles:matte, spruce:matte, limb:matte, bud:matte,
    garden:climate.garden, pumpkin:climate.pumpkin, track:climate.track, rut:climate.rut}
  const stands: Stand[] = []
  const wires: {mesh:T.InstancedMesh; beams:Float32Array}[] = []
  const circuits: {x:number; z:number; mesh:T.Mesh; material:T.Material}[] = []
  const water: T.Mesh[] = []
  const blocks=hierarchy(scene)
  const tiles:{x:number; z:number; level:Tile['level']; group:T.Group}[]=[]
  for (const tile of district.tiles) {
    const {x,z,level,parts,sites}=tile
    const group = new T.Group()
    for (const shape of Object.keys(parts) as Shape[]) {
      const data = parts[shape]!, material = materials[shape]
      const mesh = shape === 'face' || shape === 'pavement'
        ? faces(data,material) : instances(data,primitives[shape],material)
      mesh.castShadow = shape !== 'pool' && shape !== 'window'
      mesh.receiveShadow = shape !== 'pool'
      if (shape==='lamp' || shape==='window' || shape==='pool') circuits.push({x,z,mesh,material})
      if (shape==='wire' && mesh instanceof T.InstancedMesh) wires.push({mesh,beams:data})
      if (mesh instanceof T.InstancedMesh && (shape==='leaves' || shape==='needles' || shape==='spruce' || shape==='limb' || shape==='bud')) {
        stands.push({shape,x,z,mesh,sites:sites![shape]!,proxy:tile.layer==='proxy'})
      }
      group.add(mesh)
    }
    blocks.attach(tile,group)
    if (level!==0) tiles.push({x,z,level,group})
  }
  const moonlight=new T.Vector4(0,0,0,0)
  const reflect = reflection(scene,water,moonlight,{district,clock,twilight})
  const canopy = vegetation(scene,stands,district)
  const shore = lakeLife(scene,district)
  const crops = agriculture(scene,district)
  const ground = surfaces(scene,district,pavement,water)
  district.tiles.length = 0
  colors.clear()
  // Publish walkability before Navigation samples the scene, even on a seek
  // with a stationary camera. Never recompute the ground on camera motion.
  function environment(state:WorldState) {
    const costs=ground(state)
    climate.update(state)
    for (const {mesh,beams} of wires) coatWires(mesh,beams,state)
    return costs
  }
  const margin = TILE / Math.SQRT2
  const near = 55 + margin, middle = 145 + margin
  // Fractional clock ticks only change light, not tile visibility or vegetation.
  let powerRevision = -1, powerMinute = -1
  function illumination(night:number, state:WorldState, hours=state.hours, moon?:T.Vector4) {
    if (moon) moonlight.copy(moon)
    vehicle.color.setScalar(0.65+night*2.7)
    climate.light.value = (1-night*0.8)*(0.78-0.18*state.weather.cloud)
    twilight.value = night*3.1
    clock.value = hours
    lamp.emissiveIntensity = night*3.5
    spill.visible = night > 0
    spill.opacity = night*0.52
    const minute = Math.floor(hours*60)
    if (powerRevision===state.revision && powerMinute===minute) return
    powerRevision = state.revision
    powerMinute = minute
    for (const {mesh,x,z,material} of circuits) {
      const outage = powerOut(state,x,z)
      if (material===spill) mesh.visible = !outage
      else mesh.material = outage ? dark : material
    }
  }
  function detail(camera:T.Camera, eye:T.Vector3, altitude:number, state:WorldState, quality:Quality) {
    reflect(eye,quality.reflections,state)
    blocks.update(eye,altitude)
    canopy(camera,eye,altitude,quality,state)
    crops(state,camera.position)
    shore(state,camera.position)
    for (const {x,z,level,group} of tiles) {
      const d = (eye.x-x)**2 + (eye.z-z)**2 + altitude*altitude
      group.visible = (level === 1 && d < middle*middle) || (level === 2 && d < near*near)
        || (level === 3 && d >= middle*middle) || (level === 4 && d >= near*near && d < middle*middle)
    }
  }
  return {environment,detail,illumination,refresh:ground.refresh}
}
