import * as T from 'three/webgpu'
import type { District } from '../generate'
import { clamp, Zone } from '../land/grid'
import { inside } from '../world'
import type { Animal, Habitat } from '../wildlife'

const TAU=Math.PI*2
export const FLEDGE_DAYS=56
interface Support { x:number; y:number; z:number; base:number; roof:boolean }
export interface Nest extends Support {
  age:number; forage:T.Vector3; food:number; canFly:boolean
  parent:number; elapsed:number; travel:number
}

// Only surveyed territories can claim a platform. Keep the population and its
// ID order intact, giving the nearest village family first choice of roof.
export function storkNests(scene:T.Scene,district:District,land:Habitat,animals:Animal[]) {
  const nests:Nest[]=[]
  const leaders=animals.filter(a=>a.kind==='stork' && !a.leader)
  const village=district.views.find(v=>v.name==='Village')
  if (village) {
    const [x,z]=village.feet
    leaders.sort((a,b)=>(a.x-x)**2+(a.z-z)**2-(b.x-x)**2-(b.z-z)**2)
  }
  for (const leader of leaders) {
    if (nests.length===16) break
    const site=support(district,land,nests,leader)
    if (!site) continue
    leader.nest={...site,age:0,forage:new T.Vector3(),food:0,canFly:false,parent:0,elapsed:0,travel:0}
    nests.push(leader.nest)
  }
  if (!nests.length) return
  for (const a of animals) if (a.leader?.nest) {
    a.nest=a.leader.nest
    a.young=a.rank>=2
  }
  platforms(scene,nests)
}

function support(district:District,land:Habitat,nests:Nest[],leader:Animal):Support|undefined {
  const ground=district.ground.heights
  let best=165**2, site:Support|undefined
  const preferRoof=nests.length%2===0
  function score(x:number,z:number,roof:boolean) {
    const d=(leader.x-x)**2+(leader.z-z)**2+(roof===preferRoof ? 0 : 65**2)
    if (d>=best || Math.max(Math.abs(x),Math.abs(z))>land.edge-2) return Infinity
    if (nests.some(n=>(x-n.x)**2+(z-n.z)**2<38**2)) return Infinity
    return d
  }
  for (const [x,y,z] of district.lights ?? []) {
    const d=score(x,z,false)
    if (d>=best || land.flags(x,z)&(Zone.Water|Zone.Rail|Zone.Building|Zone.Forest)) continue
    best=d
    site={x,y:y+2.7,z,base:y-4.2,roof:false}
  }
  for (const {x,z,ring,height} of district.obstacles ?? []) {
    const d=score(x,z,true)
    if (d>=best || height<4 || height>13 || !inside(x,z,ring)) continue
    // Survey heights are estimates. A chimney gives a measured ridge level;
    // offset the bracket from the flue so smoke still has a clear path.
    let y=land.sample(ground,x,z)+height+1.8, px=x, pz=z
    for (const [cx,cy,cz] of district.chimneys ?? []) {
      const dx=x-cx, dz=z-cz, distance=Math.hypot(dx,dz)
      if (distance>16 || !inside(cx,cz,ring)) continue
      y=cy+0.5
      if (distance<1.8) {
        px=cx+(distance ? dx/distance : 1)*1.8
        pz=cz+(distance ? dz/distance : 0)*1.8
      }
      break
    }
    if (!inside(px,pz,ring)) continue
    best=d
    site={x:px,y,z:pz,base:y-4,roof:true}
  }
  if (site) return site
  // Standalone conservation poles belong on dry farm margins and shore meadows,
  // not in a forest, in open water, or on an unclassified expanse of terrain.
  for (let i=0;i<24;i++) {
    const angle=leader.bearing+i*TAU/8, radius=12+Math.floor(i/8)*10
    const x=leader.x+Math.sin(angle)*radius, z=leader.z+Math.cos(angle)*radius
    const flags=land.flags(x,z)
    if (!(flags&(Zone.Farm|Zone.Shore)) || flags&(Zone.Forest|Zone.Marsh)) continue
    if (!land.clear('stork',x,z,true) || score(x,z,false)===Infinity) continue
    const base=land.sample(ground,x,z)-0.25
    return {x,y:base+8,z,base,roof:false}
  }
}

