import * as T from 'three/webgpu'
import { SpatialIndex } from './spatial'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import type { WorldState } from './simulation/contracts'
import { astronomy } from './simulation/astronomy'
import { random } from './world'
import { models, type Kind, type Pose } from './wildlife/models'
import { familyDay, habitatQuality, passage, type Passage } from './wildlife/ecology'
import { FLEDGE_DAYS, storkNests, tendNest, type Nest } from './wildlife/storks'

const TAU = Math.PI*2
// Centre, then eight compass bearings at 2, 4, 8, 16 and 32 m.
const patches=Array.from({length:41},(_,i)=>{
  const radius=i ? 2**Math.ceil(i/8) : 0
  return {x:radius*Math.sin(i*Math.PI/4),z:radius*Math.cos(i*Math.PI/4),radius}
})
const BLOCKED = Zone.Rail | Zone.Building | Zone.Road
const alarmRange = { roe:8, boar:7, fox:6, crane:10, stork:9, duck:5 }
const runningSpeed = { roe:9, boar:6.5, fox:7.5, crane:10, stork:10, duck:12 }
export interface Voice {
  id:number
  season:Passage
  kind:Kind
  position:T.Vector3
  spread:number
  feed:number
}
export interface Animal extends Pose {
  nest?:Nest
  id:number
  position:T.Vector3
  originX:number; originZ:number; bearing:number
  targetX:number; targetZ:number; active:boolean
  leader?:Animal; rank:number; migrantOnly:boolean; season:Passage
  homeX:number; homeZ:number; direction:number; turn:number
  panic:number; rest:number; flight:number; launch:number; landing:number
}

export interface Habitat {
  edge:number
  flags(x:number,z:number):number
  sightline(ax:number,az:number,x:number,z:number):boolean
  clear(kind:Kind,x:number,z:number,survey?:boolean):boolean
  sample(field:Float32Array,x:number,z:number):number
}

// Keep a finer mask for narrow walls and trunks than the DEM used for habitat.
// Include half a cell diagonal so not even a diagonal fence has a passable gap.
function habitat(district:District):Habitat {
  const {ground,walls,trunks,decks,clearance,zones} = district
  const {cols,rows,spacing} = ground
  const grid = new Grid(cols,rows,spacing)
  const fine = new Grid(2*cols-1,2*rows-1,spacing/2)
  const obstacles = new Uint8Array(fine.length)
  const margin = fine.step*Math.SQRT1_2+0.55
  const block = (i:number) => { obstacles[i]=1 }
  for (const wall of walls) fine.stroke(wall,margin,block)
  for (let i=0;i<trunks.length;i+=3) {
    const x=trunks[i], z=trunks[i+1], r=(trunks[i+2]+margin)/fine.step
    const u=(x+fine.halfWidth)/fine.step, v=(z+fine.halfDepth)/fine.step
    for (let j=Math.max(0,Math.ceil(v-r));j<=Math.min(v+r,fine.rows-1);j++) {
      for (let k=Math.max(0,Math.ceil(u-r));k<=Math.min(u+r,fine.cols-1);k++) {
        if ((u-k)**2+(v-j)**2<=r*r) block(j*fine.cols+k)
      }
    }
  }
  for (const {start,end,halfWidth} of decks) {
    fine.stroke([start,end],halfWidth+margin,i=>{ if (!obstacles[i]) obstacles[i]=2 })
  }
  const edge = Math.min(district.size/2,grid.halfWidth,grid.halfDepth)-1
  function obstacle(x:number,z:number) {
    return obstacles[Math.round((z+fine.halfDepth)/fine.step)*fine.cols+Math.round((x+fine.halfWidth)/fine.step)]
  }
  function flags(x:number,z:number) {
    if (Math.abs(x)>edge || Math.abs(z)>edge) return 0
    return zones[Math.round((z+grid.halfDepth)/spacing)*cols+Math.round((x+grid.halfWidth)/spacing)]
  }
  // Use the rendered triangles, including changing snow, floodwater and actual
  // open channels in the ice. Negative clearance means liquid, even in winter.
  function sample(field:Float32Array,x:number,z:number) {
    const u=(x+grid.halfWidth)/spacing, v=(z+grid.halfDepth)/spacing
    const i=Math.floor(v)*cols+Math.floor(u), a=u%1, b=v%1
    if (a+b<=1) return field[i]*(1-a-b)+field[i+1]*a+field[i+cols]*b
    return field[i+cols+1]*(a+b-1)+field[i+1]*(1-b)+field[i+cols]*(1-a)
  }
  function clear(kind:Kind,x:number,z:number,survey=false) {
    if (Math.abs(x)>edge || Math.abs(z)>edge || obstacle(x,z)) return false
    const zone=flags(x,z)
    if (zone & BLOCKED) return false
    // Homes must survive a winter start: a frozen flock returns at thaw.
    if (survey) return !!(zone & Zone.Water)===(kind==='duck')
    if (kind==='duck') return sample(clearance,x,z)<-0.045
    return !(zone & Zone.Water) && sample(clearance,x,z)>0.025
  }
  function sightline(ax:number,az:number,x:number,z:number) {
    const steps=Math.ceil(Math.hypot(ax-x,az-z))
    for (let i=2;i<steps;i++) {
      const u=ax+(x-ax)*i/steps, v=az+(z-az)*i/steps
      if (obstacle(u,v)===1 || flags(u,v)&Zone.Building) return false
    }
    return true
  }
  return {clear,flags,sightline,edge,sample}
}

