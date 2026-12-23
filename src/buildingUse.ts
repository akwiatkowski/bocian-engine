import { TILE } from './batch'
import { center } from './settlement'
import { SpatialIndex } from './spatial'
import { clipped } from './survey'
import { inside, type Building, type Ring, type World } from './world'

const neighborhood = 48 // metres: a yard and its immediate neighbours
const dwelling = /^(house|residential|detached|semidetached_house|terrace|farm)$/
const industrial = /^(industrial|warehouse|workshop|factory|hangar)$/

type Site = {
  building: Building
  x: number; z: number; area: number; width: number; length: number
  plot?: Ring
  street: number; service: number; track: number
  mapped: boolean
}

// Only the derived rendering world carries estimates. All neighbours are read
// from the first pass, never from earlier guesses in the building array.
export function inferBuildingUse(world: World): World {
  if (!world.buildings.length) return world
  const plotAt = indexPlots(world)
  const neighbors = new SpatialIndex<Site>(neighborhood)
  const sites = world.buildings.map(building => {
    const kind = mappedUse(building)
    const [x,z] = center(building.footprint)
    const {area,length,width} = measureFootprint(building.footprint)
    const site: Site = {
      building: kind && kind !== building.kind ? {...building,kind} : building,
      mapped: !!kind, x, z, area, length, width, plot: plotAt(x,z),
      street: Infinity, service: Infinity, track: Infinity,
    }
    if (area >= 1) neighbors.add(x,z,site)
    return site
  })
  measureAccess(world,neighbors)
  const buildings = sites.map((site): Building => {
    if (site.mapped || site.area < 1) return site.building
    return {...site.building,kind:estimate(site,neighbors),inferredUse:true}
  })
  return {...world,buildings}
}

// render3d collapses unspecified building types to 'house'. Raw OSM building
// tags, where retained, distinguish a real tagged house from that fallback.
function mappedUse(building: Building) {
  const {kind,tags} = building
  if (building.inferredUse || !/^(house|yes|building|unknown|)$/.test(kind)) return kind
  const tag = tags?.['building:use'] ?? tags?.building ?? building.building
  if (tag && tag !== 'yes') return tag
  const shop = building.shop ?? tags?.shop
  if (shop && shop !== 'no') return 'shop'
  if (building.amenity || tags?.amenity || building.name || tags?.name || building.housenumber || tags?.['addr:housenumber']) return kind
  if ((building.levels ?? 0) > 1 || (building.height ?? 0) >= 5) return kind
}

function estimate(site: Site, neighbors: SpatialIndex<Site>) {
  const {x,z,area,width,length,street,service,track,plot} = site
  let auxiliary = false, farm = false, workshop = false
  neighbors.within(x,z,neighborhood,(other,distanceSquared) => {
    if (site === other) return
    const sameLot = plot && plot === other.plot
    if (!sameLot && distanceSquared > 28 ** 2) return
    const {kind} = other.building
    if (/^(farm|barn|farm_auxiliary|stable)$/.test(kind)) farm = true
    if (industrial.test(kind)) workshop = true
    // A neighbouring parcel is context, not evidence of shared ownership.
    if (!sameLot && (plot || other.plot)) return
    const behind = other.street + 7 < street
    if (other.mapped) {
      if (dwelling.test(kind) && (sameLot || behind)) auxiliary = true
    } else if (other.width >= 5 && other.area >= 55 && other.length < 2.4 * other.width) {
      if (behind || (sameLot && street >= other.street && area < other.area * 0.65)) auxiliary = true
    }
  })

  // One or two car bays with space for a vehicle approach. A footpath or a
  // field track alone is not evidence of a driveway. Distances are to kerbs.
  const access = Math.min(service,street)
  if (area >= 14 && area <= 58 && width >= 2.7 && length >= 4.5 && length <= 10 &&
      (access <= 10 || (auxiliary && access <= 21))) return 'garage'
  if (area < 45 || width < 4.2) return 'outbuilding'
  const long = length >= width * 2
  const workingYard = auxiliary || long || area >= 150
  if (area >= 75 && workingYard && (farm || track < Math.min(20,access) || (auxiliary && long && service > 12))) return 'barn'
  if (area >= 65 && workingYard && (workshop || service < Math.min(14,street))) return 'workshop'
  if (auxiliary && (area < 95 || long || !!plot)) return area >= 140 ? 'barn' : 'outbuilding'
  return 'house'
}

// Sweep short stretches of each road over the point index. This also catches
// buildings midway along long, sparsely surveyed diagonals without scanning
// every building inside the full segment's bounding box.
function measureAccess(world: World, neighbors: SpatialIndex<Site>) {
  for (const {highway,path,width} of world.roads) {
    if (/^(footway|path|cycleway|steps|pedestrian|bridleway|motorway|motorway_link)$/.test(highway)) continue
    const type = highway === 'service' || highway === 'track' ? highway : 'street'
    const margin = neighborhood + width/2
    for (let i=1; i<path.length; i++) {
      const span = clipped(path[i-1],path[i],world.sizeMeters/2 + margin)
      if (!span) continue
      const count = Math.ceil(Math.hypot(span.dx,span.dz)/neighborhood)
      const dx = span.dx/count, dz = span.dz/count
      const inverse = 1/(dx*dx + dz*dz)
      for (let j=0; j<count; j++) {
        const x = span.x + dx*j, z = span.z + dz*j
        neighbors.box(Math.min(x,x+dx)-margin,Math.min(z,z+dz)-margin,
          Math.max(x,x+dx)+margin,Math.max(z,z+dz)+margin,site => {
            const u = site.x-x, v = site.z-z
            const t = Math.max(0,Math.min(1,(u*dx + v*dz)*inverse))
            const distance = Math.hypot(u-t*dx,v-t*dz)-width/2
            if (distance <= neighborhood && distance < site[type]) site[type] = distance
          })
      }
    }
  }
}

// Use the principal wall rather than north-aligned bounds for rotated sheds.
export function measureFootprint(footprint: Ring) {
  let area = 0, length = 0, dx = 0, dz = 0
  for (let i=0; i<footprint.length; i++) {
    const [x,z] = footprint[i], [u,v] = footprint[(i+1) % footprint.length]
    area += x*v - z*u
    const edge = Math.hypot(u-x,v-z)
    if (edge <= length) continue
    length = edge
    dx = (u-x)/length
    dz = (v-z)/length
  }
  area = Math.abs(area)/2
  // A mapped wall may be split into several collinear segments.
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  for (const [x,z] of footprint) {
    const u = x*dx + z*dz, v = z*dx - x*dz
    left = Math.min(left,u); right = Math.max(right,u)
    top = Math.min(top,v); bottom = Math.max(bottom,v)
  }
  return {area,length:Math.max(right-left,bottom-top),width:Math.min(right-left,bottom-top),dx,dz}
}

export function indexPlots(world: World) {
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
