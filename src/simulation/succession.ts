import { Zone, clamp } from '../land/grid'
import type { Environment, FieldSite, Geography, Species, TreeSite, WorldState } from './contracts'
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
  if ('species' in site) {
    const {stage,foliage,fertility}=forestLife(site,state.hours)
    if (!foliage) return {stage,density:0,height:0,bloom:0,fruit:0,autumn:0}
    const growth=state.plants.growth(site.species,state,site.offsetDays)
    if (foliage===1 && fertility===1) return growth
    return {...growth,density:growth.density*foliage,bloom:growth.bloom*fertility,fruit:growth.fruit*fertility}
  }
  const fraction=state.environment.succession[k]
  if (fraction>=GRASS_COVER) {
    return {stage:successionStage(fraction),density:0,height:0,bloom:0,fruit:0,autumn:0}
  }
  const growth=state.plants.growth(site.crop,state,site.offsetDays)
  return fraction ? {...growth,density:growth.density*(1-fraction/GRASS_COVER)} : growth
}

// Model B stand turnover, in years. Illustrative individual lifetimes, not
// species maxima. The last 10 living years thin the crown. After death the
// standing skeleton persists for 3 years, then loses branches for 9 more.
const LIFETIME:Partial<Record<Species,number>>={fruit:48,birch:68,alder:75,spruce:96,pine:115,oak:170}
export const SENESCENCE=10, SNAG=3, DEADWOOD=12, REPLACEMENT=20
export const CLOSURE=40

export function treeSeed(x:number,z:number) {
  return (Math.imul(Math.round(x*100),73856093)^Math.imul(Math.round(z*100),19349663))>>>0
}

// Height is a rough survey age proxy, not a planting-date record.
export function surveyAge(tree:TreeSite) {
  const yearsPerMetre=tree.species==='oak' ? 3.8 : 2.2
  return Math.round((tree.height ?? 10)*yearsPerMetre*(0.78+0.52*treeSeed(tree.x,tree.z)/4294967296))
}

export function lifespan(kind:Species,seed:number,baseline:number) {
  // Independent of the survey-age rank; even a large mapped tree starts alive.
  const variation=(Math.imul(seed,2654435761)>>>0)/4294967296
  return Math.max(baseline+SENESCENCE,Math.round((LIFETIME[kind] ?? 0)*(0.8+0.4*variation)))
}

function forestLife(tree:TreeSite,hours:number) {
  const baseline=surveyAge(tree)
  const death=lifespan(tree.species,treeSeed(tree.x,tree.z),baseline)
  const total=Math.max(0,baseline+hours/YEAR)
  const generation=1+Math.floor(total/(death+DEADWOOD))
  const year=total%(death+DEADWOOD)
  const age=Math.min(year,death)
  const foliage=clamp((death-year)/SENESCENCE)
  const fertility=foliage*clamp((year-5)/5)
  let stage='Mature'
  if (year>=death+SNAG) stage='Decaying deadwood'
  else if (year>=death) stage='Standing deadwood'
  else if (year>=death-SENESCENCE) stage='Senescent'
  else if (year<5) stage='Sapling'
  else if (year<REPLACEMENT) stage='Growing'
  return {generation,stage,age,foliage,fertility}
}

export function forestStage(tree:TreeSite,hours:number):string {
  const {generation,stage}=forestLife(tree,hours)
  return `Generation ${generation} · ${stage}`
}

export function treeAge(tree:TreeSite,hours:number):number {
  return forestLife(tree,hours).age
}

// Model B competition: sum the overlap of taller survey crowns, weighted by
// overtopping height. Beer-Lambert transmission exp(-optical depth) bounds the
// light fraction. A fixed neighbourhood keeps growth independent of LOD and
// seek order. Each 12 m bucket and its eight neighbours cover the light radius.
export type CanopyLight=(x:number,z:number,height:number,width:number)=>number
export function canopyLight(trees:TreeSite[]):CanopyLight {
  const radius=12, buckets=new Map<number,TreeSite[]>()
  for (const tree of trees) {
    const key=Math.floor(tree.x/radius)*65536+Math.floor(tree.z/radius)
    const group=buckets.get(key)
    if (group) group.push(tree)
    else buckets.set(key,[tree])
  }
  return (x:number,z:number,height:number,width:number)=>{
    const col=Math.floor(x/radius), row=Math.floor(z/radius)
    let shade=0
    for (let i=col-1;i<=col+1;i++) for (let j=row-1;j<=row+1;j++) {
      const group=buckets.get(i*65536+j)
      if (!group) continue
      for (const neighbour of group) {
        const rise=(neighbour.height ?? 10)-height
        if (rise<=0) continue
        const reach=Math.min(radius,width+(neighbour.radius ?? 2))
        const squared=(neighbour.x-x)**2+(neighbour.z-z)**2
        if (squared<reach*reach) shade+=(1-Math.sqrt(squared)/reach)*clamp(rise/5)
      }
    }
    return Math.exp(-shade)
  }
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
    rates[k]*=(0.80+0.58*clamp(1-distance/120))/CLOSURE
  }
  return (grid:Environment,hours:number,rewildSince:number|null)=>{
    const years=rewildSince===null ? 0 : Math.max(0,(hours-rewildSince)/YEAR)
    if (!years) grid.succession.fill(0)
    else for (let k=0;k<rates.length;k++) grid.succession[k]=Math.min(1,years*rates[k])
  }
}
