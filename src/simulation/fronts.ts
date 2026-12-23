import { clamp } from '../land/grid'
import type { Environment, Memory, Scenario, Weather } from './contracts'
import { DAY } from './models'

// Model B rain bands: exaggerate the crossing time to make a storm readable
// on a 1 km tile at 1 simulated hour/s. A second cell follows after 5 hours.
const BAND_METRES = 1100
const CROSSING_HOURS = 5
const TAU = 2*Math.PI
const ADVANCE = TAU/CROSSING_HOURS
const REGIONAL_STEP = 80 // m; resolve the leading edge with several samples
export const STORM_HISTORY = 2*DAY // match the catchment recession in simplified.ts

// A prevailing westerly front with a bowed leading edge. The site phase is
// time-independent, so scrubbing advances the same rain past the same sites.
function phase(x:number,z:number,seed:number) {
  const wave = TAU/BAND_METRES
  return wave*(x+0.32*z)+0.49*Math.sin(wave*z+seed)+seed%TAU
}

// The narrow rain core trails the cloud bank. A flood or snowstorm also has
// steady background precipitation; ordinary showers leave genuine dry gaps.
function strength(angle:number,scenario:Scenario) {
  const core = clamp((Math.cos(angle)+0.22)*1.45)
  const persistent = scenario==='flood' || scenario==='blizzard' || scenario==='thaw'
  return persistent ? 0.72+core*0.56 : 1.94*core
}

// Short-lived spatial memory on a coarse lattice. Long-term storage lives
// in the regional reservoirs. Replaying only the last two days bounds work
// even for a seek of decades. Each ring slot is overwritten before it is read.
export function fronts(grid:Environment,seed:number) {
  const {cols,rows,spacing} = grid
  const west = (cols-1)*spacing/2, north = (rows-1)*spacing/2
  const width = Math.ceil(2*west/REGIONAL_STEP)+1, depth = Math.ceil(2*north/REGIONAL_STEP)+1
  const sites = new Float32Array(cols*rows)
  for (let j=0,k=0; j<rows; j++) for (let i=0; i<cols; i++,k++) sites[k]=phase(i*spacing-west,j*spacing-north,seed)
  const excess = new Float32Array(width*depth), film = new Float32Array(width*depth)
  const balance = new Float32Array(width*depth), snow = new Float32Array(width*depth)
  const rainfall = new Float64Array(STORM_HISTORY), runoff = new Float64Array(STORM_HISTORY)
  const melt = new Float64Array(STORM_HISTORY), flakes = new Float64Array(STORM_HISTORY)
  const drying = new Float64Array(STORM_HISTORY), scenarios = new Array<Scenario>(STORM_HISTORY)

  function record(hour:number,scenario:Scenario,w:Weather,liquid:number,overflow:number) {
    const i = (hour%STORM_HISTORY+STORM_HISTORY)%STORM_HISTORY
    scenarios[i] = scenario
    flakes[i] = w.rain*clamp((1-w.temperature)/2)
    rainfall[i] = w.rain-flakes[i]
    runoff[i] = overflow
    melt[i] = Math.max(0,liquid-rainfall[i])
    // Exposed surfaces lose their film in a few sunny hours, well before
    // the root zone dries. Radiation is in W/m²; rates are fractions/hour.
    drying[i] = 0.04+w.solar/950+Math.max(w.temperature,0)*0.004
  }

  function sample(layer:Float32Array,p:number,u:number,v:number) {
    const a=layer[p]+(layer[p+1]-layer[p])*u
    const b=layer[p+width]+(layer[p+width+1]-layer[p+width])*u
    return a+(b-a)*v
  }

  function history(hour:number,m:Memory) {
    for (let j=0,n=0; j<depth; j++) for (let i=0; i<width; i++,n++) {
      const origin=phase(i*REGIONAL_STEP-west,j*REGIONAL_STEP-north,seed)
      let water=0, wet=0, delta=0, pack=0
      for (let age=STORM_HISTORY; age>0; age--) {
        const h=hour-age, s=(h%STORM_HISTORY+STORM_HISTORY)%STORM_HISTORY
        const factor = rainfall[s] || flakes[s] ? strength(origin-(h+0.5)*ADVANCE,scenarios[s]) : 1
        const rain=rainfall[s]*factor
        // Uniform thaw stays uniform; only rainfall-derived runoff follows
        // the front. Weight older pulses less as the catchment drains.
        const liquid=rainfall[s]+melt[s]
        if (liquid>0) water+=runoff[s]*(rain+melt[s])/liquid*Math.exp(-age/STORM_HISTORY)
        wet=clamp(wet+rain+melt[s]-drying[s])
        delta+=(rain-rainfall[s])*(1-age/STORM_HISTORY)
        pack+=flakes[s]*(factor-1)*(1-age/STORM_HISTORY)
      }
      excess[n]=water
      film[n]=wet
      balance[n]=delta
      snow[n]=pack
    }
    for (let j=0,k=0; j<rows; j++) {
      const row=j*spacing/REGIONAL_STEP, top=Math.min(depth-2,Math.floor(row))
      for (let i=0; i<cols; i++,k++) {
        const col=i*spacing/REGIONAL_STEP, left=Math.min(width-2,Math.floor(col))
        const p=top*width+left, u=col-left, v=row-top
        const delta=sample(balance,p,u,v)
        grid.runoff[k]=sample(excess,p,u,v)
        grid.wetness[k]=sample(film,p,u,v)
        // Convert precipitation anomaly (mm) into volumetric water content
        // in the same 250 mm illustrative root zone as the regional bucket.
        grid.soil[k]=Math.min(0.46,Math.max(0.03,grid.soil[k]+delta/250))
        grid.drought[k]=clamp(grid.drought[k]-delta/150)
        if (m.snow>0) grid.snow[k]=Math.max(0,grid.snow[k]+sample(snow,p,u,v)/100)
      }
    }
  }

  function current(hours:number,w:Weather,scenario:Scenario) {
    const offset=hours*ADVANCE
    for (let k=0;k<sites.length;k++) {
      const angle=sites[k]-offset
      const leading=Math.sin(angle)
      const wet=strength(angle,scenario)
      const cloud=w.rain ? clamp(0.36+wet*0.45+leading*0.24) : clamp(w.cloud+leading*0.16)
      const gust=(1-grid.shelter[k]*0.75)*(1+0.25*leading+0.11*wet)
      const cross=0.18*leading
      grid.windX[k]=(w.windX-w.windZ*cross)*gust
      grid.windZ[k]=(w.windZ+w.windX*cross)*gust
      grid.wind[k]=Math.sqrt(grid.windX[k]**2+grid.windZ[k]**2)
      grid.cloud[k]=cloud
      grid.rain[k]=w.rain*wet
    }
  }
  return {record,history,current}
}

// A strike occupies one simulated minute every twelve minutes in the wet
// core. Audio and visual consumers deduplicate by the same minute index.
export function lightning(hours:number,grid:Environment) {
  const id=Math.floor(hours*60+1e-8)
  if (id%12!==0) return null
  const {cols,rows,spacing}=grid
  const first=(Math.imul(id,2654435761)>>>0)%grid.rain.length
  // Bound storm sampling independently of map size.
  for (let i=0;i<Math.min(64,grid.rain.length);i++) {
    const k=(first+i*7919)%grid.rain.length
    if (grid.rain[k]>2.8 && grid.cloud[k]>0.77 && grid.temperature[k]>0) {
      return {id,x:(k%cols-(cols-1)/2)*spacing,z:(Math.floor(k/cols)-(rows-1)/2)*spacing}
    }
  }
  return null
}
