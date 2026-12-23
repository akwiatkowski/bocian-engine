import { Grid,clamp } from '../land/grid'
import { astronomy } from './astronomy'
import type { Environment, Geography, Location, Memory, TreeSite, Weather } from './contracts'
import { DAY } from './models'
import type { Ring } from '../world'

export interface Obstacle { x:number; z:number; height:number; ring:Ring }
export interface Horizons { solid:Float32Array; leafy:Float32Array }
// Model B horizon sampling: 15° azimuth bins and a 100 m neighbourhood.
// A slope is rise/run, compared to the tangent of solar altitude (GRASS GIS
// r.horizon approach). Separate crowns let winter light through bare limbs.
const BINS=24, RANGE=100, TURN=Math.PI*2
export function horizons(source:Geography,grid:Pick<Environment,'cols'|'rows'|'spacing'>,buildings:Obstacle[],trees:TreeSite[]):Horizons {
  const {cols,rows,spacing,heights}=source
  const dem=new Grid(cols,rows,spacing), roof=heights.slice(), crowns=heights.slice()
  for (const {ring,height} of buildings) dem.fill(ring,i=>{roof[i]=Math.max(roof[i],heights[i]+height)})
  for (const tree of trees) {
    const layer=tree.species==='pine'||tree.species==='spruce' ? roof : crowns
    const r=Math.max(spacing/2,tree.radius ?? 1)
    const col=(tree.x+dem.halfWidth)/spacing, row=(tree.z+dem.halfDepth)/spacing
    const extent=r/spacing
    for (let j=Math.max(0,Math.ceil(row-extent));j<=Math.min(rows-1,row+extent);j++) {
      for (let i=Math.max(0,Math.ceil(col-extent));i<=Math.min(cols-1,col+extent);i++) {
        if ((i-col)**2+(j-row)**2>extent**2) continue
        const p=j*cols+i
        layer[p]=Math.max(layer[p],heights[p]+(tree.height ?? 0))
      }
    }
  }
  const size=grid.cols*grid.rows, solid=new Float32Array(size*BINS), leafy=new Float32Array(size*BINS)
  for (let bin=0;bin<BINS;bin++) {
    const dx=Math.cos(bin*TURN/BINS), dz=Math.sin(bin*TURN/BINS)
    for (let k=0;k<size;k++) {
      const x=Math.round(((k%grid.cols-(grid.cols-1)/2)*grid.spacing+dem.halfWidth)/spacing)
      const z=Math.round(((Math.floor(k/grid.cols)-(grid.rows-1)/2)*grid.spacing+dem.halfDepth)/spacing)
      const h=heights[z*cols+x], n=bin*size+k
      for (let d=1;d*spacing<=RANGE;d++) {
        const u=x+Math.round(dx*d), v=z+Math.round(dz*d)
        if (u<0 || u>=cols || v<0 || v>=rows) break
        const p=v*cols+u, run=d*spacing
        solid[n]=Math.max(solid[n],(roof[p]-h)/run)
        leafy[n]=Math.max(leafy[n],(crowns[p]-h)/run)
      }
    }
  }
  return {solid,leafy}
}

// Integrate potential sunshine hours on the selected date, independently of
// camera direction or the manual light preset. Cache one solar path per day.
export function insolation(grid:Environment,location:Location,mask?:Horizons) {
  let date=-Infinity, possibleHours=0
  const throughLeaves=new Float32Array(grid.soil.length)
  const open=new Float32Array(grid.soil.length)
  return (hours:number,leafDensity:number)=>{
    const day=Math.floor(hours/DAY)
    if (day!==date) {
      date=day
      open.fill(0); throughLeaves.fill(0)
      possibleHours=0
      for (let t=0;t<DAY;t++) {
        const {sun}=astronomy(day*DAY+t+0.5,location)
        if (sun.y<=0) continue
        possibleHours++
        const bin=(Math.round(Math.atan2(sun.z,sun.x)*BINS/TURN)+BINS)%BINS
        const slope=sun.y/Math.hypot(sun.x,sun.z)
        for (let k=0,p=bin*open.length;k<open.length;k++,p++) {
          if (mask && mask.solid[p]>=slope) continue
          if (mask && mask.leafy[p]>=slope) throughLeaves[k]++
          else open[k]++
        }
      }
    }
    const {daylight,solar}=astronomy(hours,location)
    for (let i=0;i<open.length;i++) {
      // Illustrative 80% extinction under a closed deciduous crown.
      const light=open[i]+throughLeaves[i]*(1-0.8*leafDensity)
      grid.sunHours[i]=light
      const shade=possibleHours ? clamp(1-light/possibleHours) : 0
      grid.shade[i]=shade
      if (!shade) continue
      // A small contrast in settling under cover, distinct from accumulated
      // melt. The daily shadow must not cool the site after sunset.
      grid.temperature[i]-=shade*clamp(solar*3)*1.5
      grid.soil[i]=Math.min(0.46,grid.soil[i]+shade*0.045)
      grid.wetness[i]=clamp(grid.wetness[i]*(1+0.45*shade))
      grid.snow[i]*=1+shade*0.03
      grid.drought[i]*=1-0.4*shade
    }
    return daylight
  }
}

// Two Model B scalars replay with the regional bucket, not with the camera.
// Neither is a second water source for the catchment.
export interface SunMemory extends Memory {
  shadedSnow?:number // m, same snowfall but less radiant melt
  sunDrying?:number // extra root zone deficit on a sunny slope, m³/m³
}

// Resolve these contrasts after the hourly front, when both local wind and
// cloud are known. Compare opposite sides to distinguish a basin from a slope;
// high retention alone could just mean a flat marsh or woodland.
export function microclimate(grid:Environment,w:Weather,m:SunMemory) {
  const {bed,cols,rows}=grid
  const retained=(m.shadedSnow ?? m.snow)-m.snow
  const drying=m.sunDrying ?? 0
  const radiation=clamp(w.solar/550)
  const coldNight=w.solar===0 && w.temperature<6
  if (!coldNight && !retained && !drying && !radiation) return
  for (let k=0;k<bed.length;k++) {
    const shade=grid.shade[k]
    grid.snow[k]+=retained*shade
    const south=clamp((grid.exposure[k]-0.5)*2)*(1-shade)
    if (south) {
      grid.soil[k]=Math.max(0,grid.soil[k]-south*drying)
      grid.wetness[k]*=1-0.75*south*radiation
    }
    if (!coldNight || grid.wind[k]>=5 || grid.cloud[k]>=1) continue
    const x=k%cols,z=Math.floor(k/cols)
    const dx=Math.min(2,x,cols-1-x), dz=Math.min(2,z,rows-1-z)*cols
    const rimX=Math.min(bed[k-dx],bed[k+dx])
    const rimZ=Math.min(bed[k-dz],bed[k+dz])
    const hollow=clamp((rimX+rimZ-2*bed[k])/2)
    // A clear, still hollow can be 5 C colder than the surrounding fields.
    // Front wind already includes the site's shelter and the passing gust.
    grid.temperature[k]-=5*hollow*(1-grid.cloud[k])*(1-grid.wind[k]/5)
  }
}
