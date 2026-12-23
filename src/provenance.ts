import { Grid, Zone } from './land/grid'
import type { TreeSite } from './simulation/contracts'
import type { Ring, World } from './world'

// A rendered object can combine several sources. The colour identifies the
// feature under the pointer; its caption separates geometry from reconstruction.
const dem = {label:'SRTM terrain', color:0x314e51}
const mapped = {label:'OSM mapped', color:0x67cbb0}
const cadastre = {label:'GUGiK plots', color:0xecc769}
const inferred = {label:'Estimated', color:0xf18a61}
const generated = {label:'Procedural', color:0xb993ec}
export const provenanceLegend = [dem,mapped,cadastre,inferred,generated]

// One byte per terrain sample or tree. The low six bits index this shared
// dictionary; the upper bits record overlapping plots or individual tree tags.
const details:{source:typeof dem; label:string}[] = []
function detail(source:typeof dem,label:string) {
  return details.push({source,label})-1
}
const FEATURE = 63, PLOT = 128, SPECIES = 64, HEIGHT = 128
const elevation = detail(dem,'SRTM elevation · ground surface modelled')
const plot = detail({...cadastre,color:0x9b7a3e},'GUGiK cadastral plot · boundary only')
const parcelEdge = detail(cadastre,'GUGiK cadastral boundary')
const forest = detail(mapped,'OSM forest boundary · individual trees modelled')
const wetland = detail(mapped,'OSM wetland · vegetation generated')
const grass = detail(mapped,'OSM grassland · vegetation generated')
const field = detail(inferred,'OSM field boundary · crop estimated')
const taggedField = detail(mapped,'OSM field and crop tag · crop model approximated')
const lake = detail(mapped,'OSM water polygon · level and banks modelled')
const bank = detail(inferred,'Estimated water extent and shoreline')
const stream = detail(mapped,'OSM waterway axis · channel modelled')
const road = detail(mapped,'OSM road axis · surface geometry modelled')
const verge = detail(inferred,'Estimated road corridor around an OSM axis')
const rail = detail(mapped,'OSM rail alignment · track geometry modelled')
const track = detail(inferred,'Estimated railway corridor')
const platform = detail(mapped,'OSM platform · geometry modelled')
const building = detail(mapped,'OSM footprint and height tag · 3D geometry inferred')
const levels = detail(inferred,'OSM footprint and storey count · height and geometry estimated')
const footprint = detail(inferred,'OSM footprint · height and geometry estimated')
// Keep the height source independent of the estimated use, in the same six bits.
const estimatedUses = new Map<string,number[]>()
for (const kind of ['house','garage','barn','workshop','outbuilding']) {
  estimatedUses.set(kind,[footprint,levels,building].map(code =>
    detail(inferred,`${details[code].label} · inferred use: ${kind}`)))
}
const addition = detail(generated,'Procedural structure outside mapped footprints')
const generatedPath = detail(generated,'Procedural path, deck or clearing')
const discovery = detail(generated,'Procedural discovery')
const point = detail(mapped,'OSM point · 3D geometry inferred')
const line = detail(mapped,'OSM line · 3D geometry inferred')
const area = detail(mapped,'OSM land use · details generated')
const trunk = detail(mapped,'OSM tree position')
const rowTree = detail(inferred,'OSM tree row · position inferred')
const orchardTree = detail(inferred,'OSM orchard · position inferred')
const planted = detail(generated,'Procedural tree · position, species and height generated')
export const discoveryColor = `#${generated.color.toString(16)}`

export interface Provenance {
  cells:Uint8Array
  trees:Uint8Array
  discoveries:Map<number,string>
}

type Site = {x:number; z:number; name:string}

