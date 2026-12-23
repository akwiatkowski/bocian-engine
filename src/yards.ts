import { Wall } from './architecture/facade'
import { TILE, type Batch } from './batch'
import { center, nearestRoad } from './settlement'
import type { Land } from './terrain'
import { inside, random, type Building, type Ring, type World } from './world'
import { beds, compost, flowers, glasshouse, reclaim } from './yards/garden'
import { bench, car, laundry, market, swing, well, woodpile } from './yards/street'

// Metres, centred on the site. The wall's positive depth faces the street.
type Feature = {
  width: number
  depth: number
  draw: (wall: Wall, ground: number, rng: () => number) => void
}
const vegetablePatch = { width: 3.8, depth: 3.2, draw: beds }
const greenhouse = { width: 4, depth: 2.6, draw: glasshouse }
const bin = { width: 1.9, depth: 1.5, draw: compost }
const border = { width: 2.1, depth: 0.8, draw: flowers }
const logs = { width: 3.3, depth: 1.6, draw: woodpile }
const villageWell = { width: 2.1, depth: 1.8, draw: well }
const line = { width: 4.3, depth: 0.9, draw: laundry }
const play = { width: 2.7, depth: 2.2, draw: swing }
const parking = { width: 2.2, depth: 4.4, draw: car }
const square = { width: 3.4, depth: 2, draw: bench }
const stall = { width: 2.5, depth: 1.5, draw: market }

const households = [
  [vegetablePatch, greenhouse, bin], [play, line, border], [logs, vegetablePatch, villageWell],
  [border, line, vegetablePatch], [greenhouse, vegetablePatch, bin], [villageWell, logs, bin],
]
const heritage = [[villageWell, vegetablePatch, bin], [logs, line, villageWell], [vegetablePatch, logs, line]]
const nordic = [[logs, play, line], [border, logs, greenhouse], [logs, vegetablePatch, bin]]
const civic = /^(church|cathedral|chapel|commercial|shop|retail|apartments|block|flats)$/

