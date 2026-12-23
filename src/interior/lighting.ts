import * as T from 'three/webgpu'
import type { Entrance } from '../entrance'
import { powerOut } from '../infrastructure'
import type { Sunlight } from '../light'
import { cell, type WorldState } from '../simulation/contracts'
import type { Ring } from '../world'

interface Segment { x:number; z:number; dx:number; dz:number }
export interface WindowPane extends Segment { bands:[number,number][] }

// Same staggered evening routine as the upper-storey lights, keyed by home
// so the street card and the furnished room agree after a replay seek.
export function roomLight(home:Entrance, night:number, state:WorldState) {
  if (!night || home.derelict || powerOut(state,...home.origin)) return 0
  const room = (home.seed & 65535)*2.39996
  const phase = state.hours*(Math.sin(room)*0.52+1.7)+room
  return night*(0.2+0.8*T.MathUtils.smoothstep(Math.sin(phase),-0.74,-0.68))
}

export function interiorLighting(group:T.Group, room:T.MeshBasicMaterial, home:Entrance, panes:WindowPane[], ring:Ring, walls:Ring[]) {
  // Keep the shell and full-height partitions in room coordinates. Furniture
  // has closed collider loops and occludes the patches via the depth buffer.
  const edges:Segment[] = []
  for (let i=0;i<ring.length;i++) {
    const [x,z] = ring[i], [u,v] = ring[(i+1)%ring.length]
    edges.push({x,z,dx:u-x,dz:v-z})
  }
  for (const wall of walls) if (wall.length===2) {
    const [[x,z],[u,v]] = wall
    edges.push({x,z,dx:u-x,dz:v-z})
  }
  const material = new T.MeshBasicMaterial({color:0xffe6a3,transparent:true,blending:T.AdditiveBlending,depthWrite:false})
  let count = 0
  for (const pane of panes) count += pane.bands.length
  const sun = new T.InstancedMesh(new T.PlaneGeometry().rotateX(-Math.PI/2),material,count)
  sun.name = 'Window sunlight'
  sun.frustumCulled = false // only the active room; bounds change with the sun
  sun.count = 0
  group.add(sun)
  // A single short cone reaches actual treads, paths and uneven snow. Its
  // source follows the clear part of the opening as the left hinge turns.
  const spill = new T.SpotLight(0xffb052,0,4.8,0.5,0.6)
  group.add(spill,spill.target)
  const previous = new T.Vector3(), matrix = new T.Matrix4()
  const c = Math.cos(home.yaw), s = Math.sin(home.yaw)
  return ({direction,dark,dusk,night}:Sunlight, state:WorldState, angle:number) => {
    const lamp = roomLight(home,night,state)
    room.color.setRGB(0.82-0.77*night+lamp,0.85-0.78*night+0.63*lamp,0.9-0.76*night+0.27*lamp)
    const covered = Math.cos(angle), centre = home.width*covered/2
    spill.position.set(centre,1.58,0.08)
    spill.target.position.set(centre,0,1.46)
    spill.angle = 0.18+0.32*(1-covered)
    spill.intensity = 36*lamp*(1-covered)
    spill.visible = spill.intensity>0

    const cloud = state.environment.cloud[cell(state.environment,...home.origin)]
    material.opacity = 0.6*(1-cloud*cloud)*T.MathUtils.smoothstep(direction.y,0.03,0.22)
    sun.visible = dark===0 && material.opacity>0
    material.color.setRGB(1,0.8-0.38*dusk,0.4-0.28*dusk)
    if (!sun.visible || previous.equals(direction)) return
    previous.copy(direction)
    // Horizontal travel per metre of fall, in the door's coordinate frame.
    const rx = (s*direction.z-c*direction.x)/direction.y
    const rz = -(s*direction.x+c*direction.z)/direction.y
    sun.count = 0
    for (const pane of panes) {
      const {x,z,dx,dz,bands} = pane
      const area = dx*rz-dz*rx
      if (area<=0.001) continue // sunlight must cross the glass into the room
      const limit = firstWall(pane,rx,rz,area,edges)
      for (const [bottom,head] of bands) {
        const top = Math.min(head,limit)
        if (top<=bottom) break
        const h = top-bottom, mid = (top+bottom)/2
        // Shear the unit square along the ray; clear floorboards and rugs.
        matrix.set(dx,0,rx*h,x+rx*mid+dx/2,
                   0,1,0,0.021,
                   dz,0,rz*h,z+rz*mid+dz/2,
                   0,0,0,1)
        sun.setMatrixAt(sun.count++,matrix)
      }
    }
    sun.instanceMatrix.needsUpdate = true
  }
}

// In the pane/ray basis the beam is the strip 0 <= u <= 1. Stop the
// entire pane at its first obstruction, including corners inside the strip.
function firstWall({x,z,dx,dz}:Segment, rx:number, rz:number, area:number, edges:Segment[]) {
  let limit = Infinity
  for (const wall of edges) {
    const ax = wall.x-x, az = wall.z-z
    const u = (ax*rz-az*rx)/area, du = (wall.dx*rz-wall.dz*rx)/area
    if (Math.max(u,u+du)<0 || Math.min(u,u+du)>1) continue
    const height = (dx*az-dz*ax)/area, rise = (dx*wall.dz-dz*wall.dx)/area
    const start = du===0 ? 0 : Math.max(0,Math.min(-u/du,(1-u)/du))
    const end = du===0 ? 1 : Math.min(1,Math.max(-u/du,(1-u)/du))
    const a = height+rise*start, b = height+rise*end
    if (Math.max(a,b)>0) limit = Math.min(limit,a,b)
  }
  return limit
}
