import type { Entrance } from '../entrance'
import type { InteriorMesh } from './mesh'
import type { WindowPane } from './lighting'

const BRASS = 0xe7b45b, IRON = 0x383c3b, LINEN = 0xffebc7
const SPINES = [0x9e4735, 0x4c7971, 0x495d76, 0xe5b150, 0x723e46, 0x97a67a]

export function windowFrame(b: InteriorMesh, home: Entrance, x: number, w: number, cloth: number, church: boolean, panes: WindowPane[],
  sill = church ? 1.69 : 0.79, head = church ? home.height-1.82 : sill+Math.min(1.48, home.height*0.49), curtains = true) {
  const { trim, wood, derelict } = home
  for (const sign of [-1,1]) b.box(x+sign*(w/2+0.04),(sill+head)/2,0.046,0.08,head-sill,0.09,wood)
  b.box(x,head+0.04,0.046,w+0.16,0.08,0.09,wood)
  b.box(x, sill-0.045, 0.1, w+0.24, 0.09, 0.18, trim)
  const bands: [number, number][] = []
  if (church) {
    b.triangle([x-w/2-0.08, head, 0.04], [x+w/2+0.08, head, 0.04], [x, head+0.85, 0.04], wood)
    b.triangle([x-w/2, head, 0.05], [x+w/2, head, 0.05], [x, head+0.73, 0.05], BRASS)
    for (let i=0; i<4; i++) {
      const y = sill+(head-sill)*i/4
      for (const sign of [-1, 1]) {
        const u = x+sign*w/4
        b.box(x+sign*(w/2-0.04),y+(head-sill)/8,0.051,0.08,(head-sill)/4,0.025,i%2 ? 0x538396 : 0xaa4452)
        const rise = (head-sill)/8, mid = y+rise
        b.triangle([u-w*0.1,mid,0.055], [u+w*0.1,mid,0.055], [u,mid+rise*0.6,0.055], BRASS)
        b.triangle([u-w*0.1,mid,0.055], [u,mid-rise*0.6,0.055], [u+w*0.1,mid,0.055], BRASS)
      }
      b.box(x, y, 0.068, w, 0.055, 0.04, wood)
      bands.push([y+0.028, y+(head-sill)/4-0.028])
    }
  } else if (derelict) {
    b.box(x, sill+0.38, 0.103, w+0.22, 0.15, 0.043, 0x78604a)
    bands.push([sill, sill+0.305], [sill+0.455, head])
  } else if (curtains) {
    b.box(x, head+0.09, 0.127, w+0.38, 0.044, 0.045, wood)
    for (const sign of [-1, 1]) {
      b.box(x+sign*w/2, (head+sill)/2, 0.132, 0.26, head-sill+0.16, 0.07, cloth)
      b.box(x+sign*(w/2-0.08), (head+sill)/2, 0.132, 0.054, head-sill+0.15, 0.12, trim)
    }
    b.box(x, head-0.4, 0.069, w, 0.047, 0.042, trim)
    bands.push([sill, head-0.424], [head-0.376, head])
  } else bands.push([sill,head])
  b.box(x, (head+sill)/2, 0.07, 0.062, head-sill, 0.05, church ? wood : trim)
  const clear = w/2-(derelict || church || !curtains ? 0.02 : 0.13)
  for (const sign of [-1,1]) {
    const left = b.point(x+(sign<0 ? -clear : 0.031),0.046)
    const right = b.point(x+(sign<0 ? -0.031 : clear),0.046)
    panes.push({x:left[0], z:left[1], dx:right[0]-left[0], dz:right[1]-left[1], bands})
  }
}

export function pendant(b: InteriorMesh, height: number, home: Entrance) {
  const drop = Math.min(height-2.14, 0.48)
  b.box(0, height-drop/2, 0, 0.025, drop, 0.025, IRON)
  b.box(0, height-drop+0.08, 0, 0.44, 0.16, 0.44, home.wood)
  b.box(0, height-drop, 0, 0.36, 0.06, 0.36, home.derelict ? 0x978e7c : 0xffefac)
}

// Floor envelopes, also used to place the colliders. +Z is the front.
export const sizes = {
  sofa: [2.12, 0.88], bed: [1.58, 2.1], kitchen: [2.25, 0.64], table: [2, 0.94],
  shelves: [1.65, 0.43], counter: [1.62, 0.68], bench: [1.55, 0.69], chest: [0.83, 0.46],
} as const
export type Piece = keyof typeof sizes

