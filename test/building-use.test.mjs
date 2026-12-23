import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { inferBuildingUse } = await vite.ssrLoadModule('/src/buildingUse.ts')
const { buildProvenance, provenanceLabel } = await vite.ssrLoadModule('/src/provenance.ts')
const { Batch } = await vite.ssrLoadModule('/src/batch.ts')
const { buildTerrain } = await vite.ssrLoadModule('/src/terrain.ts')
const { buildYards } = await vite.ssrLoadModule('/src/yards.ts')
const { design } = await vite.ssrLoadModule('/src/architecture/design.ts')
const { random } = await vite.ssrLoadModule('/src/world.ts')

function box(x,z,w,d) {
  return [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]]
}
function building(x,z,w,d,tags={}) {
  return {kind:'house',name:null,footprint:box(x,z,w,d),...tags}
}
const street = {highway:'residential',width:6,path:[[-100000,0],[100000,0]]}
const lot = {id:'A',footprint:box(0,24,64,46)}
const village = {
  name:'Village',sizeMeters:120, terrain:{cols:61,rows:61,resolution:2,heights:Array(61**2).fill(0)},
  forests:[],forestLeaf:[],trees:[],water:[],wetlands:[],waterways:[],rails:[],platforms:[],
  stations:[],lamps:[],grass:[],farmland:[],barriers:[],plots:[lot],roads:[street],
  buildings:[building(0,12,10,10),building(15,9,4,6),building(0,34,21,8),building(-18,26,3,4)],
}

const kinds = world => world.buildings.map(b => b.kind)

test('street frontage beats a larger rear barn, independent of order and without changing survey bytes', () => {
  const original = structuredClone(village)
  const world = inferBuildingUse(village)
  assert.deepEqual(kinds(world),['house','garage','barn','outbuilding'])
  const reversed = inferBuildingUse({...village,buildings:[...village.buildings].reverse()})
  assert.deepEqual(reversed.buildings.reverse(),world.buildings)
  assert.deepEqual(village,original)
  assert.deepEqual(inferBuildingUse(world),world)
  const layer = buildProvenance(world,new Uint8Array(61**2),[],[])
  assert.match(provenanceLabel(layer,47*61+30),/inferred use: barn · GUGiK plot/)
  const [house,garage,barn,shed] = world.buildings.map(b => design(b,80,7,random(17),new Batch('European'),0.5))
  assert.ok(house.house && garage.shed && barn.shed && shed.shed)
  assert.ok(barn.height > shed.height && barn.pitch > shed.pitch && shed.pitch > garage.pitch)
})

test('a mapped or addressed tiny home remains a dwelling; tags, names, heights and levels survive', () => {
  const buildings = [{kind:'detached'},{name:'Lodge'},{housenumber:'12'}, {tags:{building:'house'}},
    {levels:2},{height:6},{amenity:'school'},{kind:'chapel'},{shop:'bakery'},{tags:{building:'garage'}}]
    .map((tags,i)=>building(4*i-20,8,3,6,tags))
  const world = inferBuildingUse({...village,buildings})
  assert.deepEqual(kinds(world),['detached','house','house','house','house','house','house','chapel','shop','garage'])
  assert.ok(world.buildings.every(b=>!b.inferredUse))
  for (const home of world.buildings.slice(0,6)) {
    assert.ok(design(home,18,3,random(4),new Batch('European'),0.5).house)
  }
})

test('vehicle access distinguishes workshops and garages from barns and sheds, even across a long diagonal', () => {
  const road = {path:[[-100000,-100000],[100000,100000]],width:4}
  const buildings = [building(0,12,20,7),building(24,16,6,4)]
  const along = highway => inferBuildingUse({...village,buildings,roads:[{...road,highway}]})
  const service = along('service')
  assert.deepEqual(kinds(service),['workshop','garage'])
  assert.ok(design(service.buildings[0],140,7,random(7),new Batch('European'),0.5).workshop)
  assert.deepEqual(kinds(along('track')),['barn','outbuilding'])
  assert.deepEqual(kinds(along('footway')),['house','outbuilding'])
})

test('an adjacent home influences a rear annex, but not a dwelling on a distinct parcel', () => {
  const buildings = [building(0,12,10,10),building(0,32,8,8)]
  const separate = [{id:'A',footprint:box(0,12,20,20)},{id:'B',footprint:box(0,32,20,20)}]
  assert.deepEqual(kinds(inferBuildingUse({...village,buildings,plots:separate})),['house','house'])
  assert.deepEqual(kinds(inferBuildingUse({...village,buildings})),['house','outbuilding'])
  assert.deepEqual(kinds(inferBuildingUse({...village,buildings,plots:[]})),['house','outbuilding'])
})

test('a workshop does not acquire a domestic garden; the same footprint tagged residential does', () => {
  function yard(kind) {
    const world = inferBuildingUse({...village,buildings:[building(0,24,18,7,{kind})],roads:[{...street,highway:'service',path:[[-60,12],[60,12]]}]})
    const land = buildTerrain(world,new Batch('European'))
    const b = new Batch('European')
    buildYards(world,land,b)
    return b.finish().tiles.some(tile=>tile.parts.box?.length)
  }
  assert.equal(yard('house'),false)
  assert.equal(yard('residential'),true)
})
