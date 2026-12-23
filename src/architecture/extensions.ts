import { Zone, type Land } from '../terrain'
import { inside, type Point, type Ring, type World } from '../world'
import { IRON, STONE, type Design } from './design'
import { Wall } from './facade'

const BLOCKED = Zone.Building | Zone.Water | Zone.Marsh | Zone.Road | Zone.Rail | Zone.Forest
const LENGTH = 5.6 // one-car garage, metres along the house wall
const WIDTH = 3.5

// Discard distant parcels before doing a point-in-polygon test. Strip indexing
// avoids allocating a grid over very large open fields.
type Parcel = { ring: Ring; west: number; east: number }
const STRIP = 48 // metres
export function indexPlots(world: World) {
  const strips = new Map<number, Parcel[]>()
  for (const { footprint: ring } of world.plots ?? []) {
    if (ring.length < 3) continue
    let west = Infinity, east = -Infinity, north = Infinity, south = -Infinity
    for (const [x, z] of ring) {
      west = Math.min(west, x)
      east = Math.max(east, x)
      north = Math.min(north, z)
      south = Math.max(south, z)
    }
    const plot = { ring, west, east }
    for (let i = Math.floor(north / STRIP); i <= Math.floor(south / STRIP); i++) {
      const row = strips.get(i)
      if (row) row.push(plot)
      else strips.set(i, [plot])
    }
  }
  return strips
}

// Sample the extension and a margin on the same half-metre mask as paths and fences.
function fits(wall: Wall, from: number, to: number, depth: number, floor: number, land: Land, plot?: Ring) {
  const { start, dx, dz } = wall
  const across = Math.ceil((to - from) / 0.45), out = Math.ceil(depth / 0.45)
  for (let i = 0; i <= across; i++) {
    const u = from + (to - from) * i / across
    for (let j = 1; j <= out; j++) {
      const d = j * depth / out
      const x = start[0] + dx * u - dz * d, z = start[1] + dz * u + dx * d
      if (land.zone(x, z) & BLOCKED || (plot && !inside(x, z, plot))) return false
      const drop = floor - land.height(x, z)
      if (drop < 0.04 || drop > 0.65) return false
    }
  }
  return true
}

export function extend(walls: Wall[], front: Wall, centre: Point, style: Design, floor: number, plots: Map<number, Parcel[]>, land: Land) {
  if (front.width < 3.3) return 0
  const { b } = front
  const garage = b.style !== 'Heritage' && (style.repair === 'renovated' || style.era === 'Contemporary')
  const porch = Math.abs(style.scar) < (b.style === 'Heritage' || b.style === 'Nordic' ? 0.22 : 0.15)
  if (!garage && !porch) return 0
  const row = plots.get(Math.floor(centre[1] / STRIP))
  const plot = row?.find(p => centre[0] >= p.west && centre[0] <= p.east && inside(...centre, p.ring))?.ring
  if (garage && plot) {
    for (const side of walls) {
      const right = side.start === front.end
      if (!right && side.end !== front.start) continue
      if (side.width < LENGTH + 0.76 || Math.abs(front.dx * side.dx + front.dz * side.dz) > 0.1) continue
      const start = right ? 0.38 : side.width - LENGTH - 0.38
      // Leave space to pull out, not just space for the building itself.
      if (!fits(side, start - (right ? 2.8 : 0.25), start + LENGTH + (right ? 0.25 : 2.8), WIDTH + 0.43, floor, land, plot)) continue
      addGarage(side, start, right, floor, land, style)
      return 0
    }
  }
  const x = front.door(style)
  const depth = 1.65
  if (!porch || !fits(front, x - 1.5, x + 1.5, depth + 0.35, floor, land, plot)) return 0
  land.reservePath(front.point(x, 0), front.point(x, depth), 1.53)
  b.level = 0
  const pitch = 0.15
  front.box(x, floor + 2.51, 0.9, 2.84, 0.16, 2.02, style.roof, pitch)
  front.snow(x, floor + 2.59, 0.9, 2.84, 2.02, style.snow, pitch)
  front.box(x, floor + 2.29, depth, 2.7, 0.13, 0.16, style.trim)
  for (const sign of [-1, 1]) {
    const u = x + sign * 1.16
    const [px, pz] = front.point(u, depth)
    const bottom = land.height(px, pz) - 0.18
    const height = floor + 2.29 - bottom
    front.box(u, bottom + height / 2, depth, 0.17, height, 0.17, style.wood)
    b.trunk(px, pz, 0.12)
    b.level = 1
    front.box(u, bottom + 0.38, depth, 0.3, 0.79, 0.3, STONE)
    b.beam(front.at(u, floor + 1.68, depth), front.at(u - sign * 0.54, floor + 2.27, depth), 0.093, 0.106, style.wood)
    b.level = 0
  }
  return depth
}

function addGarage(side: Wall, start: number, right: boolean, floor: number, land: Land, style: Design) {
  const { b } = side
  const end = start + LENGTH, centre = start + LENGTH / 2
  const u = right ? start : end
  const face = new Wall(b, side.point(u, right ? 0 : WIDTH), side.point(u, right ? WIDTH : 0))
  side.garage = [start, end]
  // Reserve the new footprint for landing and vegetation; trunks stop a walking camera.
  for (let i = 0; i < 3; i++) {
    const d = WIDTH * (i + 0.5) / 3
    land.reserveBuilding(side.point(start + 0.35, d), side.point(end - 0.35, d), 0.65)
    for (let j = 0; j < 5; j++) b.trunk(...side.point(start + LENGTH * (j + 0.5) / 5, d), 0.59)
  }
  land.reservePath(face.point(WIDTH / 2, 0), face.point(WIDTH / 2, 2.72), 1.67)
  const apron = face.point(WIDTH / 2, 2.72)
  const base = floor - 0.16
  b.level = 0
  side.box(centre, base + 0.79, WIDTH / 2, LENGTH, 3.02, WIDTH, b.derelict ? style.wall : 0xd4cbb9)
  side.box(centre, base + 2.38, WIDTH / 2, LENGTH + 0.32, 0.17, WIDTH + 0.27, IRON)
  side.snow(centre, base + 2.465, WIDTH / 2, LENGTH + 0.32, WIDTH + 0.27, style.snow * 1.35)
  face.panel(WIDTH / 2, base + 1.04, 0.023, 2.96, 2.22, IRON)
  face.panel(WIDTH / 2, base + 1.02, 0.043, 2.77, 2.06, style.wood)
  b.level = 1
  b.beam(face.at(WIDTH / 2, base, 0), face.at(WIDTH / 2, land.height(...apron), 2.72), 2.95, 0.11, 0xa39e92)
  for (let i = 1; i < 7; i++) face.panel(WIDTH / 2, base + i * 0.29, 0.058, 2.77, 0.038, IRON)
  face.box(WIDTH / 2, base + 0.88, 0.09, 0.27, 0.06, 0.07, 0xbbbab2)
}
