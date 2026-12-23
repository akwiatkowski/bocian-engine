import type { Batch, Vec } from '../batch'
import type { Height, Point } from '../world'
import { GLASS, IRON, STONE, type Design } from './design'

// Wall coordinates run left to right as seen from outside. Depth is positive
// toward the viewer; heights stay in the same datum as the terrain.
export class Wall {
  readonly b: Batch
  readonly start: Point
  readonly end: Point
  readonly width: number
  readonly dx: number
  readonly dz: number
  readonly yaw: number

  constructor(b: Batch, start: Point, end: Point) {
    this.b = b
    this.start = start
    this.end = end
    const x = end[0] - start[0]
    const z = end[1] - start[1]
    this.width = Math.hypot(x, z)
    this.dx = x / this.width
    this.dz = z / this.width
    this.yaw = -Math.atan2(z, x)
  }

  point(u: number, depth: number): Point {
    return [this.start[0] + this.dx * u - this.dz * depth, this.start[1] + this.dz * u + this.dx * depth]
  }

  at(u: number, y: number, depth: number): Vec {
    return [this.start[0] + this.dx * u - this.dz * depth, y, this.start[1] + this.dz * u + this.dx * depth]
  }

  box(u: number, y: number, depth: number, w: number, h: number, d: number, colour: number, pitch = 0) {
    this.b.box(this.start[0] + this.dx * u - this.dz * depth, y, this.start[1] + this.dz * u + this.dx * depth,
      w, h, d, colour, this.yaw, pitch)
  }

  panel(u: number, y: number, depth: number, w: number, h: number, colour: number) {
    const left = u - w / 2, right = u + w / 2
    const bottom = y - h / 2, top = y + h / 2
    this.b.quad(this.at(left, bottom, depth), this.at(right, bottom, depth),
      this.at(right, top, depth), this.at(left, top, depth), colour)
  }

  glass(u: number, y: number, depth: number, w: number, h: number, colour: number, lit: boolean) {
    if (!lit) return this.panel(u, y, depth, w, h, colour)
    this.b.window(...this.at(u, y, depth - 0.016), w, h, 0.032, colour, this.yaw)
  }
}

export function facade(wall: Wall, style: Design, bottom: number, floor: number,
  front: boolean, ground: Height, random: () => number) {
  const { b, width } = wall
  const centre = width / 2
  const top = floor + style.height
  const story = style.height / style.floors
  b.level = 0
  wall.panel(centre, (floor + bottom) / 2, 0, width, floor - bottom, STONE)
  wall.panel(centre, (floor + top) / 2, 0, width, style.height, style.wall)
  b.level = 1
  wall.box(centre, floor, 0, width, 0.13, 0.21, style.church ? style.trim : 0xaba091)
  if (style.church || width < 0.8) return

  wall.panel(centre, top - 0.14, 0.014, width, 0.28, style.wood)
  wall.box(centre, top - 0.21, 0, width + 0.07, 0.14, 0.22, style.timber ? style.wood : style.trim)
  if (style.timber) {
    b.level = 2
    for (let x = 0.25; x < width; x += 0.28) wall.panel(x, (top + floor) / 2, 0.011, 0.019, style.height, 0x694e3e)
  }
  if (style.shed) {
    shedWall(wall, style, floor, front, ground)
    return
  }
  if (width < 1.65) return
  b.level = 1
  for (let level = 1; level < style.floors; level++) {
    const y = floor + level * story
    wall.panel(centre, y - 0.12, 0.018, width, 0.25, style.trim)
    wall.box(centre, y - 0.18, 0, width, 0.065, 0.19, STONE)
  }
  if (style.brick || style.gableBeams) {
    b.level = 2
    for (const x of [0.12, width - 0.12]) {
      if (style.brick) {
        for (let y = floor + 0.2; y < top - 0.2; y += 0.52) wall.panel(x, y, 0.027, 0.24, 0.23, style.trim)
      } else wall.panel(x, (top + floor) / 2, 0.025, 0.17, style.height, style.wood)
    }
  }

  const bays = Math.max(1, Math.floor((width - 0.32) / (style.block ? 2.85 : 2.62)))
  const spacing = width / bays
  const entrance = Math.floor(bays / 2)
  for (let level = 0; level < style.floors; level++) {
    const y = floor + level * story
    if (!level && style.shop && front) {
      storefront(wall, style, floor, story, ground)
      continue
    }
    for (let bay = 0; bay < bays; bay++) {
      const x = (bay + 0.5) * spacing
      if (!level && front && bay === entrance) {
        entranceDoor(wall, style, x, floor, ground, true)
        continue
      }
      if (!front && !style.block && random() < 0.16) continue
      const balcony = level > 0 && style.balcony && spacing > 2.45
        && (style.block ? width > 10 && bay % 3 === 1 : front && bay === entrance)
      const w = Math.min(spacing - 0.75, style.block || balcony ? 1.57 : 1.23)
      const h = Math.min(1.48, story * 0.49)
      const sill = balcony ? 0.16 : 0.84
      const head = 0.84 + h
      glazing(wall, style, x, y + (sill + head) / 2, w, head - sill,
        style.shutters && spacing > w * 2.02 && !balcony, random)
      if (balcony) balconyRail(wall, x, y, Math.min(spacing - 0.22, 2.55), style.trim)
    }
  }
}

