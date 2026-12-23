import type { Batch, Vec } from '../batch'
import { SNOW, type Design } from './design'
import type { Wall } from './facade'

export function brokenGlass(wall: Wall, x: number, y: number, w: number, h: number, random: () => number) {
  const { b } = wall
  const left = x - w / 2, right = x + w / 2, top = y + h / 2
  if (random() < (b.style === 'Rewilded' ? 0.26 : 0.58)) {
    // Planks span the reveal and have an actual thickness in grazing views.
    b.level = 0
    const tilt = (random() - 0.5) * 0.45
    for (let i = -1; i <= 1; i++) {
      const v = y + i * h * 0.27
      b.beam(wall.at(left - 0.11, v - tilt, 0.14), wall.at(right + 0.11, v + tilt, 0.14),
        0.069, 0.21, i ? 0x825c40 : 0x9d7752)
    }
    return
  }
  b.level = 1
  const edge = random() < 0.5 ? left : right
  b.tri(wall.at(edge, top, 0.076), wall.at(x, top, 0.076), wall.at(edge, top - h * 0.44, 0.076), 0x6a8386)
  b.tri(wall.at(left, top - h, 0.076), wall.at(left + w * 0.29, top - h, 0.076),
    wall.at(left, top - h * 0.69, 0.076), 0x526561)
  wall.panel(x, top - h * 0.22, 0.083, 0.061, h * 0.44, 0x887765)
  b.beam(wall.at(x, top - h * 0.41, 0.08), wall.at(right, y, 0.13), 0.049, 0.061, 0x76614a)
}

export function weathering(wall: Wall, style: Design, floor: number, random: () => number) {
  const { b, width } = wall
  const top = floor + style.height
  const stain = style.wall - ((style.wall >> 2) & 0x3f3f3f)
  b.level = 1
  // Water tracks below a leaking gutter and irregular patches of rising damp.
  const count = Math.ceil(width / (b.derelict ? 2 : 5))
  for (let i = 0; i < count; i++) {
    const w = Math.min(1.7, width / count) * (0.32 + random() * 0.6)
    const u = (i + 0.5) * width / count
    const h = 0.23 + random() * (b.derelict ? 0.92 : 0.38)
    b.quad(wall.at(u - w / 2, floor, 0.009), wall.at(u + w / 2, floor, 0.009),
      wall.at(u + w * 0.24, floor + h * 0.6, 0.009), wall.at(u - w * 0.34, floor + h, 0.009), stain)
    if (b.derelict || !i) b.tri(wall.at(u, top, 0.01), wall.at(u + w * 0.3, top, 0.01),
      wall.at(u + 0.1, top - h * 1.84, 0.01), stain)
  }
  if (b.derelict && width > 1.8) {
    b.level = 2
    const x = width * 0.27
    let a = wall.at(x, top - 0.24, 0.017)
    for (let i = 1; i <= 5; i++) {
      const c = wall.at(x + random() * 0.44, top - i * 0.42, 0.017)
      b.beam(a, c, 0.019, 0.027, 0x453e32)
      a = c
    }
  }
  if (b.style === 'Rewilded' && width > 2.4 && random() < 0.76) ivy(wall, floor, top, random)
  b.level = 1
}

function ivy(wall: Wall, floor: number, top: number, random: () => number) {
  const { width, b } = wall
  const direction = random() < 0.5 ? 1 : -1
  const start = direction > 0 ? 0.49 : width - 0.49
  const colour = b.season === 'autumn' ? 0x86412a : 0x435828
  const highlight = b.season === 'autumn' ? 0xc36a31 : 0x738a37
  let vine = wall.at(start, floor - 0.24, 0.18)
  const count = Math.ceil((top - floor) / 0.8)
  for (let i = 1; i <= count; i++) {
    const t = i / count
    const x = start + direction * (0.13 + random() * 0.38 + t * 0.46)
    const y = floor + t * (top - floor)
    const next = wall.at(x, y, 0.25)
    b.level = 0
    b.blob(...next, 0.48 + 0.54 * t, 0.73, 0.38, colour, wall.yaw)
    b.level = 1
    b.beam(vine, next, 0.07, 0.064, 0x4d402b)
    b.blob(...wall.at(x + direction * t * 0.72, y + 0.21, 0.47), 0.44, 0.5, 0.26, highlight, wall.yaw)
    vine = next
  }
  const reach = Math.min(width - 0.6, 2.1 + random() * 3.2)
  for (let u = 0.65; u < reach; u += 0.63) {
    const x = start + direction * u
    b.level = 0
    b.blob(...wall.at(x, top - 0.08, 0.34), 0.67, 0.44, 0.42, colour, wall.yaw)
    b.level = 1
    const drop = 0.38 + random() * 1.33
    b.blob(...wall.at(x, top - drop / 2, 0.51), 0.24, drop / 2, 0.19, highlight, wall.yaw)
    if (b.season === 'winter') b.blob(...wall.at(x, top + 0.27, 0.34), 0.54, 0.13, 0.32, SNOW, wall.yaw)
  }
}

export function sapling(b: Batch, root: Vec, height: number) {
  const [x, y, z] = root
  const crown: Vec = [x + 0.23, y + height, z - 0.29]
  b.level = 0
  b.beam(root, crown, 0.12, 0.12, 0x645039)
  for (const sign of [-1, 1]) {
    const tip: Vec = [x + sign * 0.74, y + height - 0.69, z + sign * 0.39]
    b.beam([x + 0.14, y + height * 0.58, z - 0.17], tip, 0.074, 0.074, 0x62523a)
    if (b.season !== 'winter') b.blob(...tip, 0.8, 0.92, 0.76, b.season === 'autumn' ? 0xac622e : 0x63833b)
  }
  if (b.season !== 'winter') b.blob(...crown, 0.91, 1.14, 0.82, b.season === 'autumn' ? 0xd89538 : 0x8daa44)
}
