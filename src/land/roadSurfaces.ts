import * as T from 'three/webgpu'
import type { District } from '../generate'
import { FLOOD_BAND, POND_DEPTH } from '../seasons'
import { cell, type WorldState } from '../simulation/contracts'
import { clamp, Zone } from './grid'
import { PAVING } from './transport'

const SNOW = new T.Color(0xe4edf4), SLUSH = new T.Color(0x929ca2)
const MUD = new T.Color(0x624a35), DUST = new T.Color(0xd0b680)
const PUDDLE = new T.Color(0x475465), GLAZE = new T.Color(0xa6c0cd)
const DRY = new T.Color(0x161616), WET = new T.Color(0xacbdcf)

// The existing pavement batch is a triangle soup. Its palette identifies each
// finish, so a tile still needs only one material and one draw call.
export function roadSurfaces(scene:T.Scene, material:T.MeshPhongMaterial, district:District, survey:Float32Array) {
  const {ground,surface,shore,zones,clearance} = district
  const {cols,rows,spacing} = ground
  const tiles: T.BufferGeometry[] = []
  scene.traverse(object=>{
    if (object instanceof T.Mesh && object.material===material) tiles.push(object.geometry)
  })
  const tint = new T.Color()
  const palette = new Map<number,T.Color>()
  const roads = tiles.map(geometry=>{
    const {position,color} = geometry.attributes
    const finish = new Uint32Array(position.count/3)
    const grade = new Float32Array(position.count)
    const hollow = new Uint8Array(position.count)
    for (let i=0; i<position.count; i++) {
      if (i%3===0) {
        const rgb = tint.fromBufferAttribute(color,i).getHex()
        finish[i/3]=rgb
        if (!palette.has(rgb)) palette.set(rgb,tint.clone())
      }
      grade[i]=position.getY(i)
      hollow[i]=127 + 63*Math.sin(position.getX(i)*1.17) + 63*Math.cos(position.getZ(i)*0.63)
    }
    return {position,color,finish,grade,hollow}
  })
  return ({memory,environment}:WorldState)=>{
    material.specular.lerpColors(DRY,WET,memory.wetness)
    material.shininess = 21+58*memory.wetness
    for (const {position,color,finish,grade,hollow} of roads) {
      let raised = false
      for (let triangle=0; triangle<finish.length; triangle++) {
        const rgb = finish[triangle]
        const rail = rgb===PAVING.rail, ballast = rgb===PAVING.ballast
        const ploughed = rgb===PAVING.asphalt || rgb===PAVING.concrete || rgb===PAVING.worn
        const paved = ploughed || rgb===PAVING.localAsphalt || rgb===PAVING.localConcrete
        const rut = rgb===PAVING.worn || rgb===PAVING.track
        const base = palette.get(rgb)!
        for (let i=triangle*3; i<triangle*3+3; i++) {
          const x = position.getX(i), z = position.getZ(i)
          const k = cell(environment,x,z)
          const snow = environment.snow[k]
          const pond = clamp(environment.ponding[k]/POND_DEPTH)
          const wet = Math.max(pond,environment.wetness[k])
          // Repeated passes clear the through roads until the plough is
          // overwhelmed. Wheel strips stay compacted even in deeper drifts.
          let depth = snow*(paved ? 0.42 : 0.7)
          if (ploughed) depth = snow*0.05 + Math.max(0,snow-0.35)*0.18
          if (ballast) depth = Math.min(0.16,snow*0.72)
          if (rail) depth = 0
          depth = Math.min(depth,0.48)
          if (depth && !ballast) {
            const col = Math.round(x/spacing+(cols-1)/2), row = Math.round(z/spacing+(rows-1)/2)
            const p = row*cols+col
            // Do not turn a verge into a bridge: spans handle the shore.
            if (col>=0 && col<cols && shore[p]>=FLOOD_BAND && clearance[p]>=0 && (zones[p]&Zone.Road)) {
              const raised = Math.max(surface[p],survey[p]+depth)
              clearance[p] += raised-surface[p]
              surface[p] = raised
            }
          }
          const y = Math.fround(grade[i]+depth)
          if (y!==position.getY(i)) {
            position.setY(i,y)
            raised = true
          }
          const cold = clamp((1-environment.temperature[k])/4)
          tint.copy(base).multiplyScalar(1-wet*(paved ? 0.53 : 0.28))
          if (!paved && !rail && !ballast) {
            tint.lerp(DUST,environment.drought[k]*0.55)
            tint.lerp(MUD,clamp((environment.soil[k]-0.24)*5+wet*0.35)*(rut ? 1 : 0.74))
          }
          const pools = clamp((Math.max(pond,wet*memory.puddles)-hollow[i]/255)*3)
          if (!rail && !ballast) tint.lerp(PUDDLE,pools*0.76)
          tint.lerp(GLAZE,cold*(wet*(0.26+0.38*pools)+0.15*clamp(memory.frost*15)))
          const cover = clamp(depth*12)*(rut ? 0.4 : 0.97)
          tint.lerp(SNOW,cover).lerp(SLUSH,cover*wet*(1-cold)*0.8)
          color.setXYZ(i,tint.r,tint.g,tint.b)
        }
      }
      if (raised) position.needsUpdate = true
      color.needsUpdate = true
    }
  }
}
