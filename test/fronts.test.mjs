import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation }=await vite.ssrLoadModule('/src/simulation/engine.ts')
const { siteLocation, DAY }=await vite.ssrLoadModule('/src/simulation/models.ts')
const { Zone }=await vite.ssrLoadModule('/src/land/grid.ts')
const { difference }=await vite.ssrLoadModule('/src/scenarios.ts')

// A flat, 1.2 km east-west strip with one stream down the middle.
const cols=601, rows=11, n=cols*rows
const strip={cols,rows,spacing:2,heights:new Float32Array(n),zones:new Uint8Array(n)}
for (let i=300;i<n;i+=cols) strip.zones[i]=Zone.Water
strip.zones[5*cols+299]=Zone.Forest
const noon=195*DAY+12

test('a moving rain band wets only its footprint, with a damp wake after passage',()=>{
  const sim=new Simulation(strip,noon)
  sim.setScenario('drought')
  sim.seek(noon+DAY)
  sim.setScenario('rain')
  const env=sim.state.environment
  const rain=env.rain.slice()
  assert.ok(rain.some(rate=>rate>4) && rain.some(rate=>rate===0))
  assert.ok(env.wetness.some((wet,k)=>wet>0.6 && rain[k]===0),'the trailing edge should have wet ground but no rain')
  assert.ok(env.wetness.some((wet,k)=>wet===0 && rain[k]===0),'dry air ahead of the rain')
  const level=env.waterLevel.slice()
  sim.speed=0.5
  sim.update(1)
  assert.notDeepEqual(env.rain,rain)
  assert.deepEqual(env.waterLevel,level,'sub-hour movement must not change hydraulic storage')
  const direct=new Simulation(strip,sim.hours,undefined,{},sim.timeline)
  assert.equal(difference(sim.state,direct.state),null)
})

test('a moving detail window never changes catchments, and returns identical 2 m shelter after a seek',()=>{
  const sim=new Simulation(strip,noon)
  sim.setScenario('flood')
  const reference=sim.fork()
  sim.focus(0,0,true)
  const detail=sim.state.detail
  const wooded={...detail.sample(-2,0)}
  assert.ok(wooded.wind<detail.sample(2,0).wind)
  assert.equal(detail.sample(300,0),undefined)
  sim.focus(300,0,true)
  assert.equal(detail.sample(-2,0),undefined)
  assert.equal(difference(sim.state,reference.state),null)
  sim.seek(noon+60*DAY)
  sim.seek(noon)
  sim.focus(0,0,true)
  assert.deepEqual(detail.sample(-2,0),wooded)
  sim.focus(0,0,false)
  assert.equal(detail.sample(-2,0),undefined)
  assert.equal(difference(sim.state,reference.state),null)
})

test('location-aware weather distinguishes civil noon from local midnight and rejects partial coordinates',()=>{
  const west=new Simulation({...strip,location:siteLocation(0,0,0)},noon)
  const east=new Simulation({...strip,location:siteLocation(0,180,0)},noon)
  assert.ok(west.state.weather.solar>0 && east.state.weather.solar===0)
  assert.throws(()=>siteLocation(42),RangeError)
  assert.throws(()=>siteLocation(0,181),RangeError)
  assert.throws(()=>siteLocation(0,12,24),RangeError)
})