export function buildProvenance(world:World,zones:Uint8Array,trees:TreeSite[],sites:Site[]):Provenance {
  const {cols,rows,resolution} = world.terrain
  const grid = new Grid(cols,rows,resolution)
  const cells = new Uint8Array(grid.length)
  const discoveries = new Map<number,string>()
  for (let i=0;i<cells.length;i++) {
    const zone = zones[i]
    if (zone & Zone.Building) cells[i] = addition
    else if (zone & Zone.Road) cells[i] = generatedPath
    else if (zone & Zone.Rail) cells[i] = track
    else if (zone & (Zone.Water|Zone.Shore)) cells[i] = bank
    else if (zone & Zone.Marsh) cells[i] = wetland
    else if (zone & Zone.Farm) cells[i] = field
    else if (zone & Zone.Forest) cells[i] = forest
    else cells[i] = elevation
  }
  for (const ring of world.grass) grid.fill(ring,i=>{ if (cells[i]===elevation) cells[i]=grass })
  for (const rings of [world.pitches,world.orchards,world.vineyards,world.allotments]) {
    for (const ring of rings ?? []) grid.fill(ring,i=>{ if (!(zones[i] & (Zone.Building|Zone.Road|Zone.Water|Zone.Rail))) cells[i]=area })
  }
  world.farmland.forEach((ring,index)=>{
    if (world.farmlandCrops?.[index] || world.crops?.[index]) {
      grid.fill(ring,i=>{ if (cells[i]===field) cells[i]=taggedField })
    }
  })
  for (const ring of world.water) grid.fill(ring,i=>{ if (cells[i]===bank) cells[i]=lake })
  // Match a line to the nearest half-sample in metres, not its entire
  // rendered width. Road reservations also include generated paths and decks.
  const radius = resolution/2
  for (const {path} of world.waterways) grid.stroke(path,radius,i=>{ cells[i]=stream })
  for (const {path} of world.barriers) grid.stroke(path,radius,i=>{ cells[i]=line })
  for (const lines of [world.treeRows,world.powerLines]) {
    for (const feature of lines ?? []) grid.stroke(Array.isArray(feature)?feature:feature.path,radius,i=>{ cells[i]=line })
  }
  for (const {path,width} of world.roads) {
    // Same one-metre shoulder as terrain.mapZones, excluding generated paths.
    grid.stroke(path,width/2+1,(i,distance)=>{
      if (distance<=radius) cells[i]=road
      else if (cells[i]===generatedPath) cells[i]=verge
    })
  }
  for (const {path} of world.rails) grid.stroke(path,radius,i=>{ cells[i]=rail })
  for (const {path,area} of world.platforms) {
    if (area) grid.fill(path,i=>{ cells[i]=platform })
    else grid.stroke(path,radius,i=>{ cells[i]=platform })
  }
  for (const {footprint:ring,height,levels:count,inferredUse,kind} of world.buildings) {
    const uses = inferredUse && estimatedUses.get(kind)
    let code = uses?.[0] ?? footprint
    if (height && height>0) code = uses?.[2] ?? building
    else if (count && count>0) code = uses?.[1] ?? levels
    grid.fill(ring,i=>{ cells[i]=code })
  }
  function cell(x:number,z:number) {
    const col = Math.round((x+grid.halfWidth)/resolution)
    const row = Math.round((z+grid.halfDepth)/resolution)
    if (col<0 || col>=cols || row<0 || row>=rows) return -1
    return row*cols+col
  }
  function markPoint(x:number,z:number) {
    const i = cell(x,z)
    if (i>=0) cells[i] = point
  }
  for (const [x,z] of world.lamps) markPoint(x,z)
  for (const {x,z} of world.stations) markPoint(x,z)
  for (const {x,z} of world.landmarks ?? []) markPoint(x,z)
  for (const {x,z,name} of sites) {
    const i = cell(x,z)
    if (i<0) continue
    cells[i] = discovery
    discoveries.set(i,name)
  }
  for (const {footprint} of world.plots ?? []) {
    grid.fill(footprint,i=>{
      if (cells[i]===elevation) cells[i] = plot
      else if (cells[i]!==plot && cells[i]!==parcelEdge) cells[i] |= PLOT
    })
    // Keep parcel edges legible across open land without obscuring buildings,
    // paths or other objects that happen to sit on a boundary.
    grid.stroke(footprint,radius,i=>{
      const feature = cells[i] & FEATURE
      if (feature===plot || (cells[i] & PLOT && (feature===forest || feature===grass || feature===area))) {
        cells[i] = parcelEdge
      }
    },true)
  }
  return {cells,trees:treeCodes(world,trees),discoveries}
}

function treeCodes(world:World,trees:TreeSite[]) {
  // Earlier render3d scenes provide tree points only. Match positions exactly:
  // rejected map points and generated bank trees break any ordering assumption.
  const byX = new Map<number,number[]>()
  for (const [x,z] of world.trees) {
    const row = byX.get(x)
    if (row) row.push(z)
    else byX.set(x,[z])
  }
  const codes = new Uint8Array(trees.length)
  for (let i=0;i<trees.length;i++) {
    const tree = trees[i]
    let code = planted
    if (tree.source==='treeRow') code = rowTree
    else if (tree.source==='orchard') code = orchardTree
    else if (tree.source==='tree' || byX.get(tree.x)?.includes(tree.z)) code = trunk
    if (tree.taggedSpecies) code |= SPECIES
    if (tree.taggedHeight) code |= HEIGHT
    codes[i] = code
  }
  return codes
}

export function provenanceColor(code:number) {
  return details[code & FEATURE].source.color
}

export function provenanceLabel(provenance:Provenance,i:number,tree=-1) {
  const code = provenance.cells[i]
  const feature = code & FEATURE
  let label = details[feature].label
  if (feature===discovery) label += ` · ${provenance.discoveries.get(i)}`
  if (tree>=0) {
    const origin = provenance.trees[tree]
    label = details[origin & FEATURE].label
    if (origin!==planted) {
      label += origin & SPECIES ? ' · species tagged' : ' · species inferred'
      label += origin & HEIGHT ? ' · height tagged' : ' · height estimated'
    }
    if (feature===forest) label += ' · OSM forest'
  }
  if (code & PLOT || (tree>=0 && (feature===plot || feature===parcelEdge))) label += ' · GUGiK plot'
  return label
}
