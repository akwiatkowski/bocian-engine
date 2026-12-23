import { Wall } from './architecture/facade'
import type { Batch, Vec } from './batch'
import type { Entrance } from './entrance'
import { Grid, Zone } from './land/grid'
import { nearestRoad } from './settlement'
import { clipped, powerPath } from './survey'
import type { Land } from './terrain'
import type { Point, Ring, World } from './world'

const through = /^(primary|secondary|tertiary|unclassified)$/
const housing = /^(house|residential|detached|semidetached_house|terrace|farm|yes)$/
const blocked = Zone.Building | Zone.Water | Zone.Marsh | Zone.Shore | Zone.Rail | Zone.Forest
const sides = [-1, 1]
const red = 0xc53529, white = 0xf2eedb, steel = 0x797e78, iron = 0x323535

type Fixtures = { poles: Vec[]; walls: Ring[] }

export function buildStreets(world: World, land: Land, b: Batch, entrances: Entrance[], fixtures?: Fixtures): void {
  // Local signs and post markings depend on the region; paving and drainage don't.
  const polish = b.style!=='Nordic' && (world.lat==null || world.lat>=49 && world.lat<=55)
    && (world.lon==null || world.lon>=14 && world.lon<=24.2)
  const roads = world.roads.filter(r => through.test(r.highway) || r.highway === 'residential')
  if (!roads.length) return
  const main = roads.filter(r => through.test(r.highway))
  const half = world.sizeMeters / 2
  const historic = b.style === 'Heritage'
  const free = streetSpace(world, land, fixtures)

  // Preserve the entrance axis selected by architecture/approach. Widen only
  // the street end into a vehicle apron; the doorstep stays pedestrian.
  for (const door of entrances) {
    if (!housing.test(door.kind)) continue
    const [x, z] = door.origin
    const road = nearestRoad(roads, x, z, [Math.sin(door.yaw), Math.cos(door.yaw)])
    const gap = road.distance - road.width / 2
    if (gap < 7 || gap > 36) continue
    const dx = (road.at[0] - x) / road.distance, dz = (road.at[1] - z) / road.distance
    if (Math.abs(dx * Math.sin(road.angle) + dz * Math.cos(road.angle)) > 0.1) continue
    const start: Point = [x + gap * dx, z + gap * dz]
    const w = new Wall(b, start, [start[0] - dz, start[1] + dx]) // depth runs into the lot
    const length = Math.min(10, gap - 3)
    if (!free(w, -1.6, 1.6, 0.4, length, true)) continue
    const pipe = length >= 6 && main.length > 0 && nearestRoad(main, ...road.at).distance < 0.1
      && sides.every(side => free(w, side * 1.55, side * 4, 1.65, 3.95))
    driveway(w, land, length, pipe)
    if (!polish || historic || b.derelict) continue
    for (const side of sides) {
      const u = side * 2.25, depth = Math.min(length, 5)
      if (!free(w, u - 0.48, u + 0.48, depth - 0.48, depth + 0.48)) continue
      const post = new Wall(b, w.point(u, depth), w.point(u - 1, depth))
      const mailbox = side === (door.seed & 1 ? 1 : -1)
      household(post, land.height(...post.start), mailbox)
      obstacle(post, land, mailbox ? 0.21 : 0.39)
    }
  }

  for (const road of roads) {
    const { path, highway, width } = road
    const local = highway === 'residential'
    const modern = polish && !historic && !b.derelict
    if (modern && local && main.length && path.length > 1) {
      // A-7 at the right shoulder of a minor road entering a through road.
      for (const i of [0, path.length - 1]) {
        const junction = nearestRoad(main, ...path[i])
        if (junction.distance > 1) continue
        const axis = new Wall(b, path[i], path[i ? i - 1 : 1])
        const u = junction.width / 2 + 5, d = -width / 2 - 2.5
        if (axis.width < u + 1 || !free(axis, u - 0.6, u + 0.6, d - 0.6, d + 0.6)) continue
        const sign = new Wall(b, axis.point(u, d), axis.point(u, d - 1))
        yieldSign(sign, land.height(...sign.start))
        obstacle(sign, land, 0.11)
      }
    }
    let distance = 0
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], c = path[i]
      const start = distance
      distance += Math.hypot(c[0] - a[0], c[1] - a[1])
      const span = clipped(a, c, half)
      if (!span) continue
      const { x, z, dx, dz } = span
      const axis = new Wall(b, [x, z], [x + dx, z + dz])
      if (modern && i + 1 < path.length) {
        const next = new Wall(b, c, path[i + 1])
        const dot = axis.dx * next.dx + axis.dz * next.dz
        if (axis.width >= 6 && next.width >= 6 && dot < 0.6 && dot > -0.85) {
          // On the outside of a tight bend, facing both oncoming lanes.
          const angle = Math.atan2(next.dx - axis.dx, next.dz - axis.dz)
          const nx = Math.sin(angle), nz = Math.cos(angle), offset = width / 2 + 2.5
          const px = c[0] - nx * offset, pz = c[1] - nz * offset
          const mirror = new Wall(b, [px, pz], [px + nz, pz - nx])
          if (free(mirror, -0.6, 0.6, -0.4, 0.4)) {
            cornerMirror(mirror, land.height(px, pz))
            obstacle(mirror, land, 0.12)
          }
        }
      }
      if (modern && !local) {
        // Illustrative hectometres from the way origin, not surveyed chainage.
        const first = start + Math.hypot(x - a[0], z - a[1])
        for (let n = Math.ceil(first / 100); n * 100 < first + axis.width; n++) {
          const u = n * 100 - first
          for (const side of sides) {
            const d = side * (width / 2 + 1.85)
            if (!free(axis, u - 0.18, u + 0.18, d - 0.18, d + 0.18)) continue
            const post = new Wall(b, axis.point(u, d), axis.point(u, d + side))
            marker(post, land.height(...post.start), n % 10)
            obstacle(post, land, 0.12)
          }
        }
      }
      if (local && (historic || b.derelict || !/^(asphalt|concrete|paving_stones)$/.test(road.surface))) continue
      const count = Math.ceil(axis.width / (local ? 2 : 3))
      for (const side of sides) {
        const edge = side * width / 2
        const w = new Wall(b, axis.point(side > 0 ? 0 : axis.width, edge), axis.point(side > 0 ? axis.width : 0, edge))
        let run = -1
        for (let j = 0; j <= count; j++) {
          const u = w.width * j / count, end = w.width * (j + 1) / count
          const clear = j < count && (local ? free(w, u, end, 0.4, 1.85, true) && free(w, u, end, 1.5, 1.85)
            : free(w, u, end, 1.65, 3.95))
          if (clear) {
            if (run < 0) run = u
            if (local) sidewalk(w, land, u, end, j)
            else ditch(w, land, u, end)
          } else if (run >= 0) {
            if (local) land.reservePath(w.point(run, 1.1), w.point(u, 1.1), 0.85)
            else land.reserveBuilding(w.point(run, 2.8), w.point(u, 2.8), 1.15)
            run = -1
          }
        }
      }
    }
  }
  b.level = 0
}

