import { IRON } from '../architecture/design'
import type { Wall } from '../architecture/facade'
import { bouquet, timber } from './garden'

type Random = () => number
const SIDES = [-1,1]
const SNOW = 0xe7edf1
const TYRE = 0x252629
const PAINT = [0x94342a,0x405e65,0xe5e0d5,0xa8aca7,0x344760,0x416051,0x626873]
const CLOTH = [0xe8ecdf,0x739bb9,0xc75048,0xf6d88e]
const GARMENTS = [[0.87,1.01],[0.51,0.67],[0.59,0.39],[0.76,0.83]]

export function bench(w: Wall, y: number, rng: Random) {
  const {b} = w, wood = timber(w)
  const winter = b.season === 'winter'
  w.box(0,y-0.037,0,3.4,0.24,2,0x968975)
  w.box(-0.49,y+0.52,-0.23,1.98,0.094,0.51,wood)
  w.box(-0.49,y+0.91,-0.54,1.98,0.17,0.064,wood,-0.16)
  w.box(1.05,y+0.32,-0.18,0.91,0.5,0.92,0xb96f49)
  b.trunk(...w.point(1.05,-0.18),0.51)
  b.level = 1
  for (let i=-2; i<=2; i++) for (let j=-1; j<=1; j++) {
    const tile = (i+j)%2 ? 0xc6b399 : 0xd5c4a8
    w.box(i*0.667,y+0.09,j*0.65,0.649,0.024,0.633,winter ? SNOW : tile)
  }
  w.box(1.05,y+0.56,-0.18,0.993,0.109,0.99,0xe19768)
  w.box(1.05,y+0.618,-0.18,0.85,0.024,0.85,0x513627)
  if (!b.derelict) {
    w.box(-0.49,y+0.723,-0.51,1.98,0.136,0.061,wood,-0.16)
    if (winter) w.box(-0.49,y+0.591,-0.23,1.94,0.06,0.48,SNOW)
    for (const side of SIDES) bouquet(w,1.05+side*0.17,y+0.64,-0.18,side < 0 ? 0xcc4756 : 0xffd054,rng)
  }
  for (const side of SIDES) {
    const u = -0.49+side*0.73
    b.level = 1
    w.box(u,y+0.299,-0.23,0.091,0.414,0.26,IRON)
    w.box(u,y+0.733,-0.549,0.074,0.55,0.071,IRON,-0.16)
    w.box(u,y+0.131,-0.23,0.15,0.062,0.53,IRON)
    b.trunk(...w.point(u,-0.25),0.32)
    b.level = 2
    w.box(u,y+0.678,-0.048,0.051,0.22,0.045,IRON)
    w.box(u,y+0.795,-0.286,0.066,0.045,0.53,IRON)
    w.box(-0.49,y+0.569,-0.23+side*0.088,1.98,0.006,0.012,0x4f4130)
  }
  b.trunk(...w.point(-0.49,-0.25),0.32)
}

export function market(w: Wall, y: number, rng: Random) {
  const {b} = w, wood = timber(w)
  const canopy = b.style === 'Nordic' ? 0x324d46 : 0xb04b32
  w.box(0,y+0.32,0,2.2,0.93,0.86,wood)
  for (const side of SIDES) {
    w.box(side*1.04,y+1.02,-0.27,0.084,2.35,0.09,wood)
    b.trunk(...w.point(side*0.55,0),0.55)
  }
  for (let i=-3; i<=3; i++) {
    const tint = i%2 ? canopy : 0xffe6bb
    w.box(i*0.35,y+2.13,0,0.35,0.075,1.47,b.season === 'winter' ? SNOW : tint,0.15)
    w.box(i*0.35,y+1.95,0.71,0.35,0.174,0.054,tint)
  }
  const fruit = b.season === 'autumn' ? 0xe9812f : 0xe7ba46
  for (let i=-1; i<=1; i++) {
    const u = i*0.715
    b.level = 1
    w.box(u,y+0.855,0,0.68,0.224,0.82,0xdbac71,0.14)
    w.box(u,y+0.951,0,0.599,0.046,0.74,0x493729,0.14)
    for (let j=-1; j<=1; j++) for (let k=-1; k<=1; k++) {
      const tint = i < 0 ? 0xc53e2c : i === 0 ? 0x90ad42 : fruit
      b.blob(...w.at(u+j*0.191,y+1.015-k*0.034+rng()*0.039,k*0.224),0.122,0.126,0.117,tint)
    }
    b.level = 2
    w.box(u,y+0.681,0.446,0.35,0.184,0.025,0x253735)
    w.box(u,y+0.685,0.461,0.18,0.021,0.006,0xeee3ca)
  }
}

