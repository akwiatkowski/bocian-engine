import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Zone } = await vite.ssrLoadModule('/src/land/grid.ts')
const { buildProvenance, provenanceLabel, provenanceColor } = await vite.ssrLoadModule('/src/provenance.ts')

// Rectangular, two-metre terrain grid. Coordinates are metres east/south.
const world = {
  terrain:{cols:13,rows:9,resolution:2}, buildings:[], plots:[], trees:[], grass:[], farmland:[],
  water:[], waterways:[], roads:[], rails:[], platforms:[], stations:[], barriers:[], lamps:[],
}
const cell = (x,z)=>(4+z/2)*13+6+x/2
const box = (x,z,w=1)=>[[x-w,z-w],[x+w,z-w],[x+w,z+w],[x-w,z+w]]

test('a cadastral plot does not turn estimated building dimensions into survey data',()=>{
  const zones = new Uint8Array(13*9)
  const buildings = [
    {footprint:box(-6,0),height:6,levels:2},
    {footprint:box(0,0),height:null,levels:2},
    {footprint:box(6,0),height:null,levels:null},
  ]
  for (const x of [-6,0,6]) zones[cell(x,0)] = Zone.Building
  const plots = [{footprint:box(0,0,8),id:'A'}]
  const layer = buildProvenance({...world,buildings,plots},zones,[],[])
  const label = x=>provenanceLabel(layer,cell(x,0))
  const color = x=>provenanceColor(layer.cells[cell(x,0)])
  assert.match(label(-6),/OSM footprint and height tag.*geometry inferred.*GUGiK/)
  assert.match(label(0),/storey count.*height.*estimated.*GUGiK/)
  assert.match(label(6),/OSM footprint.*height.*estimated.*GUGiK/)
  assert.match(label(4),/GUGiK cadastral plot/)
  assert.match(label(-8),/GUGiK cadastral boundary/)
  assert.notEqual(color(-8),color(4))
  assert.match(label(10),/SRTM elevation/)
  assert.equal(color(0),color(6))
  assert.equal(new Set([-6,0,4,10].map(color)).size,4)
})

test('shared road and building masks do not pass off paths or hidden discoveries as OSM',()=>{
  const zones = new Uint8Array(13*9)
  for (const z of [-8,-2,0,2]) zones[cell(0,z)] = Zone.Road
  zones[cell(-8,6)] = Zone.Building
  zones[cell(-6,6)] = Zone.Building | Zone.Road
  const roads = [{path:[[-12,0],[12,0]],width:4}]
  const sites = [{name:'Forest chapel',x:-6.2,z:5.8}]
  const layer = structuredClone(buildProvenance({...world,roads},zones,[],sites))
  assert.match(provenanceLabel(layer,cell(0,0)),/OSM road axis/)
  assert.match(provenanceLabel(layer,cell(0,-2)),/Estimated road corridor/)
  assert.match(provenanceLabel(layer,cell(0,-8)),/Procedural path/)
  assert.match(provenanceLabel(layer,cell(-8,6)),/Procedural structure/)
  assert.match(provenanceLabel(layer,cell(-6,6)),/Procedural discovery.*Forest chapel/)
  const colors = [0,-2,-8].map(z=>provenanceColor(layer.cells[cell(0,z)]))
  assert.equal(new Set(colors).size,3)
})

test('tree picks use exact point origins, not array order, rounded cells or forest cover',()=>{
  const zones = new Uint8Array(13*9).fill(Zone.Forest)
  const trees = [
    {x:0.1,z:0}, {x:0,z:0}, {x:2,z:2,source:'treeRow',taggedSpecies:true},
    {x:4,z:2,source:'orchard'}, {x:8,z:2,source:'tree',taggedHeight:true},
  ]
  const layer = buildProvenance({...world,trees:[[-12,-8],[0,0],[2,2]]},zones,trees,[])
  const pick = i=>provenanceLabel(layer,cell(Math.round(trees[i].x),trees[i].z),i)
  assert.match(pick(0),/Procedural tree.*OSM forest/)
  assert.match(pick(1),/OSM tree position.*species inferred.*height estimated/)
  assert.match(pick(2),/tree row.*position inferred.*species tagged.*height estimated/)
  assert.match(pick(3),/orchard.*position inferred/)
  assert.match(pick(4),/OSM tree position.*species inferred.*height tagged/)
  assert.equal(new Set(Array.from(layer.trees,provenanceColor)).size,3)
})

test('mapped land use and water polygons do not imply a surveyed crop or shoreline',()=>{
  const zones = new Uint8Array(13*9)
  zones[cell(-8,-4)] = zones[cell(-4,-4)] = Zone.Farm
  zones[cell(4,4)] = Zone.Water
  zones[cell(6,4)] = Zone.Shore
  const farmland = [box(-8,-4),box(-4,-4)]
  const water = [box(4,4)]
  const layer = buildProvenance({...world,farmland,farmlandCrops:[null,'rye'],water},zones,[],[])
  assert.match(provenanceLabel(layer,cell(-8,-4)),/OSM field boundary.*crop estimated/)
  assert.match(provenanceLabel(layer,cell(-4,-4)),/OSM field and crop tag/)
  assert.match(provenanceLabel(layer,cell(4,4)),/OSM water polygon.*banks modelled/)
  assert.match(provenanceLabel(layer,cell(6,4)),/Estimated.*shoreline/)
})
