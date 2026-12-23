import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, MeshPhongMaterial } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {drainage} = await vite.ssrLoadModule('/src/simulation/drainage.ts')
const {environmentGrid} = await vite.ssrLoadModule('/src/simulation/environment.ts')
const {Simulation} = await vite.ssrLoadModule('/src/simulation/engine.ts')
const {surfaces} = await vite.ssrLoadModule('/src/surfaces.ts')

const weather = {temperature:12,rain:0}
const memory = {waterLevel:0,drought:0,flood:0}

function bowl() {
  const heights = new Float32Array(25).fill(3)
  heights.set([2,2.05,2.1],12) // deep floor, shallow floor, spillway on the east edge
  return {cols:5,rows:5,spacing:10,heights,zones:new Uint8Array(25)}
}

test('a hillside pulse fills one level pool, then only the overflow escapes',()=>{
  const source = bowl(), grid = environmentGrid(source)
  const route = drainage(source,grid)
  grid.soil.fill(0.45)
  grid.runoff[11] = 80
  route(grid,weather,memory)
  assert.ok(Math.abs(grid.ponding[12]-0.065)<1e-5)
  assert.ok(Math.abs(grid.ponding[13]-0.015)<1e-5)
  assert.equal(grid.flow[14],0)
  grid.runoff[11] = 180
  route(grid,weather,memory)
  assert.ok(Math.abs(grid.ponding[12]-0.10)<1e-5)
  assert.ok(Math.abs(grid.flow[14]-30)<0.001)
  grid.runoff.fill(0)
  route(grid,weather,memory)
  assert.equal(grid.ponding[12],0)
  assert.equal(grid.flow[14],0)
})

test('separate catchments respond independently, with upstream inflow and downstream discharge',()=>{
  const heights = new Float32Array(49).fill(10), shore = new Float32Array(49).fill(20)
  const level = new Float32Array(49), lake = new Uint8Array(49)
  for (let z=0; z<7; z++) {
    const stream = z*7+1, pond = z*7+5
    shore[stream] = shore[pond] = -2
    level[stream] = 5-z/2
    level[pond] = 4
    heights[stream] = level[stream]-0.6
    heights[pond] = 1.5
    lake[pond] = 1
  }
  const source = {cols:7,rows:7,spacing:10,heights,shore,level,lake,zones:new Uint8Array(49)}
  const grid = environmentGrid(source), route = drainage(source,grid)
  grid.runoff[1] = 2
  grid.runoff[16] = 60
  grid.soil.fill(0.45)
  route(grid,weather,memory)
  const discharge = grid.flow[43]
  assert.ok(grid.flow[1]>2 && discharge>grid.flow[1]+59)
  assert.ok(grid.waterLevel[43]>0 && grid.flood[43]>0)
  assert.equal(grid.flow[47],0)
  assert.equal(grid.waterLevel[47],0)
  grid.soil[16] = 0.1
  grid.retention[16] = 1
  route(grid,weather,memory)
  assert.ok(grid.flow[43]<discharge)
  grid.runoff.fill(0)
  grid.runoff[26] = 100
  route(grid,weather,memory)
  assert.equal(grid.flow[43],0)
  assert.ok(grid.waterLevel[5]>0 && grid.waterLevel[5]===grid.waterLevel[47])
  grid.runoff.fill(0)
  route(grid,weather,{...memory,waterLevel:-0.45,drought:1})
  assert.ok(level[43]+grid.waterLevel[43]<heights[43])
  assert.ok(level[47]+grid.waterLevel[47]>heights[47])
})

test('an inland pool opens and closes exactly where the walkable surface changes',()=>{
  const source = bowl(), {state} = new Simulation(source,195*24)
  const district = {
    ground:{...source,colors:new Uint32Array(25)}, zones:source.zones,
    shore:new Float32Array(25).fill(18),level:source.heights.map(y=>y-1),lake:new Uint8Array(25),
    surface:source.heights.slice(),clearance:new Float32Array(25),landing:new Uint8Array(25),
    fields:[],fieldIds:new Uint16Array(25),decks:[],
  }
  const water = [], apply = surfaces(new Scene(),district,new MeshPhongMaterial(),water)
  const grid = state.environment, route = drainage(source,grid)
  grid.soil.fill(0.45)
  grid.runoff.fill(0)
  grid.runoff[11] = 80
  route(grid,weather,memory)
  apply(state)
  assert.equal(district.landing[12],2)
  assert.equal(district.landing[13],1,'a shallow wet film should not trap the walker')
  const mesh = water[0]
  assert.ok(mesh.visible && mesh.geometry.drawRange.count>0)
  assert.equal(mesh.geometry.getAttribute('position').getY(12),district.surface[12])
  assert.ok(district.clearance[12]<0)
  grid.runoff.fill(0)
  route(grid,weather,memory)
  apply(state)
  assert.equal(district.landing[12],1)
  assert.ok(district.clearance[12]>0 && !mesh.visible)
})
