import { ShapeUtils, Vector2 } from 'three'
import type { Batch, Vec } from '../batch'
import { inside, type Point, type Ring } from '../world'
import { IRON, SNOW, type Design } from './design'
import { sapling } from './decay'
import { glazing, Wall } from './facade'

export interface Span {
  centre: Point
  length: number
  width: number
  dx: number
  dz: number
}

// A roof is the lower envelope of two (gable) or four (hip) planes.
// Clip against the actual footprint, not its bounding rectangle: even an
// L-shaped house keeps the same eaves, gables and ridge intersections.
interface Plane { x: number; z: number; offset: number }

function planeHeight(p: Plane, point: Point) {
  return p.x * point[0] + p.z * point[1] + p.offset
}

function roofHeight(planes: Plane[], point: Point) {
  let y = Infinity
  for (const plane of planes) y = Math.min(y, planeHeight(plane, point))
  return y
}

function roofPlanes(span: Span, base: number, style: Design) {
  const { centre, width, length, dx, dz } = span
  if (!style.pitch) return [{ x: 0, z: 0, offset: base + 0.18 }]
  const pitch = Math.min(style.pitch, (style.church ? 14 : 9.2) / width)
  const ridge = base + width * pitch / 2
  const planes: Plane[] = []
  for (const sign of [-1, 1]) {
    const x = -sign * dz * pitch, z = sign * dx * pitch
    planes.push({ x, z, offset: ridge - x * centre[0] - z * centre[1] })
    if (style.hip) {
      const run = (length - width * style.hip) / 2
      planes.push({ x: z, z: -x, offset: ridge + run * pitch - z * centre[0] + x * centre[1] })
    }
  }
  return planes
}

function interpolate(a: Point, b: Point, t: number): Point {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
}

function clip(ring: Ring, plane: Plane, neighbour: Plane) {
  const clipped: Ring = []
  let a = ring[ring.length - 1]
  let da = planeHeight(plane, a) - planeHeight(neighbour, a)
  for (const b of ring) {
    const db = planeHeight(plane, b) - planeHeight(neighbour, b)
    if (da * db < 0) clipped.push(interpolate(a, b, da / (da - db)))
    if (db <= 0) clipped.push(b)
    a = b
    da = db
  }
  return clipped
}

function convexParts(ring: Ring) {
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], c = ring[(i + 2) % ring.length]
    if ((b[0] - a[0]) * (c[1] - b[1]) > (b[1] - a[1]) * (c[0] - b[0])) {
      const points = ring.map(([x, z]) => new Vector2(x, z))
      return ShapeUtils.triangulateShape(points, []).map(([i, j, k]) => [ring[i], ring[j], ring[k]])
    }
  }
  return [ring]
}

