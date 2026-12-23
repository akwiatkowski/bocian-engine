import type { Batch, Vec } from '../batch'
import { Zone, type Land } from '../terrain'
import { random, type Point, type Ring, type World } from '../world'

const BLOCKED = Zone.Road | Zone.Rail | Zone.Building
const SIDES = [-1, 1]
type Span = { x: number; z: number; dx: number; dz: number; length: number; y: number; rise: number }

export function buildDecks(world: World, land: Land, b: Batch) {
  const sites: Point[] = []
  for (const ring of world.water) place(ring, true)
  for (const { path, width } of world.waterways) if (width <= 8) place(path, false)

  // Compare sites along the original banks, but fit both landings to the
  // rendered water mask. A stream centreline can run right through a lake.
  function place(path: Ring, pier: boolean) {
    const limit = world.sizeMeters / 2 - (pier ? 19 : 10)
    let best: Span | undefined, bestScore = -Infinity
    for (let i = pier ? 0 : 1; i < path.length; i++) {
      const [ax, az] = path[i ? i - 1 : path.length - 1], [cx, cz] = path[i]
      if (Math.min(ax, cx) > limit || Math.max(ax, cx) < -limit ||
          Math.min(az, cz) > limit || Math.max(az, cz) < -limit) continue
      const length = Math.hypot(cx - ax, cz - az)
      if (length < 2) continue
      const step = length / Math.ceil(length / 6)
      for (let d = step / 2; d < length; d += step) {
        const x = ax + (cx - ax) * d / length, z = az + (cz - az) * d / length
        if (Math.abs(x) > limit || Math.abs(z) > limit || land.zone(x, z) & BLOCKED) continue
        let dx = (cz - az) / length, dz = (ax - cx) / length
        if (pier && !(land.zone(x + dx * 3, z + dz * 3) & Zone.Water)) { dx = -dx; dz = -dz }
        const span = fitSpan(land, x, z, dx, dz, pier)
        if (!span || sites.some(([u, v]) => (u - x) ** 2 + (v - z) ** 2 < 125 ** 2)) continue
        // Favour a sheltered inlet with open ground behind the pier; fallen
        // trunks make more sense in woodland and away from built-up banks.
        const rear = land.zone(span.x - dx * 5, span.z - dz * 5)
        let score = -span.length * 0.1
        if (pier) {
          if (rear & (Zone.Marsh | Zone.Water | Zone.Building | Zone.Rail)) continue
          if (!(rear & Zone.Forest)) score += 3
          if (rear & Zone.Road) score += 2
          for (const side of SIDES) {
            if (!(land.zone(x + dx * 5 + dz * side * 16, z + dz * 5 - dx * side * 16) & Zone.Water)) score++
          }
        } else if (rear & Zone.Forest) score += 2
        score += Math.cos(x * 0.071 + z * 0.119)
        if (score > bestScore) { best = span; bestScore = score }
      }
    }
    if (!best) return
    const { x, z, dx, dz, length, y } = best
    const start: Point = [x, z], end: Point = [x + dx * length, z + dz * length]
    sites.push(start)
    land.deck(start, end, pier ? 0.94 : 0.43, y)
    // Keep both dry approaches clear of trunks without marking extra water walkable.
    land.reservePath(start, [x - dx, z - dz], 0.75)
    if (!pier) land.reservePath(end, [end[0] + dx, end[1] + dz], 0.75)
    if (pier) drawPier(b, best)
    else drawLog(b, best, true)
  }
}

function fitSpan(land: Land, x: number, z: number, dx: number, dz: number, pier: boolean) {
  if (pier) {
    if (!(land.zone(x + dx * 18, z + dz * 18) & Zone.Water)) return
    for (const side of SIDES) {
      if (!(land.zone(x + dx * 12 + dz * side * 10, z + dz * 12 - dx * side * 10) & Zone.Water)) return
    }
  } else if (!(land.zone(x, z) & Zone.Water)) return
  let start = 0, end = pier ? 8 : 0
  while (start > -6 && land.zone(x + dx * start, z + dz * start) & Zone.Water) start -= 0.5
  if (!pier) while (end < 6 && land.zone(x + dx * end, z + dz * end) & Zone.Water) end += 0.5
  start -= 1 // metres of purchase on dry ground
  if (!pier) end += 1
  const first = land.height(x + dx * start, z + dz * start)
  const last = land.height(x + dx * end, z + dz * end)
  if (pier ? first - last > 0.56 : Math.abs(first - last) > 0.18) return
  const y = pier ? Math.max(first + 0.06, Math.min(last + 0.36, first + 0.24)) : Math.max(first, last) + 0.08
  if (pier && y - last < 0.2) return
  for (let d = start - 1.5; d <= end + 1.5; d += 0.5) {
    const u = x + dx * d, v = z + dz * d
    const height = land.height(u, v)
    const approach = d < start || (!pier && d > end)
    if (height > y + (approach ? 0.36 : 0.09) || height < y - 0.81) return
    for (let side = -1.5; side <= 1.5; side += 0.5) {
      const flags = land.zone(u + dz * side, v - dx * side)
      if (flags & BLOCKED) return
      if ((d <= start || (!pier && d >= end)) && flags & Zone.Water) return
      if (pier && (flags & Zone.Marsh || (d > 1.5 && !(flags & Zone.Water)))) return
    }
  }
  return { x: x + dx * start, z: z + dz * start, dx, dz, length: end - start, y, rise: 0 }
}

// Local metres along, above and across a horizontal span.
function at(span: Span, d: number, h: number, side = 0): Vec {
  const { x, z, dx, dz, y } = span
  return [x + dx * d + dz * side, y + h + span.rise * d / span.length, z + dz * d - dx * side]
}

