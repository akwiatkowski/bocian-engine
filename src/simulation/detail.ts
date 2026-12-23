import { Zone, clamp } from '../land/grid'
import { cell, type Environment, type Geography, type Microclimate } from './contracts'

// Only the area near a pedestrian needs slope, paving and shelter at survey
// resolution. A 20 m centre quantum avoids rebuilding on every step. The
// 10 m water balance and routes are authoritative even outside this window.
const CENTRE_STEP = 20
export const DETAIL_RADIUS = 90 // m, includes a 20 m transition to regional values
const STEP = 2 // metres between resolved microclimate sites
const HALF = DETAIL_RADIUS/STEP
const SIDE = 2*HALF+1

export class SiteDetail {
  private x = Infinity
  private z = Infinity
  private readonly sites:Microclimate[]=[]
  private active = false

  constructor(private readonly source:Geography, private grid:Environment) {}

  replace(grid:Environment) {
    this.grid=grid
    this.refresh()
  }

  focus(x:number,z:number,active:boolean) {
    const east = Math.round(x/CENTRE_STEP)*CENTRE_STEP, south = Math.round(z/CENTRE_STEP)*CENTRE_STEP
    if (active===this.active && (!active || (this.x===east && this.z===south))) return false
    this.active=active
    this.x=east
    this.z=south
    this.refresh()
    return true
  }

  refresh() {
    if (!this.active) return
    const {cols,rows,spacing,heights,zones}=this.source
    const grid=this.grid
    for (let j=-HALF,n=0;j<=HALF;j++) for (let i=-HALF;i<=HALF;i++,n++) {
      const x=this.x+i*STEP, z=this.z+j*STEP
      const col=Math.max(0,Math.min(cols-1,Math.round(x/spacing+(cols-1)/2)))
      const row=Math.max(0,Math.min(rows-1,Math.round(z/spacing+(rows-1)/2)))
      const p=row*cols+col, k=cell(grid,x,z)
      const north=heights[row ? p-cols : p], south=heights[row<rows-1 ? p+cols : p]
      const east=heights[col<cols-1 ? p+1 : p], west=heights[col ? p-1 : p]
      // Relief anomalies on top of the coarse water balance: local depressions
      // retain a film, south aspects warm up, woodland shelters from wind.
      const hollow=clamp(((north+south+east+west)*0.25-heights[p])/spacing*4)
      const aspect=(north-south)/(2*spacing)
      const forest=!!(zones[p]&Zone.Forest), paved=!!(zones[p]&(Zone.Road|Zone.Building|Zone.Rail))
      const fade=clamp((DETAIL_RADIUS-Math.sqrt(i*i+j*j)*STEP)/CENTRE_STEP)
      const site=this.sites[n] ??= {soil:0,wind:0,temperature:0,wetness:0}
      const shade=forest ? 0.72 : paved ? 0.3 : 0.08
      site.wind=grid.wind[k]*(1+0.65*fade*(grid.shelter[k]-shade))
      site.temperature=grid.temperature[k]+fade*((paved ? 0.8 : 0)-shade+Math.max(-1,Math.min(1,aspect)))
      site.soil=Math.max(0,Math.min(0.46,grid.soil[k]+fade*(hollow*0.07+(forest ? 0.025 : paved ? -0.07 : 0))))
      site.wetness=clamp(grid.wetness[k]+fade*hollow*grid.flood[k])
    }
  }

  sample(x:number,z:number) {
    if (!this.active) return
    const i=Math.round((x-this.x)/STEP), j=Math.round((z-this.z)/STEP)
    if (i*i+j*j<=HALF*HALF) return this.sites[(j+HALF)*SIDE+i+HALF]
  }
}