// Cut the same strip out of every slope, including hips and notched outlines.
// Renovations cover a run of courses. A collapse takes both slopes, leaving a rim
// of tile at the wall plate and a real opening onto the exposed attic floor.
function roofSurface(b: Batch, ring: Ring, planes: Plane[], style: Design, base: number, span: Span) {
  const wild = b.style === 'Rewilded'
  const broken = b.derelict && !style.church
  const patched = style.repair === 'renovated' && !style.snow
  const { centre, dx, dz, length } = span
  const skew = broken ? style.scar * 0.78 : 0
  const x = dx - skew * dz, z = dz + skew * dx
  const along = { x, z, offset: -x * centre[0] - z * centre[1] }
  const damage = wild ? 0.26 : 0.12 + Math.abs(style.scar) * 0.31
  const half = length * (broken ? damage : 0.057 + Math.abs(style.scar) * 0.36)
  const left = { x: 0, z: 0, offset: length * style.scar - half }
  const right = { x: 0, z: 0, offset: length * style.scar + half }
  const rise = Math.min(4.6, span.width * style.pitch * 0.5)
  const sill = { x: 0, z: 0, offset: base + Math.min(0.47, rise * 0.17) }
  const course = { x: 0, z: 0, offset: base + rise * (0.25 + 2.1 * Math.abs(style.scar)) }
  let sprouted = false
  for (const part of convexParts(ring)) {
    if (broken) {
      b.level = 0
      const floor = part.map(([x, z]): Vec => [x, base - 0.18, z])
      for (let i = 2; i < floor.length; i++) b.tri(floor[0], floor[i - 1], floor[i], 0x332e27)
    }
    for (let index = 0; index < planes.length; index++) {
      const plane = planes[index]
      let face = part
      for (const neighbour of planes) {
        if (plane !== neighbour) face = clip(face, plane, neighbour)
        if (face.length < 3) break
      }
      if (face.length < 3) continue
      const patchHere = patched && index === 0
      if (!broken && !patchHere) {
        roofPanel(b, face, planes, index, style, base, style.roof)
        continue
      }
      roofPanel(b, clip(face, along, left), planes, index, style, base, style.roof)
      roofPanel(b, clip(face, right, along), planes, index, style, base, style.roof)
      const strip = clip(face, left, along)
      if (strip.length < 3) continue
      const middle = clip(strip, along, right)
      if (middle.length < 3) continue
      if (patchHere) {
        const newTile = b.style === 'Nordic' ? 0x555c60 : 0xc76843
        const lower = style.scar > 0 && style.pitch > 0
        roofPanel(b, clip(middle, plane, course), planes, index, style, base, lower ? newTile : style.roof)
        roofPanel(b, clip(middle, course, plane), planes, index, style, base, lower ? style.roof : newTile)
        continue
      }
      roofPanel(b, clip(middle, plane, sill), planes, index, style, base, style.roof)
      const opening = clip(middle, sill, plane)
      if (opening.length < 3) continue
      const root = rafters(b, opening, plane, planes, along, style, base)
      if (root && wild && !sprouted && Math.abs(style.scar) < 0.21) {
        sapling(b, [root[0], base - 0.18, root[1]], planeHeight(plane, root) - base + 2.45)
        sprouted = true
      }
    }
  }
}

function roofPanel(b: Batch, face: Ring, planes: Plane[], index: number, style: Design, base: number, colour: number) {
  if (face.length < 3) return
  const plane = planes[index]
  const finish = style.snow ? SNOW : colour
  const corners = face.map((p): Vec => [p[0], planeHeight(plane, p) + style.snow, p[1]])
  b.level = 0
  for (let i = 2; i < corners.length; i++) {
    const a = corners[0], c = corners[i - 1], d = corners[i]
    const area = (c[0] - a[0]) * (d[2] - a[2]) - (c[2] - a[2]) * (d[0] - a[0])
    if (Math.abs(area) > 1e-7) b.tri(a, c, d, finish)
  }
  for (let j = 0; j < index; j++) {
    const other = planes[j]
    for (let k = 0; k < face.length; k++) {
      const next = (k + 1) % face.length
      const a = corners[k], c = corners[next]
      if (Math.abs(a[1] - style.snow - planeHeight(other, face[k])) > 1e-5 ||
          Math.abs(c[1] - style.snow - planeHeight(other, face[next])) > 1e-5) continue
      const cap = b.style === 'Diorama' ? 0.38 : 0.19
      if (Math.hypot(a[0] - c[0], a[2] - c[2]) > 0.06) b.beam(a, c, cap, cap * 0.88, finish)
    }
  }
  if (style.pitch && !style.snow && b.style !== 'Diorama') tileCourses(b, corners, colour, base, Math.hypot(plane.x, plane.z))
}

