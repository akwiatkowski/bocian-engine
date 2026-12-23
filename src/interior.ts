import * as T from 'three/webgpu'
import type { Entrance } from './entrance'
import { furniture, pendant, sizes, windowFrame, type Piece } from './interior/fittings'
import { InteriorMesh } from './interior/mesh'
import { interiorLighting, type WindowPane } from './interior/lighting'
import type { Sunlight } from './light'
import type { WorldState } from './simulation/contracts'
import { inside, random, type Point, type Ring } from './world'

const FABRICS = [0x447672, 0x9e4735, 0x56728b, 0x778451, 0xb86a42]
const DIRECTIONS: Point[] = [[1,0], [0,1], [-1,0], [0,-1]]
const ROOMS: Piece[] = ['sofa', 'kitchen', 'bed', 'table', 'shelves']
const DOOR = 2.16
// A shoulder, controller skin and wall half-thickness on each side need 0.85 m.
const AISLE = 1.06

export interface Interior {
  group: T.Group
  walls: Ring[]
  illuminate(sky:Sunlight, state:WorldState, angle:number): void
}

export function furnish(home: Entrance): Interior {
  const [ox, oz] = home.origin, c = Math.cos(home.yaw), s = Math.sin(home.yaw)
  const ring: Ring = home.ring.map(([x,z]) => [(x-ox)*c-(z-oz)*s, (x-ox)*s+(z-oz)*c])
  const contour = ring.map(([x,z]) => new T.Vector2(x,z))
  const area = T.ShapeUtils.area(contour)
  const church = /^(church|cathedral|chapel)$/.test(home.kind)
  const shop = /^(commercial|retail|shop)$/.test(home.kind)
  const block = /^(apartments|block|flats)$/.test(home.kind)
  const shed = /^(shed|garage|garages|barn|farm_auxiliary|industrial|warehouse|hangar|factory|workshop|outbuilding)$/.test(home.kind)
  const roll = random(home.seed)
  const cloth = home.derelict ? 0x796f58 : FABRICS[Math.floor(roll()*FABRICS.length)]
  const b = new InteriorMesh()
  const walls: Ring[] = []
  const panes: WindowPane[] = []
  const bounds = new T.Box2().setFromPoints(contour)
  const { min, max } = bounds
  const floor = home.derelict ? 0x706354 : home.era === 'Contemporary' ? 0xcfaa7a : 0xb88255
  const ceiling = home.derelict ? 0x998e78 : 0xe7d8b8
  for (const [i,j,k] of T.ShapeUtils.triangulateShape(contour, [])) {
    const [x,z] = ring[i], [u,v] = ring[j], [p,q] = ring[k]
    // Earcut returns counterclockwise triangles in XZ, i.e. facing down.
    b.triangle([x,0,z], [p,0,q], [u,0,v], church ? 0xa99984 : floor)
    b.triangle([x,home.height,z], [u,home.height,v], [p,home.height,q], ceiling)
  }
  if (area > 0) ring.reverse()
  for (let z=min.y+0.23; z<max.y; z+=church ? 0.65 : 0.23) {
    const cuts = crossings(ring, 1, z)
    for (let i=1; i<cuts.length; i+=2) {
      const left = cuts[i-1], right = cuts[i]
      if (right-left > 0.12) b.box((left+right)/2, 0.001, z, right-left-0.1, 0.002, 0.008, home.wood)
    }
  }
  for (let i=0; i<ring.length; i++) {
    const [x,z] = ring[(i+1)%ring.length], [u,v] = ring[i]
    const length = Math.hypot(u-x,v-z)
    if (!length) continue
    b.face(x, z, (u-x)/length, (v-z)/length)
    const front = Math.abs(z)<0.001 && Math.abs(v)<0.001 && x>0 && u<0
    const plaster = home.derelict ? 0xa99c81 : home.era === 'Contemporary' ? 0xf3ebd8 : 0xf4dfb9
    const side = (left: number, right: number) => {
      b.panel(left, right, 0, home.height, 0.021, plaster)
      b.box((left+right)/2, 0.072, 0.05, right-left, 0.144, 0.056, home.wood)
    }
    // Inside we traverse each wall in reverse. Use the actual glazed bays,
    // including gaps left by garages, not another roll of the facade design.
    const windows = home.windows?.[i]
    let edge = 0
    let door = front
    const cut = (centre:number, width:number, sill:number, head:number) => {
      const left = centre-width/2, right = centre+width/2
      side(edge,left)
      if (sill>0) {
        b.panel(left,right,0,sill,0.021,plaster)
        b.box(centre,0.072,0.05,width,0.144,0.056,home.wood)
      }
      b.panel(left,right,head,home.height,0.021,plaster)
      edge = right
    }
    if (windows) for (let j=windows.length-1; j>=0; j--) {
      const pane = windows[j], centre = length-pane.u
      if (door && x<centre) {
        cut(x,home.width,0,DOOR)
        door = false
      }
      const sill = pane.sill-home.floor, head = pane.head-home.floor
      cut(centre,pane.width,sill,head)
      windowFrame(b,home,centre,pane.width,cloth,church,panes,sill,head,!shop && !shed)
    }
    if (door) cut(x,home.width,0,DOOR)
    side(edge,length)
    if (front) {
      const left = x-home.width/2, right = x+home.width/2
      for (const jamb of [left-0.045, right+0.045]) b.box(jamb, DOOR/2, 0.05, 0.09, DOOR, 0.1, home.wood)
      b.box(x, DOOR+0.05, 0.05, home.width+0.18, 0.1, 0.1, home.wood)
      b.box(x, 0.004, 0.068, home.width, 0.008, 0.14, home.trim)
    }
    b.box(length/2, home.height-0.055, 0.047, length, 0.11, 0.068, home.trim)
    if (windows || length<1.75 || (front && (church || shed))) continue
    const bays = church ? Math.max(1, Math.floor(length/3.02)) : Math.max(1, Math.floor((length-0.32)/(block ? 2.85 : 2.62)))
    const spacing = (length-(church ? 0.68 : 0))/bays
    const width = Math.min(spacing-0.69, church ? 1.35 : block ? 1.57 : home.era === 'Contemporary' ? 1.94 : 1.23)
    for (let j=0; j<bays; j++) {
      const centre = spacing*(j+0.5)+(church ? 0.34 : 0)
      if (front && Math.abs(x-centre)<(home.width+width)/2+0.28) continue
      windowFrame(b, home, centre, width, cloth, church, panes)
    }
  }

  if (church) nave(b, ring, walls, home)
  else {
    const columns = Math.max(1, Math.round((max.x-min.x)/5.1))
    const rows = Math.max(1, Math.round((max.y-min.y)/5.1))
    const w = (max.x-min.x)/columns, d = (max.y-min.y)/rows
    const first = Math.floor(roll()*ROOMS.length)
    for (let row=0; row<rows; row++) for (let col=0; col<columns; col++) {
      const x = min.x+(col+0.5)*w, z = max.y-(row+0.5)*d
      if (!shop && !shed) {
        if (col) partition(b, walls, ring, home, 0, x-w/2, z, d)
        if (row) partition(b, walls, ring, home, 1, z+d/2, x, w)
      }
      if (fits(ring,x,z,0.56,0.56)) {
        b.face(x,z)
        pendant(b, home.height, home)
      }
      const index = row*columns+col
      let piece = ROOMS[(index+first)%ROOMS.length]
      if (shed) piece = 'bench'
      if (shop) piece = index === 0 ? 'counter' : 'shelves'
      if (home.derelict) piece = roll()<0.5 ? 'shelves' : 'chest'
      const direction = Math.floor(roll()*4)
      const occupied: { x: number, z: number, w: number, d: number }[] = []
      const place = (piece: Piece) => {
        const [width, depth] = sizes[piece]
        // Try each wall first, then the centre if a wing is set back or notched.
        for (let i=0; i<6; i++) {
          const [dx,dz] = DIRECTIONS[(i+direction)%4]
          const span = dx ? w : d, reach = dx ? d : w
          const outside = i<4 && (dx===1 && row===rows-1 || dx===-1 && !row || dz===1 && col===columns-1 || dz===-1 && !col)
          const narrow = outside && piece==='chest' && (dx ? columns : rows)===1
          const across = width+2*(narrow ? 0.14 : AISLE)
          if (across>span) continue
          const back = outside ? 0.27 : AISLE
          if (depth+back+AISLE>reach) continue
          const offset = i<4 ? (reach-depth)/2-back : 0
          const px = x+dz*offset, pz = z-dx*offset
          const fw = dx ? width : depth, fd = dx ? depth : width
          if (Math.abs(px)<(home.width+fw)/2+0.6 && Math.abs(pz)<fd/2+(shed ? 1.32 : 1.9)) continue
          if (occupied.some(other => Math.abs(px-other.x)<(fw+other.w)/2+AISLE && Math.abs(pz-other.z)<(fd+other.d)/2+AISLE)) continue
          const margin = outside ? 0 : AISLE
          const clearance = (AISLE-margin)/2
          const along = depth+margin+AISLE
          if (!fits(ring, px-dz*clearance, pz+dx*clearance, dx ? across : along, dx ? along : across)) continue
          b.face(px,pz,dx,dz)
          furniture(b, piece, home, cloth, roll)
          obstacle(b, walls, width, depth)
          occupied.push({x:px,z:pz,w:fw,d:fd})
          return true
        }
        return false
      }
      if (place(piece)) {
        if (shop) place('shelves')
        else if (piece!=='chest') place(piece==='table' || piece==='sofa' ? 'shelves' : 'chest')
      } else if (piece!=='chest') place('chest')
    }
  }

  const group = new T.Group()
  const room = b.finish()
  group.add(room)
  const illuminate = interiorLighting(group, room.material, home, panes, ring, walls)
  group.position.set(ox, home.floor, oz)
  group.rotation.y = home.yaw
  for (const wall of walls) for (const p of wall) {
    const [x,z] = p
    p[0] = ox+c*x+s*z; p[1] = oz-s*x+c*z
  }
  return { group, walls, illuminate }
}

