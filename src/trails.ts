import type { Batch, Vec } from './batch'
import { Zone, type Land } from './terrain'
import { random, type World } from './world'

// Deer approach the bank through cover. Grow tracks backwards from water so
// following a trail through the trees actually leads to a clearing or a stream.
export function trails(world:World, land:Land, b:Batch) {
  const snowy = b.season==='winter'
  const color = snowy ? 0x8899ac : 0x66573c
  const half = world.sizeMeters/2
  const rng = random(7571)
  const starts:Vec[]=[]
  const blocked = Zone.Water | Zone.Building | Zone.Rail
  for (let z=-half+8; z<half-8; z+=8) for (let x=-half+8; x<half-8; x+=8) {
    const zone=land.zone(x,z)
    if (!(zone & Zone.Shore) || zone & (blocked | Zone.Road)) continue
    if (starts.some(p=>(p[0]-x)**2+(p[2]-z)**2<72**2)) continue
    let heading=0, best=0
    for (let k=0; k<12; k++) {
      const a=k*Math.PI/6, dx=Math.sin(a), dz=Math.cos(a)
      let score=0
      for (let d=2; d<=64; d+=2) {
        const u=x+d*dx, v=z+d*dz
        const flags=land.zone(u,v)
        if (flags & blocked || Math.max(Math.abs(u),Math.abs(v))>half-2) break
        if (flags & Zone.Forest) score++
        if (score>4 && flags & Zone.Road) score+=8
      }
      if (score>best) { best=score; heading=a }
    }
    if (best<7) continue
    starts.push([x,0,z])
    let u=x, v=z
    for (let step=0; step<140; step++) {
      // Alternating cleft hooves at a walking stride; tips point towards the water.
      const a=heading+Math.sin(step/13)*0.27+(rng()-0.5)*0.08
      const dx=Math.sin(a), dz=Math.cos(a)
      u+=dx*0.52; v+=dz*0.52
      const flags=land.zone(u,v)
      if (flags & blocked || Math.max(Math.abs(u),Math.abs(v))>half-1) break
      const y=land.height(u,v)
      const rise=flags & Zone.Road ? 0.106 : 0.039
      b.level=2
      for (const sign of [-1,1]) {
        const offset=(step%2 ? 0.097 : -0.097)+sign*0.033
        b.blob(u+dz*offset,y+rise,v-dx*offset,0.031,0.012,0.074,color,a+sign*0.16)
      }
      if (!(flags & Zone.Road) && step%2===0) {
        b.blob(u,y-0.013,v,0.34,0.055,0.73,snowy ? 0xc3cfda : 0x918351,a)
      }
    }
  }
  // Paired tracks along unpaved routes. Unlike the centre line they survive
  // interrupted road segments and follow the terrain on both sides separately.
  for (const {path,surface,width} of world.roads) {
    if (width<2.2 || surface==='asphalt') continue
    b.level=1
    for (let i=1;i<path.length;i++) {
      const [x,z]=path[i-1],[u,v]=path[i]
      const length=Math.hypot(u-x,v-z)
      if (Math.min(x,u)>half || Math.max(x,u)<-half || Math.min(z,v)>half || Math.max(z,v)<-half) continue
      const dx=(u-x)/length,dz=(v-z)/length
      for (let d=0; d<length; d+=1.4) {
        const cx=x+dx*d,cz=z+dz*d
        if (Math.max(Math.abs(cx),Math.abs(cz))>half-2 || land.zone(cx,cz)&Zone.Water) continue
        for (const side of [-1,1]) {
          const offset=side*Math.min(0.75,width*0.28)
          const px=cx+dz*offset,pz=cz-dx*offset
          const run=Math.min(length-d,1.4)
          const endX=px+dx*run,endZ=pz+dz*run
          b.beam([px,land.height(px,pz)+0.085,pz],[endX,land.height(endX,endZ)+0.085,endZ],0.13,0.014,snowy ? 0x98a6b0 : 0x7d694c)
        }
      }
    }
  }
  b.level=0
}
