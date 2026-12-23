import { Wall } from './architecture/facade'
import type { Batch } from './batch'
import { cemetery, chapel, farmhouse, lodge, mill, bunker, type Clearing } from './discoveries/places'
import { Zone, type Land } from './terrain'
import { random, type Building, type Ring, type World } from './world'

type Site = { name: string; x: number; z: number }
type Anchor = { x: number; z: number; dx: number; dz: number; radius: number; track: boolean }
const BLOCKED = Zone.Building | Zone.Road | Zone.Rail | Zone.Farm | Zone.Marsh
const DRY = BLOCKED | Zone.Water | Zone.Shore

// Local +depth faces the approach. At the mill the stream runs behind the ruin.
const places = [
  { name: 'Watermill ruins', draw: mill, width: 5, back: 3.5, front: 5, trail: 14 },
  { name: 'Abandoned forester’s lodge', draw: lodge, width: 9, back: 6, front: 9, trail: 47 },
  { name: 'Solitary homestead', draw: farmhouse, width: 9, back: 6, front: 9, trail: 46 },
  { name: 'Overgrown cemetery', draw: cemetery, width: 7, back: 6, front: 6, trail: 28 },
  { name: 'Concrete bunker', draw: bunker, width: 6, back: 5, front: 6, trail: 42 },
  { name: 'Forest chapel', draw: chapel, width: 4, back: 4, front: 5, trail: 10 },
]
type Place = typeof places[number]

export function buildDiscoveries(world: World, land: Land, b: Batch) {
  const homes: Building[] = [], walls: Ring[] = [], sites: Site[] = []
  const roads = anchors(world, world.roads)
  for (const place of places) {
    const sources = place.draw === mill ? anchors(world, world.waterways) : roads
    const spot = choose(place, sources, sites, world.sizeMeters / 2, land, b)
    if (!spot) continue
    const { w, distance } = spot
    const [x,z] = w.start
    sites.push({name:place.name,x,z})
    // Keep the glade walkable. Only solid structures get the building mask.
    for (let d=1-place.back; d<=place.front-0.5; d++) {
      land.reservePath(w.point(1-place.width,d),w.point(place.width-1,d),1)
    }
    const rng = random(Math.round(x*971+z*337))
    const start = place.draw === lodge || place.draw === farmhouse ? 3.6 : 1.8
    land.reservePath(w.point(0,start),w.point(0,distance),1.44)
    b.level = 1
    for (let d=start; d<distance-0.5; d+=0.68) {
      const drift = Math.sin((d-start)*0.41)*Math.min(0.52,(d-start)*0.06)
      const [u,v] = w.point(drift+0.17*(rng()-0.5),d)
      b.blob(u,land.height(u,v)-0.02,v,0.36+rng()*0.26,0.064,0.72,
        rng()<0.5 ? 0x91815b : 0x827651,w.yaw,'track')
    }
    b.level = 0
    const clearing: Clearing = { w, land, walls, rng, y:land.height(x,z) }
    const home = place.draw(clearing,place.name)
    if (home) homes.push(home)
  }
  b.level = 0
  return { homes, walls, sites }
}

// A reservoir keeps the detailed search bounded even on dense street networks.
// Clip long out-of-cell segments before spacing samples along them.
function anchors(world: World, lines: (World['roads'][number] | World['waterways'][number])[]) {
  const half = world.sizeMeters / 2 - 3, step = Math.max(6,world.sizeMeters/180)
  const samples: Anchor[] = [], rng = random(6091)
  let count = 0
  for (const line of lines) {
    const track = 'highway' in line && /^(track|path|footway|cycleway|bridleway)$/.test(line.highway)
    const radius = 'highway' in line ? line.width/2 : Math.max(world.terrain.resolution*0.8,line.width/2)
    for (let i=1; i<line.path.length; i++) {
      const [x,z] = line.path[i-1], [u,v] = line.path[i]
      if (Math.min(x,u)>half || Math.max(x,u)<-half || Math.min(z,v)>half || Math.max(z,v)<-half) continue
      const length = Math.hypot(u-x,v-z)
      if (!length) continue
      const dx = (u-x)/length, dz = (v-z)/length
      const middle = -x*dx-z*dz
      const start = Math.max(0,middle-half*1.42), end = Math.min(length,middle+half*1.42)
      if (end<=start) continue
      const run = (end-start)/Math.ceil((end-start)/step)
      for (let d=start+run/2; d<end; d+=run) {
        const px=x+d*dx, pz=z+d*dz
        if (Math.max(Math.abs(px),Math.abs(pz))>half) continue
        count++
        const slot = count<=2048 ? count-1 : Math.floor(rng()*count)
        if (slot<2048) samples[slot] = {x:px,z:pz,dx,dz,radius,track}
      }
    }
  }
  return samples
}

