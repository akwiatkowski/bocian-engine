import { IRON, STONE } from '../architecture/design'
import { Wall } from '../architecture/facade'
import { Cover } from '../batch'
import type { Land } from '../terrain'
import type { Building, Ring } from '../world'
import { beds, bouquet, reclaim } from '../yards/garden'
import { well, woodpile } from '../yards/street'

export type Clearing = { w: Wall; land: Land; y: number; walls: Ring[]; rng: () => number }
const SIDES = [-1,1]
const OAK = 0x594131, GREY_WOOD = 0x796a55, MOSS = 0x657038

function ground({w,land}: Clearing, u: number, d: number) {
  return land.height(...w.point(u,d))
}

// Only masonry below eye level blocks walking. Lintels, rafters and broken
// roofs span the gaps without closing them in the navigation mesh.
function masonry(site: Clearing, u: number, d: number, width: number, depth: number, top: number, color: number) {
  const {w,y,land,walls} = site
  const left=u-width/2, right=u+width/2, back=d-depth/2, front=d+depth/2
  const start = w.point(left,front)
  walls.push([start,w.point(right,front),w.point(right,back),w.point(left,back),start])
  if (width>=depth) land.reserveBuilding(w.point(left,d),w.point(right,d),Math.max(0.35,depth/2))
  else land.reserveBuilding(w.point(u,back),w.point(u,front),Math.max(0.35,width/2))
  w.b.level = 0
  w.box(u,y+(top-0.56)/2,d,width,top+0.56,depth,color)
}

function thicket(site: Clearing, u: number, d: number) {
  const {w,rng} = site
  w.b.level = 1
  for (let i=0; i<6; i++) {
    const x=u+rng()*1.5-0.75, z=d+rng()-0.5
    w.b.cover(i%2 ? Cover.Fern : Cover.Grass,...w.at(x,ground(site,x,z)-0.04,z),
      0.78,0.34+rng()*0.51,0.8,rng()*6.28,i%2 ? 0x567333 : 0x949942)
  }
}

function brokenFence(site: Clearing, d: number, spans: number) {
  const {w,walls,rng} = site, {b} = w
  for (const side of SIDES) {
    for (let i=0; i<=spans; i++) {
      const u=side*(1.55+i*2.08), y=ground(site,u,d)
      b.level = 1
      w.box(u,y+0.49,d,0.15,1.26,0.15,GREY_WOOD,rng()*0.22-0.11)
      if (!i) continue
      const prev=u-2.08*side, start=ground(site,prev,d)
      walls.push([w.point(prev,d),w.point(u,d)])
      const broken = i===spans || rng()<0.35
      b.beam(w.at(prev,start+0.45,d),w.at(u,y+(broken ? 0.13 : 0.45),d),0.09,0.12,GREY_WOOD)
      if (broken) b.beam(w.at(prev,start+0.9,d),w.at(u-side*0.55,y+0.31,d),0.08,0.13,OAK)
      else b.beam(w.at(prev,start+0.9,d),w.at(u,y+0.9,d),0.08,0.13,OAK)
      if (broken) thicket(site,u,d)
    }
  }
}

function house(site: Clearing, name: string, timber: boolean): Building {
  const {w,land} = site
  const u = timber ? 4.65 : 5.2, d = timber ? 3.25 : 3.6
  for (let i=0; i<8; i++) {
    const z = d*((i+0.5)/4-1)
    land.reserveBuilding(w.point(0.32-u,z),w.point(u-0.32,z),d/8+0.07)
  }
  brokenFence(site,8,3)
  return {
    name, kind:'house', height:timber ? 2.95 : 3.24, levels:1,
    footprint:[w.point(-u,d),w.point(u,d),w.point(u,-d),w.point(-u,-d)],
    roofShape:timber ? 'gabled' : 'half-hipped', buildingMaterial:timber ? 'wood' : 'brick',
    buildingColour:timber ? '#82634c' : '#bd7956', roofColour:timber ? '#514941' : '#8f4936',
  }
}

