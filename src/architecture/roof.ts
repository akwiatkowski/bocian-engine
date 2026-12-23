import { ShapeUtils, Vector2 } from 'three'
import type { Batch, Vec } from '../batch'
import { inside, type Point, type Ring } from '../world'
import { IRON, type Design } from './design'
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

function roofSurface(b: Batch, ring: Ring, planes: Plane[], style: Design, base: number) {
  for (const part of convexParts(ring)) {
    for (let index = 0; index < planes.length; index++) {
      const plane = planes[index]
      let face = part
      for (const neighbour of planes) {
        if (plane !== neighbour) face = clip(face, plane, neighbour)
        if (face.length < 3) break
      }
      if (face.length < 3) continue
      const corners = face.map((p): Vec => [p[0], planeHeight(plane, p), p[1]])
      b.level = 0
      for (let i = 2; i < corners.length; i++) {
        const a = corners[0], c = corners[i - 1], d = corners[i]
        const area = (c[0] - a[0]) * (d[2] - a[2]) - (c[2] - a[2]) * (d[0] - a[0])
        if (Math.abs(area) > 1e-7) b.tri(a, c, d, style.roof)
      }
      for (let j = 0; j < index; j++) {
        const other = planes[j]
        for (let k = 0; k < face.length; k++) {
          const next = (k + 1) % face.length
          const a = corners[k], c = corners[next]
          if (Math.abs(a[1] - planeHeight(other, face[k])) > 1e-5 || Math.abs(c[1] - planeHeight(other, face[next])) > 1e-5) continue
          if (Math.hypot(a[0] - c[0], a[2] - c[2]) > 0.06) b.beam(a, c, 0.19, 0.17, style.roof)
        }
      }
      if (style.pitch) tileCourses(b, corners, style.roof, base, Math.hypot(plane.x, plane.z))
    }
  }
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
    b.quad(edgeA, edgeB, outerB, outerA, style.roof)
    const fasciaA: Vec = [left[0], ya - lip - 0.145, left[1]]
    const fasciaB: Vec = [right[0], yc - lip - 0.145, right[1]]
    b.quad(outerA, outerB, fasciaB, fasciaA, style.wood)
    b.level = 1
    b.quad(fasciaA, fasciaB, [c[0], yc - 0.145, c[1]], [a[0], ya - 0.145, a[1]], style.wood)
    if (Math.abs(ya - yc) < 0.2 && wall.width > 2.4) {
      b.beam(outerA, outerB, 0.104, 0.108, IRON)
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
    b.quad(wall.at(x, peak, front + 0.18), wall.at(edge, top - 0.11, front + 0.18),
      wall.at(edge, top - 0.11, back), wall.at(x, peak, back), style.roof)
    b.beam(wall.at(x, peak, front + 0.18), wall.at(edge, top - 0.11, front + 0.18), 0.089, 0.11, style.trim)
  }
  glazing(face, style, 0.89, foot + 0.82, 0.99, 1.03, false, random)
}

function chimney(b: Batch, ring: Ring, planes: Plane[], span: Span, along: number, across: number) {
  const { dx, dz, centre } = span
  const x = centre[0] + dx * along - dz * across, z = centre[1] + dz * along + dx * across
  if (!inside(x, z, ring) || !inside(x + 0.47, z + 0.47, ring) || !inside(x - 0.47, z - 0.47, ring)) return
  const y = roofHeight(planes, [x, z]) + 1.24
  const yaw = -Math.atan2(dz, dx)
  b.level = 0
  b.box(x, y - 0.99, z, 0.79, 2, 0.53, 0x944c37, yaw)
  b.box(x, y, z, 0.97, 0.18, 0.7, 0x664238, yaw)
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
  roofSurface(b, ring, planes, style, base)
  const overhang = style.pitch ? 0.32 : 0.13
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
  if (style.house || style.block) {
    const count = style.block ? Math.ceil(span.length / 11) : 1
    const offset = (random() - 0.5) * 0.58
    for (let i = 0; i < count; i++) {
      const along = ((i + 0.5 + offset) / count - 0.5) * span.length
      chimney(b, ring, planes, span, along, (random() - 0.5) * 1.07)
    }
  }
}