// Even-odd spans at a fixed X or Z, including disjoint wings of a concave plan.
function crossings(ring: Ring, axis: number, at: number) {
  const cuts: number[] = []
  let a = ring[ring.length-1]
  for (const b of ring) {
    if ((a[axis]>at) !== (b[axis]>at)) {
      const t = (at-a[axis])/(b[axis]-a[axis])
      cuts.push(a[1-axis]+t*(b[1-axis]-a[1-axis]))
    }
    a = b
  }
  return cuts.sort((a,b) => a-b)
}

// Checking corners alone misses re-entrant notches. Test each edge against
// the rectangle on the two box axes and on the edge normal.
function fits(ring: Ring, x: number, z: number, w: number, d: number) {
  if (!inside(x,z,ring)) return false
  let [u,v] = ring[ring.length-1]
  for (const [p,q] of ring) {
    const dx = p-u, dz = q-v
    if (Math.abs(p+u-2*x)<w+Math.abs(dx) && Math.abs(q+v-2*z)<d+Math.abs(dz) &&
      2*Math.abs((x-u)*dz-(z-v)*dx)<w*Math.abs(dz)+d*Math.abs(dx)) return false
    u = p; v = q
  }
  return true
}

function obstacle(b: InteriorMesh, walls: Ring[], width: number, depth: number) {
  const x = width/2-0.06, z = depth/2-0.06
  walls.push([b.point(-x,-z), b.point(x,-z), b.point(x,z), b.point(-x,z), b.point(-x,-z)])
}