export function buildYards(world: World, land: Land, b: Batch): void {
  const plotAt = indexPlots(world)
  // One household per parcel: small outbuildings often carry the same tag as the house.
  const homes = new Map<Ring, { building: Building; plot: Ring | undefined; rank: number; dx: number; dz: number }>()
  for (const building of world.buildings) {
    const { footprint, kind } = building
    const isPublic = civic.test(kind)
    if (!isPublic && !/^(house|residential|detached|semidetached_house|terrace|farm|yes)$/.test(kind)) continue
    let area = 0, longest = 0, dx = 0, dz = 0
    for (let i = 0; i < footprint.length; i++) {
      const [x,z] = footprint[i], [u,v] = footprint[(i+1) % footprint.length]
      area += x*v - z*u
      const length = Math.hypot(u-x,v-z)
      if (length <= longest) continue
      longest = length
      dx = (u-x)/length
      dz = (v-z)/length
    }
    area = Math.abs(area)/2
    if (area < 1 || (!isPublic && (area < 49 || area/longest < 4.7))) continue
    const plot = plotAt(...center(footprint))
    const key = plot ?? footprint
    const rank = isPublic ? Infinity : area
    if ((homes.get(key)?.rank ?? 0) < rank) homes.set(key, {building, plot, rank, dx, dz})
  }
  for (const { path } of world.barriers) {
    for (let i=1; i<path.length; i++) land.reservePath(path[i-1],path[i],0.65)
  }
  const limit = world.sizeMeters/2
  for (const home of homes.values()) {
    const { footprint, kind } = home.building
    const [x,z] = center(footprint)
    if (Math.max(Math.abs(x),Math.abs(z)) >= limit) continue
    const street = nearestRoad(world.roads,x,z)
    const sx = street.at[0]-x, sz = street.at[1]-z
    let { dx, dz } = home
    if (Math.abs(dx*sx+dz*sz) > Math.abs(dx*sz-dz*sx)) [dx,dz] = [-dz,dx]
    if (dx*sz-dz*sx < 0) { dx = -dx; dz = -dz }
    let left = Infinity, right = -Infinity, front = -Infinity, back = Infinity
    for (const [px,pz] of footprint) {
      const u = (px-x)*dx+(pz-z)*dz, d = (pz-z)*dx-(px-x)*dz
      left = Math.min(left,u); right = Math.max(right,u)
      front = Math.max(front,d); back = Math.min(back,d)
    }
    const seed = Math.imul(Math.round(x*100),73856093) ^ Math.imul(Math.round(z*100),19349663)
    const rng = random(seed), detail = random(seed ^ 0x4a6391)
    const isPublic = civic.test(kind)
    const side = rng() < 0.5 ? -1 : 1
    if (isPublic) {
      place(square,side,true)
      const shop = /^(commercial|shop|retail)$/.test(kind)
      if (!place(shop && !b.derelict ? stall : square,-side,true)) place(border,-side,true)
      continue
    }
    let plans = households
    if (b.style === 'Heritage') plans = heritage
    if (b.style === 'Nordic') plans = nordic
    const plan = plans[Math.floor(rng()*plans.length)]
    if (b.style !== 'Heritage' && street.distance < 28 && rng() < (b.derelict ? 0.18 : 0.48)) {
      place(parking,-side,true)
    }
    if (!place(plan[0],side,true) && plan[0] !== border) place(border,side,true)
    for (let i=1; i<(home.plot ? plan.length : 2); i++) {
      if (plan[i] === line && (b.derelict || b.season === 'winter')) continue
      place(plan[i],i === 1 ? -side : side,false)
    }

    function place(feature: Feature, preferred: number, streetSide: boolean) {
      const {width,depth} = feature
      const setback = depth/2 + (isPublic ? 1.35 : 1.9)
      // Pair the front corners, then the flanks, then the kitchen garden behind the house.
      for (let i=0; i<(home.plot ? 10 : 8); i++) {
        const sign = i%2 ? -preferred : preferred
        const corner = sign > 0 ? right : left
        const edge = corner + sign*(width/2 + 1.8)
        const offset = sign*Math.max(3.1 + width/2, Math.abs(corner)-0.8)
        let u = edge, d = 0
        switch (Math.floor(i/2)) {
          case 0: u = offset; d = streetSide ? front+setback : back-setback; break
          case 1: d = streetSide ? front : back; break
          case 2: d = streetSide ? front/2 : back/2; break
          case 3: d = streetSide ? front+setback : back-setback; break
          case 4: u = offset; d = streetSide ? front+setback+4 : back-setback-4; break
        }
        if (feature === parking && d > street.distance) continue
        const cx = x + dx*u - dz*d, cz = z + dz*u + dx*d
        if (land.zone(cx,cz)) continue
        const ground = land.height(cx,cz)
        if (!clear(cx,cz,ground,width,depth)) continue
        const wall = new Wall(b,[cx,cz],[cx+dx,cz+dz])
        // Reserve a capsule along the long axis, including its corners. Grid.stroke
        // ignores a zero-length segment, even for square objects.
        const a = width >= depth ? width/2 : 0, c = width >= depth ? 0 : depth/2
        land.reservePath(wall.point(-a,-c),wall.point(a,c),Math.min(width,depth)/2+0.55)
        b.level = 0
        feature.draw(wall,ground,detail)
        if (b.derelict) reclaim(wall,ground,width,depth,detail)
        return true
      }
      return false
    }

    // Test the whole padded footprint, not just its corners: a narrow path can
    // cross the middle. Leave the gate-to-house line open even without a path.
    function clear(cx: number, cz: number, y: number, width: number, depth: number) {
      const w = width+1.5, h = depth+1.5
      const cols = Math.ceil(w/0.65), rows = Math.ceil(h/0.65)
      for (let row=0; row<=rows; row++) for (let col=0; col<=cols; col++) {
        const u = w*(col/cols-0.5), d = h*(row/rows-0.5)
        const px = cx+dx*u-dz*d, pz = cz+dz*u+dx*d
        if (Math.max(Math.abs(px),Math.abs(pz)) >= limit || land.zone(px,pz)) return false
        if ((px-x)*sx+(pz-z)*sz > 0 && Math.abs((px-x)*sz-(pz-z)*sx) < 1.6*street.distance) return false
        if (home.plot ? !inside(px,pz,home.plot) : plotAt(px,pz)) return false
        if (Math.abs(land.height(px,pz)-y) > 0.14) return false
      }
      return true
    }
  }
  b.level = 0
}

function indexPlots(world: World) {
  const tiles = new Map<number,Ring[]>(), seen = new Set<string>()
  const limit = Math.ceil(world.sizeMeters/(2*TILE))
  for (const {id,footprint} of world.plots ?? []) {
    if (footprint.length < 3 || (id && seen.has(id))) continue
    seen.add(id)
    let left = limit, right = -limit, top = limit, bottom = -limit
    for (const [x,z] of footprint) {
      left = Math.min(left,Math.floor(x/TILE)); right = Math.max(right,Math.floor(x/TILE))
      top = Math.min(top,Math.floor(z/TILE)); bottom = Math.max(bottom,Math.floor(z/TILE))
    }
    for (let i=Math.max(left,-limit); i<=Math.min(right,limit); i++) {
      for (let j=Math.max(top,-limit); j<=Math.min(bottom,limit); j++) {
        const key = i*65536+j
        const plots = tiles.get(key)
        if (plots) plots.push(footprint)
        else tiles.set(key,[footprint])
      }
    }
  }
  return (x: number,z: number) => {
    const plots = tiles.get(Math.floor(x/TILE)*65536+Math.floor(z/TILE))
    if (plots) for (const plot of plots) if (inside(x,z,plot)) return plot
  }
}