export function glazing(wall: Wall, style: Design, x: number, y: number, w: number,
  h: number, shutters: boolean, random: () => number) {
  const { b } = wall
  const pane = GLASS[Math.floor(random() * GLASS.length)]
  const sill = y - h / 2
  const head = y + h / 2
  b.level = 0
  wall.glass(x, y, 0.067, w - 0.11, h - 0.12, pane, random() < 0.4)
  b.level = 1
  // Shadow reveal, pale outer casing and the sash in front of the glass.
  wall.panel(x, y, 0.021, w + 0.28, h + 0.24, style.trim)
  wall.panel(x, y, 0.037, w + 0.09, h + 0.09, 0x393834)
  wall.panel(x, y, 0.049, w, h, style.block ? style.trim : style.wood)
  wall.panel(x, y, 0.082, 0.062, h, style.trim)
  wall.panel(x, y + h * 0.18, 0.082, w, 0.061, style.trim)
  wall.box(x, sill - 0.055, 0.092, w + 0.34, 0.104, 0.29, style.trim)
  if (shutters) {
    for (const sign of [-1, 1]) {
      const u = x + sign * (w * 0.72 + 0.06)
      b.level = 1
      wall.panel(u, y, 0.084, w * 0.41, h, style.wood)
      b.level = 2
      for (let i = 1; i < 7; i++) wall.panel(u, sill + i * h / 7, 0.094, w * 0.31, 0.033, 0x2d3532)
    }
  }
  b.level = 2
  wall.panel(x, head - h * 0.19, 0.074, w - 0.15, 0.039, 0x9caeaa)
  if (!style.block) {
    wall.box(x, head + 0.084, 0.058, w + 0.33, 0.112, 0.17, style.trim)
    if (style.brick) wall.panel(x, head + 0.105, 0.153, 0.2, 0.22, 0xc68a62)
  }
}

function balconyRail(wall: Wall, x: number, floor: number, width: number, colour: number) {
  wall.b.level = 1
  wall.box(x, floor, 0.48, width, 0.17, 1.07, colour)
  wall.box(x, floor + 1, 0.97, width, 0.074, 0.074, IRON)
  for (const side of [-1, 1]) {
    const u = x + side * (width / 2 - 0.04)
    wall.box(u, floor + 0.53, 0.97, 0.061, 0.96, 0.061, IRON)
    wall.box(u, floor + 1, 0.49, 0.067, 0.074, 0.96, IRON)
  }
  wall.b.level = 2
  for (let u = 0.18; u < width - 0.1; u += 0.15) wall.panel(x - width / 2 + u, floor + 0.53, 0.975, 0.034, 0.91, IRON)
  for (let d = 0.17; d < 0.95; d += 0.16) {
    for (const side of [-1, 1]) wall.box(x + side * (width / 2 - 0.04), floor + 0.53, d, 0.032, 0.91, 0.032, IRON)
  }
}

export function steps(wall: Wall, x: number, y: number, width: number, ground: Height) {
  wall.b.level = 1
  const drop = y - ground(...wall.point(x, 0.8))
  const count = Math.max(1, Math.min(6, Math.ceil(drop / 0.18)))
  for (let i = 0; i < count; i++) {
    const d = 0.25 + 0.3 * i
    const top = y - i * drop / count
    const base = Math.min(top - 0.05, ground(...wall.point(x, d)) - 0.28)
    wall.box(x, (top + base) / 2, d, width + i * 0.11, top - base, i ? 0.31 : 0.55, STONE)
  }
}

