import type { District } from './generate'
import type { Navigation, Pose } from './navigation'

export interface Traverse {
  name:string
  x:number
  z:number
  yaw:number
  range:number
  length:number
}

// Follow the local landmark bearing, not a hardcoded path in the demo village.
// A moving orbit target keeps the camera clear of doors and collision recovery.
export function traverses(district:Pick<District,'views'|'obstacles'|'size'>) {
  const routes:Traverse[]=[]
  for (const [label,choices,range] of [
    ['Village',['Village'],51],['Forest',['Forest'],32],['Water',['Lake','River'],38],
  ] as const) {
    const view=district.views.find(v=>choices.some(name=>name===v.name))
    if (!view) continue
    const [x,z]=view.target
    routes.push({name:label,x,z,yaw:view.yaw,range,length:Math.min(district.size*0.16,110)})
  }
  // Find the densest 200 m block in the loaded survey, using mean positions so
  // the route does not drift off the edge of a cropped urban extract.
  const block=200
  const blocks=new Map<number,{count:number;x:number;z:number}>()
  let core:{count:number;x:number;z:number}|undefined
  for (const {x,z} of district.obstacles) {
    if (Math.max(Math.abs(x),Math.abs(z))>district.size/2) continue
    const key=Math.floor(x/block)*65536+Math.floor(z/block)
    let cell=blocks.get(key)
    if (!cell) { cell={count:0,x:0,z:0}; blocks.set(key,cell) }
    cell.count++; cell.x+=x; cell.z+=z
    if (!core || cell.count>core.count) core=cell
  }
  if (core) {
    // Never label a rural run as a large-city measurement.
    const name=district.obstacles.length>=1000 ? 'City centre' : 'Built-up core'
    routes.push({name,x:core.x/core.count,z:core.z/core.count,yaw:Math.PI/4,range:112,length:Math.min(district.size*0.42,420)})
  }
  return routes
}

export function flightPose(route:Traverse, progress:number, size:number, landmark:string):Pose {
  const offset=(progress-0.5)*route.length
  const bound=size/2-2
  const x=route.x+Math.cos(route.yaw)*offset, z=route.z-Math.sin(route.yaw)*offset
  return {mode:'orbit',landmark,x:Math.max(-bound,Math.min(x,bound)),z:Math.max(-bound,Math.min(z,bound)),
    yaw:route.yaw+progress-0.5,tilt:0.54+0.12*Math.sin(progress*Math.PI),distance:route.range,moved:true}
}

// Probe the straight segment with the same swept collider and shoreline test
// as the measured walk. Prefer a forest path, then try the other dry landings.
function walkingRoute(nav:Navigation,district:District) {
  const length=3.3 // metres, 1.5 s at the normal 2.2 m/s
  const forest=district.views.findIndex(view=>view.name==='Forest')
  for (let i=-1;i<district.views.length;i++) {
    const index=i===-1 ? forest : i
    if (index<0 || (i>=0 && i===forest) || district.views[index].moving) continue
    nav.mode='walk'
    nav.visit(index,true)
    if (nav.mode!=='walk') return
    const start=nav.pose()
    for (let turn=0;turn<8;turn++) {
      const pose={...start,yaw:start.yaw+turn*Math.PI/4}
      nav.restore(pose,true)
      nav.walkForward(length)
      if (Math.hypot(nav.target.x-start.x,nav.target.z-start.z)<length-0.01) continue
      nav.restore(pose,true)
      return {name:'Walk',start:pose,length,seconds:length/2.2}
    }
  }
}

function enterPassage(nav:Navigation,district:District) {
  const start=nav.pose()
  function enter(x:number,z:number,indoors:boolean) {
    nav.restore({...start,mode:'walk',x,z},true)
    const level=nav.underground
    level.locate(indoors)
    if (!level.action) return
    const entrance=level.action
    level.use()
    return {name:'Underground',entrance,x,z,length:1.5} // metres, fits even the well gallery
  }
  for (const site of district.subsurface) {
    const offset=site.kind==='culvert' ? site.run : 0
    const route=enter(site.x-Math.sin(site.yaw)*offset,site.z-Math.cos(site.yaw)*offset,false)
    if (route) return route
  }
  for (const {origin,yaw} of district.entrances) {
    const route=enter(origin[0]-0.8*Math.sin(yaw),origin[1]-0.8*Math.cos(yaw),true)
    if (route) return route
  }
}

// Each route starts on its actual navigation mode. Fixed motion seconds keep
// the rail timetable independent of wall time, dropped frames and live play.
export function* benchmarkRoutes(nav:Navigation,district:District,frames:number) {
  const landmark=district.views[0].name
  for (const route of traverses(district)) {
    const step=(i:number)=>{
      nav.restore(flightPose(route,i/frames,district.size,landmark),true)
      return 0
    }
    step(0)
    yield {route,step}
  }
  const walk=walkingRoute(nav,district)
  // Advance plant wind and foot pressure by the same amount at either sample rate.
  if (walk) yield {route:walk,step:(i:number)=>{nav.walkForward(walk.length/frames); return walk.seconds*i/frames}}
  const train=district.views.findIndex(view=>view.moving)
  if (train!==-1) {
    nav.mode='orbit'
    nav.visit(train,true)
    const route={name:'Train follow',train:district.views[train].name,seconds:6}
    yield {route,step:(i:number)=>i/frames*route.seconds}
  }
  const passage=enterPassage(nav,district)
  if (passage) yield {route:passage,step:()=>{nav.walkForward(passage.length/frames); return 0}}
}

export interface FrameStats {
  meanMs:number
  fps:number
  p95Ms:number
  worstMs:number
}

export function timings(intervals:number[]):FrameStats {
  let sum=0
  for (const ms of intervals) sum+=ms
  const meanMs=sum/intervals.length
  const ranked=intervals.toSorted((a,b)=>a-b)
  return {meanMs,fps:1000/meanMs,p95Ms:ranked[Math.ceil(0.95*ranked.length)-1],worstMs:ranked[ranked.length-1]}
}
