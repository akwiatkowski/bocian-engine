import type { Batch } from './batch'
import { Grid, Zone } from './land/grid'
import type { Land } from './terrain'
import { random, type World } from './world'

// The same survey underlies every season. These are illustrative cover colours,
// not changes to land use. Surface depths below are in metres.
const SPRING = 0x92be5b, STUBBLE = 0xcd9a4f, LEAVES = 0x965435
const SNOW = 0xf6f8fa, SHADE = 0xa2b4c6, SLUSH = 0x9a968e
const ICE = 0x98c0cf

export function seasonalGround(b:Batch, zone:Land['zone'], x:number, z:number, flags:number, tone:number) {
  const forest = flags & Zone.Forest
  if (b.season==='spring') return {color:SPRING, weight:forest ? 0.12 : 0.26, depth:0}
  if (b.season==='autumn') return {color:forest ? LEAVES : STUBBLE, weight:forest ? 0.54 : 0.37, depth:0}
  // Snow accumulates in wind shadows. Clear passage along traffic corridors,
  // taper the edge of each bank, and keep understorey darker than open snow.
  const ploughed = Zone.Rail | Zone.Road | Zone.Building
  if (flags & ploughed) return {color:SLUSH,weight:0.65,depth:0}
  const shelter = (zone(x-3,z-1) | zone(x-1,z-3)) & ploughed
  const depth = forest ? 0.05 : shelter ? 0.19 : 0.09
  return {color:forest ? SHADE : SNOW, weight:forest ? 0.62+0.19*tone : 0.85+0.14*tone, depth:depth*(0.6+tone)}
}

// Still ponds freeze before running water. Leave a channel open wherever the
// extractor maps a stream, including its passage through a lake. Use exactly
// the same mask for collision and rendering, so ice is a readable shortcut.
export function frozenWater(world:World,grid:Grid,shore:Float32Array) {
  const ice = new Uint8Array(grid.length)
  for (const ring of world.water) {
    grid.fill(ring,i=> { if (shore[i]<0) ice[i]=1 })
    grid.stroke(ring,grid.step*1.5,i=> { if (shore[i]<0) ice[i]=1 },true)
  }
  for (const {path,width} of world.waterways) grid.stroke(path,Math.max(grid.step,width/2),i=> {ice[i]=0})
  return ice
}

export function iceSheet(b:Batch,grid:Grid,level:Float32Array,ice:Uint8Array) {
  const {step,cols,rows}=grid
  const rng=random(12964)
  b.level=0
  for (let j=0;j<rows;j++) for (let i=0;i<cols;i++) {
    const k=j*cols+i
    if (!ice[k]) continue
    const x=i*step-grid.halfWidth, z=j*step-grid.halfDepth
    const h=level[k]+0.052
    const a=step/2
    // Frost mottling and short fracture lines distinguish ice from blue channels.
    const frost=Math.sin(x/6)+Math.cos(z/7)+rng()
    b.quad([x-a,h,z-a],[x-a,h,z+a],[x+a,h,z+a],[x+a,h,z-a],frost>1.3 ? 0xc3dae1 : frost<0 ? 0x88afc2 : ICE)
    if (rng()<0.055) b.tri([x-a,h+0.01,z],[x+a,h+0.01,z+0.47],[x,h+0.01,z+0.18],0xe8f2f5)
  }
}
