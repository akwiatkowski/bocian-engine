import { Wall } from './architecture/facade'
import type { Batch, Vec } from './batch'
import { Grid, Zone } from './land/grid'
import type { Land } from './terrain'
import { inside, random, type Point, type Ring, type World } from './world'
import { beds } from './yards/garden'

export interface TreeAttrs {
  species?: string | null
  genus?: string | null
  leaf?: string | null
  leafType?: string | null
  height?: number | string | null
}
type Tags = (string | null)[]
type PowerLine = Ring | { path: Ring; kind?: string; voltage?: number | string | null }

// Like forestLeaf, the tag arrays are parallel to the geometry, including nulls.
export interface SurveyLayers {
  landmarks?: { kind: string; x: number; z: number; height?: number | null }[]
  pitches?: Ring[]
  pitchSports?: Tags
  orchards?: Ring[]
  orchardProduce?: Tags
  vineyards?: Ring[]
  vineyardProduce?: Tags
  allotments?: Ring[]
  treeRows?: (Ring | (TreeAttrs & { path: Ring }))[]
  treeAttrs?: (TreeAttrs | null)[]
  powerLines?: PowerLine[]
  farmlandCrops?: Tags
}

const BLOCKED = Zone.Building | Zone.Water | Zone.Road | Zone.Rail
const STEEL = 0x7d8584, PAINT = 0xf5f2d9

export function buildSurvey(world: World, land: Land, b: Batch) {
  const half = world.sizeMeters / 2
  b.level = 0
  for (const { kind, x, z, height } of world.landmarks ?? []) {
    if (Math.max(Math.abs(x), Math.abs(z)) > half - 1 || land.zone(x, z) & BLOCKED) continue
    const y = land.height(x, z)
    if (kind === 'wayside_shrine') shrine(b, x, y, z)
    else if (kind === 'mast') mast(b, x, y, z, height && height > 2 ? height : 28)
    else continue
    reserveBase(land, b, x, z, 0.6)
  }
  for (const line of world.powerLines ?? []) powerLine(line, land, b, half)

  const { cols, rows, spacing, colors } = b.surface
  const grid = new Grid(cols, rows, spacing)
  const rng = random(64082)
  for (const kind of ['orchards', 'vineyards', 'allotments', 'pitches'] as const) {
    const rings = world[kind] ?? []
    for (let i = 0; i < rings.length; i++) {
      const ring = rings[i]
      const plot = layout(b, ring)
      if (!plot) continue
      const sport = world.pitchSports?.[i]?.toLowerCase()
      const court = sport === 'tennis' || sport === 'basketball'
      grid.fill(ring, k => {
        const x = (k % cols) * spacing - grid.halfWidth, z = Math.floor(k / cols) * spacing - grid.halfDepth
        if (land.zone(x, z) & BLOCKED) return
        const stripe = Math.floor((plot.axis.dx * x + plot.axis.dz * z) / 5) & 1
        if (kind === 'pitches') colors[k] = court ? 0xb77854 : stripe ? 0x669344 : 0x739f4e
        else colors[k] = kind === 'orchards' ? 0x80974c : 0x967447
      })
      b.level = 0
      if (kind === 'pitches') pitch(plot, ring, sport, land, half)
      else if (kind !== 'orchards') {
        const vineyard = kind === 'vineyards'
        const produce = world.vineyardProduce?.[i]
        // Metres between trellis sections or raised-bed groups. Leave paths around each bed.
        rowsInPlot(plot, ring, half, vineyard ? 3.6 : 6, vineyard ? 3 : 7, (x, z) => {
          const wall = new Wall(b, [x, z], [x + plot.axis.dx, z + plot.axis.dz])
          for (const u of [-1.9, 0, 1.9]) for (const d of [-1, 0, 1]) {
            const [a, c] = wall.point(u, d * (vineyard ? 0.5 : 1.65))
            if (Math.max(Math.abs(a), Math.abs(c)) > half || !inside(a, c, ring) || land.zone(a, c) & BLOCKED) return
          }
          const y = land.height(x, z)
          if (vineyard) vine(wall, y, produce)
          else beds(wall, y, rng)
        })
      }
    }
  }
  b.level = 0
}