// Zone.Road includes door paths and a metre of unpaved shoulder. Keep real
// carriageways separate so that flat aprons can meet, but never cross, them.
function streetSpace(world: World, land: Land, fixtures?: Fixtures) {
  const half = world.sizeMeters / 2
  const cells = Math.min(2048, Math.ceil(half * 4))
  const grid = new Grid(cells + 1, cells + 1, world.sizeMeters / cells)
  const occupied = new Uint8Array(grid.length)
  const mark = (i: number) => { occupied[i] = 1 }
  const pad = grid.step * 0.71
  function point(x: number, z: number, radius: number) {
    grid.stroke([[x - 0.05, z], [x + 0.05, z]], radius + pad, mark)
  }
  for (const road of world.roads) grid.stroke(road.path, road.width / 2, mark)
  for (const { path } of world.barriers) grid.stroke(path, 0.6 + pad, mark)
  for (const path of fixtures?.walls ?? []) grid.stroke(path, 0.4 + pad, mark)
  for (const [x, , z] of fixtures?.poles ?? []) point(x, z, 0.35)
  for (const [x, z] of world.lamps) point(x, z, 0.35)
  for (const [x, z] of world.trees) point(x, z, 0.85)
  for (const { x, z } of world.landmarks ?? []) point(x, z, 1.5)
  for (const row of world.treeRows ?? []) grid.stroke(Array.isArray(row) ? row : row.path, 1 + pad, mark)
  for (const line of world.powerLines ?? []) grid.stroke(powerPath(line), 1 + pad, mark)
  for (const rings of [world.pitches, world.orchards, world.allotments, world.vineyards]) {
    for (const ring of rings ?? []) grid.fill(ring, mark)
  }
  return function free(w: Wall, start: number, end: number, near: number, far: number, paving = false) {
    const steps = Math.ceil(Math.abs(end - start) / 0.4), rows = Math.ceil((far - near) / 0.4)
    const mask = paving ? blocked : blocked | Zone.Road
    const y = land.height(...w.point((start + end) / 2, (near + far) / 2))
    for (let i = 0; i <= steps; i++) {
      const u = start + (end - start) * i / steps
      for (let j = 0; j <= rows; j++) {
        const d = near + (far - near) * j / rows
        const x = w.start[0] + w.dx * u - w.dz * d, z = w.start[1] + w.dz * u + w.dx * d
        if (Math.max(Math.abs(x), Math.abs(z)) >= half || land.zone(x, z) & mask) return false
        const k = Math.round((z + half) / grid.step) * grid.cols + Math.round((x + half) / grid.step)
        if (occupied[k] || Math.abs(land.height(x, z) - y) > 0.35) return false
      }
    }
    return true
  }
}

