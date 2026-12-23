import { clamp, Grid, Zone } from '../land/grid'
import type { Environment, Geography, WorldState } from './contracts'
import { DAY, YEAR } from './models'

// Model B: one family per territory. Construction occupies twelve weeks;
// the established pond has just over a metre of hydraulic head.
const BUILD = 84*DAY
export const DAM_HEAD = 1.08
const BACKWATER = 50 // m, maximum length of a small impoundment
const TERRITORY = 150 // m

export interface BeaverDam {
  cell:number; start:number; level:number
  x:number; z:number; dx:number; dz:number // unit vector upstream
  width:number
  basin:{k:number; sill:number; survey:number}[]
}

// The coarse drainage graph gives the flow direction. Fit the actual span
// to the fine shoreline, not to the ten-metre weather cell.
export function beaverDams(source:Geography,grid:Environment,core:Int32Array,downstream:Int32Array,
                           spill:Float32Array,reach:Int32Array) {
  const dams:BeaverDam[] = []
  const {shore,cols,rows,spacing,zones} = source
  if (!shore || !source.level) return dams
  const survey = new Grid(cols,rows,spacing), bank = survey.sample(shore)
  const east = (i:number)=>(i%cols)*spacing-survey.halfWidth
  const south = (i:number)=>Math.floor(i/cols)*spacing-survey.halfDepth
  const sites = []
  for (let up=0;up<core.length;up++) {
    if (core[up]<0) continue
    const k=downstream[up]
    if (k<0 || core[k]<0) continue
    const out=downstream[k]
    if (out<0 || core[out]<0) continue
    if (Math.abs(spill[up]-spill[out])>0.8 || shore[core[k]] < -5) continue
    const a=core[up], b=core[out]
    const u=east(a)-east(b), v=south(a)-south(b), length=Math.hypot(u,v)
    if (length<grid.spacing) continue
    const dx=u/length, dz=v/length
    // Intersect the channel tangent with the boundary between the two
    // rating cells. On a straight reach all centreline samples tie in depth.
    const midX=(k%grid.cols+out%grid.cols-grid.cols+1)*grid.spacing/2
    const midZ=(Math.floor(k/grid.cols)+Math.floor(out/grid.cols)-grid.rows+1)*grid.spacing/2
    const offset=(midX-east(core[k]))*dx+(midZ-south(core[k]))*dz
    let x=east(core[k])+dx*offset, z=south(core[k])+dz*offset
    if (Math.abs(x)>survey.halfWidth-8 || Math.abs(z)>survey.halfDepth-8 || bank(x,z)>=0) continue
    let left=0, right=0
    while (left<10 && bank(x-left*dz,z+left*dx)<0) left+=0.25
    while (right<10 && bank(x+right*dz,z-right*dx)<0) right+=0.25
    const width=left+right
    if (width<1.5 || width>10) continue
    x+=(right-left)*dz/2
    z-=(right-left)*dx/2
    let forest=0, blocked=false
    const col=(x+survey.halfWidth)/spacing, row=(z+survey.halfDepth)/spacing, radius=25/spacing
    for (let j=Math.max(0,Math.ceil(row-radius));j<=Math.min(rows-1,row+radius);j++) {
      for (let i=Math.max(0,Math.ceil(col-radius));i<=Math.min(cols-1,col+radius);i++) {
        const p=j*cols+i, distance=((i-col)**2+(j-row)**2)*spacing**2
        if (distance<9**2 && (source.lake?.[p] || zones[p]&(Zone.Building|Zone.Road|Zone.Rail))) blocked=true
        if (distance<25**2 && shore[p]>=0 && zones[p]&Zone.Forest) forest+=spacing**2
      }
    }
    if (blocked || forest<80) continue
    sites.push({k,x,z,dx,dz,width,score:forest/width})
  }
  sites.sort((a,b)=>b.score-a.score)
  for (const {k,x,z,dx,dz,width} of sites) {
    if (dams.some(dam=>(x-dam.x)**2+(z-dam.z)**2<TERRITORY**2)) continue
    const basin:BeaverDam['basin']=[]
    // Trace only tributaries of this dam. A nearby river, a lake or a dry
    // hollow behind a higher sill must not fill just because it is close.
    for (let i=0;i<reach.length;i++) {
      const rx=(i%grid.cols-(grid.cols-1)/2)*grid.spacing-x
      const rz=(Math.floor(i/grid.cols)-(grid.rows-1)/2)*grid.spacing-z
      if (rx*rx+rz*rz>BACKWATER**2 || rx*dx+rz*dz<0 || Math.abs(rx*dz-rz*dx)>17) continue
      let river=reach[i], sill=spill[i]
      while (river>=0 && river!==k && core[river]>=0 && sill<spill[k]+DAM_HEAD) {
        sill=Math.max(sill,spill[river])
        river=downstream[river]
      }
      if (river===k && sill<spill[k]+DAM_HEAD) basin.push({k:i,sill,survey:spill[reach[i]]})
    }
    if (!basin.some(site=>site.k===k) || !basin.some(site=>site.k!==k && core[site.k]>=0)) continue
    const start=(72+dams.length*120)*DAY
    dams.push({cell:k,start,level:spill[k],x,z,dx,dz,width,basin})
    if (dams.length===4) break
  }
  return dams
}

export function damProgress(dam:BeaverDam,hours:number) {
  return clamp((hours-dam.start)/BUILD)
}

export function impound(grid:Environment,dam:BeaverDam,hours:number,drought:number) {
  const built=damProgress(dam,hours)
  if (!built) return
  const stage=dam.level+DAM_HEAD*built-0.8*drought
  for (const {k,sill,survey} of dam.basin) {
    if (stage<=sill) continue
    grid.waterLevel[k]=Math.max(grid.waterLevel[k],stage-survey)
    grid.ponding[k]=Math.max(grid.ponding[k],stage-grid.bed[k])
    grid.flood[k]=Math.max(grid.flood[k],clamp(grid.ponding[k]/0.25))
    grid.wetness[k]=1
    grid.soil[k]=0.46
    grid.drought[k]=0
  }
}

// Root anoxia follows the sustained pond contour, not a single storm or
// drawdown. It reaches higher ground over two growing seasons. Returning
// below the start date must also restore every previously drowned crown.
export function drowningLevel(dam:BeaverDam,hours:number) {
  const age=hours-dam.start-BUILD
  return age<=0 ? -10000 : dam.level+DAM_HEAD*clamp(age/(2*YEAR))
}

export function drownedRoots(state:WorldState,levels:Float32Array) {
  levels.fill(-10000)
  for (const dam of state.environment.beaverDams ?? []) {
    const level=drowningLevel(dam,state.hours)
    for (const {k,sill} of dam.basin) if (sill<level) levels[k]=level
  }
}