function rafters(b: Batch, opening: Ring, plane: Plane, planes: Plane[], along: Plane, style: Design, base: number) {
  let root: Point | undefined
  let longest = 0
  let low = Infinity, high = -Infinity, cx = 0, cz = 0
  for (const p of opening) {
    const u = planeHeight(along, p)
    low = Math.min(low, u)
    high = Math.max(high, u)
    cx += p[0]
    cz += p[1]
  }
  cx /= opening.length
  cz /= opening.length
  b.level = 0
  let a = opening[opening.length - 1]
  for (const c of opening) {
    const start = planeHeight(plane, a), end = planeHeight(plane, c)
    // An edge shared with another missing slope is open air, not a cut.
    const ridge = planes.some(p => p !== plane && Math.abs(start - planeHeight(p, a)) < 1e-5 && Math.abs(end - planeHeight(p, c)) < 1e-5)
    if (!ridge) {
      b.quad([a[0], start + style.snow, a[1]], [c[0], end + style.snow, c[1]],
        [c[0], end - 0.16, c[1]], [a[0], start - 0.16, a[1]], style.snow ? 0xd7e3ed : 0x533625)
      // Broken courses overhang the cut by different amounts. Project the
      // jagged ends onto this slope rather than a horizontal overlay.
      const du = c[0] - a[0], dv = c[1] - a[1]
      const run = Math.hypot(du, dv)
      if (run > 0.74) {
        const count = Math.min(8, Math.ceil(run / 0.84))
        for (let j = 0; j < count; j++) {
          const t = (j + 0.4) / count
          const u = a[0] + t * du, v = a[1] + t * dv
          const reach = Math.min(0.54, (j % 2 ? 0.29 : 0.51) / Math.hypot(cx - u, cz - v))
          const x = u + (cx - u) * reach, z = v + (cz - v) * reach
          const p = j / count, q = (j + 0.84) / count
          const y = start + style.snow
          b.tri([a[0] + du * p, y + (end - start) * p, a[1] + dv * p],
            [a[0] + du * q, y + (end - start) * q, a[1] + dv * q],
            [x, plane.x * x + plane.z * z + plane.offset + style.snow - 0.09, z], style.snow ? SNOW : style.roof)
        }
      }
    }
    a = c
  }
  // Parallel cuts through this convex opening give exact rafter end points.
  const count = Math.min(12, Math.ceil((high - low) / 1.07))
  for (let i = 0; i < count; i++) {
    const u = low + (high - low) * (i + 0.5) / count
    let first: Point | undefined
    a = opening[opening.length - 1]
    let da = planeHeight(along, a) - u
    for (const c of opening) {
      const dc = planeHeight(along, c) - u
      if ((da > 0) !== (dc > 0)) {
        const p = interpolate(a, c, da / (da - dc))
        if (first) {
          const span = Math.hypot(first[0] - p[0], first[1] - p[1])
          if (span > longest && span > 1.6) {
            longest = span
            root = interpolate(first, p, 0.47)
          }
          const foot = planeHeight(plane, first) < planeHeight(plane, p) ? first : p
          const peak = foot === p ? first : p
          const snapped = (i + (style.scar > 0 ? 1 : 0)) % 3 !== 0
          const tip = snapped ? interpolate(foot, peak, i % 2 ? 0.39 : 0.67) : peak
          const y = Math.max(base - 0.08, planeHeight(plane, tip) - (snapped ? 0.35 : 0.09))
          b.beam([foot[0], planeHeight(plane, foot) - 0.09, foot[1]], [tip[0], y, tip[1]], 0.16, 0.19, 0x805638)
          break
        }
        first = p
      }
      a = c
      da = dc
    }
  }
  return root
}

// Each convex face intersects a horizontal tile course in one interval.
function tileCourses(b: Batch, corners: Vec[], colour: number, base: number, pitch: number) {
  let low = Infinity, high = -Infinity
  for (const p of corners) {
    low = Math.min(low, p[1])
    high = Math.max(high, p[1])
  }
  const step = Math.max(0.13, pitch * 0.36)
  const edge = colour - ((colour >> 3) & 0x1f1f1f)
  b.level = 2
  for (let y = base + Math.ceil((low - base) / step) * step; y < high; y += step) {
    let x = 0, z = 0, found = false
    let a = corners[corners.length - 1]
    for (const c of corners) {
      if ((a[1] > y) !== (c[1] > y)) {
        const t = (y - a[1]) / (c[1] - a[1])
        const u = a[0] + (c[0] - a[0]) * t, v = a[2] + (c[2] - a[2]) * t
        if (found) {
          if (Math.abs(u - x) + Math.abs(v - z) > 0.05) {
            b.quad([x, y, z], [u, y, v], [u, y + 0.027, v], [x, y + 0.027, z], edge)
          }
          break
        }
        x = u
        z = v
        found = true
      }
      a = c
    }
  }
}

