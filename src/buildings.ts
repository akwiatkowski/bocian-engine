import type { Batch } from './batch'
import type { Land } from './terrain'
import { random, type Ring, type World } from './world'
import { church } from './architecture/church'
import { approach } from './architecture/approach'
import { extend, indexPlots } from './architecture/extensions'
import { design } from './architecture/design'
import { facade, Wall } from './architecture/facade'
import { roof, type Span } from './architecture/roof'

export function buildBuildings(world: World, land: Land, b: Batch) {
  const streets = streetSegments(world.roads)
  const plots = indexPlots(world)
  for (const building of world.buildings) {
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
    const front = frontage(walls, streets, span, style.church)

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
    const floor = high + (style.shed ? 0.08 : 0.23)
    const porch = style.house ? extend(walls, front, span.centre, style, floor, plots, land) : 0
    for (const wall of walls) facade(wall, style, low - 0.54, floor, wall === front, land.height, variation, porch)
    roof(walls, ring, span, style, floor + style.height, front, variation)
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

function frontage(walls: Wall[], streets: Street[], span: Span, church: boolean) {
  let front = walls[0], best = Infinity
  for (const wall of walls) {
    if (best === Infinity && wall.width > front.width) front = wall
    if (wall.width < 1.68) continue
    const [x, z] = wall.point(wall.width / 2, 0)
    // A church normally presents the gable, not the side of its nave.
    const flank = church && Math.abs(wall.dx * span.dx + wall.dz * span.dz) > 0.6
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
