import type { Vector3 } from 'three'
import { Batch, type Ground, type Tile, type Vec } from './batch'
import type { Style } from './options'
import { Grid } from './land/grid'
import type { FieldSite, Location, TreeSite } from './simulation/contracts'
import { siteLocation } from './simulation/models'
import { environmentSize } from './simulation/environment'
import { horizons, type Horizons, type Obstacle } from './simulation/shade'
import { fieldsFor } from './simulation/plants'
import { buildBuildings } from './buildings'
import { inferBuildingUse } from './buildingUse'
import { buildStreets } from './streets'
import { buildDiscoveries } from './discoveries'
import type { Entrance } from './entrance'
import { buildNature } from './nature'
import { buildSurvey } from './survey'
import { buildProvenance, type Provenance } from './provenance'
import { buildSettlement, center, nearestRoad } from './settlement'
import { buildTerrain, type Deck, type Land, Zone } from './terrain'
import { buildBanks } from './banks'
import { buildYards } from './yards'
import { trails } from './trails'
import { outsideSurvey, type Point, type World } from './world'

// Viewpoints are derived from the scene. The demo has no list of town-specific coordinates.
interface View {
  name: string
  moving?: boolean
  motor?: {position:Vector3; speed:number}
  target: Point
  feet: Point
  yaw: number
  distance: number
}

function viewpoints(world: World, land: Land) {
  const views: View[] = []
  const limit = world.sizeMeters/2
  const blocked = Zone.Building | Zone.Water | Zone.Rail
  const dry = (x: number,z: number) => Math.abs(x) < limit-2 && Math.abs(z) < limit-2 && !(land.zone(x,z) & blocked)
  const landmark = world.buildings.filter(h => h.kind === 'church').map(h => center(h.footprint))
    .filter(([x,z]) => Math.max(Math.abs(x),Math.abs(z)) < limit*0.8)
    .sort(([x,z],[a,b]) => x*x + z*z - a*a - b*b)[0]
  const [x,z] = landmark ?? [0,0]
  const streets = world.roads.filter(road => road.name && road.surface === 'asphalt')
  const street = nearestRoad(streets.length ? streets : world.roads,x,z)
  const [sx,sz] = street.at
  const target: Point = landmark ? [(x+sx)/2,(z+sz)/2] : [sx,sz]
  const yaw = landmark ? Math.atan2(sx-x,sz-z) - Math.PI/4 : Math.PI/4
  views.push({ name:'Village', target, feet:street.at, yaw, distance:69 })

  // Search for an open bank facing a long stretch of water, and a trail under trees.
  let lake: View | undefined, river: View | undefined, trail: View | undefined
  let bestBank = 0, bestRiver = 0, bestTrail = 0
  const step = 6 // m, coarse scouting only; refine the final point below
  for (let x = -limit+step; x < limit; x += step) {
    for (let z = -limit+step; z < limit; z += step) {
      const zone = land.zone(x,z)
      if (!(zone & (Zone.Road | Zone.Shore)) || !dry(x,z)) continue
      const centrality = 1 - Math.hypot(x,z)/(2*limit)
      if (zone & Zone.Road) {
        let count = 0
        for (const radius of [10,25,42]) for (let i=0; i<8; i++) {
          const flags = land.zone(x+Math.cos(i*Math.PI/4)*radius,z+Math.sin(i*Math.PI/4)*radius)
          if (flags & Zone.Forest) count++
          if (flags & (Zone.Rail | Zone.Building)) count -= 2
        }
        if (count > 4 && count+centrality > bestTrail) {
          const {at:[px,pz], angle} = nearestRoad(world.roads,x,z)
          if (!dry(px,pz)) continue
          bestTrail = count+centrality
          trail = { name:'Forest', target:[px,pz], feet:[px,pz], yaw:angle, distance:64 }
        }
      }
      if (!(zone & Zone.Shore)) continue
      for (let i=0; i<8; i++) {
        const angle = i*Math.PI/4, dx = Math.sin(angle), dz = Math.cos(angle)
        let span = 0
        while (span < 140 && land.zone(x-dx*(span+step),z-dz*(span+step)) & Zone.Water) span += step
        if (!span) continue
        // A river can be very long but narrow. Probe across the channel as well;
        // rank roomy bays with a marsh edge separately from winding village streams.
        let breadth = 0
        for (const side of [-1,1]) {
          for (let d=step; d<=48; d+=step) {
            if (!(land.zone(x-dx*24+dz*d*side,z-dz*24-dx*d*side) & Zone.Water)) break
            breadth += step
          }
        }
        const score = breadth + span/3 + centrality + (zone & Zone.Marsh ? 20 : 0)
        if (breadth >= 24 && score > bestBank) {
          bestBank = score
          // Orbit from over the water; on foot, look back out across it.
          lake = { name:'Lake', target:[x-dx*19,z-dz*19], feet:[x,z], yaw:angle+Math.PI, distance:106 }
        } else if (breadth < 24 && span+centrality > bestRiver) {
          bestRiver = span+centrality
          river = { name:'River', target:[x-dx*13,z-dz*13], feet:[x,z], yaw:angle+Math.PI, distance:84 }
        }
      }
    }
  }
  if (lake) {
    // At a lake with a pier, walking starts at its landing looking out over the planks.
    let nearest = 110 // m: reject structures belonging to a more distant water body
    for (const {start,end,halfWidth} of land.decks) {
      if (halfWidth<0.7) continue
      const d = Math.hypot(lake.target[0]-start[0],lake.target[1]-start[1])
      if (d>=nearest) continue
      const yaw = Math.atan2(end[0]-start[0],end[1]-start[1])
      lake = {name:'Lake', target:end, feet:start, yaw:yaw+0.38, distance:74}
      nearest = d
    }
    views.push(lake)
  }
  if (river && (!lake || Math.hypot(lake.feet[0]-river.feet[0],lake.feet[1]-river.feet[1]) > 85)) views.push(river)
  if (trail) views.push(trail)
  const station = world.stations[0]
  if (station) {
    const {x,z} = station
    views.push({name:'Station',target:[x,z],feet:nearestRoad(world.roads,x,z).at,yaw:Math.PI*0.68,distance:92})
  }
  for (const v of views) {
    const [x,z] = v.feet
    if (dry(x,z)) continue
    search: for (let r=1; r<limit; r++) {
      for (let i=0; i<16; i++) {
        const a = i*Math.PI/8, px=x+r*Math.sin(a), pz=z+r*Math.cos(a)
        if (dry(px,pz)) { v.feet = [px,pz]; break search }
      }
    }
  }
  return views
}

