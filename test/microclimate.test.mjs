import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { MeshPhongMaterial, Scene } from 'three/webgpu'
import { createServer } from 'vite'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation }=await vite.ssrLoadModule('/src/simulation/engine.ts')
const { cell }=await vite.ssrLoadModule('/src/simulation/contracts.ts')
const { environmentSize }=await vite.ssrLoadModule('/src/simulation/environment.ts')
const { horizons }=await vite.ssrLoadModule('/src/simulation/shade.ts')
const { surfaces }=await vite.ssrLoadModule('/src/surfaces.ts')
const { Zone }=await vite.ssrLoadModule('/src/land/grid.ts')

const cols=41, length=cols*cols, centre=(length-1)/2
const still={temperature:2,rain:0,humidity:1,cloud:0,solar:0,windX:0,windZ:0,fog:0}
function survey(height,buildings=[]) {
  const heights=Float32Array.from({length},(_,i)=>height((i%cols-20)*2,(Math.floor(i/cols)-20)*2))
  const source={cols,rows:cols,spacing:2,heights,zones:new Uint8Array(length)}
  source.horizons=horizons(source,environmentSize(source),buildings,[])
  return source
}

test('a roof shadow slows melt and keeps a remnant after the sunny side clears, including on rewind',()=>{
  const source=survey(()=>0,[{ring:[[-35,-4],[35,-4],[35,4],[-35,4]],height:12}])
  source.climate={weekly:{snowDepth:Array(52).fill(0.09)}}
  const dawn=22*24+9
  const weather=hour=>({...still,temperature:hour<dawn ? -1 : 6,solar:hour>=dawn && hour<dawn+7 ? 380 : 0})
  const sim=new Simulation(source,dawn,2026,{weather})
  const grid=sim.state.environment, north=cell(grid,0,-10), south=cell(grid,0,10)
  assert.ok(grid.sunHours[north]<grid.sunHours[south])
  const start=grid.snow.slice()
  sim.seek(dawn+5)
  assert.ok(start[north]-grid.snow[north]<(start[south]-grid.snow[south])*0.75)
  sim.seek(dawn+10)
  const remnant=grid.snow.slice()
  assert.equal(remnant[south],0)
  assert.ok(remnant[north]>0.01)
  sim.seek(dawn+24)
  assert.equal(grid.snow[north],0,'warm air eventually clears the shadow too')
  sim.seek(dawn+10)
  assert.deepEqual(grid.snow,remnant)
  assert.deepEqual(sim.fork().state.environment.snow,remnant)
})

test('sun dries the film and depletes the soil faster on the south face of a symmetric hill',()=>{
  const source=survey((x,z)=>6-0.15*Math.abs(z))
  const dawn=160*24+8
  const weather=hour=>({...still,temperature:16,rain:hour===dawn-1 ? 3 : 0,
    humidity:hour>=dawn ? 0.2 : 1,solar:hour>=dawn ? 550 : 0})
  const sim=new Simulation(source,dawn,2026,{weather},[{start:dawn-1,scenario:'flood'}])
  sim.focus(0,0,true)
  const {environment:grid,detail}=sim.state, north=cell(grid,0,-20), south=cell(grid,0,20)
  assert.ok(grid.wetness[north]>grid.wetness[south] && grid.wetness[south]>0)
  assert.ok(detail.sample(0,20).wetness<detail.sample(0,-20).wetness)
  const before=grid.soil.slice()
  sim.seek(dawn+6)
  assert.ok(before[south]-grid.soil[south]>before[north]-grid.soil[north]+0.001)
  assert.ok(detail.sample(0,20).soil<detail.sample(0,-20).soil)
  const soil=grid.soil.slice()
  sim.seek(dawn-24)
  sim.seek(dawn+6)
  assert.deepEqual(grid.soil,soil)
})

test('clear calm nights frost a hollow before the soil freezes; mixing and clouds inhibit pooling',()=>{
  const source=survey((x,z)=>x*x+z*z<36 ? -2 : 0)
  function night(overrides) {
    return new Simulation(source,3,2026,{weather:()=>({...still,...overrides})})
  }
  const sim=night({}), grid=sim.state.environment, basin=cell(grid,0,0)
  sim.focus(0,0,true)
  assert.equal(sim.state.memory.frost,0)
  assert.ok(grid.temperature[basin]<-2 && grid.temperature[cell(grid,30,0)]>0)
  assert.equal(sim.state.detail.sample(0,0).temperature,grid.temperature[basin])
  const windy=night({windX:12})
  assert.ok(windy.state.environment.temperature[basin]>0)
  assert.ok(night({cloud:1}).state.environment.temperature[basin]>0)
  assert.ok(night({solar:350}).state.environment.temperature[basin]>0)

  const scene=new Scene()
  const paint=surfaces(scene,{...source,ground:{...source,colors:new Uint32Array(length).fill(0x739157)},
    surface:source.heights.slice(),landing:new Uint8Array(length),clearance:new Float32Array(length),
    level:new Float32Array(length).fill(-10),shore:new Float32Array(length).fill(20),lake:new Uint8Array(length),
    fields:[],fieldIds:new Uint16Array(length),decks:[]},new MeshPhongMaterial(),[])
  sim.focus(0,0,false)
  paint(sim.state)
  const colors=scene.children[0].geometry.attributes.color, frost=colors.getZ(centre)
  paint(windy.state)
  assert.ok(frost>colors.getZ(centre)+0.04,'the frozen ground has a visible pale blue tint')

  const exposed=night({windX:5}).state.environment
  source.zones[centre]=Zone.Forest
  const sheltered=night({windX:5}).state.environment
  assert.ok(sheltered.wind[basin]<exposed.wind[basin])
  assert.ok(sheltered.temperature[basin]<exposed.temperature[basin])
})