export function woodpile(w: Wall, y: number, rng: Random) {
  const {b} = w, wood = timber(w)
  const roof = b.style === 'Nordic' ? 0x33363a : 0x705048
  const full = b.season === 'autumn' || b.season === 'winter'
  const rows = b.derelict ? 3 : full ? 7 : 5
  for (const side of SIDES) {
    w.box(side*1.38,y+0.74,0,0.14,1.78,1.25,wood)
    b.trunk(...w.point(side*0.96,0),0.65)
  }
  b.trunk(...w.point(0,0),0.65)
  w.box(0,y+0.02,0,2.79,0.34,1.22,0x4f392e)
  w.box(0,y+0.17+rows*0.094,-0.03,2.61,rows*0.188,1.08,0x785034)
  const pitch = b.derelict ? 0.37 : 0.13
  w.box(0,y+1.64,0,3.24,0.109,1.56,roof,pitch)
  if (b.season === 'winter') w.box(0,y+1.717,0,3.21,0.081,1.55,SNOW,pitch)
  b.level = 1
  for (let i=0; i<rows; i++) {
    const h = y+0.264+i*0.188
    w.box(0,h,0,2.57,0.163,1.19,i%2 ? 0xbc864c : 0xd5a769)
  }
  b.level = 2
  for (let i=0; i<rows; i++) for (let j=0; j<11; j++) {
    const h = y+0.265+i*0.188, u = (j-5)*0.229 + (i%2 ? 0.032 : -0.032)
    const cut = rng() < 0.5 ? 0xdba966 : 0xb87843
    b.box(...w.at(u,h,0.608+rng()*0.038),0.201,0.142,0.111,cut,w.yaw,0,(rng()-0.5)*0.41)
  }
}

export function well(w: Wall, y: number) {
  const {b} = w, wood = timber(w)
  // Octagonal stone rim around an open shaft.
  for (let i=0; i<8; i++) {
    const a = i*Math.PI/4, c = (i+1)*Math.PI/4
    const u = Math.cos(a)*0.63, d = Math.sin(a)*0.63
    const v = Math.cos(c)*0.63, e = Math.sin(c)*0.63
    b.level = 0
    b.beam(w.at(u,y+0.31,d),w.at(v,y+0.31,e),0.175,0.94,i%2 ? 0xa1917d : 0xa99c86)
    b.level = 1
    b.beam(w.at(u,y+0.793,d),w.at(v,y+0.793,e),0.26,0.14,0xd7c9ae)
  }
  b.trunk(...w.point(0,0),0.76)
  b.level = 0
  w.box(0,y+0.043,0,1.04,0.147,1.04,0x233d40)
  for (const side of SIDES) {
    w.box(side*0.69,y+1.11,0,0.117,2.45,0.145,wood)
    if (b.derelict && side > 0) continue
    w.box(0,y+2.1,side*0.423,2.06,0.11,1.02,b.season === 'winter' ? SNOW : 0x8e4631,side*0.58)
  }
  b.level = 1
  w.box(0,y+1.45,0,1.88,0.129,0.129,wood)
  w.box(0.91,y+1.29,0,0.051,0.36,0.058,IRON)
  w.box(0.96,y+1.132,0,0.186,0.051,0.053,wood)
  if (b.derelict) return
  w.box(0,y+1.45,0,0.31,0.17,0.17,0xd8b37e)
  w.box(0,y+1.203,0,0.027,0.45,0.027,0x67452c)
  w.box(0,y+0.844,0,0.29,0.27,0.29,0x657980)
  b.level = 2
  w.box(0,y+0.982,0,0.24,0.013,0.24,IRON)
}

export function laundry(w: Wall, y: number, rng: Random) {
  const {b} = w, wood = timber(w)
  for (const side of SIDES) {
    w.box(side*2.08,y+0.966,0,0.11,2.23,0.116,wood)
    b.beam(w.at(side*2.08,y+1.97,0),w.at(0,y+1.82,0),0.024,0.024,IRON)
    b.trunk(...w.point(side*2.08,0),0.09)
  }
  const shirt = CLOTH[1+Math.floor(rng()*3)]
  for (let i=0; i<4; i++) {
    const u = -1.5+i, top = y+1.82+Math.abs(u)*0.072
    const tint = i === 2 ? 0x3c5468 : i === 1 ? shirt : CLOTH[0]
    const [width,h] = GARMENTS[i]
    b.level = 0
    w.box(u,top-h/2,h*0.075,width,h,0.03,tint,-0.15)
    for (const side of SIDES) {
      if (i === 1) w.box(u+side*0.338,top-0.147,0.022,0.19,0.279,0.032,tint,-0.15)
      if (i === 2) w.box(u+side*0.17,top-0.679,0.102,0.243,0.596,0.034,tint,-0.15)
      b.level = 2
      w.box(u+side*width*0.41,top,0,0.034,0.11,0.047,0xbb8850)
      if (i === 0 || i === 3) w.box(u,top-h+0.104+side*0.03,(h-0.104)*0.15,width,0.031,0.047,shirt,-0.15)
      b.level = 0
    }
  }
}

