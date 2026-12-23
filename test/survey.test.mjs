import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { Batch } = await vite.ssrLoadModule('/src/batch.ts')
const { buildTerrain } = await vite.ssrLoadModule('/src/terrain.ts')
const { buildSurvey } = await vite.ssrLoadModule('/src/survey.ts')
const { buildNature } = await vite.ssrLoadModule('/src/nature.ts')
const { fieldsFor } = await vite.ssrLoadModule('/src/simulation/plants.ts')
const { inside } = await vite.ssrLoadModule('/src/world.ts')

const square = (x, z, width, depth = width) => [[x,z],[x+width,z],[x+width,z+depth],[x,z+depth]]
function district(layers, nature = false) {
  const world = {
    sizeMeters: 100, terrain: { cols:51, rows:51, resolution:2, heights:Array(51*51).fill(0) },
    forests:[], forestLeaf:[], trees:[], water:[], wetlands:[], waterways:[], roads:[], rails:[], platforms:[],
    buildings:[], stations:[], grass:[], farmland:[], ...layers,
  }
  const batch = new Batch('European')
  const land = buildTerrain(world, batch)
  buildSurvey(world, land, batch)
  if (nature) buildNature(world, land, batch)
  return { ...batch.finish(), trees:batch.trees }
}

function instances(district, shape) {
  const parts = []
  for (const tile of district.tiles) {
    const poses = tile.parts[shape]
    if (!poses) continue
    for (let i=0; i<poses.length; i+=13) parts.push(poses.subarray(i,i+13))
  }
  return parts
}

function obstacles({trunks}) {
  const positions = []
  for (let i=0; i<trunks.length; i+=3) positions.push([trunks[i],trunks[i+1]])
  return positions
}

test('Miały shrine, masts and the in-bounds goal of its rotated soccer pitch are solid', () => {
  const { landmarks, pitches, pitchSports, terrain, sizeMeters } = JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
  const result = district({ landmarks, pitches, pitchSports, terrain, sizeMeters })
  const posts = obstacles(result)
  const boxes = instances(result,'box')
  for (const {x,z,kind} of landmarks) {
    assert.ok(posts.some(([u,v]) => Math.hypot(u-x,v-z)<0.001),kind)
    const highest = Math.max(...boxes.filter(p => Math.hypot(p[9]-x,p[11]-z)<1).map(p=>Math.abs(p[4])))
    if (kind==='mast') assert.ok(highest>15)
    else assert.ok(highest>1 && highest<3)
  }
  const goals = posts.filter(([x,z]) => inside(x,z,pitches[0]))
  assert.equal(goals.length,2,'only one end of the field lies within this cell')
  assert.ok(Math.abs(Math.hypot(goals[0][0]-goals[1][0],goals[0][1]-goals[1][1])-7.32)<0.001)
  for (const p of boxes) assert.ok(Math.max(Math.abs(p[9]),Math.abs(p[11]))<=sizeMeters/2)
})

test('point measurements override rows, remain aligned after rejection and keep their species in a wet stand', () => {
  const {trees} = district({
    trees:[[60,0],[0,0],[16,8],[-12,10]],
    treeAttrs:[null,{species:'Betula pendula',height:'12.5 m'},{genus:'Pinus',height:16},{leafType:'needleleaf'}],
    wetlands:[square(-25,-15,50)],
    treeRows:[{path:[[-21,0],[0,0],[21,0]],species:'Quercus robur',height:9}],
    buildings:[{footprint:square(12,-2,4)}],
  },true)
  const points = trees.filter(t=>t.source==='tree')
  assert.deepEqual(points.slice(0,2).map(t=>[t.species,t.height,t.taggedHeight,t.taggedSpecies]),
    [['birch',12.5,true,true],['pine',16,true,true]])
  assert.ok(['pine','spruce'].includes(points[2].species))
  assert.equal(points[2].taggedSpecies, undefined)
  assert.equal(trees.filter(t=>Math.hypot(t.x,t.z)<2).length,1)
  const row = trees.filter(t=>t.source==='treeRow')
  assert.deepEqual(row.map(t=>t.x),[-21,-14,-7,7,21])
  assert.ok(row.every(t=>t.z===0 && t.species==='oak' && t.height===9 && t.taggedHeight && t.taggedSpecies))
})

test('fruit rows respect concave parcels and existing trees; vines, vegetable beds and a court keep their clearings', () => {
  const orchard = [[-46,-46],[-10,-46],[-10,-26],[-25,-26],[-25,-10],[-46,-10]]
  const vineyard = square(8,-44,34), allotment = square(-40,10,30), court = square(5,8,36)
  const building = square(19,-34,10)
  const scene = district({
    forests:[square(-50,-50,100)], forestLeaf:['needleleaf'],
    orchards:[orchard], orchardProduce:['apples'], trees:[[-28,-28]],
    vineyards:[vineyard], vineyardProduce:['white_grapes'], allotments:[allotment],
    pitches:[court], pitchSports:['tennis'], buildings:[{footprint:building}],
  },true)
  const fruit = scene.trees.filter(t=>t.source==='orchard')
  assert.ok(fruit.length>10)
  assert.ok(fruit.every(t=>t.species==='fruit' && inside(t.x,t.z,orchard)))
  assert.equal(scene.trees.filter(t=>Math.hypot(t.x+28,t.z+28)<2).length,1)
  for (const ring of [vineyard,allotment,court]) assert.ok(!scene.trees.some(t=>inside(t.x,t.z,ring)))
  const plants = instances(scene,'garden')
  assert.ok(plants.some(p=>inside(p[9],p[11],vineyard) && p[10]>1))
  assert.ok(plants.some(p=>inside(p[9],p[11],allotment) && p[10]<1))
  assert.ok(!plants.some(p=>inside(p[9],p[11],building)))
  assert.ok(!obstacles(scene).some(([x,z])=>inside(x,z,court)),'non-soccer pitches have no goal posts')
})

test('a line with remote endpoints crosses the cell, with suspended conductors and no poles in a building', () => {
  const building = square(-6,-6,12)
  const scene = district({ powerLines:[{path:[[-4000,0],[4000,0]],voltage:15000}], buildings:[{footprint:building}] })
  const poles = obstacles(scene)
  assert.ok(poles.some(([x])=>x<-40) && poles.some(([x])=>x>40))
  assert.ok(!poles.some(([x,z])=>inside(x,z,building)))
  const wires = instances(scene,'wire')
  assert.ok(wires.some(p=>p[9]<0) && wires.some(p=>p[9]>0))
  assert.ok(wires.every(p=>Math.abs(p[9])<=50 && p[10]>6))
  assert.deepEqual([...new Set(wires.map(p=>Math.sign(p[11])))].sort(),[-1,0,1])
})

test('farmlandCrops supplies the crop without moving the planting date, including gaps in the export', () => {
  const farmland = [square(-40,0,8),square(0,0,8),square(20,0,8)]
  const baseline = fieldsFor({farmland})
  const fields = fieldsFor({farmland,farmlandCrops:['corn',null,'potatoes']})
  assert.deepEqual(fields.map(f=>f.crop),['maize',baseline[1].crop,'potato'])
  assert.deepEqual(fields.map(f=>f.offsetDays),baseline.map(f=>f.offsetDays))
})