function reserveBase(land: Land, b: Batch, x: number, z: number, radius: number) {
  b.trunk(x, z, radius)
  land.reserveBuilding([x - 0.1, z], [x + 0.1, z], Math.max(0.45, radius))
}

function shrine(b: Batch, x: number, y: number, z: number) {
  b.box(x, y + 0.1, z, 1.2, 0.48, 1.2, 0x958b79)
  b.box(x, y + 1.17, z, 0.78, 1.72, 0.78, 0xf4e5be)
  b.box(x, y + 1.48, z, 0.49, 0.72, 0.8, 0x374c60)
  b.box(x, y + 1.48, z, 0.065, 0.53, 0.82, 0xf7ca5e)
  b.box(x, y + 1.58, z, 0.32, 0.065, 0.82, 0xf7ca5e)
  for (const side of [-1, 1]) b.box(x + side * 0.28, y + 2.21, z, 0.74, 0.11, 1.17, 0xa4422d, 0, 0, -side * 0.62)
  b.box(x, y + 2.67, z, 0.06, 0.56, 0.06, 0x493a2b)
  b.box(x, y + 2.78, z, 0.33, 0.06, 0.06, 0x493a2b)
}

function mast(b: Batch, x: number, y: number, z: number, height: number) {
  b.box(x, y + height / 2, z, 0.35, height, 0.35, STEEL)
  for (const side of [-1, 1]) {
    b.box(x + side * 0.66, y + height - 1.6, z, 0.26, 1.73, 0.38, 0xd7d8ca)
    b.beam([x, y + 0.1, z], [x + side * 0.66, y, z], 0.5, 0.5, 0x959184)
  }
  b.box(x, y + height - 1.6, z, 1.4, 0.12, 0.12, STEEL)
  b.box(x, y + height - 0.16, z, 0.38, 0.32, 0.38, 0xcb3528)
}

// Orient planting and markings along the longest mapped edge. Project onto its
// unit vector and normal, not the world axes (including for partially visible lots).
interface Plot { axis: Wall; left: number; right: number; top: number; bottom: number }
function layout(b: Batch, ring: Ring): Plot | undefined {
  if (ring.length < 3) return
  let length = 0, dx = 0, dz = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x = ring[i][0] - ring[j][0], z = ring[i][1] - ring[j][1]
    const d = x * x + z * z
    if (d > length) { length = d; dx = x; dz = z }
  }
  if (!length) return
  const axis = new Wall(b, [0, 0], [dx, dz])
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const [x, z] of ring) {
    const u = x * axis.dx + z * axis.dz, d = z * axis.dx - x * axis.dz
    left = Math.min(left, u); right = Math.max(right, u)
    top = Math.min(top, d); bottom = Math.max(bottom, d)
  }
  if (right - left < 0.5 || bottom - top < 0.5) return
  return { axis, left, right, top, bottom }
}

function rowsInPlot({ axis, left, right, top, bottom }: Plot, ring: Ring, half: number, spacing: number, rowSpacing: number,
  plant: (x: number, z: number) => void) {
  const limit = half * (Math.abs(axis.dx) + Math.abs(axis.dz))
  const u0 = (left + right) / 2, d0 = (top + bottom) / 2
  const start = u0 + Math.ceil((Math.max(-limit, left + 1) - u0) / spacing) * spacing
  const first = d0 + Math.ceil((Math.max(-limit, top + 1) - d0) / rowSpacing) * rowSpacing
  for (let d = first; d <= Math.min(limit, bottom - 1); d += rowSpacing) {
    for (let u = start; u <= Math.min(limit, right - 1); u += spacing) {
      const [x, z] = axis.point(u, d)
      if (Math.max(Math.abs(x), Math.abs(z)) <= half && inside(x, z, ring)) plant(x, z)
    }
  }
}