function mitre(a: Wall, b: Wall, overhang: number): Point {
  const scale = overhang / Math.max(0.57, 1 + a.dx * b.dx + a.dz * b.dz)
  return [b.start[0] - (a.dz + b.dz) * scale, b.start[1] + (a.dx + b.dx) * scale]
}

function eaves(wall: Wall, from: Point, to: Point, planes: Plane[], style: Design, base: number) {
  const { start, end, b } = wall
  for (const plane of planes) {
    let lower = 0, upper = 1
    for (const other of planes) {
      if (plane === other) continue
      const a = planeHeight(plane, start) - planeHeight(other, start)
      const c = planeHeight(plane, end) - planeHeight(other, end)
      if (a > 0 && c > 0) { upper = 0; break }
      if (a > 0) lower = Math.max(lower, a / (a - c))
      if (c > 0) upper = Math.min(upper, a / (a - c))
    }
    if (upper - lower < 1e-6) continue
    const a = interpolate(start, end, lower), c = interpolate(start, end, upper)
    const ya = planeHeight(plane, a), yc = planeHeight(plane, c)
    const left = interpolate(from, to, lower), right = interpolate(from, to, upper)
    const lip = style.pitch ? 0.09 : 0
    const outerA: Vec = [left[0], ya - lip, left[1]], outerB: Vec = [right[0], yc - lip, right[1]]
    const edgeA: Vec = [a[0], ya, a[1]], edgeB: Vec = [c[0], yc, c[1]]
    b.level = 0
    if (yc > base + 1e-5) b.tri([a[0], base, a[1]], [c[0], base, c[1]], edgeB, style.wall)
    if (ya > base + 1e-5) b.tri([a[0], base, a[1]], edgeB, edgeA, style.wall)
    if (style.snow) {
      // The top blanket meets a thinner curled lip. Evaluate field depth at the
      // mitred corners so the two adjoining sides always agree, even on hips.
      const driftA = style.snow * (0.77 + 0.24 * Math.sin(left[0] + left[1] * 0.53))
      const driftB = style.snow * (0.77 + 0.24 * Math.sin(right[0] + right[1] * 0.53))
      const rimA: Vec = [left[0], ya - lip + driftA, left[1]]
      const rimB: Vec = [right[0], yc - lip + driftB, right[1]]
      b.quad([a[0], ya + style.snow, a[1]], [c[0], yc + style.snow, c[1]], rimB, rimA, SNOW)
      b.quad(rimA, rimB, outerB, outerA, 0xdbe7f2)
    } else b.quad(edgeA, edgeB, outerB, outerA, style.roof)
    const model = b.style === 'Diorama'
    const thickness = model ? 0.32 : 0.145
    const fascia = model || b.style === 'Nordic' ? style.trim : style.wood
    const fasciaA: Vec = [left[0], ya - lip - thickness, left[1]]
    const fasciaB: Vec = [right[0], yc - lip - thickness, right[1]]
    b.quad(outerA, outerB, fasciaB, fasciaA, fascia)
    b.level = 1
    b.quad(fasciaA, fasciaB, [c[0], yc - thickness, c[1]], [a[0], ya - thickness, a[1]], fascia)
    if (Math.abs(ya - yc) < 0.2 && wall.width > 2.4) {
      if (!model) b.beam(outerA, outerB, 0.104, 0.108, IRON)
      if (style.snow && Math.abs(ya - yc) < 0.06) {
        const run = Math.hypot(right[0] - left[0], right[1] - left[1])
        for (let d = 0.83; d < run; d += 2.37) {
          const t = d / run
          b.blob(left[0] + (right[0] - left[0]) * t, ya + (yc - ya) * t - lip + style.snow * 0.41,
            left[1] + (right[1] - left[1]) * t, 0.54, style.snow * 0.66, 0.14, SNOW, wall.yaw)
        }
      }
      b.level = 2
      const foot = wall.at(0.23, base - style.height + 0.14, 0.135)
      const bend = wall.at(0.23, ya - 0.49, 0.135)
      b.beam(foot, bend, 0.083, 0.083, IRON)
      b.beam(bend, wall.at(0.23, ya - 0.13, 0.29), 0.083, 0.083, IRON)
    }
  }
}

