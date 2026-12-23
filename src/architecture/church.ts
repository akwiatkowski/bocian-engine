import type { Height, Ring } from '../world'
import type { Vec } from '../batch'
import { IRON, STONE, type Design } from './design'
import { steps, Wall } from './facade'

const COPPER = 0x426663
const GILT = 0xe9b952

function lancet(wall: Wall, x: number, y: number, width: number, height: number, style: Design, bell: boolean) {
  const { b } = wall
  const spring = y + height - width * 0.63
  b.level = 0
  const clear = wall.windows && !bell && spring>y+0.4
  if (clear) {
    wall.aperture(x,(spring+y)/2,width-0.18,spring-y-0.2,0x426378,true)
    wall.surround(x,(spring+y)/2,width-0.18,spring-y-0.2,0.2,style.trim)
  } else wall.panel(x, (spring + y) / 2, 0.042, width + 0.34, spring - y + 0.04, style.trim)
  b.tri(wall.at(x - width / 2 - 0.17, spring, 0.042), wall.at(x + width / 2 + 0.17, spring, 0.042),
    wall.at(x, y + height + 0.24, 0.042), style.trim)
  if (!clear) wall.panel(x, (spring + y) / 2, 0.064, width, spring - y, IRON)
  b.tri(wall.at(x - width / 2, spring, 0.064), wall.at(x + width / 2, spring, 0.064),
    wall.at(x, y + height, 0.064), IRON)
  b.level = 1
  wall.box(x, y - 0.078, 0.092, width + 0.49, 0.16, 0.31, style.trim)
  
  if (bell) {
    for (let v = y + 0.19; v < spring; v += 0.215) wall.box(x, v, 0.122, width - 0.095, 0.099, 0.12, style.wood, 0.47)
  } else {
    for (const sign of [-1, 1]) {
      const u = x + sign * width * 0.22
      if (!clear) wall.glass(u, (spring + y) / 2, 0.093, width * 0.36, spring - y - 0.2, 0x426378, true)
      for (let i = 1; i < 4; i++) wall.panel(u, y + i * (spring - y) / 4, 0.105, width * 0.37, 0.063, IRON)
      b.beam(wall.at(x, spring + width * 0.39, 0.12), wall.at(u, spring - 0.11, 0.12), 0.058, 0.058, GILT)
    }
    wall.panel(x, (spring + y) / 2, 0.11, 0.084, spring - y, style.trim)
  }
}

function clock(wall: Wall, y: number, radius: number) {
  const { b } = wall
  const x = wall.width / 2
  const centre = wall.at(x, y, 0.09)
  const points: Vec[] = []
  b.level = 0
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6
    points.push(wall.at(x + radius * Math.cos(angle), y + radius * Math.sin(angle), 0.09))
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[i], c = points[(i + 1) % points.length]
    b.tri(centre, a, c, 0xffe6ae)
    b.beam(a, c, 0.09, 0.085, IRON)
    b.level = 1
    const angle = i * Math.PI / 6
    const dx = radius * Math.cos(angle), dy = radius * Math.sin(angle)
    b.beam(wall.at(x + dx * 0.72, y + dy * 0.72, 0.124), wall.at(x + dx * 0.91, y + dy * 0.91, 0.124), 0.055, 0.054, IRON)
    b.level = 0
  }
  b.beam(wall.at(x, y, 0.146), wall.at(x + radius * 0.67, y + radius * 0.38, 0.146), 0.057, 0.06, IRON)
  b.beam(wall.at(x, y, 0.151), wall.at(x - radius * 0.33, y + radius * 0.38, 0.151), 0.071, 0.07, IRON)
}

function spire(wall: Wall, base: number, width: number) {
  const { b } = wall
  const x = wall.width / 2, depth = 0.24 - width / 2
  const top = base + width * 1.94
  const tip = wall.at(x, top, depth)
  const rim: Vec[] = [], shoulder: Vec[] = [], waist: Vec[] = []
  b.level = 0
  for (let i = 0; i < 8; i++) {
    const angle = Math.PI * (i + 0.5) / 4
    const u = Math.cos(angle) * width, d = Math.sin(angle) * width
    rim.push(wall.at(x + 0.63 * u, base, depth + 0.63 * d))
    shoulder.push(wall.at(x + 0.41 * u, base + width * 0.24, depth + 0.41 * d))
    waist.push(wall.at(x + 0.34 * u, base + width * 0.53, depth + 0.34 * d))
  }
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8
    b.quad(rim[i], rim[j], shoulder[j], shoulder[i], COPPER)
    b.quad(shoulder[i], shoulder[j], waist[j], waist[i], 0x344f4c)
    b.tri(waist[i], waist[j], tip, COPPER)
    b.level = 1
    b.beam(waist[i], tip, 0.065, 0.065, 0x63847b)
    b.beam(shoulder[i], shoulder[j], 0.098, 0.098, GILT)
    b.level = 0
  }
  b.blob(...tip, 0.23, 0.27, 0.23, GILT)
  wall.box(x, top + 0.8, depth, 0.115, 1.64, 0.115, GILT)
  wall.box(x, top + 1.08, depth, 1.03, 0.117, 0.117, GILT)
}

