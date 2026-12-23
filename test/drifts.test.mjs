import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { snowDrift }=await vite.ssrLoadModule('/src/simulation/drifts.ts')
const { environmentGrid }=await vite.ssrLoadModule('/src/simulation/environment.ts')
const { Zone }=await vite.ssrLoadModule('/src/land/grid.ts')

function snow(flag,wind,temp=-8) {
  const source={cols:9,rows:3,spacing:10,heights:new Float32Array(27),zones:new Uint8Array(27)}
  source.zones[13]=flag
  if(!flag) source.barriers=[{kind:'hedge',path:[[0,-10],[0,10]]}]
  const grid=environmentGrid(source)
  grid.snow.fill(1); grid.temperature.fill(temp); grid.wind.fill(Math.abs(wind)); grid.windX.fill(wind)
  snowDrift(source,grid)()
  return grid.snow
}

test('wind shadows reverse with the wind, without manufacturing snow at map edges',()=>{
  for(const barrier of [Zone.Building,Zone.Forest,Zone.Rail,0]) {
    const east=snow(barrier,17),west=snow(barrier,-17)
    assert.ok(east[14]>1 && east[12]<1 && west[12]>1 && west[14]<1)
    assert.deepEqual(east,west.reverse())
    assert.ok(Math.abs(east.reduce((a,b)=>a+b,0)-east.length)<1e-5)
  }
})
test('calm and thaw leave the original cover in place',()=>{
  assert.ok(snow(Zone.Building,0).every(v=>v===1))
  assert.ok(snow(Zone.Building,18,3).every(v=>v===1))
})