export function furniture(b: InteriorMesh, piece: Piece, home: Entrance, cloth: number, random: () => number) {
  const { trim, wood, derelict } = home
  const oak = home.era === 'Contemporary' ? 0xcd9d6d : 0x935e3e
  const [w, d] = sizes[piece]
  if (piece==='sofa' || piece==='table' || piece==='bed') {
    const end = d/2+0.84
    b.box(0, 0.007, end-0.64, w+0.35, 0.008, 1.28, cloth)
    for (const sign of [-1,1]) {
      b.box(0, 0.013, end-0.64+sign*0.53, w+0.2, 0.004, 0.046, trim)
      b.box(sign*(w/2+0.08), 0.013, end-0.64, 0.04, 0.004, 1.02, trim)
    }
    for (let i=-3; i<=3; i++) {
      const x = i*w/8
      b.triangle([x-0.078,0.014,end-0.32], [x,0.014,end-0.19], [x+0.078,0.014,end-0.32], trim)
      b.triangle([x-0.078,0.014,end-0.32], [x+0.078,0.014,end-0.32], [x,0.014,end-0.45], trim)
    }
  }
  b.box(0, 0.021, 0, w+0.04, 0.006, d+0.04, derelict ? 0x51483e : 0x815b42)
  switch (piece) {
    case 'sofa':
      b.box(0, 0.18, 0, w-0.12, 0.33, d-0.07, wood)
      b.box(0, 0.64, -0.32, w-0.05, 0.69, 0.24, cloth)
      for (const sign of [-1, 1]) {
        b.box(sign*0.97, 0.41, 0, 0.18, 0.58, d, cloth)
        b.box(sign*0.44, 0.42, 0.1, 0.86, 0.19, 0.65, cloth)
        b.box(sign*0.62, 0.68, -0.11, 0.37, 0.33, 0.2, sign>0 ? trim : 0xd59849)
      }
      break
    case 'bed':
      b.box(0, 0.24, 0, w, 0.36, d, wood)
      b.box(0, 0.64, -1, w, 0.69, 0.1, oak)
      b.box(0, 0.47, 0, w-0.06, 0.2, d-0.1, trim)
      b.box(0, 0.54, 0.32, w-0.02, 0.17, 1.42, cloth)
      for (const sign of [-1, 1]) {
        b.box(sign*0.37, 0.622, -0.66, 0.65, 0.13, 0.39, LINEN)
        b.box(0, 0.631, 0.34+sign*0.52, w-0.02, 0.012, 0.055, trim)
      }
      break
    case 'kitchen':
      b.box(0, 0.44, 0, w-0.05, 0.88, d-0.05, wood)
      b.box(0, 0.9, 0, w, 0.064, d, oak)
      for (const x of [-0.72, 0, 0.72]) {
        b.box(x, 0.47, 0.3, 0.69, 0.73, 0.028, trim)
        b.box(x, 0.74, 0.315, 0.22, 0.031, 0.03, wood)
      }
      b.box(-0.65, 0.937, 0, 0.69, 0.025, 0.43, 0xabb9b8)
      b.box(-0.65, 0.95, 0, 0.6, 0.012, 0.34, 0x596a70)
      b.box(-0.65, 1.04, -0.25, 0.04, 0.24, 0.04, IRON)
      b.box(-0.65, 1.16, -0.17, 0.04, 0.04, 0.19, IRON)
      b.box(0.68, 0.94, 0, 0.65, 0.03, 0.51, IRON)
      for (const sign of [-1, 1]) b.box(0.68+sign*0.15, 0.96, 0, 0.22, 0.014, 0.22, 0x70685d)
      break
    case 'table':
      b.box(0, 0.765, 0, 1.29, 0.075, d, oak)
      b.box(0, 0.81, 0, 0.42, 0.02, d, cloth)
      for (const sign of [-1, 1]) {
        b.box(sign*0.5, 0.37, 0, 0.12, 0.74, 0.69, wood)
        b.box(sign*0.785, 0.445, 0, 0.43, 0.066, 0.48, oak)
        b.box(sign*0.96, 0.49, 0, 0.08, 0.98, 0.44, wood)
        b.box(sign*0.655, 0.215, 0, 0.067, 0.43, 0.4, wood)
        b.box(sign*0.423, 0.814, 0, 0.27, 0.022, 0.27, LINEN)
      }
      b.box(0, 0.92, 0, 0.16, 0.21, 0.16, 0xad5a3b)
      for (const x of [-0.07, 0, 0.07]) {
        const y = 1.21+random()*0.16
        b.box(x, (1+y)/2, 0, 0.013, y-1, 0.013, 0x537347)
        b.box(x, y, 0, 0.084, 0.073, 0.084, x ? BRASS : 0xd45549)
      }
      break
    case 'shelves':
      b.box(0, 0.92, -0.185, w, 1.84, 0.06, wood)
      for (const sign of [-1, 1]) b.box(sign*0.79, 0.92, 0, 0.07, 1.84, d, oak)
      for (let row=0; row<=4; row++) {
        const y = 0.09+row*0.43
        b.box(0, y, 0, w, 0.054, d, oak)
        if (row === 4) break
        for (let i=0; i<9; i++) {
          if (random() < (derelict ? 0.88 : 0.14)) continue
          const h = 0.17+random()*0.19
          b.box((i-4)*0.164, y+0.027+h/2, 0, 0.143, h, 0.283, SPINES[Math.floor(random()*SPINES.length)])
        }
      }
      break
    case 'counter':
    case 'bench':
      b.box(0, 0.44, 0, w-0.1, 0.88, d-0.08, wood)
      b.box(0, 0.91, 0, w, 0.085, d, oak)
      if (piece === 'counter') {
        b.box(-0.37, 1.03, 0, 0.41, 0.18, 0.38, trim)
        b.box(-0.37, 1.21, -0.12, 0.33, 0.19, 0.09, IRON)
        b.panel(-0.49, -0.25, 1.16, 1.26, -0.067, 0x80b896)
      } else {
        b.box(0.2, 1.013, 0, 0.57, 0.12, 0.32, cloth)
        b.box(-0.36, 0.979, 0, 0.052, 0.056, 0.42, oak)
        b.box(-0.36, 1.006, -0.16, 0.21, 0.108, 0.08, IRON)
      }
      break
    case 'chest':
      b.box(0, 0.25, 0, w-0.04, 0.5, d-0.04, oak)
      b.box(0, 0.54, 0, w, 0.08, d, wood)
      for (const sign of [-1, 1]) b.box(sign*0.26, 0.29, 0, 0.054, 0.59, d+0.006, IRON)
      b.box(0, 0.45, 0.216, 0.1, 0.12, 0.03, BRASS)
  }
}
