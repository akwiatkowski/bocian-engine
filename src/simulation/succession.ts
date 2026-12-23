import { Zone, clamp } from '../land/grid'
import type { Environment, FieldSite, Geography, TreeSite, WorldState } from './contracts'
import { YEAR } from './models'

export const PROTECTED = Zone.Building | Zone.Road | Zone.Rail | Zone.Water | Zone.Marsh | Zone.Shore | Zone.Forest
export const GRASS_COVER = 0.035

export function successionStage(fraction:number):string {
  if (fraction>=0.75) return 'Mixed mature forest'
  if (fraction>=0.20) return 'Pioneer birch'
  if (fraction>=0.08) return 'Shrubs'
  return fraction>0 ? 'Tall grass' : 'Unchanged'
}

// Field identity remains the survey baseline. Grass replaces a stable share
// of rows until no crop remains, as in the close-range stalk renderer.
export function siteGrowth(site:TreeSite|FieldSite,state:WorldState,k:number) {
  if ('species' in site) return state.plants.growth(site.species,state,site.offsetDays)
  const fraction=state.environment.succession[k]
  if (fraction>=GRASS_COVER) {
    return {stage:successionStage(fraction),density:0,height:0,bloom:0,fruit:0,autumn:0}
  }
  const growth=state.plants.growth(site.crop,state,site.offsetDays)
  return fraction ? {...growth,density:growth.density*(1-fraction/GRASS_COVER)} : growth
}

// Survey year is the baseline. Height is a rough age proxy, with a stable
// spread for individuals of the same size, not a planting-date record.
export function treeAge(tree:TreeSite,hours:number):number {
  const seed=Math.imul(Math.round(tree.x*100),73856093)^Math.imul(Math.round(tree.z*100),19349663)
  const yearsPerMetre=tree.species==='oak' ? 3.8 : 2.2
  const baseline=Math.round((tree.height ?? 10)*yearsPerMetre*(0.78+0.52*(seed>>>0)/4294967296))
  return Math.max(0,baseline+hours/YEAR)
}

export function succession(source:Geography,grid:Environment) {
  const {cols,rows,spacing}=grid
  const {zones,heights}=source
  const rates=new Float32Array(cols*rows)
  const forestDistance=new Float32Array(rates.length)
  const stride=source.cols
  const radius=Math.max(1,Math.round(8/source.spacing))
  // Two sweeps give taxicab distance to a seed source in metres. Only the
  // static site controls the long-term rate: a storm cannot undo 20 years.
  for (let j=0,k=0;j<rows;j++) for (let i=0;i<cols;i++,k++) {
    const col=Math.max(0,Math.min(stride-1,Math.round((stride-1)/2+(i-(cols-1)/2)*spacing/source.spacing)))
    const row=Math.max(0,Math.min(source.rows-1,Math.round((source.rows-1)/2+(j-(rows-1)/2)*spacing/source.spacing)))
    const p=row*stride+col, zone=zones[p]
    const west=i ? forestDistance[k-1] : Infinity
    const north=j ? forestDistance[k-cols] : Infinity
    forestDistance[k]=zone & Zone.Forest ? 0 : Math.min(west,north)+spacing
    if (zone & PROTECTED) continue
    const left=Math.max(0,col-radius), right=Math.min(stride-1,col+radius)
    const top=Math.max(0,row-radius), bottom=Math.min(source.rows-1,row+radius)
    if (!source.derelict && !(zone & Zone.Farm)) {
      let nearby=0
      for (let z=top;z<=bottom;z++) for (let x=left;x<=right;x++) nearby|=zones[z*stride+x]
      if (nearby & Zone.Building) continue
    }
    const rise=Math.max(Math.abs(heights[p]-heights[row*stride+left]),Math.abs(heights[p]-heights[row*stride+right]),
      Math.abs(heights[p]-heights[top*stride+col]),Math.abs(heights[p]-heights[bottom*stride+col]))
    const slope=rise/(radius*source.spacing)
    const patch=Math.sin(i*0.49+j*0.21)+Math.cos(j*0.75-i*0.33)
    const fertility=0.90+grid.retention[k]*0.37-grid.exposure[k]*0.12+patch*0.06
    rates[k]=fertility*clamp((0.72-slope)/0.55)*(source.derelict ? 1.1 : 1)
  }
  // Model B: about 40 years to a closed canopy on a typical abandoned field.
  // Seed rain from nearby woods accelerates recruitment over roughly 100 m.
  for (let j=rows-1,k=rates.length-1;j>=0;j--) for (let i=cols-1;i>=0;i--,k--) {
    const east=i+1<cols ? forestDistance[k+1] : Infinity
    const south=j+1<rows ? forestDistance[k+cols] : Infinity
    const distance=Math.min(forestDistance[k],Math.min(east,south)+spacing)
    forestDistance[k]=distance
    rates[k]*=(0.80+0.58*clamp(1-distance/120))/40
  }
  return (grid:Environment,hours:number,rewildSince:number|null)=>{
    const years=rewildSince===null ? 0 : Math.max(0,(hours-rewildSince)/YEAR)
    if (!years) grid.succession.fill(0)
    else for (let k=0;k<rates.length;k++) grid.succession[k]=Math.min(1,years*rates[k])
  }
}