// Use the same trunk occupancy, species models and seasonal crowns as wild trees.
export function plantRows(world: World, b: Batch, plant: (x: number, z: number, source: 'treeRow' | 'orchard', attrs?: TreeAttrs) => void) {
  const half = world.sizeMeters / 2
  for (const row of world.treeRows ?? []) {
    const path = Array.isArray(row) ? row : row.path
    const attrs = Array.isArray(row) ? undefined : row
    for (let i = 1; i < path.length; i++) {
      const span = clipped(path[i - 1], path[i], half)
      if (!span) continue
      const { x, z, dx, dz } = span
      const count = Math.max(1, Math.round(Math.hypot(dx, dz) / 7)) // nominal 7 m street-tree spacing
      for (let j = 0; j <= count; j++) plant(x + dx * j / count, z + dz * j / count, 'treeRow', attrs)
    }
  }
  world.orchards?.forEach((ring, i) => {
    const plot = layout(b, ring)
    if (!plot) return
    const attrs = { species: world.orchardProduce?.[i] }
    rowsInPlot(plot, ring, half, 5, 6, (x, z) => plant(x, z, 'orchard', attrs))
  })
}

function vine(w: Wall, y: number, produce: string | null | undefined) {
  const b = w.b
  b.level = 0
  w.box(0, y + 0.7, 0, 0.11, 1.72, 0.11, 0x846044)
  w.box(0, y + 1.25, 0, 3.6, 0.045, 0.05, 0x57534c)
  b.trunk(...w.start, 0.09)
  b.garden(...w.at(0, y + 1.25, 0), 1.84, 0.55, 0.42, 0x60812d, w.yaw)
  b.level = 1
  const fruit = produce?.includes('white') ? 0xadc74b : 0x513155
  for (const u of [-1, 1]) b.garden(...w.at(u, y + 0.94, 0.26 * u), 0.16, 0.24, 0.16, fruit)
}

function pitch({ axis, left, right, top, bottom }: Plot, ring: Ring, sport: string | undefined, land: Land, half: number) {
  const b = axis.b
  function stripe(a: Point, c: Point, boundary = false) {
    const span = clipped(a, c, half)
    if (!span) return
    const { x, z, dx, dz } = span
    const steps = Math.ceil(Math.hypot(dx, dz) / 1.5)
    let last: Vec | undefined
    for (let i = 0; i <= steps; i++) {
      const u = x + dx * i / steps, v = z + dz * i / steps
      if (land.zone(u, v) & BLOCKED || (!boundary && !inside(u, v, ring))) { last = undefined; continue }
      const p: Vec = [u, land.height(u, v) + 0.045, v]
      if (last) b.beam(last, p, 0.12, 0.03, PAINT)
      last = p
    }
  }
  for (let i = 0; i < ring.length; i++) stripe(ring[i], ring[(i + 1) % ring.length], true)
  if (sport !== 'soccer' && sport !== 'football') return
  const mid = (left + right) / 2, centre = (top + bottom) / 2
  // IFAB Laws of the Game, Law 1 (metres); shrink the markings for small pitches.
  const scale = Math.min(1, (right - left) / 90, (bottom - top) / 45)
  stripe(axis.point(mid, top), axis.point(mid, bottom))
  const circle = (t: number) => axis.point(mid + Math.cos(t) * 9.15 * scale, centre + Math.sin(t) * 9.15 * scale)
  for (let i = 0; i < 32; i++) stripe(circle(i * Math.PI / 16), circle((i + 1) * Math.PI / 16))
  for (const side of [-1, 1]) {
    const goal = (side === -1 ? left : right) - side * Math.max(0.5, (right - left) * 0.02)
    const radius = 3.66 * scale
    for (const depth of [5.5 * scale, 16.5 * scale]) {
      const line = goal - side * depth
      const a = centre - radius - depth, c = centre + radius + depth
      stripe(axis.point(goal, a), axis.point(line, a))
      stripe(axis.point(line, a), axis.point(line, c))
      stripe(axis.point(line, c), axis.point(goal, c))
    }
    const posts = [axis.point(goal, centre - radius), axis.point(goal, centre + radius)]
    if (posts.some(([x, z]) => Math.max(Math.abs(x), Math.abs(z)) > half || !inside(x, z, ring) || land.zone(x, z) & BLOCKED)) continue
    const bar = land.height(...axis.point(goal, centre)) + 2.44 * scale
    for (const [x, z] of posts) {
      b.beam([x, land.height(x, z), z], [x, bar, z], 0.12, 0.12, PAINT)
      b.trunk(x, z, 0.07)
    }
    axis.box(goal, bar, centre, 0.12, 0.12, radius * 2, PAINT)
  }
}