function choose(place: Place, sources: Anchor[], sites: Site[], half: number, land: Land, b: Batch) {
  const waterside = place.draw === mill
  const woodland = place.draw === lodge || place.draw === chapel || place.draw === bunker
  const rng = random(7591+place.trail)
  let best: { w: Wall; distance: number } | undefined, bestScore = -Infinity
  for (const a of sources) for (const side of [-1,1]) {
    const distance = place.trail*(1+rng()*0.46)
    const dx = side*a.dx, dz = side*a.dz
    const setback = waterside ? -a.radius-5 : a.radius+distance
    const x = a.x+dz*setback, z = a.z-dx*setback
    const edge = half-Math.max(Math.abs(x),Math.abs(z))
    if (edge<place.width*1.5+4) continue
    const flags = land.zone(x,z)
    if (flags & (waterside ? BLOCKED | Zone.Water : DRY)) continue
    if (woodland && !(flags & Zone.Forest)) continue
    let separation = 180
    for (const s of sites) separation = Math.min(separation,Math.hypot(s.x-x,s.z-z))
    if (separation<Math.min(105,half*0.42)) continue
    let trees = 0, settled = false
    for (let i=0; i<12; i++) {
      const angle = i*Math.PI/6
      const nearby = land.zone(x+Math.sin(angle)*19,z+Math.cos(angle)*19)
      if (nearby & (Zone.Building | Zone.Rail)) settled = true
      if (nearby & Zone.Forest) trees++
    }
    if (settled) continue
    let score = separation/32+Math.min(4,edge/16)+rng()*2
    if (waterside) score += Math.min(4,a.radius)*2
    else if (a.track) score += 4
    if (place.draw === farmhouse) score += (flags & Zone.Forest ? 0 : 5)-Math.abs(trees-4)*0.26
    else score += trees*0.43
    if (score<=bestScore) continue
    const w = new Wall(b,[x,z],[x+dx,z+dz])
    if (!fits(place,w,distance,half,land)) continue
    best = { w, distance }
    bestScore = score
  }
  return best
}

function fits(place: Place, w: Wall, distance: number, half: number, land: Land) {
  const [x,z] = w.start, { dx,dz } = w
  const y = land.height(x,z), waterside = place.draw === mill
  if (waterside) {
    if (Math.max(Math.abs(x-dz*distance),Math.abs(z+dx*distance))>half-3) return false
    // The wheel sits in the current, not on the rendered bank or a crossing.
    for (let d=-6.5; d<-3.5; d+=0.4) for (let u=-2.5; u<=2.5; u+=0.4) {
      const flags = land.zone(x+dx*u-dz*d,z+dz*u+dx*d)
      if (flags & BLOCKED || (d<-5.6 && !(flags & Zone.Water))) return false
    }
    for (const tree of w.b.trees) if ((tree.x-x)**2+(tree.z-z)**2<9**2) return false
  }
  // At the last metre the footpath joins the road's reserved verge.
  for (let d=place.front; d<=distance; d+=0.45) {
    const mask = !waterside && d>distance-1.6 ? DRY & ~Zone.Road : DRY
    for (let u=-1.35; u<=1.36; u+=0.45) {
      if (land.zone(x+dx*u-dz*d,z+dz*u+dx*d) & mask) return false
    }
  }
  const blocked = waterside ? BLOCKED | Zone.Water : DRY
  for (let d=-place.back; d<=place.front; d+=0.5) for (let u=-place.width; u<=place.width; u+=0.5) {
    const px=x+dx*u-dz*d, pz=z+dz*u+dx*d
    if (land.zone(px,pz) & blocked) return false
    const tolerance = Math.abs(u)<=5 && Math.abs(d)<=4 ? 0.39 : 0.8
    if (Math.abs(land.height(px,pz)-y)>tolerance) return false
  }
  return true
}
