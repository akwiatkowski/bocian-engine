import { ShapeUtils, Vector2 } from 'three'
import type { Batch, Vec } from '../batch'
import { random, type Height, type Point, type Ring, type World } from '../world'
import { Grid, Zone } from './grid'

const PAVING = {
  asphalt: 0x757675, concrete: 0xaba99f, paint: 0xe9e5d1, gravel: 0xb9a689,
  track: 0x9e8e67, soil: 0x957c58, verge: 0x998e74, rumble: 0xe0b448,
  steel: 0x66696b, rail: 0xb1b1a8, timber: 0x675342, ballast: 0x857f77,
}
const PLATFORM = 0.83
const RAIL_OFFSET = 0.75

export function buildTransport(world: World, b: Batch, grid: Grid, grade: Height, shore: Height, zone: Height, heights: Float32Array) {
  const heritage = b.style==='Heritage', reclaimed = b.style==='Rewilded'
  const growth = random(16383) // separate from the architectural seed
  for (const road of world.roads) {
    const { width, path, highway, surface } = road
    const half = width / 2
    const paved = !heritage && (surface === 'asphalt' || surface === 'concrete' || surface === 'paving_stones')
    const snow = b.season === 'winter'
    const cleared = paved && (width >= 5 || highway === 'residential')
    const color = snow ? (cleared ? 0x9ca5aa : 0xe0e7eb)
      : reclaimed ? 0x757555 : b.derelict ? 0x766e5e
      : paved ? (surface === 'asphalt' ? PAVING.asphalt : PAVING.concrete)
      : surface === 'gravel' ? PAVING.gravel : PAVING.soil
    const major = paved && width >= 6 && !reclaimed
    const track = highway === 'track' || (!paved && width >= 2.4)
    const top = 0.065 + Math.min(width, 10) * 0.006
    const kerb = paved && (highway === 'residential' || highway === 'footway')
    spans(grid, grade, path, 2.45, (a, c) => {
      b.level = 0
      const bridge = atWater(shore, a, half) || atWater(shore, c, half)
      const middleA = a.point(0, top + 0.025), middleC = c.point(0, top + 0.025)
      for (const side of [-1, 1]) {
        const edgeA = a.point(half * side, top), edgeC = c.point(half * side, top)
        if (paved) b.pavement(middleA, middleC, edgeC, edgeA, color)
        else b.quad(middleA, middleC, edgeC, edgeA, color)
        const outside = side * (half + (paved ? 0.27 : 0.42))
        if (!bridge) b.quad(edgeA, edgeC, c.point(outside, -0.035), a.point(outside, -0.035), PAVING.verge)
        if (snow && !bridge) {
          // The plough pushes the snow to either side. Leave gaps at junctions.
          const verge = side*(half+0.58)
          if (cleared && !(zone(a.x+a.nx*verge*1.6,a.z+a.nz*verge*1.6) & (Zone.Road | Zone.Rail))) {
            const point = a.point(verge,0.07)
            const rise = 0.25+0.1*Math.sin(a.distance/4)
            b.blob(...point,1.58,rise,0.62,0xe5edf6,Math.atan2(a.nx,a.nz))
          }
          b.level=1
          const rut = side*Math.min(0.78,half*0.52)
          b.quad(a.point(rut-0.18,top+0.04),c.point(rut-0.18,top+0.04),
            c.point(rut+0.18,top+0.04),a.point(rut+0.18,top+0.04),cleared ? 0x7d848a : 0xb7c5d2)
          b.level=0
        } else if (major) {
          const paint = (half - 0.22) * side
          b.beam(a.point(paint, top + 0.018), c.point(paint, top + 0.018), 0.105, 0.018, PAVING.paint)
        } else if (kerb && !bridge && !(zone(a.x + a.nx * side * (half + 1.6), a.z + a.nz * side * (half + 1.6)) & (Zone.Rail | Zone.Road))) {
          b.level = 1
          const offset = (half + 0.06) * side
          b.beam(a.point(offset, top - 0.034), c.point(offset, top - 0.034), 0.15, 0.13, PAVING.concrete)
          b.level = 0
        } else if (track) {
          const rut = Math.min(0.81, half * 0.55) * side
          b.quad(a.point(rut - 0.18, top + 0.036), c.point(rut - 0.18, top + 0.036),
            c.point(rut + 0.18, top + 0.036), a.point(rut + 0.18, top + 0.036), PAVING.track)
        }
      }
      if (major) {
        // Keep a 3 m stripe / 6 m gap cadence through bends and short OSM edges.
        const start = Math.floor(c.distance / 9) * 9
        const length = c.distance - a.distance
        const from = Math.max(0, (start - a.distance) / length)
        const to = Math.min(1, (start + 3 - a.distance) / length)
        if (from < to) {
          const dx = c.x - a.x, dz = c.z - a.z, dy = middleC[1] - middleA[1]
          b.beam([a.x + dx * from, middleA[1] + 0.018 + dy * from, a.z + dz * from],
            [a.x + dx * to, middleA[1] + 0.018 + dy * to, a.z + dz * to], 0.135, 0.018, PAVING.paint)
        }
      }
      if (!bridge && b.derelict && growth() < (reclaimed ? 0.87 : 0.29)) {
        // Cracked asphalt gives way to woody growth from the edges inwards.
        b.level=1
        const side = growth()>0.5 ? 1 : -1
        const offset = side*half*(0.5+growth()*0.5)
        const crack = a.point(offset,top+0.044)
        b.beam(crack,c.point(-offset*growth(),top+0.044),0.055,0.014,0x443f34)
        const [x,y,z] = crack
        const size = (reclaimed ? 0.42 : 0.12)*(1+growth())
        b.blob(x,y,z,size*1.5,size,size, snow ? 0xc9d1c9 : 0x62783f)
        if (reclaimed && Math.abs(offset)>1.4 && growth()<0.18) {
          b.cone(x,y+0.96,z,0.09,2.1,0x64473b)
          b.trunk(x,z,0.09)
          b.blob(x,y+1.85,z,0.68,1.15,0.71,snow ? 0xabbcab : 0x668042)
        }
        b.level=0
      }
      if (bridge) drawBridge(b, a, c, half, top)
    })
    // Round the exposed wedges at junctions between separate ways.
    if (path.length > 1) {
      b.level = 0
      for (const [x, z] of [path[0], path[path.length - 1]]) {
        if (Math.abs(x) > grid.halfWidth || Math.abs(z) > grid.halfDepth) continue
        const centre: Vec = [x, grade(x, z) + top - 0.008, z]
        let last: Vec = [x + half, grade(x + half, z) + top - 0.018, z]
        for (let j = 1; j <= 12; j++) {
          const u = x + half * Math.cos(j * Math.PI / 6), v = z + half * Math.sin(j * Math.PI / 6)
          const next: Vec = [u, grade(u, v) + top - 0.018, v]
          b.tri(centre, last, next, color)
          last = next
        }
      }
    }
  }
  for (const { path, electrified } of world.rails) {
    spans(grid, grade, path, 2.7, (a, c) => {
      b.level = 0
      const crossing = (zone((a.x + c.x) / 2, (a.z + c.z) / 2) & Zone.Road) !== 0
      const bridge = atWater(shore, a, 2) || atWater(shore, c, 2)
      const bed = crossing ? 0.227 : 0.09
      b.quad(a.point(-1.45, bed), c.point(-1.45, bed), c.point(1.45, bed), a.point(1.45, bed), crossing ? 0x56595a : PAVING.ballast)
      for (const side of [-1, 1]) {
        const outer = 2.03 * side, inner = 1.45 * side
        b.quad(a.point(inner, bed), c.point(inner, bed), c.point(outer, 0), a.point(outer, 0), PAVING.ballast)
        const rail = RAIL_OFFSET * side
        b.beam(a.point(rail, 0.218), c.point(rail, 0.218), 0.087, 0.112, PAVING.steel)
        b.level = 1
        b.beam(a.point(rail, 0.28), c.point(rail, 0.28), 0.084, 0.022, PAVING.rail)
        b.level = 0
      }
      if (bridge) drawBridge(b, a, c, 2.04, 0.01)
      if (!crossing) {
        b.level = 1
        const spacing = 0.67
        for (let d = Math.ceil(a.distance / spacing) * spacing; d < c.distance; d += spacing) {
          const t = (d - a.distance) / (c.distance - a.distance)
          const sleeper = new Section(grade, a.x + (c.x - a.x) * t, a.z + (c.z - a.z) * t, a.nx, a.nz, d)
          b.beam(sleeper.point(-1.29, 0.13), sleeper.point(1.29, 0.13), 0.23, 0.098, PAVING.timber)
        }
      }
    })
    if (electrified && !heritage) drawOverhead(b, grid, path, grade, zone)
  }
  for (const { area, path } of world.platforms) {
    drawPlatform(b, grid, grade, path, area)
    const raise = (i: number) => {
      const x = (i % grid.cols) * grid.step - grid.halfWidth
      const z = Math.floor(i / grid.cols) * grid.step - grid.halfDepth
      heights[i] = grade(x, z) + PLATFORM
    }
    if (area) grid.fill(path, raise)
    else grid.stroke(path, 1.6, raise)
  }
  b.level = 0
}

