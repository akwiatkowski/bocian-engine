import { IRON } from '../architecture/design'
import type { Wall } from '../architecture/facade'

type Random = () => number
const SIDES = [-1,1]
const SNOW = 0xe7edf1
const PETALS = [0xe34c41,0xffbb29,0xbc538e,0xfff0cc,0x8971cb]

export function timber({b}: Wall) {
  if (b.derelict) return 0x72695b
  if (b.style === 'Nordic') return 0x993c32
  if (b.style === 'Diorama') return 0xd78146
  if (b.style === 'Heritage') return 0x70442b
  return 0x95623c
}

export function flowers(w: Wall, y: number, rng: Random) {
  const {b} = w
  w.box(0,y+0.07,0,2.1,0.42,0.78,timber(w))
  b.level = 1
  w.box(0,y+0.29,0,1.98,0.05,0.66,b.season === 'winter' ? SNOW : 0x583727)
  for (const side of SIDES) {
    w.box(0,y+0.28,side*0.36,2.12,0.065,0.08,0xd3ad75)
    b.trunk(...w.point(side*0.51,0),0.44)
  }
  if (b.derelict) return
  const colour = PETALS[Math.floor(rng()*PETALS.length)]
  for (let i=-2; i<=2; i++) bouquet(w,i*0.38,y+0.31,0,i%2 ? colour : 0xffdb76,rng)
}

export function bouquet(w: Wall, u: number, y: number, d: number, colour: number, rng: Random) {
  const {b} = w
  const winter = b.season === 'winter'
  b.level = 1
  b.blob(...w.at(u,y+0.11,d),0.3,0.23,0.32,winter ? 0x36554a : 0x48722d,w.yaw)
  if (winter) {
    b.blob(...w.at(u,y+0.24,d),0.25,0.14,0.27,SNOW)
    return
  }
  const petal = b.season === 'autumn' ? 0xe4802a : colour
  for (let i=-1; i<=1; i++) {
    const h = y+0.24+rng()*0.16, v = d+0.12*i
    b.level = 1
    b.blob(...w.at(u-i*0.07,h,v),0.134,0.11,0.125,petal)
    b.level = 2
    b.blob(...w.at(u-i*0.07,h+0.085,v),0.057,0.038,0.057,0xffdd70)
  }
}

export function beds(w: Wall, y: number, rng: Random) {
  const {b} = w
  const winter = b.season === 'winter', autumn = b.season === 'autumn'
  const wood = timber(w), growth = b.season === 'spring' ? 0.62 : 1
  const beans = rng() < 0.6
  for (let row=-1; row<=1; row++) {
    const d = row*1.18
    b.level = 0
    w.box(0,y+0.02,d,3.8,0.34,0.84,wood)
    w.box(0,y+0.19,d,3.68,0.057,0.72,winter && !b.derelict ? SNOW : 0x603e2b)
    if (b.derelict || winter) continue
    if (row === -1 && beans) {
      b.level = 1
      w.box(0,y+1.53,d,3.42,0.045,0.05,wood)
      for (let i=-1; i<=1; i++) for (const side of SIDES) {
        b.beam(w.at(i*1.45,y+0.18,d+side*0.33),w.at(i*1.45,y+1.65,d-side*0.035),0.048,0.05,wood)
      }
    }
    const pumpkins = autumn && row === 0
    for (let i=-3; i<=3; i++) {
      const u = i*0.51, v = d+(i%2 ? 0.105 : -0.105)
      const tall = row === -1 && beans
      const h = growth*(tall ? 0.45+rng()*0.23 : 0.16+rng()*0.086)
      const leaf = row === 1 ? 0x63833b : 0x426b30
      b.level = 1
      b.blob(...w.at(u,y+0.18+h,v),0.28*growth,h,0.29*growth,leaf,w.yaw)
      if (pumpkins) b.blob(...w.at(u+0.075,y+0.44,v),0.23,0.204,0.24,0xf38b25)
      b.level = 2
      if (tall) {
        for (const side of SIDES) {
          b.blob(...w.at(u+side*0.093,y+0.21+h*1.5,v+0.1),0.15,0.19,0.125,0x78a343)
          if (b.season === 'summer') b.blob(...w.at(u+side*0.1,y+0.22+h,v+0.23),0.076,0.09,0.077,0xda492d)
        }
      } else if (pumpkins) {
        w.box(u+0.075,y+0.646,v,0.043,0.09,0.042,0x566229,-0.23)
      } else {
        b.blob(...w.at(u,y+0.17+h*1.82,v),h*0.89,h*0.69,h*0.85,row === 1 ? 0xa2c258 : 0x8ca65f)
      }
    }
  }
}