export function generate(world: World, style: Style) {
  const half = world.sizeMeters/2
  if (world.plots?.some(p=>outsideSurvey(p.footprint,half))) {
    world={...world,plots:world.plots.filter(p=>!outsideSurvey(p.footprint,half))}
  }
  world = inferBuildingUse(world)
  const b = new Batch(style)
  const land = buildTerrain(world,b)
  b.level = 0
  const {entrances,wallsXZ} = buildBuildings(world,land,b)
  const {lights,walls,poles} = buildSettlement(world,land,b)
  buildStreets(world,land,b,entrances,{poles,walls})
  buildYards(world,land,b)
  buildBanks(world,land,b)
  const {homes,sites,walls:ruins} = buildDiscoveries(world,land,b)
  for (const wall of wallsXZ) walls.push(wall)
  for (const wall of ruins) walls.push(wall)
  if (homes.length) {
    const remote=buildBuildings(world,land,b,homes)
    entrances.push(...remote.entrances)
    walls.push(...remote.wallsXZ)
  }
  buildSurvey(world,land,b)
  buildNature(world,land,b)
  trails(world,land,b)
  const {cols, rows, resolution} = world.terrain
  // Landing cells for switching from aerial to street view. A bridge counts as dry land.
  const landing = new Uint8Array(cols * rows)
  const zones = new Uint8Array(landing.length)
  const fieldIds = new Uint16Array(landing.length)
  const fields = fieldsFor(world)
  const grid = new Grid(cols,rows,resolution)
  fields.forEach(({ring},index) => grid.fill(ring,i=>{ fieldIds[i]=index+1 }))
  for (let j=0; j<rows; j++) for (let i=0; i<cols; i++) {
    const zone = land.zone((i-(cols-1)/2)*resolution,(j-(rows-1)/2)*resolution)
    const k = j*cols+i
    zones[k] = zone
    if (zone & (Zone.Water | Zone.Building | Zone.Road | Zone.Rail)) fieldIds[k] = 0
    if (zone & Zone.Water && !(zone & Zone.Road)) landing[k] = 2
    else if (!(zone & Zone.Building)) landing[j*cols+i] = 1
  }
  const obstacles:Obstacle[]=[]
  for (const {footprint:ring,height,levels} of world.buildings) {
    if (ring.length<3) continue
    let x=0,z=0
    for (const point of ring) { x+=point[0]; z+=point[1] }
    // Approximate unmeasured roof height at 3 m per storey, including attic.
    obstacles.push({x:x/ring.length,z:z/ring.length,ring,height:height ?? ((levels ?? 1)+1)*3})
  }
  const survey={cols,rows,spacing:resolution,heights:b.surface.heights,zones}
  const shade=horizons(survey,environmentSize(survey),obstacles,b.trees)
  return { ...b.finish(), walls, entrances, sites, landing, decks:[...land.decks,...land.bridges], backdrop:world.backdrop, name:world.name, size:world.sizeMeters,
    obstacles,horizons:shade,
    waterways:world.waterways,
    provenance:buildProvenance(world,zones,b.trees,sites),
    fields, fieldIds, zones, trees:b.trees, shore:land.shore, level:land.level, lake:land.lake, clearance:new Float32Array(landing.length),
    lights:b.derelict ? [] : lights, chimneys:b.derelict ? [] : b.chimneys,
    soundSites:b.soundSites, climate:world.climate, barriers:world.barriers,
    location:siteLocation(world.lat,world.lon,world.utcOffset), derelict:b.derelict,
    surface:land.heights, routes:land.routes, views:viewpoints(world,land) }
}
export interface District {
  generationMs?: number // worker generation only; excludes fetch, decoding and first render
  subsurface: Batch['subsurface']
  provenance: Provenance
  obstacles: Obstacle[]
  horizons: Horizons
  barriers: World['barriers']
  climate?: World['climate']
  location: Location
  derelict: boolean
  entrances: Entrance[]
  sites: {name:string; x:number; z:number}[]
  fields: FieldSite[]
  fieldIds: Uint16Array
  trees: TreeSite[]
  zones: Uint8Array
  waterways: World['waterways']
  shore: Float32Array
  level: Float32Array
  lake: Uint8Array
  clearance: Float32Array
  backdrop?: World['backdrop']
  name: string
  size: number
  views: View[]
  surface: Float32Array
  landing: Uint8Array
  decks: Deck[]
  routes: Land['routes']
  ground: Ground
  tiles: Tile[]
  soundSites: Batch['soundSites']
  lights: Vec[]
  chimneys: Vec[]
  walls: Point[][]
  trunks: Float32Array
}