// One static draw call, including the empty baskets that remain over winter.
function platforms(scene:T.Scene,nests:Nest[]) {
  const twigs=42
  const mesh=new T.InstancedMesh(new T.CylinderGeometry(1,1,1,8),
    new T.MeshLambertMaterial({flatShading:true}),nests.length*(twigs+4))
  const matrix=new T.Matrix4(), rotation=new T.Euler(0,0,0,'YXZ'), size=new T.Vector3(), color=new T.Color()
  mesh.count=0
  function rod(x:number,y:number,z:number,radius:number,height:number,rgb:number,yaw=0,roll=0) {
    matrix.makeRotationFromEuler(rotation.set(0,yaw,roll)).scale(size.set(radius,height,radius)).setPosition(x,y,z)
    mesh.setColorAt(mesh.count,color.setHex(rgb))
    mesh.setMatrixAt(mesh.count++,matrix)
  }
  for (const {x,y,z,base,roof} of nests) {
    const top=y-0.42
    rod(x,(base+top)/2,z,roof ? 0.21 : 0.125,top-base,roof ? 0x7d5140 : 0x666058)
    rod(x,top,z,0.83,0.1,0x444441)
    rod(x,y-0.21,z,0.83,0.34,0x604330)
    rod(x,y-0.05,z,0.81,0.1,0xaf905c)
    for (let i=0;i<twigs;i++) {
      const angle=i*2.4, radius=0.76+0.13*i/twigs
      rod(x+Math.sin(angle)*radius,top+0.06+i*0.49/twigs,z+Math.cos(angle)*radius,
        0.045,0.79+0.2*Math.sin(i),i%3 ? 0x795539 : 0xa58156,angle,Math.PI/2+0.21*Math.sin(i*4))
    }
  }
  mesh.castShadow=mesh.receiveShadow=true
  scene.add(mesh)
}

// The calendar sets age; like migration, short movements play in real seconds.
// One parent always stays. The other flies out, probes the meadow, returns and
// regurgitates into the bowl, where the brood pecks at the same time.
export function tendNest(a:Animal,nest:Nest,time:number) {
  const {age,forage}=nest
  if (!a.leader && nest.canFly) {
    nest.travel=Math.max(3,Math.hypot(forage.x-nest.x,forage.z-nest.z)/10)
    const shift=2*nest.travel+12
    const clock=time+a.phase*2
    nest.parent=Math.floor(clock/shift)%2
    nest.elapsed=clock%shift
  }
  const feeding=nest.canFly && age>=0 && nest.elapsed>2*nest.travel+7
  a.feed=a.spread=a.watch=a.crouch=0
  a.position.y=nest.y
  if (a.young) {
    a.x=nest.x+(a.rank===3 ? 0.12 : -0.12)
    a.z=nest.z+(a.rank-3)*0.46
    a.heading=nest.parent ? Math.PI/2 : -Math.PI/2
    a.crouch=clamp(1-age/40)
    // One fledgling at a time takes an increasingly wide lap back to its spot.
    const progress=((time+a.leader!.phase+(a.rank-2)*10)%30)/10
    if (age<FLEDGE_DAYS || !nest.canFly || progress>=1) {
      if (feeding) a.feed=0.72+0.16*Math.sin(time*7+a.phase)
      return
    }
    const angle=progress*TAU, arc=Math.sin(progress*Math.PI)
    const radius=6+11*clamp((age-FLEDGE_DAYS)/15)
    a.x+=radius*(1-Math.cos(angle))
    a.z+=radius*Math.sin(angle)
    a.position.y+=arc*12
    a.heading=angle
    a.spread=clamp(arc*6)
    return
  }
  a.x=nest.x+(a.rank ? 0.77 : -0.77)
  a.z=nest.z
  a.heading=a.rank ? -Math.PI/2 : Math.PI/2
  if (!nest.canFly || nest.parent!==a.rank) {
    if (age<0 && nest.parent!==a.rank) {
      a.x=nest.x
      a.crouch=1
    }
    return
  }
  const {travel,elapsed}=nest
  if (elapsed>=2*travel+7) {
    if (feeding) a.feed=0.9+0.1*Math.sin(time*5)
    return
  }
  const inbound=elapsed>=travel+7
  const progress=clamp(inbound ? (2*travel+7-elapsed)/travel : elapsed/travel)
  const dx=forage.x-a.x, dz=forage.z-a.z
  a.heading=Math.atan2(dx,dz)+(inbound ? Math.PI : 0)
  a.x+=dx*progress
  a.z+=dz*progress
  if (progress===1) {
    a.position.y=forage.y
    a.feed=clamp(Math.sin(time*3)+nest.food)
  } else {
    const arc=Math.sin(progress*Math.PI)
    a.position.y+=(forage.y-nest.y)*progress+arc*Math.min(22,travel*2.5)
    a.spread=clamp(arc*5)
  }
}