function tower(front: Wall, floor: number, style: Design, ground: Height) {
  const { b } = front
  const width = Math.min(4.23, front.width * 0.69)
  const x = front.width / 2
  const depth = 0.24 - width / 2
  const top = floor + style.height + 7.24
  const left = x - width / 2, right = x + width / 2
  const corners: Ring = [front.point(left, 0.24), front.point(right, 0.24),
    front.point(right, 0.24 - width), front.point(left, 0.24 - width)]
  b.level = 0
  // The tower shares the entrance with the nave. Leave the ground storey hollow.
  const lintel = floor + 2.26
  front.box(x, (top + lintel) / 2, depth, width, top - lintel, width, style.wall)
  const gap = front.opening!.width
  for (const sign of [-1,1]) {
    front.box(x+sign*(width+gap)/4,floor+1.13,0.12,(width-gap)/2,2.26,0.24,style.wall)
  }
  front.box(x, floor - 0.52, depth, width, 1.04, width, STONE)
  for (const y of [floor + 4.65, top - 3.42, top - 0.38]) {
    front.box(x, y, depth, width + 0.28, 0.21, width + 0.28, style.trim)
    front.box(x, y + 0.135, depth, width + 0.17, 0.083, width + 0.17, style.wood)
    
  }
  front.box(x, top - 0.086, depth, width + 0.49, 0.18, width + 0.49, COPPER)
  
  for (let i = 0; i < 4; i++) {
    const wall = new Wall(b, corners[i], corners[(i + 1) % 4])
    for (const side of [-1, 1]) {
      const u = width * (0.5 + side * 0.151)
      lancet(wall, u, top - 2.96, width * 0.18, 2.13, style, true)
      b.level = 1
      wall.box(width * (0.5 + side * 0.458), top - 1.88, 0.055, 0.22, 2.77, 0.17, style.trim)
    }
    if (i !== 0) continue
    clock(wall, floor + style.height + 0.67, Math.min(1.09, width * 0.32))
    const centre = width / 2
    b.level = 0
    const portal = Math.min(width * 0.63, 2.27)
    wall.panel(centre, floor + 2.72, 0.061, portal + 0.58, 0.92, style.trim)
    for (const sign of [-1,1]) wall.box(centre+sign*(gap/2+0.12),floor+1.15,0.08,0.24,2.3,0.15,style.trim)
    b.tri(wall.at(centre - portal / 2 - 0.29, floor + 3.18, 0.061),
      wall.at(centre + portal / 2 + 0.29, floor + 3.18, 0.061), wall.at(centre, floor + 4.3, 0.061), style.trim)
    wall.panel(centre, floor + 2.59, 0.092, portal, 0.66, style.wood)
    b.tri(wall.at(centre - portal / 2, floor + 2.92, 0.092), wall.at(centre + portal / 2, floor + 2.92, 0.092),
      wall.at(centre, floor + 3.91, 0.092), IRON)
    steps(wall, centre, floor + 0.07, portal + 0.54, ground)
    wall.panel(centre, floor + 2.32, 0.134, portal, 0.115, IRON)
    wall.box(centre, floor + 3.35, 0.129, 0.072, 0.61, 0.066, GILT)
    wall.box(centre, floor + 3.45, 0.129, 0.43, 0.066, 0.066, GILT)
  }
  spire(front, top, width)
}

export function church(walls: Wall[], front: Wall, style: Design, floor: number, ground: Height) {
  const top = floor + style.height
  for (const wall of walls) {
    const { width, b } = wall
    if (width < 2) continue
    b.level = 0
    wall.box(width / 2, top - 0.32, 0, width + 0.1, 0.33, 0.36, style.trim)
    if (wall.opening) {
      // The nave's horizontal stone course ends at the tower, not inside its portal.
      const edge=(width-Math.min(4.23,width*0.69))/2
      for (const x of [edge/2,width-edge/2]) wall.panel(x,floor+0.98,0.019,edge,0.27,style.trim)
    } else wall.panel(width / 2, floor + 0.98, 0.019, width, 0.27, style.trim)
    const bays = Math.max(1, Math.floor(width / 3.02))
    const step = (width - 0.68) / bays
    for (let i = 0; i <= bays; i++) {
      const u = 0.34 + step * i
      if (wall === front && i > 0 && i < bays) continue
      b.level = 0
      wall.box(u, (top + floor) / 2 - 0.23, 0.16, 0.51, style.height - 0.46, 0.47, 0x8e4633)
      wall.box(u, floor + 0.62, 0.21, 0.64, 1.25, 0.56, STONE)
      for (const y of [floor + 1.28, top - 0.68]) {
        wall.box(u, y, 0.22, 0.66, 0.19, 0.63, style.trim)
        
      }
      if (wall !== front && i < bays) lancet(wall, u + step / 2, floor + 1.75, Math.min(1.35, step * 0.5), style.height - 2.78, style, false)
    }
  }
  for (const wall of walls) if (wall.windows) wall.shell(style,floor)
  tower(front, floor, style, ground)
}