export function lodge(site: Clearing, name: string) {
  const {w,rng} = site, {b} = w
  const stack = new Wall(b,w.point(-5.4,5.7),w.point(-4.4,5.7))
  const base = ground(site,-5.4,5.7)
  woodpile(stack,base,rng)
  reclaim(stack,base,3.3,1.6,rng)
  // An axe left in the chopping block, and a collapsed rack of saw logs.
  const y = ground(site,3.6,5.9)
  b.level = 1
  w.box(3.6,y+0.21,5.9,0.66,0.64,0.65,OAK)
  w.box(3.6,y+0.54,5.9,0.6,0.03,0.6,0xc79962)
  b.trunk(...w.point(3.6,5.9),0.34)
  b.beam(w.at(3.5,y+0.56,5.9),w.at(4.05,y+1.27,5.92),0.046,0.063,0xb38a5b)
  b.box(...w.at(3.47,y+0.61,5.9),0.28,0.16,0.08,IRON,w.yaw,0,-0.46)
  for (let i=0; i<4; i++) {
    const u=6.2+i*0.46, d=3.1+rng()
    const end = ground(site,u,d)+0.19
    b.beam(w.at(u,ground(site,u,-1)+0.19,-1),w.at(u,end,d),0.42,0.4,i%2 ? OAK : GREY_WOOD)
    w.box(u,end,d+0.02,0.35,0.34,0.05,0xad875b)
  }
  thicket(site,6.6,3.5)
  thicket(site,-3.3,4)
  return house(site,name,true)
}

export function farmhouse(site: Clearing, name: string) {
  const {w,rng} = site, {b} = w
  well(new Wall(b,w.point(5.5,5.8),w.point(6.5,5.8)),ground(site,5.5,5.8))
  beds(new Wall(b,w.point(-5.8,5.9),w.point(-4.8,5.9)),ground(site,-5.8,5.9),rng)
  const paint = [0x597c86,0xc7a04a,0x679071]
  for (let i=0; i<3; i++) {
    const d = 2.2-i*1.65, y=ground(site,7.4,d)
    b.level = 1
    w.box(7.4,y+0.56,d,0.83,1.27,0.78,paint[i])
    b.trunk(...w.point(7.4,d),0.49)
    w.box(7.4,y+1.23,d,1,0.14,0.99,IRON,0.13)
    w.box(7.4,y+0.44,d+0.4,0.43,0.09,0.04,0x30271b)
    w.box(7.4,y+0.37,d+0.5,0.58,0.06,0.25,OAK)
    for (const h of [0.26,0.71,1.1]) w.box(7.4,y+h,d,0.86,0.05,0.81,0xd1bb93)
    bouquet(w,6.5,ground(site,6.5,d),d,0xf5c13a,rng)
  }
  return house(site,name,false)
}

export function cemetery(site: Clearing) {
  const {w,rng} = site, {b} = w
  for (const side of SIDES) {
    masonry(site,side*1.38,4.9,0.64,0.64,1.92,0x948978)
    w.box(side*1.38,site.y+1.96,4.9,0.79,0.14,0.79,STONE)
    b.blob(...w.at(side*1.38,site.y+2.18,4.9),0.22,0.24,0.22,STONE)
    masonry(site,side*3.92,4.9,4.44,0.46,0.58,STONE)
    masonry(site,side*6,2.4,0.46,4.7,0.51,STONE)
    masonry(site,side*6,-4,0.46,2.2,0.68,STONE)
    b.level = 1
    for (let i=0; i<16; i++) {
      const u=side*(1.84+i*0.27)
      if (i===6 || i===7) continue
      w.box(u,site.y+0.93,4.9,0.047,0.84,0.047,IRON)
      b.cone(...w.at(u,site.y+1.41,4.9),0.073,0.18,IRON)
    }
    w.box(side*3.9,site.y+1.13,4.9,4.56,0.065,0.07,IRON)
    for (let row=0; row<3; row++) for (let col=0; col<2; col++) {
      const u=side*(1.97+col*2.27+rng()*0.35), d=row*2.78-4.24+rng()*0.23
      const y=ground(site,u,d), stone = rng()<0.5 ? 0x8e8a7b : 0xbbb5a1
      b.level = 1
      w.box(u,y+0.04,d+0.68,1.02,0.29,1.88,stone)
      w.box(u,y+0.19,d+0.75,0.84,0.05,1.48,MOSS)
      b.trunk(...w.point(u,d),0.33)
      const lean = rng()*0.32-0.16
      if ((row+col)%2) {
        w.box(u,y+0.74,d,0.17,1.69,0.17,GREY_WOOD,lean)
        w.box(u,y+1.2,d+lean*0.46,0.97,0.14,0.16,GREY_WOOD,lean)
      } else {
        w.box(u,y+0.61,d,0.79,1.22,0.26,stone,lean)
        w.box(u,y+1.23,d+lean*0.62,0.86,0.11,0.34,STONE,lean)
        w.box(u,y+0.77,d+0.14+lean*0.16,0.51,0.43,0.04,0x52534e,lean)
        b.level = 2
        for (let i=0; i<3; i++) w.box(u,y+0.85-i*0.08,d+0.175+lean*(0.24-i*0.08),0.34-rng()*0.14,0.019,0.014,0xd1c7a6,lean)
      }
      if (rng()<0.45) {
        w.box(u,y+0.32,d+0.49,0.13,0.22,0.13,0x9b3733)
        w.box(u,y+0.44,d+0.49,0.15,0.04,0.15,0xc7a456)
      }
      thicket(site,u+side*0.49,d+1)
    }
  }
  masonry(site,0,-5.2,12.42,0.46,0.61,STONE)
}