// A cross-section shared by adjacent strips. The bisector at each bend keeps
// kerbs, paint and rails joined without leaving triangular holes on the outside.
class Section {
  constructor(private grade: Height, readonly x: number, readonly z: number,
    readonly nx: number, readonly nz: number, readonly distance: number) {}

  point(offset: number, rise: number): Vec {
    const x = this.x + offset * this.nx, z = this.z + offset * this.nz
    return [x, this.grade(x, z) + rise, z]
  }
}

function join(path: Ring, index: number, nx: number, nz: number): Point {
  if (index === 0 || index === path.length - 1) return [nx, nz]
  const [x, z] = path[index]
  const dx = x - path[index - 1][0], dz = z - path[index - 1][1]
  const ux = path[index + 1][0] - x, uz = path[index + 1][1] - z
  const a = Math.hypot(dx, dz), c = Math.hypot(ux, uz)
  if (!a || !c) return [nx, nz]
  const dot = (dx * ux + dz * uz) / (a * c)
  const scale = 1 / Math.max(0.55, 1 + dot)
  return [(-dz / a - uz / c) * scale, (dx / a + ux / c) * scale]
}

function spans(grid: Grid, grade: Height, path: Ring, spacing: number, draw: (a: Section, c: Section) => void) {
  let distance = 0
  for (let j = 1; j < path.length; j++) {
    const [x, z] = path[j - 1]
    const dx = path[j][0] - x, dz = path[j][1] - z
    const length = Math.hypot(dx, dz)
    if (!length) continue
    const start = distance
    distance += length
    // Intersect parametric intervals before subdividing, including ways whose
    // two endpoints are both outside the tile.
    let from = 0, to = 1
    if (!dx && Math.abs(x) > grid.halfWidth || !dz && Math.abs(z) > grid.halfDepth) continue
    if (dx) {
      const u = (-grid.halfWidth - x) / dx, v = (grid.halfWidth - x) / dx
      from = Math.max(from, Math.min(u, v)); to = Math.min(to, Math.max(u, v))
    }
    if (dz) {
      const u = (-grid.halfDepth - z) / dz, v = (grid.halfDepth - z) / dz
      from = Math.max(from, Math.min(u, v)); to = Math.min(to, Math.max(u, v))
    }
    if (from >= to) continue
    const nx = -dz / length, nz = dx / length
    const [ax, az] = join(path, j - 1, nx, nz), [cx, cz] = join(path, j, nx, nz)
    const steps = Math.ceil(length * (to - from) / spacing)
    let a = new Section(grade, x + dx * from, z + dz * from, from ? nx : ax, from ? nz : az, start + from * length)
    for (let k = 1; k <= steps; k++) {
      const t = from + (to - from) * k / steps
      const end = k === steps && to === 1
      const c = new Section(grade, x + dx * t, z + dz * t, end ? cx : nx, end ? cz : nz, start + t * length)
      draw(a, c)
      a = c
    }
  }
}

