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
// standing skeleton persists for 3 years, then falls and rots for 9 more.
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

// Model B: cache possible crown contacts, not the shade. Each growing
// season uses last year's heights and live leaf area, so iteration order
// cannot give the first tree a head start. No light is lost to snags.
const RADIUS=12, MAX_GAIN=0.28, HALF_GROWTH=20
export type CanopyLight=(x:number,z:number,height:number,width:number)=>number
export interface Forest {
  age:Float32Array
  death:Float32Array
  scale:Float32Array
  next:Float32Array
  light:Float32Array
  lightAt(x:number,z:number,height:number,width:number,survey?:boolean):number
  seek(years:number):boolean
}

export function forestGrowth(trees:TreeSite[]):Forest {
  const count=trees.length
  const age=new Float32Array(count), death=new Float32Array(count)
  const scale=new Float32Array(count), next=new Float32Array(count)
  const light=new Float32Array(count), rings=new Float32Array(count)
  const height=new Float32Array(count), radius=new Float32Array(count), foliage=new Float32Array(count)
  const buckets=new Map<number,number[]>()
  const contacts:number[]=[], distances:number[]=[]
  const start=new Uint32Array(count+1)
  for (let i=0;i<count;i++) {
    const tree=trees[i]
    age[i]=surveyAge(tree)
    death[i]=lifespan(tree.species,treeSeed(tree.x,tree.z),age[i])
    const col=Math.floor(tree.x/RADIUS), row=Math.floor(tree.z/RADIUS)
    for (let c=col-1;c<=col+1;c++) for (let r=row-1;r<=row+1;r++) {
      const group=buckets.get(c*65536+r)
      if (!group) continue
      for (const j of group) {
        const other=trees[j]
        const reach=Math.min(RADIUS,((tree.radius ?? 2)+(other.radius ?? 2))*(1+MAX_GAIN))
        const squared=(tree.x-other.x)**2+(tree.z-other.z)**2
        if (squared>=reach*reach) continue
        contacts.push(j)
        distances.push(Math.sqrt(squared))
      }
    }
    start[i+1]=contacts.length
    const key=col*65536+row
    const group=buckets.get(key)
    if (group) group.push(i)
    else buckets.set(key,[i])
  }

  // Abandoned fields use the survey as a fixed seed-bed; gaps instead
  // sample the current canopy, including the growing replacement trees.
  function lightAt(x:number,z:number,h:number,width:number,survey=false) {
    const col=Math.floor(x/RADIUS), row=Math.floor(z/RADIUS)
    let shade=0
    for (let c=col-1;c<=col+1;c++) for (let r=row-1;r<=row+1;r++) {
      const group=buckets.get(c*65536+r)
      if (!group) continue
      for (const i of group) {
        const tree=trees[i]
        const rise=(survey ? tree.height ?? 10 : height[i])-h
        if (rise<=0) continue
        const reach=Math.min(RADIUS,width+(survey ? tree.radius ?? 2 : radius[i]))
        const squared=(tree.x-x)**2+(tree.z-z)**2
        if (squared<reach*reach) shade+=(1-Math.sqrt(squared)/reach)*clamp(rise/5)*(survey ? 1 : foliage[i])
      }
    }
    return Math.exp(-shade)
  }

  let year=-1
  function seek(years:number) {
    const target=Math.floor(years)
    if (target===year) return false
    if (target<year || year<0) {
      next.fill(1)
      rings.fill(0)
      year=-1
    }
    while (year<target) {
      year++
      scale.set(next)
      light.fill(0)
      for (let i=0;i<count;i++) {
        const stage=(age[i]+year)%(death[i]+DEADWOOD)
        const tree=trees[i]
        height[i]=(tree.height ?? 10)*scale[i]
        radius[i]=(tree.radius ?? 2)*scale[i]
        foliage[i]=clamp((death[i]-stage)/SENESCENCE)
        for (let k=start[i];k<start[i+1];k++) {
          const j=contacts[k], reach=Math.min(RADIUS,radius[i]+radius[j])
          if (distances[k]>=reach) continue
          const overlap=1-distances[k]/reach
          const rise=(height[j]-height[i])/5
          if (rise>0) light[i]+=overlap*clamp(rise)*foliage[j]
          else light[j]+=overlap*clamp(-rise)*foliage[i]
        }
      }
      for (let i=0;i<count;i++) {
        const period=death[i]+DEADWOOD, total=age[i]+year, stage=total%period
        light[i]=Math.exp(-light[i])
        if (stage>=death[i]) {
          // Keep the final girth for the fallen log until turnover.
          if (stage===period-1) next[i]=rings[i]=0
        } else if (total<period) {
          const gain=MAX_GAIN*clamp(1-age[i]/80)
          const t=year+HALF_GROWTH
          next[i]+=gain*HALF_GROWTH/(t*(t+1))*light[i]
        } else {
          rings[i]+=0.5+0.5*light[i]
          const t=clamp(rings[i]/REPLACEMENT)
          next[i]=t*t*(3-2*t)
        }
      }
    }
    return true
  }
  return {age,death,scale,next,light,lightAt,seek}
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