function entranceDoor(wall: Wall, style: Design, x: number, floor: number, ground: Height, porch: boolean) {
  const { b } = wall
  b.level = 0
  wall.panel(x, floor + 1.09, 0.081, 1.11, 2.18, style.wood)
  b.level = 1
  wall.panel(x, floor + 1.17, 0.023, 1.5, 2.34, style.trim)
  wall.panel(x, floor + 1.13, 0.046, 1.25, 2.26, 0x332b29)
  wall.glass(x, floor + 1.58, 0.108, 0.81, 0.81, GLASS[0], true)
  wall.panel(x, floor + 1.58, 0.12, 0.052, 0.81, style.wood)
  steps(wall, x, floor + 0.055, 1.68, ground)
  if (porch) {
    wall.box(x, floor + 2.46, 0.45, 1.91, 0.115, 1.06, style.roof, 0.18)
    for (const side of [-1, 1]) {
      const u = x + side * 0.77
      b.beam(wall.at(u, floor + 1.93, 0), wall.at(u, floor + 2.35, 0.71), 0.084, 0.084, style.wood)
    }
  }
  b.level = 2
  for (const side of [-1, 1]) {
    const u = x + side * 0.22
    wall.panel(u, floor + 0.58, 0.094, 0.37, 0.8, 0x392f2a)
    wall.panel(u, floor + 0.58, 0.109, 0.306, 0.735, style.wood)
  }
  wall.box(x + 0.39, floor + 1.07, 0.16, 0.16, 0.055, 0.105, 0xcaa565)
}

function storefront(wall: Wall, style: Design, floor: number, story: number, ground: Height) {
  const { width, b } = wall
  const centre = width / 2
  entranceDoor(wall, style, centre, floor, ground, false)
  if (width < 3.75) return
  const awning = style.wood === 0x38594b ? 0x276151 : 0xa84032
  const length = width - 0.6
  const pane = width / 2 - 1.34
  for (const sign of [-1, 1]) {
    const x = centre + sign * (0.92 + pane / 2)
    b.level = 0
    wall.glass(x, floor + 1.36, 0.075, pane, 1.72, 0x547378, true)
    b.level = 1
    wall.panel(x, floor + 1.36, 0.024, pane + 0.22, 1.97, awning)
    wall.box(x, floor + 0.42, 0.09, pane + 0.25, 0.11, 0.3, style.trim)
    for (let u = 1.1; u < pane; u += 1.1) wall.panel(x - pane / 2 + u, floor + 1.36, 0.09, 0.059, 1.74, style.trim)
    wall.panel(x, floor + 1.83, 0.09, pane, 0.067, style.trim)
  }
  b.level = 0
  wall.box(centre, floor + 2.44, 0.52, length, 0.097, 1.23, awning, 0.24)
  wall.panel(centre, floor + 2.22, 1.105, length, 0.19, awning)
  b.level = 1
  wall.box(centre, floor + story - 0.19, 0.13, width, 0.32, 0.28, awning)
  const stripes = Math.ceil(length / 0.92)
  const stripe = length / (2 * stripes + 1)
  for (let i = 0; i < stripes; i++) {
    const x = 0.3 + stripe * (1.5 + 2 * i)
    wall.box(x, floor + 2.489, 0.53, stripe, 0.026, 1.23, 0xffe6bc, 0.24)
    wall.panel(x, floor + 2.22, 1.122, stripe, 0.19, 0xffe6bc)
  }
}

function shedWall(wall: Wall, style: Design, floor: number, front: boolean, ground: Height) {
  const { b, width } = wall
  b.level = 0
  if (!front) {
    if (width < 4.5) return
    const bays = Math.ceil(width / 5.2)
    for (let i = 0; i < bays; i++) {
      const x = width * (i + 0.5) / bays
      const y = floor + style.height - 0.95
      wall.panel(x, y, 0.034, 1.41, 0.71, style.wood)
      wall.panel(x, y, 0.047, 1.25, 0.56, GLASS[2])
      wall.panel(x, y, 0.065, 0.057, 0.58, style.trim)
    }
    return
  }
  const w = Math.min(style.workshop ? 4.3 : 3.15, width - 0.4)
  const h = Math.min(3.9, style.height - 0.39)
  const x = width / 2
  const y = floor + h / 2
  wall.panel(x, y, 0.033, w + 0.25, h + 0.23, style.trim)
  wall.panel(x, y, 0.048, w, h, style.wood)
  steps(wall, x, floor + 0.04, w + 0.1, ground)
  wall.panel(x, y, 0.065, 0.052, h, IRON)
  if (style.workshop) {
    for (let v = 0.31; v < h; v += 0.31) wall.panel(x, floor + v, 0.078, w, 0.034, IRON)
  } else {
    for (const side of [-1, 1]) {
      b.beam(wall.at(x + side * (w / 2 - 0.06), floor + 0.24, 0.09),
        wall.at(x + side * 0.09, floor + h - 0.24, 0.09), 0.084, 0.065, style.trim)
    }
    for (const v of [0.24, h - 0.24]) wall.box(x, floor + v, 0.099, w, 0.094, 0.07, style.trim)
  }
}
