import type { Wall } from './architecture/facade'
import type { Land } from './terrain'
import { random } from './world'
import { bouquet } from './yards/garden'

const iron = 0x384040, concrete = 0x99978a, enamel = 0x28578a, white = 0xeee9d5
const sides = [-1, 1]

export function wayside(w: Wall, y: number, chapel: boolean) {
  const { b } = w
  w.box(0, y + 0.1, 0, 1.24, 0.48, 1.24, concrete)
  if (chapel) {
    w.box(0, y + 1.17, 0, 0.82, 1.72, 0.78, 0xf4e5be)
    w.box(0, y + 1.48, 0, 0.49, 0.72, 0.8, 0x374c60)
    w.box(0, y + 1.48, 0, 0.065, 0.53, 0.82, 0xf7ca5e)
    w.box(0, y + 1.58, 0, 0.32, 0.065, 0.82, 0xf7ca5e)
    for (const side of sides) b.box(...w.at(side * 0.28, y + 2.21, 0), 0.74, 0.11, 1.17, 0xa4422d, w.yaw, 0, -side * 0.62)
    w.box(0, y + 2.67, 0, 0.06, 0.56, 0.06, iron)
    w.box(0, y + 2.78, 0, 0.33, 0.06, 0.06, iron)
  } else {
    w.box(0, y + 2.12, 0, 0.22, 3.74, 0.22, 0x603a29)
    w.box(0, y + 3.04, 0, 2.04, 0.22, 0.21, 0x603a29)
    w.box(0, y + 3.62, 0.12, 0.44, 0.2, 0.05, white)
    for (const side of sides) {
      b.beam(w.at(side * 0.92, y + 3, 0), w.at(side * 0.35, y + 2.29, 0.1), 0.07, 0.07, white)
      b.beam(w.at(side * 0.35, y + 2.29, 0.1), w.at(0, y + 2.46, 0.1), 0.07, 0.07, 0xc5302f)
    }
  }
  if (b.derelict) return
  const rng = random(Math.round(w.start[0] * 100 + w.start[1] * 7919))
  for (const side of sides) bouquet(w, side * 0.44, y + 0.33, 0.44, side > 0 ? white : 0xe43442, rng)
}

export function hydrant(w: Wall, y: number) {
  const red = 0xc83526
  w.box(0, y + 0.5, 0, 0.21, 1.12, 0.21, red)
  w.box(0, y + 0.68, 0, 0.5, 0.17, 0.17, red)
  w.b.blob(...w.at(0, y + 1.04, 0), 0.17, 0.11, 0.17, red)
  for (const side of sides) w.box(side * 0.25, y + 0.68, 0, 0.08, 0.21, 0.21, 0xbfc6bf)
  w.box(0, y + 0.12, 0, 0.35, 0.13, 0.35, iron)
  w.box(0, y + 0.91, 0, 0.29, 0.07, 0.29, iron)
}

// A finned tank on the road-facing side of the distribution pole.
export function transformer(w: Wall, y: number) {
  w.box(0, y + 4.12, 0.49, 1.65, 0.17, 1.35, iron)
  w.box(0, y + 4.85, 0.59, 1.28, 1.34, 0.86, 0x75847d)
  w.box(0, y + 5.57, 0.59, 1.45, 0.12, 1, iron)
  w.box(0, y + 2.4, 0.16, 0.48, 0.75, 0.32, 0xd5cfaf)
  w.b.box(...w.at(0, y + 2.4, 0.33), 0.24, 0.24, 0.03, 0xeac539, w.yaw, 0, Math.PI / 4)
  w.b.level = 1
  for (let i = -4; i <= 4; i++) w.box(i * 0.14, y + 4.86, 1.06, 0.055, 1.06, 0.24, 0x526561)
  for (const side of [-1, 0, 1]) {
    w.box(side * 0.46, y + 5.83, 0.58, 0.16, 0.42, 0.16, 0x693f31)
    w.b.beam(w.at(side * 0.46, y + 6.04, 0.58), w.at(0, y + 10, side * 1.25), 0.046, 0.046, iron, undefined, 'wire')
  }
}

