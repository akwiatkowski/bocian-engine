import { Wall } from './architecture/facade'
import type { Batch, Vec } from './batch'
import { Grid } from './land/grid'
import { SpatialIndex } from './spatial'
import { busStop, drain, hydrant, transformer, wayside } from './roadside'
import { clipped, powerLine, powerPath } from './survey'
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
  const lampSites=new SpatialIndex<Vec>(lampSpacing)
  const limit = world.sizeMeters/2
  const valid = (x: number, z: number) => Math.abs(x) < limit && Math.abs(z) < limit
  function lamp(x: number, z: number) {
    if (!valid(x,z)) return
    let duplicate=false
    lampSites.within(x,z,12,(_,distance)=>{ if (distance<12**2) duplicate=true })
    if (duplicate) return
    const y = land.height(x,z)
    const point: Vec = [x,y+4,z]
    poles.push(point)
    lampSites.add(x,z,point)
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
  buildRoadside(world, land, b)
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
        if (!valid(px,pz) || land.zone(px,pz) & (occupied | Zone.Forest)) continue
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
  const sites=new SpatialIndex<number>(48) // one short residential block in metres
  homes.forEach(([x,z],i)=>sites.add(x,z,i))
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
    // Keep survey order when several outbuildings share a plot.
    let first=homes.length
    const radius=perimeter/2
    sites.box(cx-radius,cz-radius,cx+radius,cz+radius,i=>{
      if (i<first && inside(...homes[i],ring)) first=i
    })
    if (first===homes.length) continue
    const home=homes[first]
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
  return { lights, walls, poles }
}

type Verge = { wall: Wall; length: number; rank: number }
type Detail = 'wayside_shrine' | 'wayside_cross' | 'fire_hydrant' | 'transformer' | 'bus_stop'
const lowRise = /^(house|residential|detached|semidetached_house|farm|yes)$/
const mappedSite = 1, powerCorridor = 2, powerBase = 4