function atWater(shore: Height, a: Section, half: number) {
  const dx = a.nx * half, dz = a.nz * half
  return Math.min(shore(a.x, a.z), shore(a.x + dx, a.z + dz), shore(a.x - dx, a.z - dz)) < 3.6
}

function drawBridge(b: Batch, a: Section, c: Section, half: number, top: number) {
  const edge = half + 0.16
  b.level = 0
  b.quad(a.point(-edge, top - 0.38), c.point(-edge, top - 0.38), c.point(edge, top - 0.38), a.point(edge, top - 0.38), 0x77736a)
  for (const side of [-edge, edge]) {
    b.beam(a.point(side, top - 0.125), c.point(side, top - 0.125), 0.37, 0.52, PAVING.concrete)
    b.beam(a.point(side, top + 1.03), c.point(side, top + 1.03), 0.095, 0.09, 0x496064)
    const [x, y, z] = a.point(side, top)
    b.box(x, y + 0.55, z, 0.091, 1.04, 0.091, 0x496064)
    b.level = 1
    b.beam(a.point(side, top + 0.58), c.point(side, top + 0.58), 0.065, 0.054, 0x64787b)
    b.level = 0
  }
  if (Math.floor(a.distance / 14) !== Math.floor(c.distance / 14)) {
    b.beam(a.point(-half, top - 2.3), a.point(half, top - 2.3), 0.66, 4.0, 0x938f82)
  }
}