// Open gaps between the glazing bars show the plants through the walls;
// opaque blue-green panes above catch the sky without a transparent draw pass.
export function glasshouse(w: Wall, y: number, rng: Random) {
  const {b} = w
  const frame = b.derelict ? 0x856445 : 0xede4c9
  const winter = b.season === 'winter'
  const pane = winter ? SNOW : 0x94c9cc
  w.box(0,y+0.055,0,3.86,0.41,2.43,0x7e7766)
  w.box(0,y+2.32,0,4,0.09,0.09,frame)
  for (const side of SIDES) {
    b.level = 0
    w.box(0,y+1.58,side*1.21,3.92,0.09,0.09,frame)
    w.box(side*1.9,y+0.88,0,0.055,1.41,2.4,0x679398)
    b.tri(w.at(side*1.9,y+1.58,-1.2),w.at(side*1.9,y+1.58,1.2),w.at(side*1.9,y+2.31,0),0x83aeb4)
    for (let i=-2; i<=2; i++) {
      const u = i*0.78
      if (!b.derelict || rng() > 0.49) {
        w.box(u,y+1.94,side*0.61,0.777,0.045,1.43,pane,side*0.54)
        w.box(u,y+1.29,side*1.2,0.777,0.55,0.04,i%2 ? 0x719fa6 : 0x7fa7ab)
      }
      b.level = 1
      if (!winter && !b.derelict) {
        b.blob(...w.at(u,y+0.55,side*0.71),0.42,0.44,0.32,0x4f833e)
        if (b.season === 'summer') b.blob(...w.at(u,y+0.65,side*0.96),0.115,0.11,0.12,0xe66137)
      }
      b.level = 0
    }
    b.level = 1
    w.box(0,y+1.01,side*1.21,3.92,0.05,0.07,frame)
    for (let i=0; i<=5; i++) {
      const u = (i-2.5)*0.78
      w.box(u,y+0.9,side*1.21,0.063,1.44,0.08,frame)
      w.box(u,y+1.95,side*0.61,0.063,0.079,1.46,frame,side*0.54)
    }
    b.trunk(...w.point(side*1.01,0),1.2)
  }
  b.level = 2
  w.box(0,y+0.89,1.245,0.69,1.36,0.049,0x50777b)
  w.box(0.25,y+0.88,1.29,0.15,0.041,0.051,IRON)
}

export function compost(w: Wall, y: number) {
  const {b} = w, wood = timber(w)
  w.box(-0.15,y+0.31,0,1.26,0.91,1.24,0x503d2c)
  b.blob(...w.at(-0.15,y+0.77,0),0.69,0.34,0.65,b.season === 'winter' ? SNOW : 0x826035,w.yaw)
  b.trunk(...w.point(-0.15,0),0.77)
  b.level = 1
  for (const side of SIDES) {
    for (const end of SIDES) w.box(-0.15+side*0.67,y+0.42,end*0.66,0.094,1.15,0.094,wood)
    for (let i=0; i<5; i++) {
      const h = y+0.13+i*0.18
      w.box(-0.15,h,side*0.654,1.37,0.134,0.061,wood)
      w.box(-0.15+side*0.65,h,0,0.062,0.134,1.35,wood)
    }
  }
  // Spade and rake lean on the same side rail.
  for (const side of SIDES) {
    const d = side*0.29
    b.beam(w.at(0.87,y+0.09,d),w.at(0.43,y+1.59,d),0.047,0.047,0xc79962)
    if (side > 0) {
      w.box(0.84,y+0.16,d,0.066,0.33,0.21,IRON)
      w.box(0.43,y+1.59,d,0.067,0.057,0.24,wood)
    } else {
      w.box(0.87,y+0.11,d,0.065,0.062,0.45,IRON)
      b.level = 2
      for (let i=-3; i<=3; i++) w.box(0.87,y+0.052,d+i*0.063,0.032,0.11,0.021,IRON)
    }
  }
}

export function reclaim(w: Wall, y: number, width: number, depth: number, rng: Random) {
  const {b} = w
  const wild = b.style === 'Rewilded', winter = b.season === 'winter'
  const colour = winter ? 0x776b50 : b.season === 'autumn' ? 0x967031 : 0x547138
  const side = rng() < 0.5 ? -1 : 1
  for (let i=0; i<(wild ? 6 : 3); i++) {
    const u = side*width*(0.5-rng()*0.55), d = depth*(0.29+rng()*0.2)
    const h = 0.27+rng()*(wild ? 0.8 : 0.39)
    b.level = wild ? 0 : 1
    b.blob(...w.at(u,y+h*0.76,d),0.42,h,0.41,colour)
    b.level = 2
    b.beam(w.at(u,y,d),w.at(u+0.23,y+h*2.08,d+0.13),0.034,0.032,0x675538)
    if (!winter) b.blob(...w.at(u+0.13,y+h*1.66,d),0.32,h*0.6,0.31,0x77873a)
  }
}