function obstacle(w: Wall, land: Land, radius: number) {
  w.b.trunk(...w.start, radius)
  land.reserveBuilding(w.point(-0.1, 0), w.point(0.1, 0), Math.max(radius + 0.15, 0.45))
}

function ground(w: Wall, land: Land, u: number, d: number, rise: number): Vec {
  const [x, z] = w.point(u, d)
  return [x, land.height(x, z) + rise, z]
}

function sidewalk(w: Wall, land: Land, a: number, c: number, slab: number) {
  const b = w.b
  b.level = 1
  const tone = slab % 2 ? 0xbeb9ad : 0xb3b1a7
  b.beam(ground(w, land, a, 1.05, 0), ground(w, land, c, 1.05, 0), 1.6, 0.16, b.derelict ? 0x837e65 : tone)
  b.beam(ground(w, land, a, 0.34, 0.01), ground(w, land, c, 0.34, 0.01), 0.18, 0.17, b.derelict ? 0x726856 : 0x9e5947)
}

function ditch(w: Wall, land: Land, a: number, c: number) {
  // The DEM is immutable. Bank up turf above a dark, shallow silt channel.
  w.b.level = 1
  w.b.beam(ground(w, land, a, 2.8, 0), ground(w, land, c, 2.8, 0), 0.58, 0.1, 0x524c32)
  for (const side of sides) {
    const bed = 2.8 + side * 0.28, crest = 2.8 + side * 0.78, toe = 2.8 + side * 1.15
    const p = ground(w, land, a, crest, 0.24), q = ground(w, land, c, crest, 0.24)
    w.b.quad(p, q, ground(w, land, c, bed, 0.045), ground(w, land, a, bed, 0.045), 0x766739)
    w.b.quad(p, q, ground(w, land, c, toe, -0.06), ground(w, land, a, toe, -0.06), 0x788047)
  }
}