function populate(district:District,land:Habitat) {
  let seed=district.size^district.trunks.length^district.walls.length
  for (const letter of district.name) seed=Math.imul(seed,31)+letter.charCodeAt(0)
  const rng=random(seed), animals:Animal[]=[]
  const territories=new SpatialIndex<Animal>(32) // minimum separation of family centres, metres
  function group(kind:Kind,x:number,z:number,heading:number) {
    const count=kind==='duck' ? 3 : kind==='roe' || kind==='boar' || kind==='crane' ? 2 : 1
    const migrant=kind==='stork' || kind==='crane'
    let leader:Animal|undefined
    for (let i=0;i<(migrant ? 5 : count);i++) {
      const angle=heading+i*2.4
      const gap=kind==='duck' ? 1.65 : 3.2
      const u=x+(i ? gap*Math.sin(angle) : 0), v=z+(i ? gap*Math.cos(angle) : 0)
      const migrantOnly=i>=count || !land.clear(kind,u,v,true)
      if (migrantOnly && !migrant) continue
      const phase=rng()*TAU
      // Population order is deterministic; the nearby voice list is not.
      const animal:Animal={id:animals.length+1,kind,x:u,z:v,homeX:u,homeZ:v,heading,direction:heading,phase,
        position:new T.Vector3(),originX:u,originZ:v,bearing:heading,targetX:u,targetZ:v,
        leader,rank:i,migrantOnly,season:'away',active:false,
        male:i===0, scale:(i ? 0.86 : 1.04)+rng()*0.1, turn:leader?.turn ?? (rng()<0.5 ? -1 : 1),
        stride:phase,speed:0,feed:0,watch:0,panic:0,flight:0,launch:0,landing:0,spread:0,
        rest:8+phase*14}
      leader ??= animal
      animals.push(animal)
      territories.add(u,v,animal)
    }
  }

  // Scout the same forward cone the walker sees after landing, not the orbit yaw.
  // A trail verge gives a clear line of sight; keep waterfowl beside, not on, piers.
  for (const {name,moving,feet:[x,z],target:[tx,tz],yaw} of district.views) {
    if (moving) continue
    const angle=Math.hypot(x-tx,z-tz)>1 ? Math.atan2(tx-x,tz-z) : yaw+Math.PI
    const dx=Math.sin(angle), dz=Math.cos(angle)
    function scout(kind:Kind,ahead:number,side:number) {
      let best=Infinity, px=0, pz=0
      for (let i=0;i<180;i++) {
        const d=ahead+(rng()-0.45)*9, offset=side+(rng()-0.5)*d*1.25
        if (Math.abs(offset)>d*0.83 || d<alarmRange[kind]+2) continue
        const u=x+dx*d+dz*offset, v=z+dz*d-dx*offset
        if (!land.clear(kind,u,v,true)) continue
        const score=Math.abs(d-ahead)+Math.abs(offset-side)+(land.sightline(x,z,u,v) ? 0 : 20)
        if (score<best) { best=score; px=u; pz=v }
      }
      if (best<Infinity) group(kind,px,pz,angle-Math.sign(side)*1.46)
    }
    if (name==='Forest') {
      scout('roe',15,5)
      scout('boar',21,-7)
    } else if (name==='Lake' || name==='River') {
      scout('duck',11,3.8)
      scout(name==='Lake' ? 'stork' : 'crane',17,-9)
    } else if (name==='Village') scout('fox',13,-5)
  }

  // One small family per patch, even on a very large import. Prefer ecotones
  // to uniform interiors: roe at clearings, cranes at marshes, ducks near shore.
  const cells=Math.min(11,Math.ceil(district.size/125)), width=2*land.edge/cells
  for (let row=0;row<cells;row++) for (let col=0;col<cells;col++) {
    let best=-1, px=0, pz=0, choice:Kind='fox'
    const pick=rng()
    for (let i=0;i<22;i++) {
      const x=(col+rng())*width-land.edge, z=(row+rng())*width-land.edge
      const zone=land.flags(x,z)
      if (zone&BLOCKED) continue
      const woods=zone&Zone.Forest
      const bank=zone&(Zone.Marsh|Zone.Shore)
      let kind:Kind, score=rng()
      if (zone&Zone.Water) { kind='duck'; score+=bank ? 1 : -0.5 }
      else if (bank && !woods) { kind=pick<0.6 ? 'crane' : 'stork'; score+=1 }
      else if (woods) { kind=pick<0.48 ? 'boar' : 'roe'; score+=0.35 }
      else {
        const nearby=land.flags(x+9,z)|land.flags(x-9,z)|land.flags(x,z+9)|land.flags(x,z-9)
        if (nearby&Zone.Forest) { kind='roe'; score+=0.65 }
        else if (zone&Zone.Farm) kind=pick<0.5 ? 'roe' : 'stork'
        else kind=pick<0.67 ? 'fox' : 'stork'
      }
      if (score<=best || !land.clear(kind,x,z,true)) continue
      best=score; px=x; pz=z; choice=kind
    }
    if (best<0) continue
    let claimed=false
    territories.within(px,pz,32,(_,d)=>{ if (d<32**2) claimed=true })
    if (!claimed) group(choice,px,pz,rng()*TAU)
  }
  return animals
}