export function busStop(w: Wall, y: number, shelter: boolean) {
  const { b } = w
  const post = shelter ? 2.35 : 0
  w.box(post, y + 1.26, 0, 0.095, 2.72, 0.095, iron)
  b.trunk(...w.point(post, 0), 0.1)
  // D-15 enamel plate with a bus silhouette and a timetable below it.
  w.box(post, y + 2.56, 0, 0.8, 0.91, 0.09, enamel)
  w.box(post, y + 2.56, 0, 0.65, 0.65, 0.1, white)
  w.box(post, y + 2.58, 0, 0.53, 0.25, 0.11, iron)
  for (let i = -1; i <= 1; i++) w.box(post + i * 0.16, y + 2.62, 0, 0.13, 0.095, 0.12, white)
  for (const side of sides) b.blob(...w.at(post + side * 0.16, y + 2.44, 0), 0.054, 0.054, 0.06, iron)
  w.box(post, y + 1.54, 0.06, 0.44, 0.61, 0.05, white)
  if (!shelter) return
  w.box(0, y - 0.06, 0, 3.8, 0.28, 2.2, concrete)
  w.box(0, y + 1.26, -0.91, 3.62, 2.48, 0.16, white)
  w.box(0, y + 2.56, 0, 4, 0.16, 2.38, enamel, -0.1)
  w.box(0, y + 0.56, -0.49, 2.92, 0.12, 0.47, 0x885735)
  for (const side of sides) {
    w.box(side * 1.73, y + 1.24, -0.14, 0.16, 2.45, 1.58, white)
    w.box(side * 1.73, y + 0.57, -0.14, 0.19, 0.96, 1.61, enamel)
    w.box(side * 1.17, y + 0.29, -0.49, 0.14, 0.53, 0.39, iron)
    for (const d of [-0.64, -0.06, 0.47]) b.trunk(...w.point(side * 1.73, d), 0.2)
  }
  for (let i = -2; i <= 2; i++) b.trunk(...w.point(i * 0.64, -0.59), 0.4)
  b.level = 1
  for (let i = -9; i <= 9; i++) w.box(i * 0.21, y + 2.65, 0, 0.055, 0.07, 2.39, 0x587594, -0.1)
  w.box(0, y + 2.42, 1.15, 1.63, 0.51, 0.07, white)
  // Painted PKS fascia, in local coordinates so it reads from the road.
  const red = 0xad352e
  for (const u of [-0.61, -0.15]) w.box(u, y + 2.42, 1.19, 0.065, 0.37, 0.015, red)
  for (const h of [0, 0.16]) w.box(-0.49, y + 2.42 + h, 1.19, 0.29, 0.055, 0.015, red)
  w.box(-0.37, y + 2.5, 1.19, 0.06, 0.16, 0.015, red)
  for (const side of sides) b.beam(w.at(-0.15, y + 2.42, 1.19), w.at(0.13, y + 2.42 + side * 0.17, 1.19), 0.018, 0.065, red)
  for (const h of [-0.16, 0, 0.16]) w.box(0.45, y + 2.42 + h, 1.19, 0.33, 0.055, 0.015, red)
  for (const side of sides) w.box(0.45 - side * 0.14, y + 2.42 + side * 0.08, 1.19, 0.055, 0.16, 0.015, red)
  for (let i = 0; i < 6; i++) w.box(post, y + 1.73 - i * 0.078, 0.09, 0.33, 0.02, 0.01, i ? iron : red)
}

// Dry roadside drain. Raised turf shoulders form a V around the silt bed;
// a short concrete box carries the field access, not a second road bridge.
export function drain(w: Wall, land: Land) {
  const y = land.height(...w.start)
  w.box(0, y + 0.42, 0, 3.5, 0.15, 2.1, concrete)
  w.box(0, y + 0.51, 0, 3.28, 0.055, 2.06, 0xa58c69)
  for (const side of sides) {
    w.box(0, y + 0.14, side * 0.69, 3.5, 0.47, 0.23, concrete)
    const edge = side * 1.69
    w.b.quad(w.at(-1.64, y + 0.54, side * 1.03), w.at(1.64, y + 0.54, side * 1.03),
      w.at(1.64, land.height(...w.point(1.64, edge)), edge), w.at(-1.64, land.height(...w.point(-1.64, edge)), edge), 0x9b805f)
    for (let i = 0; i < 5; i++) {
      const a = side * (1.75 + i * 1.6), c = a + side * 1.6
      const low = land.height(...w.point(a, 0)), high = land.height(...w.point(c, 0))
      w.b.beam(w.at(a, low, 0), w.at(c, high, 0), 0.7, 0.13, 0x4a4530)
      for (const bank of sides) {
        w.b.quad(w.at(a, low + 0.06, bank * 0.34), w.at(c, high + 0.06, bank * 0.34),
          w.at(c, high + 0.32, bank * 0.83), w.at(a, low + 0.32, bank * 0.83), 0x77683c)
        w.b.quad(w.at(a, low + 0.32, bank * 0.83), w.at(c, high + 0.32, bank * 0.83),
          w.at(c, high - 0.08, bank * 1.33), w.at(a, low - 0.08, bank * 1.33), 0x76823c)
      }
    }
  }
}
