import type { Batch, Vec } from '../batch'
import type { WindowOpening } from '../entrance'
import type { Height, Point } from '../world'
import { GLASS, IRON, STONE, type Design } from './design'
import { brokenGlass, weathering } from './decay'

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
  garage?: [number, number]
  opening?: { u:number; width:number }
  windows?: WindowOpening[]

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

  bays(style: Design) {
    return Math.max(1, Math.floor((this.width - 0.32) / (style.block ? 2.85 : 2.62)))
  }

  door(style: Design) {
    if (style.church || style.shop || style.shed) return this.width / 2
    const bays = this.bays(style)
    return this.width * (Math.floor(bays / 2) + 0.5) / bays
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

  // Only inhabited ground floors register apertures. Dormers, upper storeys
  // and buildings without entrances retain their static glazing.
  aperture(u:number, y:number, width:number, height:number, colour:number, lit:boolean) {
    this.windows!.push({u, width, sill:y-height/2, head:y+height/2,
      colour:this.b.derelict ? 0x222522 : colour, lit:lit && !this.b.derelict})
  }

  surround(u:number, y:number, w:number, h:number, border:number, colour:number) {
    for (const sign of [-1,1]) {
      this.box(u+sign*(w+border)/2,y,0.023,border,h,0.094,colour)
      this.box(u,y+sign*(h+border)/2,0.023,w+2*border,border,0.094,colour)
    }
  }

  shell(style:Design, floor:number) {
    const top = floor+style.height
    this.b.level = 0
    let edge = 0, batten = 0.25
    const boards = (end:number, sill:number, head:number) => {
      if (!style.timber || style.gableBeams) return
      this.b.level = 2
      for (; batten<end; batten+=0.28) {
        if (sill>floor) this.panel(batten,(floor+sill)/2,0.011,0.023,sill-floor,style.wood)
        if (head<top) this.panel(batten,(head+top)/2,0.011,0.023,top-head,style.wood)
      }
      this.b.level = 0
    }
    const cut = (u:number, width:number, sill:number, head:number) => {
      const left = u-width/2
      if (left>edge) this.panel((edge+left)/2,(floor+top)/2,0,left-edge,style.height,style.wall)
      if (sill>floor) this.panel(u,(floor+sill)/2,0,width,sill-floor,style.wall)
      this.panel(u,(head+top)/2,0,width,top-head,style.wall)
      edge = u+width/2
      boards(left,floor,floor)
      boards(edge,sill,head)
    }
    let door = this.opening
    if (this.windows) for (const pane of this.windows) {
      if (door && door.u<pane.u) {
        cut(door.u,door.width,floor,floor+2.22)
        door = undefined
      }
      cut(pane.u,pane.width,pane.sill,pane.head)
    }
    if (door) cut(door.u,door.width,floor,floor+2.22)
    if (edge<this.width) this.panel((edge+this.width)/2,(floor+top)/2,0,this.width-edge,style.height,style.wall)
    boards(this.width,floor,floor)
  }

  glass(u: number, y: number, depth: number, w: number, h: number, colour: number, lit: boolean) {
    if (this.b.derelict) return this.panel(u, y, depth, w, h, 0x222522)
    if (!lit) return this.panel(u, y, depth, w, h, colour)
    this.b.window(...this.at(u, y, depth - 0.016), w, h, 0.032, colour, this.yaw)
  }
}

export function facade(wall: Wall, style: Design, bottom: number, floor: number,
  front: boolean, ground: Height, random: () => number, porch: number) {
  decorate(wall, style, bottom, floor, front, ground, random, porch)
  // Church apertures are measured by the lancet builder after the roof.
  if (!style.church || !wall.windows) wall.shell(style, floor)
}