function drawPier(b: Batch, span: Span) {
  const { x, z, dx, dz, length, y } = span
  const rand = random(Math.round(x * 971 + z * 337))
  const yaw = Math.atan2(dx, dz)
  const heritage = b.style === 'Heritage', nordic = b.style === 'Nordic', toy = b.style === 'Diorama'
  const winter = b.season === 'winter'
  const timber = nordic ? 0x352f2d : 0x58402f
  let boards = [0xb68355, 0xc4996a, 0xb98d60]
  if (heritage) boards = [0x94613c, 0x875a38, 0xbd905b]
  if (toy) boards = [0xffb156, 0xdd8241, 0xffc676]
  if (nordic) boards = [0x907865, 0xa8907c, 0x937557]
  if (b.derelict) boards = [0x736858, 0x8c8069, 0x6a6855]
  const count = Math.round(length / (heritage ? 0.32 : 0.22))
  const run = length / count
  b.level = 0
  for (let i = 0; i < count; i++) {
    const d = (i + 0.5) * run
    const split = b.derelict && rand() < 0.25
    const width = split ? 1.42 : 1.94 + rand() * 0.06
    const [u, , v] = at(span, d, 0, split ? Math.sign(rand() - 0.5) * 0.22 : 0)
    const color = boards[Math.floor(rand() * boards.length)]
    const angle = yaw + (split ? (rand() - 0.5) * 0.105 : 0)
    b.box(u, y - 0.06, v, width, 0.12, run - 0.012, color, angle)
    if (winter) b.box(u, y + 0.018, v, width * 0.98, 0.04, run - 0.018, 0xe7eff1, angle)
    if (b.style === 'Rewilded' && !winter && i % 3 === 1) {
      const [px, , pz] = at(span, d, 0, -0.75)
      b.blob(px, y, pz, 0.24, 0.1, 0.3, 0x6d833b, angle)
    }
  }
  for (const side of SIDES) {
    b.beam(at(span, 0, -0.2, side * 0.68), at(span, length, -0.2, side * 0.68), 0.15, 0.2, timber)
    const spacing = (length - 1) / 3
    for (let i = 0; i <= 3; i++) {
      const d = 0.66 + spacing * i
      const high = side === 1 && (!b.derelict || i < 2)
      const h = high ? 0.86 : 0.23
      const [u, , v] = at(span, d, 0, side * 0.94)
      b.box(u, y + h / 2 - 1.65, v, 0.16, 3.3 + h, 0.16, timber, yaw)
      b.trunk(u, v, 0.09)
      let cap = timber
      if (nordic) cap = 0xb3372c
      if (toy) cap = 0x3e97c4
      b.box(u, y + h, v, 0.21, 0.09, 0.21, cap, yaw)
      if (winter) b.blob(u, y + h + 0.06, v, 0.15, 0.06, 0.15, 0xf3f7fa)
      if (!high || !i) continue
      const a = at(span, d - spacing, 0.76, 0.94), c = at(span, d, 0.76, 0.94)
      if (heritage || nordic) b.beam(a, c, 0.09, 0.11, cap)
      else {
        const sag = at(span, d - spacing / 2, 0.56, 0.94)
        b.beam(a, sag, 0.043, 0.043, 0xd7b37f)
        b.beam(sag, c, 0.043, 0.043, 0xd7b37f)
      }
    }
  }
}

// Flattened, worn top and a tapering, faceted bark shell. The broken root
// crown sits to one side so the centre of a fallen tree is always passable.
export function drawLog(b: Batch, span: Span, crossing: boolean) {
  const { length } = span
  const radius = crossing ? 0.48 : 0.2
  const winter = b.season === 'winter'
  const bark = b.style === 'Nordic' ? 0x423930 : 0x574032
  b.level = crossing ? 0 : 1
  let a = at(span, 0, 0, -radius * Math.SQRT1_2), c = at(span, length, 0, -radius * Math.SQRT1_2 * 0.84)
  for (let i = 0; i < 7; i++) {
    const angle = Math.PI * (0.25 + i / 4)
    const side = Math.sin(angle), h = Math.cos(angle) - Math.SQRT1_2
    const u = at(span, 0, h * radius, side * radius)
    const v = at(span, length, h * radius * 0.84, side * radius * 0.84)
    let color = i % 2 ? bark : 0x73513a
    if (!i) color = winter ? 0xe4edf0 : 0xa67b50
    b.quad(a, c, v, u, color)
    b.tri(at(span, 0, -radius * 0.7), a, u, 0xc0955f)
    b.tri(at(span, length, -radius * 0.6), c, v, 0xd1a66e)
    a = u; c = v
  }
  if (crossing) {
    const [x, y, z] = at(span, 0.2, -0.08, 0.85)
    b.blob(x, y, z, 0.48, 0.53, 0.47, bark)
    b.trunk(x, z, 0.4)
    for (let i = 0; i < 5; i++) {
      b.beam([x, y, z], at(span, 0.15 - i * 0.19, 0.27 + Math.sin(i) * 0.47, 1.1 + i * 0.15), 0.12, 0.1, bark)
    }
  }
  b.level = 2
  for (let i = 0; i < 4; i++) {
    const d = (0.3 + i * 0.16) * length, side = i % 2 ? -1 : 1
    b.beam(at(span, d, -radius * 0.5, side * radius * 0.7),
      at(span, d + 0.39, 0.05, side * (radius + 0.33)), 0.082, 0.074, bark)
    const [x, y, z] = at(span, d, -0.02, side * radius * 0.65)
    b.blob(x, y, z, 0.14, 0.076, 0.23, winter ? 0xecf4f4 : 0x758045, Math.atan2(span.dx, span.dz))
  }
}
