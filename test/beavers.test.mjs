import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'
import { createServer } from 'vite'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {beavers}=await vite.ssrLoadModule('/src/beavers.ts')
const {Batch}=await vite.ssrLoadModule('/src/batch.ts')
const {buildTerrain}=await vite.ssrLoadModule('/src/terrain.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const {DAY,YEAR}=await vite.ssrLoadModule('/src/simulation/models.ts')
const {publish}=await vite.ssrLoadModule('/src/simulation/protocol.ts')
const {environmentGrid}=await vite.ssrLoadModule('/src/simulation/environment.ts')
const {drainage}=await vite.ssrLoadModule('/src/simulation/drainage.ts')
const {drownedRoots}=await vite.ssrLoadModule('/src/simulation/beaverDams.ts')

const cols=61, n=cols*cols
function creek() {
  const heights=new Float32Array(n), shore=new Float32Array(n), level=new Float32Array(n)
  const zones=new Uint8Array(n).fill(1)
  for (let i=0;i<n;i++) {
    const x=(i%cols-30)*2, z=(Math.floor(i/cols)-30)*2
    const survey=12+x*0.002
    shore[i]=Math.abs(z)-3
    heights[i]=survey+Math.min(1.5,shore[i]*0.1)
    level[i]=shore[i]<10 ? survey : heights[i]-1
    if (shore[i]<0) zones[i]=2
  }
  return {cols,rows:cols,spacing:2,heights,zones,shore,level,lake:new Uint8Array(n)}
}

test('woodland dams retard discharge, flood their own upstream bank and recede in drought',()=>{
  const source=creek(), grid=environmentGrid(source), route=drainage(source,grid)
  const [dam]=grid.beaverDams
  const out=dam.cell-1, above=dam.cell+1, bank=above+grid.cols
  const weather={temperature:15}, memory={drought:0,flood:0,waterLevel:0}
  grid.runoff[dam.cell]=100
  route(grid,weather,memory,dam.start)
  const free=grid.flow[out]
  assert.ok(free>0 && !grid.ponding[bank])
  route(grid,weather,memory,dam.start+45*DAY)
  const half=grid.ponding[above]
  route(grid,weather,memory,YEAR)
  assert.ok(grid.flow[out]>0 && grid.flow[out]<free)
  assert.ok(half>0 && grid.ponding[above]>half)
  assert.ok(grid.ponding[bank]>0 && grid.flood[bank]>0)
  assert.ok(Math.abs(grid.bed[above]+grid.ponding[above]-grid.bed[bank]-grid.ponding[bank])<1e-5)
  assert.equal(grid.ponding[out],0)
  route(grid,weather,{...memory,drought:1},YEAR)
  assert.equal(grid.ponding[bank],0)
  route(grid,weather,memory,0)
  assert.equal(grid.flow[out],free)
  assert.equal(grid.ponding[above],0)
})

test('water sheet, walking mask, marsh, root mortality and builders replay together through a worker publication',()=>{
  const source=creek(), sim=new Simulation(source,0)
  const district={...source,ground:{...source,colors:new Uint32Array(n)},surface:source.heights.slice(),
    landing:new Uint8Array(n),clearance:new Float32Array(n),fields:[],fieldIds:new Uint16Array(n),decks:[]}
  const scene=new Scene(), water=[], paint=surfaces(scene,district,new MeshPhongMaterial(),water)
  const draw=beavers(scene,district), [dam]=sim.state.environment.beaverDams
  const eye=new Vector3(dam.x,dam.level+2,dam.z+7)
  const bank=33*cols+30+Math.round((dam.x+15)/2)
  const roots=new Float32Array(sim.state.environment.bed.length)
  function seek(hours) {
    sim.seek(hours)
    const {state,grid}=structuredClone(publish(sim))
    const frame={...state,environment:grid,plants:sim.state.plants}
    paint(frame)
    draw(frame,3,eye)
    drownedRoots(frame,roots)
    return frame
  }
  seek(0)
  assert.equal(district.landing[bank],1)
  seek(dam.start+42*DAY)
  const timber=scene.getObjectByName('Beaver dams'), half=timber.count
  const summer=seek(195*DAY)
  assert.ok(half>0 && timber.count>half)
  assert.equal(district.landing[bank],2)
  assert.ok(district.clearance[bank]<0)
  assert.equal(water[0].geometry.attributes.position.getY(bank),district.surface[bank])
  assert.ok(scene.getObjectByName('Beaver marsh').count>0)
  assert.ok(roots[dam.cell+1]<source.heights[bank])
  const pair=scene.getObjectByName('Beavers'), carrying=pair.count
  const poses=pair.instanceMatrix.array.slice(0,carrying*16)
  draw(summer,7.6,eye)
  assert.ok(pair.count>0 && pair.count<carrying,'the stick is released at the dam')
  assert.notEqual(pair.instanceMatrix.array[12],poses[12])
  const mature=3*YEAR+195*DAY
  const flood=seek(mature).environment.ponding
  assert.ok(roots[dam.cell+1]>source.heights[bank] && roots[dam.cell-1]<source.heights[bank])
  seek(0)
  assert.equal(district.landing[bank],1)
  assert.ok(roots[dam.cell+1]<source.heights[bank])
  assert.equal(pair.count+timber.count+scene.getObjectByName('Beaver marsh').count,0)
  seek(195*DAY)
  assert.deepEqual(pair.instanceMatrix.array.slice(0,carrying*16),poses)
  assert.deepEqual(seek(mature).environment.ponding,flood)
})

test('open country, broad water, lakes and missing water profiles cannot host a dam',()=>{
  const source=creek()
  for (const change of [{zones:new Uint8Array(n)}, {lake:new Uint8Array(n).fill(1)},
    {shore:source.shore.map(d=>d-8)}, {shore:undefined,level:undefined}]) {
    const survey={...source,...change}, grid=environmentGrid(survey)
    drainage(survey,grid)
    assert.deepEqual(grid.beaverDams,[])
  }
})

test('the bundled survey has a wooded reach with an actual cross-channel span and floodable dry ground',t=>{
  const world=JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
  const batch=new Batch('European'), land=buildTerrain(world,batch)
  const {cols,rows,spacing,heights}=batch.surface, {shore,level,lake}=land
  const zones=Uint8Array.from(heights,(_,i)=>land.zone((i%cols-(cols-1)/2)*spacing,(Math.floor(i/cols)-(rows-1)/2)*spacing))
  const source={cols,rows,spacing,heights,zones,shore,level,lake}, grid=environmentGrid(source)
  const route=drainage(source,grid)
  route(grid,{temperature:15},{drought:0,flood:0,waterLevel:0},YEAR)
  assert.ok(grid.beaverDams.length)
  for (const {x,z,dx,dz,width,start} of grid.beaverDams) {
    t.diagnostic(`Dam at ${x.toFixed(1)}, ${z.toFixed(1)}, starting day ${start/DAY}, span ${width} m`)
    assert.ok(land.zone(x,z)&2)
    for (const s of [-1,1]) assert.equal(land.zone(x+s*dz*(width/2+1),z-s*dx*(width/2+1))&2,0)
  }
  assert.ok(grid.beaverDams.some(dam=>dam.basin.some(({k})=>grid.ponding[k]>0.05 && grid.bed[k]>dam.level)))
})
