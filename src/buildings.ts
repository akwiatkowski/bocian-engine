import type { Batch } from './batch'
import { Zone, type Land } from './terrain'
import { inside, random, type Building, type Ring, type World } from './world'
import type { Entrance } from './entrance'
import { church } from './architecture/church'
import { approach } from './architecture/approach'
import { extend, indexPlots } from './architecture/extensions'
import { design, type Design } from './architecture/design'
import { facade, Wall } from './architecture/facade'
import { roof, type Span } from './architecture/roof'

export function buildBuildings(world: World, land: Land, b: Batch, buildings: Building[] = world.buildings) {
  const entrances: Entrance[] = []
  const wallsXZ: Ring[] = []
  const streets = streetSegments(world.roads)
  const plots = indexPlots(world)
  for (const building of buildings) {
    // Normalise to clockwise in x,z: local +depth always faces outwards.
    const ring: Ring = []
    for (const p of building.footprint) {
      const previous = ring[ring.length - 1]
      if (!previous || Math.hypot(previous[0] - p[0], previous[1] - p[1]) > 0.02) ring.push(p)
    }
    if (ring.length < 3) continue
    const first = ring[0], last = ring[ring.length - 1]
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.02) ring.pop()
    let area = 0
    for (let i = 0; i < ring.length; i++) {
      const [x, z] = ring[i], [u, v] = ring[(i + 1) % ring.length]
      area += (x * v - z * u) / 2
    }
    if (Math.abs(area) < 1) continue
    if (area > 0) ring.reverse()
    const walls = ring.map((point, i) => new Wall(b, point, ring[(i + 1) % ring.length]))
    const span = measure(walls)
    const [x, z] = span.centre
    const seed = Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(z * 100), 19349663)
    const variation = random(seed)
    const district = random(Math.imul(Math.floor(x / 86), 73856093) ^ Math.imul(Math.floor(z / 86), 19349663))
    const style = design(building, Math.abs(area), span.width, variation, b, district())
    const front = frontage(walls, streets, span, style, land, ring, world.sizeMeters/2-2)

    // Keep a level threshold above the highest wall contact. Sink the stone
    // plinth past the lower contours rather than bending the house to fit.
    let low = Infinity, high = -Infinity
    for (const wall of walls) {
      const count = Math.ceil(wall.width / 2)
      for (let i = 0; i < count; i++) {
        const distance = wall.width * i / count
        const height = land.height(wall.start[0] + distance * wall.dx, wall.start[1] + distance * wall.dz)
        low = Math.min(low, height)
        high = Math.max(high, height)
      }
    }
    // Include interior terrain crests, not only the wall contacts. A hillside
    // crossing the footprint must never protrude through the finished floor.
    const spacing = world.terrain.resolution
    const radius = Math.hypot(span.width,span.length)/2
    for (let z0=Math.ceil((z-radius)/spacing)*spacing;z0<=z+radius;z0+=spacing) {
      for (let x0=Math.ceil((x-radius)/spacing)*spacing;x0<=x+radius;x0+=spacing) {
        const rise=land.height(x0,z0)
        if (rise>high && inside(x0,z0,ring)) high=rise
      }
    }
    const floor = high + (style.shed ? 0.08 : 0.23)
    const porch = style.house ? extend(walls, front, span.centre, style, floor, plots, land) : 0
    if (((!style.workshop || building.kind==='workshop') && front.width>=1.35) || style.church) {
      const u=front.door(style)
      const width=Math.min(style.church ? 1.94 : 1.28,front.width-0.28)
      front.opening={u,width}
      const origin=front.point(u,0)
      // The exterior and the lazily furnished room need the very same apertures.
      const windows = walls.map(wall => wall.windows ??= [])
      entrances.push({ring,windows,origin,yaw:front.yaw,floor:floor+0.055,width,
        height:(style.church ? style.height : style.height/style.floors)-0.055,kind:building.kind,era:style.era,
        wood:style.wood,trim:style.trim,derelict:b.derelict,seed})
      // One open polyline around the perimeter; the hinged leaf fills the gap.
      const index=walls.indexOf(front)
      wallsXZ.push([front.point(u+width/2,0), ...ring.slice(index+1), ...ring.slice(0,index+1), front.point(u-width/2,0)])
      land.reservePath(origin,front.point(u,porch+2.6),width/2+0.45)
    } else wallsXZ.push([...ring,ring[0]])
    // Keep landmarks and long halls intact. A recessed wall lets the distant
    // window cards remain visible without rebuilding their openings.
    const simplify=!style.church && span.length<48
    if (simplify) {
      b.anchorX=x
      b.anchorZ=z
      b.level=0
      b.layer='proxy'
      for (const w of walls) {
        const top=floor+style.height
        b.quad(w.at(0,low-0.54,-0.025),w.at(w.width,low-0.54,-0.025),
          w.at(w.width,top,-0.025),w.at(0,top,-0.025),style.wall)
      }
      b.layer='detail'
    }
    for (const wall of walls) facade(wall, style, low - 0.54, floor, wall === front, land.height, variation, porch)
    if (simplify) b.layer='skyline'
    roof(walls, ring, span, style, floor + style.height, front, variation)
    b.layer='local'
    if (style.church) church(walls, front, style, floor, land.height)
    approach(front, style, land, world, porch)
    // Locate sounds on the facade even in scenes without walkable interiors.
    if (!b.derelict && (style.church || style.house)) {
      const [x,z] = front.point(front.width/2,0)
      if (style.church) b.soundSites.bells.push([x,floor+style.height+5,z]) // m, tower above the nave
      else b.soundSites.homes.push([x,floor+0.6,z]) // m, dog at the doorstep
    }
  }
  b.level = 0
  return {entrances,wallsXZ}
}

