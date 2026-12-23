import type { District } from './generate'
import type { Navigation } from './navigation'
import type { TreeSite, WorldState } from './simulation/contracts'
import { inside } from './world'

export type Station = { x:number; z:number; height:number } // metres above the local surface
type Blocker = 'terrain' | 'building' | 'trunk' | 'foliage' | 'fog'
type Sample = { ground:number; solid:number; kind:Blocker; bottom:number; top:number; line:number }
export interface Profile {
  distance:number
  bearing:number
  eye:number
  end:number
  samples:Sample[]
  blocker?:Blocker
  at:number
}
export interface Panorama {
  pixels:Uint8Array
  skyline:Float32Array // degrees above eye level, NaN outside surveyed terrain
  range:number
  coverage:number
}
type Obstacle = District['obstacles'][number] | TreeSite
type Indexed = { site:Obstacle; revision:number; base:number; radiusSquared:number }

const BIN = 8 // metres, a typical crown diameter
const STEPS = 512 // radial samples per degree, independent of district size
const DEGREE = Math.PI/180
export const MAP_SIZE = 144
export const VISIBLE = 1, HIDDEN = 2, MIST = 3

// Three FogExp2 contrast exp(-(density * metres)^2), using main.ts daytime
// walking density, not the zoom-dependent aerial haze. Cut off at 5% contrast.
function visualRange(fog:number) {
  return Math.sqrt(-Math.log(0.05))/(0.0028+0.016*fog)
}

function bearing(dx:number,dz:number) {
  return (Math.atan2(dx,-dz)/DEGREE+360)%360
}

// A reusable probe: panoramas never allocate objects for individual samples.
export class Sightlines {
  private bins = new Map<number,Indexed[]>()
  private stride:number
  private size:number
  private ground = 0
  private solid = 0
  private kind:Blocker = 'terrain'
  private bottom = Infinity
  private top = -Infinity

  constructor({size,obstacles,trees}:Pick<District,'size'|'obstacles'|'trees'>,private nav:Pick<Navigation,'height'>) {
    this.size = size
    this.stride = Math.floor(size/BIN)+1
    for (const site of obstacles) {
      let left = Infinity, right = -Infinity, north = Infinity, south = -Infinity
      for (const [x,z] of site.ring) {
        left = Math.min(left,x); right = Math.max(right,x)
        north = Math.min(north,z); south = Math.max(south,z)
      }
      this.index(site,left,right,north,south)
    }
    for (const tree of trees) {
      const {x,z,radius,height} = tree
      if (!radius || !height) continue
      this.index(tree,x-radius,x+radius,z-radius,z+radius)
    }
  }

  private bin(metres:number) { return Math.floor((metres+this.size/2)/BIN) }

  private index(site:Obstacle,left:number,right:number,north:number,south:number) {
    const entry = {site,revision:-1,base:0,radiusSquared:0}
    const last = Math.min(this.stride-1,this.bin(right)), end = Math.min(this.stride-1,this.bin(south))
    for (let row=Math.max(0,this.bin(north));row<=end;row++) {
      for (let col=Math.max(0,this.bin(left));col<=last;col++) {
        const key = row*this.stride+col
        let bin = this.bins.get(key)
        if (!bin) this.bins.set(key,bin=[])
        bin.push(entry)
      }
    }
  }

  private probe(x:number,z:number,state:WorldState) {
    this.ground = this.solid = this.nav.height(x,z)
    this.kind = 'terrain'
    this.bottom = Infinity
    this.top = -Infinity
    const bin = this.bins.get(this.bin(z)*this.stride+this.bin(x))
    if (!bin) return
    for (const entry of bin) {
      const {site} = entry
      const height = site.height!
      if (entry.revision!==state.revision) {
        entry.revision = state.revision
        entry.base = this.nav.height(site.x,site.z)
        if ('species' in site) {
          const {density} = state.plants.growth(site.species,state,site.offsetDays)
          entry.radiusSquared = site.radius!**2*density // covered area follows leaf density
        }
      }
      if ('ring' in site) {
        if (entry.base+height>this.solid && inside(x,z,site.ring)) {
          this.solid = entry.base+height
          this.kind = 'building'
        }
        continue
      }
      // Same trunk and ellipsoid proportions as inspector picking. Keep the
      // gap below crowns open; overlapping crowns form one foliage envelope.
      const d2 = (site.x-x)**2+(site.z-z)**2
      if (d2<=0.2**2 && entry.base+height*0.72>this.solid) {
        this.solid = entry.base+height*0.72
        this.kind = 'trunk'
      }
      if (d2>=entry.radiusSquared) continue
      const extent = 0.32*Math.sqrt(1-d2/entry.radiusSquared)
      this.bottom = Math.min(this.bottom,entry.base+height*(0.68-extent))
      this.top = Math.max(this.top,entry.base+height*(0.68+extent))
    }
  }