function gable(wall: Wall, planes: Plane[], style: Design, base: number, random: () => number) {
  if (wall.width < 3.2 || style.church) return
  const x = wall.width / 2
  const head = Math.min(roofHeight(planes, wall.point(x - 0.8, 0)), roofHeight(planes, wall.point(x + 0.8, 0)))
  if (head < base + 1.21) return
  const { b } = wall
  b.level = 1
  wall.panel(x, base, 0.036, wall.width, 0.16, style.gableBeams ? style.wood : style.trim)
  if (b.style === 'Nordic') {
    const peak = roofHeight(planes, wall.point(x, 0))
    b.level = 0
    for (const sign of [-1, 1]) {
      const end = x + sign * (x - 0.13)
      b.beam(wall.at(end, roofHeight(planes, wall.point(end, 0)) - 0.18, 0.39),
        wall.at(x - sign * 0.37, peak + 0.14, 0.39), 0.14, 0.17, style.trim)
    }
    b.level = 1
    wall.box(x, peak - 0.31, 0.39, 0.13, 1.37, 0.12, style.trim)
  }
  if (style.gableBeams) {
    for (const side of [-1, 1]) {
      const u = x + side * 0.84
      const y = roofHeight(planes, wall.point(u, 0))
      wall.panel(u, (base + y) / 2, 0.053, 0.145, y - base, style.wood)
      b.beam(wall.at(u, base + (y - base) * 0.77, 0.065), wall.at(x + side * x * 0.79, base, 0.065), 0.105, 0.12, style.wood)
    }
  }
  if (style.shed || head < base + 1.68) {
    wall.panel(x, base + 0.62, 0.04, 0.71, 0.64, style.trim)
    wall.panel(x, base + 0.62, 0.057, 0.54, 0.49, IRON)
    for (let i = -1; i <= 1; i++) wall.panel(x, base + 0.62 + i * 0.12, 0.076, 0.54, 0.046, style.wood)
  } else glazing(wall, style, x, base + 0.86, 0.85, 1.07, false, random)
}

function dormer(wall: Wall, planes: Plane[], ring: Ring, x: number, style: Design, random: () => number) {
  const { b } = wall
  const front = -0.84
  const foot = roofHeight(planes, wall.point(x, front)) - 0.09
  const top = foot + 1.51
  const back = front - 2.13 / style.pitch
  if (!inside(...wall.point(x, back), ring) || roofHeight(planes, wall.point(x, back)) < top + 0.48) return
  const left = wall.point(x - 0.89, front), right = wall.point(x + 0.89, front)
  if (!inside(...left, ring) || !inside(...right, ring)) return
  const face = new Wall(b, left, right)
  b.level = 0
  face.panel(0.89, (top + foot) / 2, 0, 1.78, top - foot, style.wall)
  const peak = top + 0.58
  b.tri(face.at(0, top, 0), face.at(1.78, top, 0), face.at(0.89, peak, 0), style.wall)
  for (const sign of [-1, 1]) {
    const u = x + sign * 0.89, edge = x + sign * 1.06
    b.quad(wall.at(u, foot, front), wall.at(u, foot, back), wall.at(u, top, back), wall.at(u, top, front), style.wood)
    const crest = wall.at(x, peak, front + 0.18), lip = wall.at(edge, top - 0.11, front + 0.18)
    const rear = wall.at(edge, top - 0.11, back)
    b.quad(crest, lip, rear, wall.at(x, peak, back), style.roof)
    b.beam(crest, lip, 0.089, 0.11, style.trim)
    if (style.snow) {
      const cap = style.snow * 0.82
      const a = wall.at(x, peak + cap, front + 0.18), c = wall.at(edge, top - 0.11 + cap, front + 0.18)
      const d = wall.at(edge, top - 0.11 + cap, back)
      b.quad(a, c, d, wall.at(x, peak + cap, back), SNOW)
      b.quad(crest, lip, c, a, 0xdbe7f2)
      b.quad(lip, rear, d, c, 0xdbe7f2)
    }
  }
  glazing(face, style, 0.89, foot + 0.82, 0.99, 1.03, false, random)
}