export function chapel(site: Clearing) {
  const {w,y,rng} = site, {b} = w
  const lime = 0xe7d9bb, tile = 0x954732, brass = 0xd3a34c
  masonry(site,0,-2,3.48,0.4,3.12,lime)
  for (const side of SIDES) {
    masonry(site,side*1.55,-0.85,0.38,2,2.96,lime)
    masonry(site,side*1.55,1.63,0.36,0.36,2.96,OAK)
    w.box(side*1.55,y+2.92,0,0.24,0.22,4.36,OAK)
    b.beam(w.at(0,y+4.4,2.03),w.at(side*2.03,y+2.72,2.03),0.16,0.19,0xe1c08b)
    // Missing roof boards leave slits of daylight between the rafters.
    for (let i=-5; i<=5; i++) {
      if (side<0 && i===2) continue
      b.beam(w.at(0,y+4.46,i*0.42),w.at(side*2.07,y+2.78,i*0.42),0.42,0.14,i%3 ? tile : 0xab5839)
    }
    thicket(site,side*2.22,0.62)
  }
  b.level = 0
  w.box(0,y+3,1.63,3.45,0.21,0.26,OAK)
  w.box(0,y+4.46,0,0.2,0.19,4.77,tile)
  w.box(0,y+4.91,1.75,0.12,1.16,0.12,IRON)
  w.box(0,y+5.14,1.75,0.72,0.1,0.12,IRON)
  masonry(site,0,-1.45,2,0.69,0.92,0xae8d66)
  b.level = 1
  w.box(0,y+0.96,-1.45,2.25,0.12,0.84,lime)
  w.box(0,y+2.09,-1.77,1.42,1.92,0.11,brass)
  w.box(0,y+2.09,-1.69,1.29,1.79,0.08,0x435f72)
  w.box(0,y+2.12,-1.6,0.13,1.46,0.12,brass)
  w.box(0,y+2.39,-1.6,0.89,0.12,0.12,brass)
  for (const side of SIDES) bouquet(w,side*0.68,y+1.02,-1.31,side>0 ? 0xc24643 : 0xffefb5,rng)
  b.level = 1
  w.box(0,y+3.99,1.68,0.08,0.76,0.08,IRON)
  b.cone(...w.at(0,y+3.49,1.68),0.28,0.52,brass)
  b.blob(...w.at(0,y+3.21,1.68),0.076,0.1,0.076,IRON)
}

export function bunker(site: Clearing) {
  const {w,y,rng} = site, {b} = w
  b.subsurface.push({kind:'bunker',x:w.start[0],z:w.start[1],yaw:w.yaw})
  const cement = 0x87887b, dark = 0x62655c
  masonry(site,0,-2.62,8,0.86,2.55,dark)
  for (const side of SIDES) {
    masonry(site,side*3.55,0.2,0.9,4.8,2.55,dark)
    // Deep firing ports either side of the open entrance.
    const u = side*2.45
    masonry(site,u,2.55,3.1,1,1.39,cement)
    for (const sign of SIDES) w.box(u+sign*1.19,y+1.61,2.55,0.72,0.44,1,cement)
    w.box(u,y+2.19,2.55,3.1,0.72,1,cement)
    w.box(u,y+1.4,2.56,1.72,0.08,1.05,IRON)
    w.box(u,y+1.81,2.56,1.72,0.08,1.05,IRON)
    w.box(side*0.93,y+1.13,3.07,0.13,2.46,0.1,0x694736)
    thicket(site,side*3.6,3.54)
  }
  b.level = 0
  w.box(0,y+2.92,1.65,8.57,0.76,3.52,cement)
  w.box(-1.65,y+2.92,-1.72,5.27,0.76,3.22,cement)
  w.box(3.8,y+2.92,-1.72,0.97,0.76,3.22,cement)
  w.box(2.15,y+2.92,-2.85,2.33,0.76,0.96,cement)
  b.level = 1
  for (let i=0; i<7; i++) {
    b.beam(w.at(0.92,y+2.86,-0.3-i*0.3),w.at(1.38+rng(),y+2.85-rng()*0.38,-0.31-i*0.3),0.04,0.04,0x713e2b)
  }
  for (let i=0; i<25; i++) {
    const u=rng()*7.8-3.9, d=rng()*5.6-2.8
    if (u>0.6 && d<0.24) continue
    b.blob(...w.at(u,y+3.27,d),0.71,0.14+rng()*0.25,0.68,MOSS)
    b.cover(Cover.Grass,...w.at(u,y+3.4,d),0.92,0.37,0.72,rng()*6.28,0x88933e)
  }
  // Rusted door lying open against the inside wall.
  w.box(-1.92,y+1.09,1.96,1.73,2.24,0.14,0x624737)
  for (const h of [0.32,1.87]) w.box(-1.92,y+h,1.85,1.64,0.12,0.09,IRON)
  w.box(-2.51,y+1.09,1.84,0.07,0.43,0.18,IRON)
}