// Parametric line clipping (Liang-Barsky). Both endpoints can be kilometres
// outside the cell, so clip before allocating subdivisions or sampling the DEM.
function clipped([x, z]: Point, [u, v]: Point, half: number) {
  const dx = u - x, dz = v - z
  if ((!dx && !dz) || (!dx && Math.abs(x) > half) || (!dz && Math.abs(z) > half)) return
  let start = 0, end = 1
  if (dx) {
    const a = (-half - x) / dx, c = (half - x) / dx
    start = Math.max(start, Math.min(a, c)); end = Math.min(end, Math.max(a, c))
  }
  if (dz) {
    const a = (-half - z) / dz, c = (half - z) / dz
    start = Math.max(start, Math.min(a, c)); end = Math.min(end, Math.max(a, c))
  }
  if (end > start) return { x: x + start * dx, z: z + start * dz, dx: dx * (end - start), dz: dz * (end - start) }
}

export function powerPath(line: PowerLine) { return Array.isArray(line) ? line : line.path }

function powerLine(line: PowerLine, land: Land, b: Batch, half: number) {
  const path = powerPath(line)
  const transmission = !Array.isArray(line) && (line.kind === 'line' || Number(line.voltage) >= 110000)
  // Illustrative distribution and transmission geometry in metres, not rated clearances.
  const height = transmission ? 24 : 10, arm = transmission ? 3.3 : 1.25
  let previous: Wall | undefined
  for (let i = 1; i < path.length; i++) {
    const span = clipped(path[i - 1], path[i], half - arm)
    if (!span) { previous = undefined; continue }
    const { x, z, dx, dz } = span
    const count = Math.ceil(Math.hypot(dx, dz) / (transmission ? 140 : 45))
    if (previous && Math.hypot(previous.start[0] - x, previous.start[1] - z) > 0.01) previous = undefined
    for (let j = previous ? 1 : 0; j <= count; j++) {
      const u = x + dx * j / count, v = z + dz * j / count
      const y = land.height(u, v)
      const pole = new Wall(b, [u, v], [u + dx, v + dz])
      if (!(land.zone(u, v) & BLOCKED)) {
        const width = transmission ? 0.55 : 0.21
        b.box(u, y + height / 2 - 0.1, v, width, height + 0.2, width, transmission ? STEEL : 0x846752)
        pole.box(0, y + height, 0, 0.16, 0.18, arm * 2, STEEL)
        reserveBase(land, b, u, v, width)
      } else if (j > 0 && j < count) continue
      if (previous) {
        const [a, c] = previous.start
        const rise = land.height(a, c) + height, length = Math.hypot(u - a, v - c)
        // Small-sag parabolic approximation (CIGRE TB 324), 2% midspan drop.
        const sag = Math.min(height / 4, length * 0.02)
        const steps = Math.max(2, Math.ceil(length / 6))
        for (const offset of [-arm, 0, arm]) {
          const start = previous.at(0, rise, offset), end = pole.at(0, y + height, offset)
          let last = start
          for (let k = 1; k <= steps; k++) {
            const t = k / steps
            const p: Vec = [start[0] + (end[0] - start[0]) * t, rise + (end[1] - rise) * t - 4 * sag * t * (1 - t), start[2] + (end[2] - start[2]) * t]
            b.beam(last, p, 0.045, 0.045, 0x3c3936, undefined, 'wire')
            last = p
          }
        }
      }
      previous = pole
    }
  }
}
