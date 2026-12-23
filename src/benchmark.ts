import type { District } from './generate'
import type { Pose } from './navigation'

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

export function timings(intervals:number[]) {
  let sum=0
  for (const ms of intervals) sum+=ms
  const meanMs=sum/intervals.length
  const ranked=intervals.toSorted((a,b)=>a-b)
  return {meanMs,fps:1000/meanMs,p95Ms:ranked[Math.ceil(0.95*ranked.length)-1],worstMs:ranked[ranked.length-1]}
}