function decorate(wall: Wall, style: Design, bottom: number, floor: number,
  front: boolean, ground: Height, random: () => number, porch: number) {
  const { b, width } = wall
  const centre = width / 2
  const top = floor + style.height
  const story = style.height / style.floors
  b.level = 0
  wall.panel(centre, (floor + bottom) / 2, 0, width, floor - bottom, STONE)
  const sill = style.church ? style.trim : 0xaba091
  if (wall.opening) {
    // Split the actual shell rather than placing an interactive prop in front of a solid wall.
    const {u, width:gap} = wall.opening
    const head = floor + 2.22 // 2.16 m clear above the raised doorstep
    const left = u-gap/2, right = u+gap/2
    for (const sign of [-1,1]) wall.box(u+sign*(gap/2+0.052),floor+1.11,0,0.104,2.22,0.2,style.trim)
    wall.box(u,head+0.06,0,gap+0.21,0.12,0.2,style.trim)
    b.level=1
    wall.box(left/2,floor,0,left,0.13,0.21,sill)
    wall.box((width+right)/2,floor,0,width-right,0.13,0.21,sill)
  } else {
    b.level = 1
    wall.box(centre, floor, 0, width, 0.13, 0.21, sill)
  }
  if (width < 0.8) return
  if (!wall.opening && (style.repair === 'weathered' || b.derelict)) weathering(wall, style, floor, random)
  if (style.church) return

  wall.panel(centre, top - 0.14, 0.014, width, 0.28, style.wood)
  wall.box(centre, top - 0.21, 0, width + 0.07, 0.14, 0.22, style.timber ? style.wood : style.trim)
  const nordic = b.style === 'Nordic', model = b.style === 'Diorama'
  if (nordic || model) {
    b.level = 0
    for (const x of [0.12, width - 0.12]) wall.box(x, (top + floor) / 2, 0, 0.26, style.height, 0.21, style.trim)
    wall.box(centre, top - 0.15, 0, width + 0.15, model ? 0.32 : 0.17, 0.33, style.trim)
    if (model) wall.box(centre, floor + 0.07, 0, width + 0.2, 0.28, 0.38, style.trim)
  }
  if (style.shed) {
    if (wall.opening) steps(wall, wall.opening.u, floor+0.055, wall.opening.width+0.24, ground)
    else shedWall(wall, style, floor, front, ground)
    return
  }
  if (width < 1.65) return
  b.level = 1
  for (let level = 1; level < style.floors; level++) {
    const y = floor + level * story
    wall.panel(centre, y - 0.12, 0.018, width, 0.25, style.trim)
    wall.box(centre, y - 0.18, 0, width, 0.065, 0.19, STONE)
    
  }
  if (style.brick) {
    b.level = 2
    for (const x of [0.12, width - 0.12]) {
      for (let y = floor + 0.2; y < top - 0.2; y += 0.52) wall.panel(x, y, 0.027, 0.24, 0.23, style.trim)
    }
  }

  const bays = wall.bays(style)
  const spacing = width / bays
  const entrance = Math.floor(bays / 2)
  if (style.gableBeams) {
    b.level = 0
    for (let i = 0; i <= bays; i++) {
      const u = Math.min(width - 0.09, Math.max(0.09, i * spacing))
      wall.panel(u, (top + floor) / 2, 0.029, 0.18, style.height, style.wood)
    }
    for (let i = wall.opening ? 1 : 0; i <= style.floors; i++) wall.panel(centre, floor + story * i, 0.031, width, 0.21, style.wood)
  }
  for (let level = 0; level < style.floors; level++) {
    const y = floor + level * story
    if (!level && style.shop && front) {
      storefront(wall, style, floor, story, ground)
      continue
    }
    for (let bay = 0; bay < bays; bay++) {
      const x = (bay + 0.5) * spacing
      if (!level && front && bay === entrance) {
        entranceDoor(wall, style, x, floor, ground, !porch)
        continue
      }
      if (!level && wall.garage && x + 1 > wall.garage[0] && x - 1 < wall.garage[1]) continue
      const balcony = level > 0 && style.balcony && spacing > 2.45
        && (style.block ? width > 10 && bay % 3 === 1 : front && bay === entrance)
      if (style.gableBeams && !balcony) {
        b.level = 1
        for (const sign of [-1, 1]) b.beam(wall.at(x, y + 0.13, 0.036),
          wall.at(x + sign * (spacing / 2 - 0.07), y + 0.68, 0.036), 0.11, 0.11, style.wood)
      }
      if (!front && !style.block && random() < 0.16) continue
      const modern = style.era === 'Contemporary' && !nordic && !model
      const sash = style.block || balcony ? 1.57 : 1.23
      const w = Math.min(spacing - 0.75, modern ? 1.94 : sash)
      const h = Math.min(1.48, story * 0.49)
      const sill = balcony ? 0.16 : 0.84
      const head = 0.84 + h
      glazing(wall, style, x, y + (sill + head) / 2, w, head - sill,
        style.shutters && spacing > w * 2.02 && !balcony, random, !level && front && bay === entrance-1, !level)
      if (balcony) balconyRail(wall, x, y, Math.min(spacing - 0.22, 2.55), style.trim)
    }
  }
}