function partition(b: InteriorMesh, walls: Ring[], ring: Ring, home: Entrance, axis: number, at: number, centre: number, span: number) {
  if (Math.abs(at)<home.width/2+AISLE && Math.abs(centre)<span/2+AISLE) return
  const cuts = crossings(ring,axis,at)
  for (let i=1; i<cuts.length; i+=2) {
    const start = Math.max(cuts[i-1], centre-span/2), end = Math.min(cuts[i], centre+span/2)
    const length = end-start, mid = (start+end)/2
    if (length<2.75) continue
    const x = axis ? mid : at, z = axis ? at : mid
    if (!fits(ring,x,z,axis ? length-0.46 : 2*AISLE,axis ? 2*AISLE : length-0.46)) continue
    b.face(x,z,axis,1-axis)
    const half = length/2, gap = 0.76
    for (const sign of [-1,1]) {
      const u = sign*(half+gap)/2
      b.box(u, home.height/2, 0, half-gap, home.height, 0.13, home.trim)
      b.box(u, 0.066, 0, half-gap, 0.132, 0.17, home.wood)
      b.box(sign*(gap+0.04), DOOR/2, 0, 0.08, DOOR, 0.18, home.wood)
      walls.push([b.point(sign*gap,0),b.point(sign*half,0)])
    }
    b.box(0, (DOOR+home.height)/2, 0, 2*gap, home.height-DOOR, 0.13, home.trim)
    b.box(0, DOOR+0.045, 0, 2*gap+0.16, 0.09, 0.18, home.wood)
  }
}