// The longest uninterrupted wall usually gives the direction of local
// construction more accurately than the covariance of a notched outline.
function measure(walls: Wall[]): Span {
  let longest = walls[0]
  for (const wall of walls) if (wall.width > longest.width) longest = wall
  const { dx, dz } = longest
  let left = Infinity, right = -Infinity, near = Infinity, far = -Infinity
  for (const { start: [x, z] } of walls) {
    const u = x * dx + z * dz, v = z * dx - x * dz
    left = Math.min(left, u)
    right = Math.max(right, u)
    near = Math.min(near, v)
    far = Math.max(far, v)
  }
  const u = (left + right) / 2, v = (near + far) / 2
  const centre: [number, number] = [dx * u - dz * v, dz * u + dx * v]
  const length = right - left, width = far - near
  if (length < width) return { centre, length: width, width: length, dx: -dz, dz: dx }
  return { centre, length, width, dx, dz }
}

interface Street {
  x: number
  z: number
  dx: number
  dz: number
  inverseLengthSquared: number
  weight: number
}

function streetSegments(roads: World['roads']) {
  const segments: Street[] = []
  for (const { path, highway } of roads) {
    let weight = 1
    if (highway === 'service') weight = 1.24
    if (/^(track|path|footway|cycleway)$/.test(highway)) weight = 2.4
    for (let i = 1; i < path.length; i++) {
      const [x, z] = path[i - 1]
      const dx = path[i][0] - x, dz = path[i][1] - z
      const lengthSquared = dx * dx + dz * dz
      if (lengthSquared > 0) segments.push({ x, z, dx, dz, inverseLengthSquared: 1 / lengthSquared, weight })
    }
  }
  return segments
}

function frontage(walls: Wall[], streets: Street[], span: Span, style:Design, land:Land, ring:Ring, edge:number) {
  let front = walls[0], best = Infinity, hasAccess = false
  for (const wall of walls) {
    const u=wall.door(style)
    // Reject party walls and narrow notches even when a road runs behind them.
    const accessible = wall.width>=1.68 && [-0.38,0,0.38].every(offset=>{
      const [x,z]=wall.point(u+offset,1.3)
      return Math.max(Math.abs(x),Math.abs(z)) < edge
        && inside(...wall.point(u+offset,-0.87),ring)
        && !((land.zone(x,z) | land.zone(...wall.point(u+offset,0.5))) & (Zone.Water | Zone.Building | Zone.Rail))
    })
    if (!accessible) {
      if (!hasAccess && wall.width>front.width) front=wall
      continue
    }
    if (!hasAccess || (best===Infinity && wall.width>front.width)) front=wall
    hasAccess=true
    const [x, z] = wall.point(u, 0)
    // A church normally presents the gable, not the side of its nave.
    const flank = style.church && Math.abs(wall.dx * span.dx + wall.dz * span.dz) > 0.6
    const penalty = flank ? 8 : 1 + 1.8 / wall.width
    for (const road of streets) {
      const u = x - road.x, v = z - road.z
      const t = Math.max(0, Math.min(1, (u * road.dx + v * road.dz) * road.inverseLengthSquared))
      const dx = road.dx * t - u, dz = road.dz * t - v
      const outward = dz * wall.dx - dx * wall.dz
      if (outward <= 0) continue
      const distanceSquared = dx * dx + dz * dz
      if (distanceSquared > best * best) continue
      const score = distanceSquared * road.weight * penalty / outward
      if (score < best) {
        best = score
        front = wall
      }
    }
  }
  return front
}