  profile(observer:Station,target:Station,state:WorldState):Profile {
    const dx = target.x-observer.x, dz = target.z-observer.z
    const distance = Math.hypot(dx,dz)
    const eye = this.nav.height(observer.x,observer.z)+observer.height
    const end = this.nav.height(target.x,target.z)+target.height
    const range = visualRange(state.weather.fog)
    const length = Math.hypot(distance,end-eye)
    // Quarter-metre samples resolve trunks; cap work on very large surveys.
    const steps = Math.max(1,Math.min(4096,Math.ceil(length*4)))
    const samples:Sample[] = []
    let blocker:Blocker | undefined
    let at = distance
    for (let i=0;i<=steps;i++) {
      const t = i/steps, line = eye+(end-eye)*t
      this.probe(observer.x+dx*t,observer.z+dz*t,state)
      const {ground,solid,kind,bottom,top} = this
      samples.push({ground,solid,kind,bottom,top,line})
      if (blocker) continue
      if (length*t>range) {
        blocker = 'fog'
        at = distance*range/length
        continue
      }
      // Touching the ground at the target is not an obstruction.
      if (line<=solid && (kind!=='terrain' || (i>0 && i<steps))) blocker = kind
      else if (line>=bottom && line<=top) blocker = 'foliage'
      if (blocker) at = distance*t
    }
    return {distance,bearing:distance ? bearing(dx,dz) : 0,eye,end,samples,blocker,at}
  }

  panorama(observer:Station,state:WorldState):Panorama {
    const eye = this.nav.height(observer.x,observer.z)+observer.height
    const range = visualRange(state.weather.fog)
    // Do not oversample close ground when fog shortens the visible radius.
    const step = Math.max(0.6,Math.min(range,this.size*Math.SQRT2)/STEPS)
    const skyline = new Float32Array(360)
    const rays = new Uint8Array(360*STEPS)
    const count = new Uint16Array(360)
    const lower = new Float64Array(STEPS), upper = new Float64Array(STEPS)
    const half = this.size/2
    for (let angle=0;angle<360;angle++) {
      const dx = Math.sin(angle*DEGREE), dz = -Math.cos(angle*DEGREE)
      let horizon = -Infinity, peak = -Infinity, crowns = 0
      for (let i=0;i<STEPS;i++) {
        const distance = (i+0.5)*step
        const x = observer.x+dx*distance, z = observer.z+dz*distance
        if (distance>range || Math.abs(x)>half || Math.abs(z)>half) break
        count[angle]++
        this.probe(x,z,state)
        // Scan outward: visible terrain rises above all nearer solid slopes
        // and lies outside every nearer crown's angular interval.
        const slope = (this.ground-eye)/distance
        let seen = slope>horizon && this.ground===this.solid
        for (let j=0;seen && j<crowns;j++) {
          if (slope>=lower[j] && slope<=upper[j]) seen = false
        }
        const beyond = distance**2+(this.ground-eye)**2>range**2
        rays[angle*STEPS+i] = beyond ? MIST : seen ? VISIBLE : HIDDEN
        horizon = Math.max(horizon,(this.solid-eye)/distance)
        if (this.top>this.solid) {
          // Adjacent cross-sections of a crown usually overlap angularly.
          const low = (this.bottom-eye)/distance, high = (this.top-eye)/distance
          if (crowns && low<=upper[crowns-1] && high>=lower[crowns-1]) {
            lower[crowns-1] = Math.min(lower[crowns-1],low)
            upper[crowns-1] = Math.max(upper[crowns-1],high)
          } else {
            lower[crowns] = low
            upper[crowns++] = high
          }
        }
        const top = Math.max(this.solid,this.top)
        if (distance**2+(top-eye)**2<=range**2) peak = Math.max(peak,(top-eye)/distance)
      }
      skyline[angle] = peak===-Infinity ? NaN : Math.atan(peak)/DEGREE
    }
    // Count equal-area pixels, not polar samples (which over-weight near ground).
    const pixels = new Uint8Array(MAP_SIZE**2)
    let visible = 0
    for (let i=0;i<pixels.length;i++) {
      const dx = (i%MAP_SIZE+0.5)*this.size/MAP_SIZE-half-observer.x
      const dz = (Math.floor(i/MAP_SIZE)+0.5)*this.size/MAP_SIZE-half-observer.z
      const angle = Math.round(bearing(dx,dz))%360
      const distance = Math.hypot(dx,dz)
      const sample = Math.min(count[angle]-1,Math.floor(distance/step))
      pixels[i] = distance>range ? MIST : sample<0 ? HIDDEN : rays[angle*STEPS+sample]
      if (pixels[i]===VISIBLE) visible++
    }
    return {pixels,skyline,range,coverage:visible/pixels.length}
  }
}
