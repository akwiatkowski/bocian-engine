import type { Batch, Vec } from './batch'
import { Zone, type Land } from './terrain'
import { inside, random, type Point, type Ring, type World } from './world'

// A village palette, not a property of the OSM data. All dimensions in metres.
const fencing = [0x88583c, 0x665145, 0xa48965, 0xc3b692, 0x436555]
const iron = 0x33403b
const lampSpacing = 34 // alternate sides along residential streets, about two house fronts
const fenceSpan = 2.4 // timber panel between posts
const occupied = Zone.Building | Zone.Water | Zone.Road | Zone.Rail | Zone.Marsh

// Project a site onto the nearest street segment, not just its closest OSM vertex.
export function nearestRoad(roads: World['roads'], x: number, z: number, outward?: Point) {
  let best = Infinity, at: Point = [x, z], width = 0, angle = 0
  for (const road of roads) {
    for (let i = 1; i < road.path.length; i++) {
      const [ax, az] = road.path[i-1], [bx, bz] = road.path[i]
      const dx = bx-ax, dz = bz-az
      const t = Math.max(0, Math.min(1, ((x-ax)*dx + (z-az)*dz) / (dx*dx + dz*dz || 1)))
      const px = ax + dx*t, pz = az + dz*t
      const d = (x-px)**2 + (z-pz)**2
      if (d >= best) continue
      if (outward && (px-x)*outward[0]+(pz-z)*outward[1] < Math.sqrt(d)*0.45) continue
      best = d
      at = [px,pz]
      width = road.width
      angle = Math.atan2(dx,dz)
    }
  }
  return { at, distance: Math.sqrt(best), width, angle }
}

export function center(ring: Ring): Point {
  let x = 0, z = 0
  for (const p of ring) { x += p[0]; z += p[1] }
  return [x/ring.length, z/ring.length]
}

export function buildSettlement(world: World, land: Land, b: Batch) {
  const poles: Vec[] = [], lights: Vec[] = [], walls: Ring[] = []
  const limit = world.sizeMeters/2
  const valid = (x: number, z: number) => Math.abs(x) < limit && Math.abs(z) < limit
  function lamp(x: number, z: number) {
    if (!valid(x, z) || poles.some(p => (p[0]-x)**2 + (p[2]-z)**2 < 12**2)) return
    const y = land.height(x,z)
    const point: Vec = [x,y+4,z]
    poles.push(point)
    b.level = 1
    b.box(x,y+2,z,0.12,4,0.12,iron)
    b.box(x,y+0.38,z,0.25,0.85,0.25,iron)
    if (b.lamp(x,y,z)) lights.push(point)
    b.cone(x,y+4.5,z,0.42,0.32,iron)
    b.level = 2
    for (const side of [-1,1]) b.box(x+0.17*side,y+4.1,z,0.04,0.56,0.39,iron)
    b.box(x,y+3.83,z,0.46,0.1,0.46,iron)
  }
  for (const [x,z] of world.lamps) lamp(x,z)
  for (const road of world.roads) {
    if (!road.name || road.surface !== 'asphalt') continue
    let next = lampSpacing/2, side = 1
    for (let i = 1; i < road.path.length; i++) {
      const [x,z] = road.path[i-1], [x1,z1] = road.path[i]
      const len = Math.hypot(x1-x,z1-z)
      const ux = (x1-x)/len, uz = (z1-z)/len
      for (; next < len; next += lampSpacing) {
        const offset = (road.width/2+1.25)*side
        const px = x + ux*next - uz*offset, pz = z + uz*next + ux*offset
        if (!valid(px,pz) || land.zone(px,pz) & (Zone.Water | Zone.Rail | Zone.Forest | Zone.Building)) continue
        lamp(px,pz)
        side *= -1
      }
      next -= len
    }
  }

  // Cadastral records may repeat, including shared edges. A cadastral line alone
  // is not evidence of fencing: keep open fields and large common land open.
  const seen = new Set<string>(), edges = new Set<string>()
  const homes = world.buildings.map(h => center(h.footprint))
  for (const {footprint: ring} of world.plots ?? []) {
    if (ring.length < 3) continue
    const [cx,cz] = center(ring)
    const key = `${cx}:${cz}`
    if (seen.has(key) || !valid(cx,cz)) continue
    seen.add(key)
    let perimeter = 0
    for (let i = 0; i < ring.length; i++) {
      const [x,z] = ring[i], [u,v] = ring[(i+1)%ring.length]
      perimeter += Math.hypot(x-u,z-v)
    }
    // Residential lot range: roughly 10×10 m up to a deep 30×80 m farmstead.
    if (perimeter < 40 || perimeter > 220) continue
    const home = homes.find(([x,z]) => Math.abs(x-cx) < perimeter/2 && Math.abs(z-cz) < perimeter/2 && inside(x,z,ring))
    if (!home) continue
    const rng = random(Math.round(cx*1000 + cz*7919))
    const color = fencing[Math.floor(rng()*fencing.length)]
    const hedge = rng() < 0.35
    const street = nearestRoad(world.roads, ...home)
    const dx = street.at[0]-home[0], dz = street.at[1]-home[1]
    const run = street.distance
    if (!Number.isFinite(run) || run < 1) continue
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i+1)%ring.length]
      const id = a.join() < c.join() ? `${a}:${c}` : `${c}:${a}`
      if (edges.has(id)) continue
      edges.add(id)
      const n = Math.ceil(Math.hypot(c[0]-a[0],c[1]-a[1])/fenceSpan)
      const sx = (c[0]-a[0])/n, sz = (c[1]-a[1])/n
      for (let j = 0; j < n; j++) {
        const x = a[0]+sx*j, z = a[1]+sz*j, mx = x+sx/2, mz = z+sz/2
        // Both posts must clear the approach too: the midpoint can lie just
        // outside a reserved path while the end of the panel blocks the door.
        if (!valid(mx,mz) || (land.zone(x,z) | land.zone(mx,mz) | land.zone(x+sx,z+sz)) & occupied) continue
        // A 4 m driveway to the street cuts right through the plot boundary.
        if ((mx-home[0])*dx + (mz-home[1])*dz > 0 && Math.abs((mx-home[0])*dz - (mz-home[1])*dx) < 2*run) continue
        const y = land.height(x,z), y1 = land.height(x+sx,z+sz)
        walls.push([[x,z],[x+sx,z+sz]])
        b.level = 1
        if (hedge) {
          b.beam([x,y+0.5,z],[x+sx,y1+0.5,z+sz],0.72,1.04,0x556931)
          b.blob(mx,(y+y1)/2+0.94,mz,0.72,0.44,0.69,0x69813d)
        } else {
          b.box(x,y+0.56,z,0.15,1.19,0.15,0x776853)
          for (const h of [0.33,0.87]) b.beam([x,y+h,z],[x+sx,y1+h,z+sz],0.09,0.12,color)
          b.level = 2
          const pickets = Math.ceil(Math.hypot(sx,sz)/0.23)
          for (let p = 1; p < pickets; p++) {
            const f = p/pickets
            b.box(x+sx*f, y+(y1-y)*f+0.57,z+sz*f,0.13,1.02,0.055,color,Math.atan2(-sz,sx))
          }
        }
      }
    }
  }
  b.level = 0
  return { lights, walls }
}