function difference(angle:number) {
  return Math.atan2(Math.sin(angle),Math.cos(angle))
}

export function wildlife(scene:T.Scene,district:District) {
  const land=habitat(district), draw=models(scene)
  const last=new T.Vector3()
  const animals=populate(district,land), quality=habitatQuality(district)
  storkNests(scene,district,land,animals)
  const voices:Voice[]=[], nearby:Animal[]=[], ducks:Animal[]=[], foxes:Animal[]=[]
  let time=0, wasWalking=false, revision=-1, hours=-Infinity, twilight=0

  // Score a bounded set of patches from the surveyed territory, never from
  // yesterday's winner. Only a flooded/frozen site or a seek forces a snap.
  function settle(a:Animal,state:WorldState,reset:boolean) {
    const leader=a.leader ?? a
    const season=passage(a.kind,state.day,leader.phase)
    const returning=!a.active || a.season!==season
    a.season=season
    a.active=season!=='away'
    const nest=a.nest
    if (nest) {
      // The migrating five already reserve three places for this year's brood.
      if (!a.leader) nest.age=familyDay(state.day,a.phase)-134
      if (a.young) {
        a.active=season==='south' || (season==='settled' && nest.age>=0)
        a.scale=season==='south' ? 0.94 : 0.31+0.63*clamp(nest.age/FLEDGE_DAYS)
      }
      if (season!=='settled') a.crouch=0
      if (a.leader) return
    }
    if (season!=='settled') return
    if (a.migrantOnly) { a.active=false; return }
    const follow=a.leader?.active
    const x=a.originX+(follow ? leader.targetX-leader.originX : 0)
    const z=a.originZ+(follow ? leader.targetZ-leader.originZ : 0)
    let best=-Infinity
    for (const patch of patches) {
      const u=x+patch.x, v=z+patch.z
      if (!land.clear(a.kind,u,v)) continue
      const score=quality.at(state,a.kind,u,v,twilight).score-patch.radius*0.009
      if (score>best) { best=score; a.targetX=u; a.targetZ=v }
      if (follow || (a.kind==='duck' && !patch.radius)) break
    }
    if (nest) {
      // A flooded feeding ground strands the family at its elevated nest.
      nest.parent=0
      nest.canFly=best>-Infinity && twilight<0
      if (nest.canFly) {
        const {feed,storm}=quality.at(state,a.kind,a.targetX,a.targetZ,twilight)
        nest.canFly=storm<0.55
        nest.food=feed
        nest.forage.set(a.targetX,land.sample(district.surface,a.targetX,a.targetZ),a.targetZ)
      }
      return
    }
    a.active=best>-Infinity
    if (!a.active) return
    if (!reset && !returning && land.clear(a.kind,a.flight ? a.homeX : a.x,a.flight ? a.homeZ : a.z)) return
    a.x=a.homeX=a.targetX; a.z=a.homeZ=a.targetZ
    a.heading=a.direction=a.bearing
    a.stride=a.phase; a.rest=8+a.phase*14
    a.flight=a.spread=a.panic=a.feed=a.speed=a.watch=0
  }

  // Passing birds travel in a V, independent of observer movement. Like the
  // resident gait, the crossing runs in real seconds on a paused calendar.
  function migrate(a:Animal) {
    const lead=a.leader ?? a
    const sign=a.season==='north' ? -1 : 1
    const row=Math.ceil(a.rank/2)
    a.x=lead.originX+row*(a.rank%2 ? -4 : 4)
    const end=land.edge+12
    const start=lead.originZ*sign+lead.phase*58-180
    a.z=sign*(T.MathUtils.euclideanModulo(start+time*11+end,2*end)-end-row*3.5)
    a.heading=sign===1 ? 0 : Math.PI
    a.spread=1; a.feed=a.watch=0
  }

  function closest(a:Animal,others:Animal[],range:number) {
    let best=range*range, found:Animal|undefined
    for (const other of others) {
      if (other.flight) continue
      const distance=(other.x-a.x)**2+(other.z-a.z)**2
      if (distance<best && land.sightline(a.x,a.z,other.x,other.z)) {
        best=distance; found=other
      }
    }
    return found
  }

  // Check the whole stride, including fast bounds on a slow frame. Turn along
  // blocked edges rather than letting an animal tunnel or reverse in place.
  function clearStride(a:Animal,angle:number,distance:number) {
    const dx=Math.sin(angle), dz=Math.cos(angle), steps=Math.ceil(distance/0.4)
    for (let i=1;i<=steps;i++) {
      const d=distance*i/steps
      if (!land.clear(a.kind,a.x+dx*d,a.z+dz*d)) return false
    }
    return true
  }
  function move(a:Animal,dt:number,desired:number,speed:number) {
    a.speed+=(speed-a.speed)*Math.min(1,dt*(a.panic ? 8 : 4))
    const distance=a.speed*dt, probe=Math.max(distance,0.65+a.speed*0.18)
    if (a.speed<0.02) return
    let angle=desired
    for (let i=1;i<=12 && !clearStride(a,angle,probe);i++) {
      angle=desired+Math.ceil(i/2)*(i%2 ? a.turn : -a.turn)*Math.PI/6
    }
    const turn=(a.panic ? 8 : 2.1)*dt
    const delta=difference(angle-a.heading)
    a.heading+=T.MathUtils.clamp(delta,-turn,turn)
    if (Math.abs(delta)>1.2 || !clearStride(a,a.heading,distance)) return
    a.x+=Math.sin(a.heading)*distance
    a.z+=Math.cos(a.heading)*distance
    a.stride+=distance*(a.kind==='fox' ? 8 : 5)/Math.max(1,a.speed*0.34)
  }

  // Prefer a gap over open water or meadow for the low part of the climb.
  function launchHeading(a:Animal,away:number) {
    let best=Infinity, heading=away
    for (let i=0;i<7;i++) {
      const angle=away+Math.ceil(i/2)*(i%2 ? 0.42 : -0.42)
      const dx=Math.sin(angle), dz=Math.cos(angle)
      let score=i
      for (let d=3;d<=15;d+=3) {
        const flags=land.flags(a.x+dx*d,a.z+dz*d)
        if (flags&(Zone.Forest|Zone.Building)) score+=8
        else if (a.kind==='duck' && !(flags&Zone.Water)) score+=2
      }
      if (score<best) { best=score; heading=angle }
      if (!score) break
    }
    return heading
  }

  // A startled bird climbs out on a tangent, circles above the canopy and
  // flares back onto its launch site only once the observer has moved on.
  function fly(a:Animal,dt:number,unsafe:boolean) {
    const radius=a.kind==='duck' ? 19 : 32
    const step=dt*runningSpeed[a.kind]/radius
    const approach=a.landing-1.3
    if (a.flight<approach && a.flight+step>=approach && unsafe) a.landing+=TAU
    a.flight+=step
    if (a.flight>=a.landing) {
      a.flight=0; a.spread=0; a.rest=55+a.phase*10
      a.x=a.homeX; a.z=a.homeZ; a.heading=a.launch
      return 0
    }
    a.heading=a.launch+a.turn*a.flight
    a.x=a.homeX+a.turn*radius*(Math.cos(a.launch)-Math.cos(a.heading))
    a.z=a.homeZ+a.turn*radius*(Math.sin(a.heading)-Math.sin(a.launch))
    const arc=Math.min(a.flight,a.landing-a.flight)
    a.spread=clamp(arc*10)
    return Math.min(1,arc*0.83)*(a.kind==='duck' ? 15 : 23)
  }

  return (dt:number,state:WorldState,eye:T.Vector3,walking:boolean,sprinting:boolean) => {
    dt=Math.min(0.15,dt)
    if (revision!==state.revision) {
      // Roughly one twilight unit per hour near the Polish equinox.
      twilight=-6*astronomy(state.hours,state.location).sun.y
      const reset=state.hours!==hours+1
      if (reset) { time=0; wasWalking=false }
      quality.update(state)
      for (const animal of animals) settle(animal,state,reset)
      revision=state.revision; hours=state.hours
    }
    time+=dt
    const distance=last.distanceTo(eye)
    const pace=walking && wasWalking && distance<2 && dt>0 ? Math.min(1,distance/(dt*2.2)) : 0
    last.copy(eye); wasWalking=walking
    const range=walking ? 125 : 240
    voices.length=nearby.length=ducks.length=foxes.length=0
    for (const a of animals) {
      if (!a.active) continue
      if (a.season!=='settled') {
        migrate(a)
        if (Math.max(Math.abs(a.x),Math.abs(a.z))>land.edge) continue
      } else if (a.nest) tendNest(a,a.nest,time)
      if ((a.x-eye.x)**2+(a.z-eye.z)**2>(a.flight ? (range+64)**2 : range*range)) continue
      nearby.push(a)
      if (a.kind==='duck') ducks.push(a)
      if (a.kind==='fox') foxes.push(a)
    }
    draw.begin()
    for (const a of nearby) {
      const {kind}=a
      const bird=kind==='stork' || kind==='crane' || kind==='duck'
      const t=time+a.phase
      let lift=0
      if (a.season!=='settled') {
        lift=34+Math.sin(time*0.42+a.phase)*0.35
      } else if (!a.nest) {
        const dx=a.x-eye.x, dz=a.z-eye.z
        const radius=alarmRange[kind]+(sprinting ? 10 : 2.5*pace)
        const near=walking ? Math.hypot(dx,dz) : Infinity
        const away=Math.atan2(dx,dz)
        const {feed,storm}=quality.at(state,kind,a.flight ? a.homeX : a.x,a.flight ? a.homeZ : a.z,twilight)
        const fox=kind==='duck' && !a.flight ? closest(a,foxes,14) : undefined
        if (!a.flight && bird) {
          if (twilight<0 && kind!=='duck' && storm<0.55) a.rest-=dt
          const leader=a.leader
          if (near<radius || fox || a.rest<=0 || leader?.flight) {
            a.homeX=a.x; a.homeZ=a.z
            const heading=fox ? Math.atan2(a.x-fox.x,a.z-fox.z) : near<radius ? away : a.heading
            a.launch=leader?.flight ? leader.launch : launchHeading(a,heading)
            a.flight=0.001; a.landing=TAU; a.feed=0; a.watch=0; a.speed=0
          }
        }
        if (a.flight) {
          const close=walking && (eye.x-a.homeX)**2+(eye.z-a.homeZ)**2<(radius+4)**2
          let guarded=false
          if (kind==='duck') for (const f of foxes) {
            if ((f.x-a.homeX)**2+(f.z-a.homeZ)**2<14**2) { guarded=true; break }
          }
          lift=fly(a,dt,close || guarded || !land.clear(kind,a.homeX,a.homeZ))
        } else {
          if (near<radius) a.panic=2.7+a.phase*0.17
          a.panic=Math.max(0,a.panic-dt)
          const alert=near<radius+(kind==='duck' ? 2 : 6) && !a.panic
          const prey=kind==='fox' && !alert && !a.panic ? closest(a,ducks,36) : undefined
          const watch=alert ? difference(away+Math.PI-a.heading) : 0
          a.watch+=(T.MathUtils.clamp(watch,-1.05,1.05)-a.watch)*Math.min(1,dt*6)
          const feeding=alert || a.panic || prey ? 0 : clamp((Math.sin(t*0.72+a.phase)+2*feed-1)*3)
          a.feed+=(feeding-a.feed)*Math.min(1,dt*(alert || a.panic ? 7 : 3))
          const roam=Math.sin(t*0.51)+Math.sin(t*0.87+a.phase)>0.1+storm
          let speed=kind==='duck' ? 0.48 : roam ? (kind==='fox' ? 1.05 : 0.56) : 0
          const hx=a.targetX-a.x, hz=a.targetZ-a.z
          const returning=hx*hx+hz*hz>(kind==='duck' ? 12 : 49)
          if (returning) { a.direction=Math.atan2(hx,hz); speed=kind==='duck' ? 0.65 : 1 }
          let desired=a.direction+Math.sin(t*0.49)*(returning ? 0.25 : 0.82)
          if (prey) { desired=Math.atan2(prey.x-a.x,prey.z-a.z); speed=2.2 }
          if (alert) speed=0
          if (a.panic) { desired=away+a.turn*0.24; speed=runningSpeed[kind] }
          move(a,dt,desired,speed*(1-0.78*a.feed))
        }
      }
      const circling=a.season==='settled' && a.flight>0
      const y=a.nest && a.season==='settled' ? a.position.y :
        land.sample(district.surface,circling ? a.homeX : a.x,circling ? a.homeZ : a.z)+lift
      a.position.set(a.x,y,a.z)
      const distance2=a.position.distanceToSquared(eye)
      if (distance2>range*range) continue
      const close=distance2<52**2
      let pitch=0
      if (close && !bird) {
        const u=Math.sin(a.heading)*0.36, v=Math.cos(a.heading)*0.36
        const rear=land.sample(district.surface,a.x-u,a.z-v)
        const front=land.sample(district.surface,a.x+u,a.z+v)
        pitch=Math.atan2(rear-front,0.72)
      }
      if (!draw.animal(a,y,t,close,pitch,-a.turn*a.spread*0.22)) break
      voices.push(a)
    }
    draw.end()
    return voices
  }
}