function driveway(w: Wall, land: Land, length: number, pipe: boolean) {
  const b = w.b
  b.level = 1
  const old = b.style === 'Heritage'
  const color = b.derelict ? 0x82775c : old ? 0xad9066 : 0xb7aa96
  const spans = pipe ? [0.2, 1.65, 3.95, 5.5, length] : [0.2, length / 2, length]
  let previous = ground(w, land, 0, spans[0], 0)
  for (let i = 1; i < spans.length; i++) {
    const next = ground(w, land, 0, spans[i], pipe && i <= 2 ? 0.24 : 0)
    b.beam(previous, next, 3.2, 0.2, color)
    previous = next
  }
  land.reservePath(w.start, w.point(0, length), 1.65)
  if (!pipe) return
  for (const side of sides) {
    const u = side * 1.65, y = land.height(...w.point(u, 2.8))
    const masonry = old ? 0x826042 : 0x979487
    w.box(u, y + 0.14, 2.8, 0.18, 0.46, 1.94, masonry)
    w.box(u + side * 0.1, y + 0.15, 2.8, 0.04, 0.27, 0.56, 0x302d22)
    ditch(w, land, side * 1.75, side * 4)
    // A round cap at the mouth would eat into the reserved pedestrian route.
    land.reserveBuilding(w.point(u, 1.8), w.point(u, 3.8), 0.32)
    land.reserveBuilding(w.point(side * 2.65, 2.8), w.point(side * 4, 2.8), 1.15)
    b.trunk(...w.point(u, 2.8), 0.16)
  }
}

function household(w: Wall, y: number, mailbox: boolean) {
  w.b.level = 1
  if (mailbox) {
    w.box(0, y + 0.52, 0, 0.08, 1.18, 0.08, iron)
    w.box(0, y + 1.16, 0, 0.42, 0.33, 0.18, 0x913a32)
    w.box(0, y + 1.24, 0.095, 0.32, 0.035, 0.02, iron)
    w.box(0, y + 1.13, 0.095, 0.18, 0.07, 0.02, white)
  } else {
    w.box(0, y + 0.51, 0, 0.53, 0.85, 0.56, 0x305445)
    w.box(0, y + 0.96, 0, 0.59, 0.09, 0.64, 0x47754f)
    for (const side of sides) w.b.blob(...w.at(side * 0.25, y + 0.1, -0.2), 0.055, 0.11, 0.11, iron, w.yaw)
  }
}

function yieldSign(w: Wall, y: number) {
  w.b.level = 1
  w.box(0, y + 1.1, 0, 0.075, 2.4, 0.075, steel)
  for (const size of [0.49, 0.39]) {
    const d = size === 0.49 ? 0.055 : 0.065
    w.b.tri(w.at(-size, y + 2.35 + size * 0.58, d), w.at(size, y + 2.35 + size * 0.58, d),
      w.at(0, y + 2.35 - size * 1.15, d), size === 0.49 ? red : 0xf7cb36)
  }
}

function cornerMirror(w: Wall, y: number) {
  w.b.level = 1
  w.box(0, y + 1.14, 0, 0.09, 2.5, 0.09, steel)
  w.b.blob(...w.at(0, y + 2.42, 0.07), 0.53, 0.53, 0.1, red, w.yaw)
  w.b.blob(...w.at(0, y + 2.42, 0.14), 0.44, 0.44, 0.11, 0xabc8d0, w.yaw)
  for (const side of sides) {
    w.box(side * 0.47, y + 2.42, 0.12, 0.08, 0.16, 0.04, white)
    w.box(0, y + 2.42 + side * 0.47, 0.12, 0.16, 0.08, 0.04, white)
  }
}

// Seven segments, clockwise from the top, then the crossbar.
const digits = ['012345', '12', '01643', '01623', '5612', '05623', '056432', '012', '0123456', '012356']
const segmentX = [0, 0.04, 0.04, 0, -0.04, -0.04, 0]
const segmentY = [0.59, 0.55, 0.47, 0.43, 0.47, 0.55, 0.51]

function marker(w: Wall, y: number, digit: number) {
  w.b.level = 1
  w.box(0, y + 0.46, 0, 0.17, 1.12, 0.11, white)
  w.box(0, y + 0.81, 0, 0.176, 0.22, 0.12, red)
  w.box(0, y + 0.81, 0.065, 0.09, 0.15, 0.02, 0xff6945)
  w.box(0, y + 0.81, -0.065, 0.09, 0.15, 0.02, white)
  w.b.level = 2
  for (const segment of digits[digit]) {
    const i = Number(segment), vertical = segmentX[i] !== 0
    w.box(segmentX[i], y + segmentY[i], 0.06, vertical ? 0.018 : 0.09, vertical ? 0.08 : 0.018, 0.014, iron)
  }
}
