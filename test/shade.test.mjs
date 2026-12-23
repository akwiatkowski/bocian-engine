import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { horizons,insolation }=await vite.ssrLoadModule('/src/simulation/shade.ts')
const { environmentGrid }=await vite.ssrLoadModule('/src/simulation/environment.ts')
const { siteLocation }=await vite.ssrLoadModule('/src/simulation/models.ts')
const source={cols:41,rows:41,spacing:2,heights:new Float32Array(1681),zones:new Uint8Array(1681)}
const noon=15*24+12

function sample(buildings,trees,density) {
  const grid=environmentGrid(source)
  grid.snow.fill(0.1);grid.soil.fill(0.15)
  const mask=horizons(source,grid,buildings,trees)
  insolation(grid,siteLocation(),mask)(noon,density)
  return grid
}

test('north of a long roof the same snow and loam remain colder and wetter',()=>{
  const grid=sample([{ring:[[-35,-4],[35,-4],[35,4],[-35,4]],height:12}],[],0)
  const north=31,south=49
  assert.ok(grid.sunHours[north]<grid.sunHours[south])
  assert.ok(grid.temperature[north]<grid.temperature[south])
  assert.ok(grid.snow[north]>grid.snow[south] && grid.soil[north]>grid.soil[south])
})
test('bare deciduous trees admit sunlight, but conifers continue to block it',()=>{
  const tree={x:0,z:0,height:18,radius:5,species:'birch'}
  const bare=sample([],[tree],0),leafy=sample([],[tree],1)
  const pine=sample([],[{...tree,species:'pine'}],0)
  assert.ok(bare.sunHours[31]>leafy.sunHours[31] && leafy.sunHours[31]>pine.sunHours[31])
})