function drawOverhead(b: Batch, grid: Grid, path: Ring, grade: Height, zone: Height) {
  let previous = -Infinity
  spans(grid, grade, path, 43, (a, c) => {
    b.level = 1
    b.beam(a.point(0, 5.85), c.point(0, 5.85), 0.037, 0.037, 0x403f3c)
    const start = a.point(0, 6.94), end = c.point(0, 6.94)
    const mid: Vec = [(a.x + c.x) / 2, (start[1] + end[1]) / 2 - 0.52, (a.z + c.z) / 2]
    b.beam(start, mid, 0.035, 0.035, 0x524f49)
    b.beam(mid, end, 0.035, 0.035, 0x524f49)
    b.box(mid[0], mid[1] - 0.29, mid[2], 0.031, 0.58, 0.031, 0x524f49)
    if (a.distance - previous < 27) return
    for (const side of [3.28, -3.28, 5.5, -5.5, 8.6, -8.6]) {
      const [x, y, z] = a.point(side, 0)
      if (zone(x, z) & (Zone.Road | Zone.Rail | Zone.Water | Zone.Building)) continue
      previous = a.distance
      b.level = 0
      b.box(x, y + 3.62, z, 0.19, 7.6, 0.22, 0x838981)
      b.beam(a.point(side, 6.78), a.point(0, 6.94), 0.085, 0.092, PAVING.steel)
      b.level = 1
      b.beam(a.point(side, 5.06), a.point(0, 6.94), 0.07, 0.07, PAVING.steel)
      b.beam(a.point(0, 6.94), a.point(0, 5.85), 0.052, 0.052, 0x464e4a)
      b.box(x, y + 0.32, z, 0.44, 0.78, 0.44, PAVING.concrete)
      b.box(x, y + 2.2, z, 0.22, 0.32, 0.25, PAVING.rumble)
      break
    }
  })
}

function drawPlatform(b: Batch, grid: Grid, grade: Height, path: Ring, area: boolean) {
  if (path.length < 2) return
  b.level = 0
  const boundary = area ? [...path, path[0]] : path
  let winding = 0
  if (area) {
    const points = path.map(([x, z]) => new Vector2(x, z))
    winding = Math.sign(ShapeUtils.area(points))
    for (const [i, j, k] of ShapeUtils.triangulateShape(points, [])) {
      platformTop(b, grid, grade, path[i], path[j], path[k])
    }
  }
  spans(grid, grade, boundary, 2.7, (a, c) => {
    if (!area) b.quad(a.point(-1.6, PLATFORM), c.point(-1.6, PLATFORM), c.point(1.6, PLATFORM), a.point(1.6, PLATFORM), PAVING.concrete)
    for (const side of area ? [0] : [-1.6, 1.6]) {
      const inset = area ? winding : -Math.sign(side)
      b.quad(a.point(side, PLATFORM), c.point(side, PLATFORM), c.point(side, -0.1), a.point(side, -0.1), 0x817d76)
      b.beam(a.point(side, PLATFORM), c.point(side, PLATFORM), 0.28, 0.08, 0xdedbc7)
      const stripe = side + 0.49 * inset
      b.beam(a.point(stripe, PLATFORM + 0.025), c.point(stripe, PLATFORM + 0.025), 0.16, 0.025, PAVING.rumble)
    }
  })
}

// Subdivide the long diagonals of station polygons so the slab follows the tracks.
function platformTop(b: Batch, grid: Grid, grade: Height, a: Point, c: Point, d: Point) {
  if (Math.min(a[0], c[0], d[0]) > grid.halfWidth || Math.max(a[0], c[0], d[0]) < -grid.halfWidth ||
      Math.min(a[1], c[1], d[1]) > grid.halfDepth || Math.max(a[1], c[1], d[1]) < -grid.halfDepth) return
  const ac = (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2
  const cd = (c[0] - d[0]) ** 2 + (c[1] - d[1]) ** 2
  const da = (d[0] - a[0]) ** 2 + (d[1] - a[1]) ** 2
  const longest = Math.max(ac, cd, da)
  if (longest <= 16) {
    b.tri([a[0], grade(...a) + PLATFORM, a[1]], [c[0], grade(...c) + PLATFORM, c[1]], [d[0], grade(...d) + PLATFORM, d[1]], PAVING.concrete)
    return
  }
  if (longest === cd) [a, c, d] = [c, d, a]
  else if (longest === da) [a, c, d] = [d, a, c]
  const mid: Point = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2]
  platformTop(b, grid, grade, a, mid, d)
  platformTop(b, grid, grade, mid, c, d)
}