function nave(b: InteriorMesh, ring: Ring, walls: Ring[], home: Entrance) {
  const cuts = crossings(ring,0,0)
  const back = cuts.findIndex(z => z>=-0.001)
  if (back<1) return
  const length = -cuts[back-1]
  if (length<4) return
  const gold = 0xeab956, runner = home.derelict ? 0x795044 : 0x962f39
  if (fits(ring,0,-length/2,1.58,length-0.56)) {
    b.face(0,-length/2)
    b.box(0,0.008,0,1.58,0.012,length-0.56,runner)
    for (const side of [-1,1]) b.box(side*0.68,0.016,0,0.046,0.005,length-0.58,gold)
  }
  const altar = -length+1.62
  if (fits(ring,0,altar,4.35,3.15)) {
    b.face(0,altar)
    b.box(0,0.5,0,1.91,1,0.7,home.wood)
    b.box(0,1.04,0,2.18,0.09,0.91,home.trim)
    b.box(0,0.66,0.46,0.61,0.87,0.02,runner)
    b.box(0,1.09,0,0.61,0.02,0.93,runner)
    b.box(0,2.41,-0.28,0.113,2.68,0.11,gold)
    b.box(0,3,-0.28,1.55,0.123,0.11,gold)
    for (const side of [-1,1]) {
      b.box(side*0.88,1.34,0,0.09,0.53,0.09,home.trim)
      if (!home.derelict) b.box(side*0.88,1.66,0,0.056,0.113,0.056,0xffdb70)
    }
    obstacle(b,walls,2.18,0.93)
  }
  for (let z=-2.3, row=0; z>altar+2.2; z-=1.75, row++) {
    const edges = crossings(ring,1,z)
    const right = edges.findIndex(x => x>0)
    if (right<1) continue
    const span = Math.min(edges[right], -edges[right-1])-2.3
    if (span<1) continue
    if (row%2 === 0 && fits(ring,0,z,2*span+4.4,0.28)) {
      b.face(0,z)
      b.box(0,home.height-0.18,0,2*span+4.4,0.36,0.25,home.wood)
      b.box(0,home.height-1.09,0,0.049,1.66,0.049,home.wood)
      b.box(0,home.height-1.95,0,0.58,0.61,0.58,home.derelict ? 0x7d7462 : 0xffdf8c)
      for (const y of [home.height-2.27, home.height-1.63]) b.box(0,y,0,0.7,0.075,0.7,home.wood)
    }
    for (const side of [-1,1]) {
      const x = side*(1.12+span/2)
      if (!fits(ring,x,z,span+2*AISLE,1.66)) continue
      b.face(x,z)
      b.box(0,0.46,0,span,0.088,0.52,0x995f37)
      b.box(0,0.738,0.231,span,0.53,0.078,home.wood)
      for (const end of [-1,1]) b.box(end*(span/2-0.056),0.351,0,0.112,0.702,0.55,home.wood)
      obstacle(b,walls,span,0.55)
    }
  }
}