function buildRoadside(world: World, land: Land, b: Batch) {
  const half = world.sizeMeters / 2
  const landmarks = world.landmarks ?? []
  const stops = world.busStops ?? []
  let houses = 0
  for (const h of world.buildings) if (lowRise.test(h.kind) && (h.levels ?? 1) <= 2) houses++
  const village = houses >= 3 && houses >= world.buildings.length * 0.65
    && houses < world.sizeMeters ** 2 / 1000 && b.style !== 'Nordic'
    && (world.lat == null || world.lat >= 49 && world.lat <= 55)
    && (world.lon == null || world.lon >= 14 && world.lon <= 24.2)
  if (!village && !stops.length && !landmarks.length) return

  // Keep the imported geometry authoritative without modifying the survey or
  // turning a power-line corridor into a road on the navigation raster.
  const { cols, rows, spacing } = b.surface
  const grid = new Grid(cols, rows, spacing)
  const mapped = new Uint8Array(grid.length)
  const block = (i: number) => { mapped[i] |= mappedSite }
  for (const { path } of world.barriers) grid.stroke(path, 1 + spacing / 2, block)
  for (const line of world.powerLines ?? []) {
    const path = powerPath(line)
    grid.stroke(path, 2 + spacing / 2, i => { mapped[i] |= powerBase })
    grid.stroke(path, 38, i => { mapped[i] |= powerCorridor })
  }
  for (const rings of [world.pitches, world.orchards, world.allotments, world.vineyards]) {
    for (const ring of rings ?? []) grid.fill(ring, block)
  }
  for (const points of [world.trees, world.lamps]) {
    for (const [x, z] of points) grid.stroke([[x - 0.1, z], [x + 0.1, z]], 2 + spacing / 2, block)
  }
  for (const { x, z, kind } of landmarks) {
    if (kind === 'mast' || kind === 'wayside_shrine') grid.stroke([[x - 0.1, z], [x + 0.1, z]], 3 + spacing / 2, block)
  }

  // Check the whole footprint against the fine terrain raster. This includes
  // the approaches reserved by buildBuildings, not only the road polygons.
  function clear(w: Wall, run: number, depth: number, kind: Detail | 'line' | 'drain') {
    const line = kind === 'line'
    let excluded = mappedSite
    if (kind !== 'transformer') excluded |= powerBase
    if (line) excluded |= powerCorridor
    const y = land.height(...w.start)
    const steps = Math.ceil(4 * run), rows = Math.ceil(4 * depth)
    for (let i = 0; i <= steps; i++) {
      const u = run * (2 * i / steps - 1)
      for (let j = 0; j <= rows; j++) {
        const d = depth * (2 * j / rows - 1)
        const x = w.start[0] + w.dx * u - w.dz * d, z = w.start[1] + w.dz * u + w.dx * d
        // The power renderer clips to the cell minus its crossarm. Reject
        // clipped spans so that the transformer stays attached to its pole.
        if (Math.max(Math.abs(x), Math.abs(z)) >= half - (line ? 1.25 : 0)) return false
        const k = Math.round((z + grid.halfDepth) / spacing) * cols + Math.round((x + grid.halfWidth) / spacing)
        if (mapped[k] & excluded) return false
        const zone = land.zone(x, z)
        if (zone & (Zone.Water | Zone.Shore | Zone.Marsh | Zone.Forest | Zone.Rail | Zone.Building)) return false
        if (zone & Zone.Road && (!line || Math.abs(u) > run - 1)) return false
        if (Math.abs(land.height(x, z) - y) > (line ? 2 : 0.28)) return false
      }
    }
    return true
  }

  function place(w: Wall, kind: Detail, shelter = false) {
    const [x, z] = w.start
    const radius = kind === 'fire_hydrant' ? 0.48 : kind === 'bus_stop' ? 0.52 : 1.15
    const run = shelter ? 2.85 : radius, depth = shelter ? 1.42 : radius
    if (!clear(w, run, depth, kind)) return false
    const y = land.height(x, z)
    b.level = 0
    if (kind === 'bus_stop') busStop(w, y, shelter)
    else {
      if (kind === 'fire_hydrant') hydrant(w, y)
      else if (kind === 'transformer') {
        w.box(0, y + 4.95, 0, 0.27, 10.1, 0.27, 0x948e80)
        w.box(0, y + 10, 0, 0.16, 0.18, 2.5, 0x7d8584)
        transformer(w, y)
      } else wayside(w, y, kind === 'wayside_shrine')
      b.trunk(x, z, kind === 'fire_hydrant' || kind === 'transformer' ? 0.22 : 0.67)
    }
    land.reserveBuilding(w.point(-run, 0), w.point(run, 0), depth + 0.3)
    return true
  }

  // A mapped stop may mark the vehicle position in the carriageway. Keep its
  // station along the road but put passengers on a free shoulder.
  const placedStops: Point[] = []
  function placeMapped(x: number, z: number, kind: Detail, shelter = false) {
    if (kind === 'bus_stop' && placedStops.some(([u, v]) => (x - u) ** 2 + (z - v) ** 2 < 3 ** 2)) return
    const { at, distance, angle, width } = nearestRoad(world.roads, x, z)
    const dx = Math.sin(angle), dz = Math.cos(angle)
    const side = (z - at[1]) * dx - (x - at[0]) * dz > 0 ? -1 : 1
    const inRoad = kind === 'bus_stop' && distance < width / 2 + 3
    for (const sign of inRoad ? [side, -side] : [side]) {
      const px = inRoad ? at[0] + dz * sign * (width / 2 + 3.2) : x
      const pz = inRoad ? at[1] - dx * sign * (width / 2 + 3.2) : z
      const wall = new Wall(b, [px, pz], [px + sign * dx, pz + sign * dz])
      if (place(wall, kind, shelter) || shelter && place(wall, kind)) {
        if (kind === 'bus_stop') placedStops.push([x, z])
        return
      }
    }
  }
  for (const stop of stops) {
    if (Array.isArray(stop)) placeMapped(...stop, 'bus_stop', village)
    else placeMapped(stop.x, stop.z, 'bus_stop', stop.shelter ?? village)
  }
  for (const { x, z, kind } of landmarks) {
    if (kind === 'wayside_cross' || kind === 'fire_hydrant' || kind === 'bus_stop' || kind === 'transformer') {
      placeMapped(x, z, kind, kind === 'bus_stop' && village)
    }
  }
  if (!village) return

  const church = world.buildings.find(h => h.kind === 'church')
  const [cx, cz] = church ? center(church.footprint) : [0, 0]
  const verges: Verge[] = []
  for (const road of world.roads) {
    if (road.surface !== 'asphalt' || !/^(tertiary|residential|unclassified)$/.test(road.highway)) continue
    for (let i = 1; i < road.path.length; i++) {
      const span = clipped(road.path[i - 1], road.path[i], half)
      if (!span) continue
      const length = Math.hypot(span.dx, span.dz)
      if (length < 9) continue
      const count = Math.ceil(length / 90)
      const dx = span.dx / length, dz = span.dz / length
      for (let n = 0; n < count; n++) for (const side of [-1, 1]) {
        const offset = (road.width / 2 + 3.2) * side
        const x = span.x + span.dx * (n + 0.5) / count + dz * offset
        const z = span.z + span.dz * (n + 0.5) / count - dx * offset
        const rank = Math.hypot(x - cx, z - cz) + (road.highway === 'tertiary' ? 0 : 55)
        const wall = new Wall(b, [x, z], [x + dx * side, z + dz * side])
        verges.push({ wall, length: length / count, rank })
      }
    }
  }
  verges.sort((a, c) => a.rank - c.rank)
  const marked = (kind: string) => landmarks.some(p => p.kind === kind)
  if (b.style !== 'Heritage' && !stops.length && !marked('bus_stop')) verges.some(v => place(v.wall, 'bus_stop', true))
  if (!marked('wayside_shrine')) verges.some(v => place(v.wall, 'wayside_shrine'))
  if (!marked('wayside_cross')) verges.some(v => place(v.wall, 'wayside_cross'))
  const hydrants = landmarks.filter(p => p.kind === 'fire_hydrant')
  let lines = 0, drains = 0
  for (const { wall, length } of verges) {
    const [x, z] = wall.start
    const run = length / 2 - 3
    b.level = 0
    if (b.style !== 'Heritage' && lines < 4 && run >= 13 && clear(wall, run, 1.4, 'line')) {
      const start = wall.point(-run, 0), end = wall.point(run, 0)
      const path = [start, end]
      powerLine(path, land, b, half)
      grid.stroke(path, 18, i => { mapped[i] |= powerCorridor })
      if (!lines && !marked('transformer')) transformer(new Wall(b, start, end), land.height(...start))
      lines++
    } else if (drains < 4 && run >= 10 && clear(wall, 10, 1.7, 'drain')) {
      drain(wall, land)
      land.reserveBuilding(wall.point(-10, 0), wall.point(10, 0), 1.7)
      drains++
    } else if (b.style !== 'Heritage' && hydrants.length < 8 && !hydrants.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 125 ** 2)) {
      if (place(wall, 'fire_hydrant')) hydrants.push({ x, z, kind: 'fire_hydrant' })
    }
  }
}