export function swing(w: Wall, y: number) {
  const {b} = w, wood = timber(w)
  w.box(0,y+2.245,0,2.65,0.122,0.162,wood)
  for (const side of SIDES) {
    b.level = 0
    const u = side*1.136
    for (const end of SIDES) {
      b.beam(w.at(u,y-0.19,end*1.042),w.at(u,y+2.28,0),0.107,0.112,wood)
      b.trunk(...w.point(u,end*0.57),0.255)
    }
    w.box(u,y+0.867,0,0.086,0.105,1.23,wood)
    b.level = 1
    const drop = b.derelict && side > 0 ? 1.53 : 0.54
    b.beam(w.at(side*0.36,y+2.2,0),w.at(side*0.36,y+drop,0.152),0.031,0.031,IRON)
  }
  if (!b.derelict) w.box(0,y+0.54,0.152,0.9,0.084,0.37,b.season === 'winter' ? SNOW : 0xc94f32)
}

export function car(w: Wall, y: number, rng: Random) {
  const {b} = w
  const wagon = rng() < 0.54
  const paint = b.style === 'Diorama' ? 0xf6b533 : PAINT[Math.floor(rng()*PAINT.length)]
  const body = b.derelict ? 0x874934 : paint
  const glass = b.derelict ? 0x312f2b : 0x405762
  const rear = wagon ? -1.88 : -1.56, roof = wagon ? -1.53 : -1.01
  const top = wagon ? 1.53 : 1.39
  // A pair of level gravel strips keeps all four tyres grounded on gentle grades.
  for (const side of SIDES) w.box(side*0.831,y-0.077,0,0.498,0.217,4.38,b.season === 'winter' ? SNOW : 0x9f907c)
  w.box(0,y+0.579,0,1.78,0.53,4.07,body)
  w.box(0,y+0.84,-0.025,1.708,0.14,3.88,body)
  w.box(0,y+top,(roof+0.46)/2,1.495,0.086,0.46-roof,b.season === 'winter' ? SNOW : body)
  b.quad(w.at(-0.834,y+0.9,1.12),w.at(0.834,y+0.9,1.12),w.at(0.75,y+top,0.46),w.at(-0.75,y+top,0.46),glass)
  b.quad(w.at(0.834,y+0.9,rear),w.at(-0.834,y+0.9,rear),w.at(-0.75,y+top,roof),w.at(0.75,y+top,roof),glass)
  for (const side of SIDES) {
    b.level = 0
    const low = 0.834*side, high = 0.75*side
    const a = w.at(low,y+0.9,rear), c = w.at(low,y+0.9,1.12)
    const d = w.at(high,y+top,0.46), e = w.at(high,y+top,roof)
    b.quad(a,c,d,e,glass)
    for (const end of SIDES) {
      b.level = 0
      b.blob(...w.at(0.846*side,y+0.311,end*1.294),0.208,0.389,0.389,TYRE,w.yaw)
      b.level = 1
      b.blob(...w.at(0.995*side,y+0.311,end*1.294),0.047,0.222,0.222,b.derelict ? IRON : 0xbcc0bc,w.yaw)
      b.level = 2
      w.box(0.9*side,y+0.749,-0.395+end*0.587,0.037,0.052,0.21,IRON)
    }
    b.level = 1
    b.beam(a,e,0.099,0.091,body)
    b.beam(c,d,0.083,0.078,body)
    b.beam(w.at(low,y+0.9,-0.31),w.at(high,y+top,-0.34),0.081,0.089,IRON)
    w.box(0,y+0.408,side*2.03,1.82,0.159,0.169,IRON)
    w.box(0.627*side,y+0.694,2.037,0.39,0.186,0.061,0xffedc2)
    w.box(0.672*side,y+0.661,-2.043,0.33,0.236,0.052,0xc13724)
    b.level = 2
    w.box(0,y+0.502,side*2.124,0.481,0.108,0.023,0xefe9d9)
    w.box(side*0.945,y+0.989,0.808,0.259,0.122,0.144,body)
    if (wagon) w.box(side*0.583,y+top+0.077,-0.54,0.046,0.069,1.67,IRON)
  }
  w.box(0,y+0.688,2.046,0.744,0.206,0.033,TYRE)
  for (const d of [-1.23,0,1.23]) b.trunk(...w.point(0,d),0.96)
}