export function glazing(wall: Wall, style: Design, x: number, y: number, w: number,
  h: number, shutters: boolean, random: () => number, besideDoor = false, groundFloor = false) {
  const { b } = wall
  const pane = GLASS[Math.floor(random() * GLASS.length)]
  const sill = y - h / 2
  const head = y + h / 2
  // Replacement sashes form a continuous run, not a random mixture of panes.
  const replaced = style.repair === 'renovated' && (x - wall.width / 2) * style.scar >= 0
  const modern = replaced || (style.era === 'Contemporary' && b.style === 'European')
  const frame = replaced ? 0xf6f5eb : style.trim
  const model = b.style === 'Diorama'
  b.level = 0
  const colour = modern ? 0x385566 : pane
  const lit = random() < 0.4 || besideDoor
  if (groundFloor && wall.windows) {
    wall.aperture(x,y,w-0.11,h-0.12,colour,lit)
    b.level = 1
    wall.surround(x,y,w-0.11,h-0.12,0.145,frame)
  } else {
    wall.glass(x, y, 0.067, w - 0.11, h - 0.12, colour, lit)
    b.level = 1
    wall.panel(x, y, 0.033, w + 0.28, h + 0.24, frame)
    wall.panel(x, y, 0.043, w + 0.09, h + 0.09, 0x393834)
    wall.panel(x, y, 0.055, w, h, style.block || replaced ? frame : style.wood)
  }
  if (b.derelict) {
    brokenGlass(wall, x, y, w, h, random)
  } else if (modern) {
    wall.panel(x + 0.18 * w, y, 0.082, 0.097, h, replaced ? frame : style.wood)
  } else {
    wall.panel(x, y, 0.082, model ? 0.115 : 0.062, h, frame)
    wall.panel(x, y + h * 0.18, 0.082, w, model ? 0.12 : 0.061, frame)
    if (style.era === 'Prussian' || b.style === 'Nordic') wall.panel(x, y - h * 0.16, 0.083, w, 0.042, frame)
  }
  b.level = 1
  wall.box(x, sill - 0.055, 0.092, w + 0.34, 0.104, 0.29, frame)
  
  if (shutters && !replaced && !b.derelict) {
    for (const sign of [-1, 1]) {
      const u = x + sign * (w * 0.72 + 0.06)
      b.level = 1
      wall.panel(u, y, 0.084, w * 0.41, h, style.wood)
      b.level = 2
      for (let i = 1; i < 7; i++) wall.panel(u, sill + i * h / 7, 0.094, w * 0.31, 0.033, 0x2d3532)
    }
  }
  b.level = 2
  if (!b.derelict) wall.panel(x, head - h * 0.19, 0.074, w - 0.15, 0.039, 0x9caeaa)
  if (!style.block) {
    wall.box(x, head + 0.084, 0.058, w + 0.33, 0.112, 0.17, frame)
    
    if (style.brick) {
      for (let i = -2; i <= 2; i++) wall.panel(x + i * w / 5, head + 0.105, 0.153,
        w * 0.179, 0.22 - Math.abs(i) * 0.035, i ? 0x9e5037 : 0xd4996b)
    }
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
  steps(wall, x, floor + 0.055, 1.68, ground)
  if (porch) {
    wall.box(x, floor + 2.46, 0.45, 1.91, 0.115, 1.06, style.roof, 0.18)
    
    for (const side of [-1, 1]) {
      const u = x + side * 0.77
      b.beam(wall.at(u, floor + 1.93, 0), wall.at(u, floor + 2.35, 0.71), 0.084, 0.084, style.wood)
    }
  }
}

function storefront(wall: Wall, style: Design, floor: number, story: number, ground: Height) {
  const { width, b } = wall
  const centre = width / 2
  entranceDoor(wall, style, centre, floor, ground, false)
  if (width < 3.75) return
  const canvas = style.wood === 0x38594b ? 0x276151 : 0xa84032
  const awning = b.derelict ? 0x735145 : canvas
  const length = width - 0.6
  const pane = width / 2 - 1.34
  for (const sign of [-1, 1]) {
    const x = centre + sign * (0.92 + pane / 2)
    b.level = 0
    if (wall.windows) {
      wall.aperture(x,floor+1.36,pane,1.72,0x547378,true)
      b.level = 1
      wall.surround(x,floor+1.36,pane,1.72,0.11,awning)
    } else {
      wall.glass(x, floor + 1.36, 0.075, pane, 1.72, 0x547378, true)
      b.level = 1
      wall.panel(x, floor + 1.36, 0.024, pane + 0.22, 1.97, awning)
    }
    wall.box(x, floor + 0.42, 0.09, pane + 0.25, 0.11, 0.3, style.trim)
    for (let u = 1.1; u < pane; u += 1.1) wall.panel(x - pane / 2 + u, floor + 1.36, 0.09, 0.059, 1.74, style.trim)
    wall.panel(x, floor + 1.83, 0.09, pane, 0.067, style.trim)
    if (b.derelict) {
      for (let i = 0; i < 4; i++) {
        const y = floor + 0.71 + i * 0.32
        b.beam(wall.at(x - pane / 2, y, 0.14), wall.at(x + pane / 2, y + 0.23, 0.14), 0.056, 0.22, 0x826248)
      }
    }
  }
  b.level = 0
  wall.box(centre, floor + 2.44, 0.52, length, 0.097, 1.23, awning, 0.24)
  
  wall.panel(centre, floor + 2.22, 1.105, length, 0.19, awning)
  b.level = 1
  wall.box(centre, floor + story - 0.19, 0.13, width, 0.32, 0.28, awning)
  if (b.derelict) return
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
      if (wall.windows && y+0.28<floor+style.height/style.floors) {
        wall.aperture(x,y,1.25,0.56,GLASS[2],i===0)
        wall.surround(x,y,1.25,0.56,0.08,style.wood)
      } else {
        wall.panel(x, y, 0.034, 1.41, 0.71, style.wood)
        wall.glass(x, y, 0.047, 1.25, 0.56, GLASS[2], i === 0)
      }
      if (b.derelict) b.beam(wall.at(x - 0.67, y + 0.18, 0.08), wall.at(x + 0.67, y - 0.18, 0.08), 0.07, 0.17, 0x8c704d)
      else wall.panel(x, y, 0.065, 0.057, 0.58, style.trim)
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