function chimney(b: Batch, ring: Ring, planes: Plane[], span: Span, along: number, across: number, style: Design) {
  const { dx, dz, centre } = span
  const x = centre[0] + dx * along - dz * across, z = centre[1] + dz * along + dx * across
  if (!inside(x, z, ring) || !inside(x + 0.47, z + 0.47, ring) || !inside(x - 0.47, z - 0.47, ring)) return
  const y = roofHeight(planes, [x, z]) + 1.24
  const yaw = -Math.atan2(dz, dx)
  b.level = 0
  const flue = b.style === 'Nordic' || (style.era === 'Contemporary' && b.style === 'European')
  if (flue) {
    b.box(x, y - 0.9, z, 0.43, 2.22, 0.43, IRON, yaw)
    b.box(x, y + 0.24, z, 0.58, 0.094, 0.58, 0x596061, yaw)
    b.chimneys.push([x, y + 0.29, z])
    return
  }
  b.box(x, y - 0.99, z, 0.79, 2, 0.53, 0x944c37, yaw)
  b.box(x, y, z, 0.97, 0.18, 0.7, 0x664238, yaw)
  if (style.snow) b.box(x, y + 0.13, z, 1.01, 0.099, 0.73, SNOW, yaw)
  b.chimneys.push([x, y + 0.41, z])
  b.level = 1
  b.box(x, y - 0.21, z, 0.88, 0.11, 0.61, 0xbd7451, yaw)
  for (const offset of [-0.19, 0.19]) {
    b.box(x + dx * offset, y + 0.24, z + dz * offset, 0.216, 0.34, 0.216, IRON, yaw)
  }
}

export function roof(walls: Wall[], ring: Ring, span: Span, style: Design, base: number,
  front: Wall, random: () => number) {
  const b = front.b
  const planes = roofPlanes(span, base, style)
  roofSurface(b, ring, planes, style, base, span)
  let overhang = style.pitch ? 0.32 : 0.13
  if (b.style === 'Diorama' || b.style === 'Nordic') overhang = 0.53
  const corners = walls.map((wall, i) => mitre(walls[(i + walls.length - 1) % walls.length], wall, overhang))
  let dormerWall: Wall | undefined
  for (let i = 0; i < walls.length; i++) {
    const wall = walls[i]
    eaves(wall, corners[i], corners[(i + 1) % walls.length], planes, style, base)
    gable(wall, planes, style, base, random)
    if (style.dormer && wall.width > 6 && Math.abs(wall.dx * span.dx + wall.dz * span.dz) > 0.998
      && (wall === front || !dormerWall || (dormerWall !== front && wall.width > dormerWall.width))) dormerWall = wall
  }
  if (dormerWall && style.pitch && span.width * style.pitch > 5.45) {
    const count = Math.min(3, Math.max(1, Math.floor(dormerWall.width / 6)))
    for (let i = 1; i <= count; i++) dormer(dormerWall, planes, ring, dormerWall.width * i / (count + 1), style, random)
  }
  if (!b.derelict && (style.house || style.block)) {
    const count = style.block ? Math.ceil(span.length / 11) : 1
    const offset = (random() - 0.5) * 0.58
    for (let i = 0; i < count; i++) {
      const along = ((i + 0.5 + offset) / count - 0.5) * span.length
      chimney(b, ring, planes, span, along, (random() - 0.5) * 1.07, style)
    }
  }
}