export function mill(site: Clearing) {
  const {w,y,rng} = site, {b} = w
  const brick = 0x99553c
  masonry(site,0,-2.71,8.1,0.69,2.33,STONE)
  masonry(site,-3.7,0,0.7,4.8,3.47,brick)
  masonry(site,3.7,-1.51,0.7,1.89,2.79,brick)
  masonry(site,3.7,0.28,0.7,1.69,1.41,STONE)
  masonry(site,-2.52,2.69,3.06,0.67,2.68,brick)
  masonry(site,2.51,2.69,3.08,0.67,0.98,STONE)
  w.box(-2.62,y+2.71,-2.71,2.84,0.76,0.69,brick)
  w.box(-3.04,y+3.23,-2.71,1.92,0.28,0.69,brick)
  for (let i=0; i<5; i++) {
    const d = -2.04+i*1.04
    b.beam(w.at(-3.93,y+3.53,d),w.at(-0.74+rng()*1.34,y+3.15,d),0.24,0.25,OAK)
  }
  for (let i=0; i<7; i++) w.box(-3.64+i*0.26,y+3.6-i*0.027,0,0.24,0.13,4.52,GREY_WOOD)
  // The axle emerges through the river wall; only part of the outer rim survived.
  const hub = ground(site,0,-6.2)+1.55
  site.land.reserveBuilding(w.point(-1.85,-5.24),w.point(1.85,-5.24),0.84)
  site.walls.push([w.point(-1.85,-4.9),w.point(1.85,-4.9)])
  site.walls.push([w.point(0,-4.9),w.point(0,-3.05)])
  w.box(0,hub,-3.79,0.39,0.39,4.8,OAK)
  b.trunk(...w.point(0,-1.7),0.28)
  w.box(0,(hub+y)/2-0.13,-1.7,0.42,hub-y+0.28,0.41,OAK)
  w.box(0,hub,-1.7,0.63,0.63,0.16,IRON)
  w.box(0,hub,-1.37,0.26,0.26,0.14,GREY_WOOD)
  for (let i=0; i<16; i++) {
    const a=i*Math.PI/8, next=a+Math.PI/8
    const u=Math.cos(a)*1.78, h=hub+Math.sin(a)*1.78
    if (i%2===0) b.beam(w.at(0,hub,-5.46),w.at(u,h,-5.46),0.18,0.23,OAK)
    if (i===3 || i===4) continue
    for (const d of [-4.94,-5.98]) {
      b.beam(w.at(u,h,d),w.at(Math.cos(next)*1.78,hub+Math.sin(next)*1.78,d),0.17,0.19,OAK)
    }
    if (i!==11) b.box(...w.at(u,h,-5.46),0.39,0.11,1.19,GREY_WOOD,w.yaw,0,a)
  }
  b.level = 1
  for (let i=0; i<22; i++) {
    const u=1.6+rng()*2.57, d=0.54+rng()*1.69
    b.box(...w.at(u,ground(site,u,d)+0.08,d),0.44,0.26,0.26,i%2 ? brick : STONE,rng()*3,0.19)
  }
  for (let i=0; i<6; i++) {
    w.box(-3.71+i*0.45,y+2.77,2.69,0.43,0.18,0.61,i%2 ? 0xb77654 : 0x874631)
  }
  thicket(site,-2.79,3.55)
  thicket(site,3.41,1.58)
}
