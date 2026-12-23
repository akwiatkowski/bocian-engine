import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Simulation, SEASON_DAY} = await vite.ssrLoadModule('/src/simulation/engine.ts')
const {simplified} = await vite.ssrLoadModule('/src/simulation/simplified.ts')
const {YEAR,DAY} = await vite.ssrLoadModule('/src/simulation/models.ts')
const {Zone} = await vite.ssrLoadModule('/src/land/grid.ts')
const geography = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),
  zones:Uint8Array.of(0,Zone.Forest,Zone.Marsh,0,0,0,0,0,0)}
const july = SEASON_DAY.summer*DAY+12

test('pause, frame partition and a seek across New Year yield the same reservoirs and vegetation',()=>{
  const sim = new Simulation(geography,YEAR-3)
  sim.update(60)
  assert.equal(sim.state.hours,YEAR-3)
  sim.speed = 6
  for (let i=0;i<12;i++) sim.update(1/24)
  assert.equal(sim.state.hours,YEAR)
  assert.equal(sim.state.memory.heat,0)
  assert.ok(sim.state.memory.snow>0 && sim.state.memory.ice>0)
  sim.speed=DAY
  for (let d=0;d<SEASON_DAY.summer;d++) sim.update(1)
  const direct = new Simulation(geography,sim.state.hours)
  assert.deepEqual(sim.state.memory,direct.state.memory)
  assert.deepEqual(sim.state.weather,direct.state.weather)
  assert.ok(sim.state.plants.growth('oak',sim.state,0).density>0.9)
  assert.notDeepEqual(direct.state.weather,new Simulation(geography,sim.state.hours-YEAR).state.weather)
})

test('a shower on parched pasture wets the road without immediately healing plant stress',()=>{
  const sim = new Simulation(geography,july)
  sim.setScenario('drought')
  const {soil,drought,waterLevel} = sim.state.memory
  assert.ok(drought>0.6 && waterLevel<0)
  const site = sim.state.environment
  assert.ok(site.drought[0]>site.drought[2] && site.soil[2]>site.soil[0])
  assert.ok(site.wind[1]<site.wind[0])
  sim.setScenario('rain')
  const wet = sim.state.memory
  assert.ok(wet.wetness>0.9 && wet.soil>soil && wet.drought>drought*0.9)
  sim.setFog(0)
  assert.equal(sim.state.weather.fog,0)
  assert.deepEqual(sim.state.memory,wet)
  sim.setScenario('natural')
  sim.setFog(1)
  assert.equal(sim.state.weather.fog,1)
  sim.seek(july+36)
  assert.ok(sim.state.memory.wetness<wet.wetness)
})

test('rewinding and replacing a flood invalidates the future, including cached checkpoints',()=>{
  const sim = new Simulation(geography,july)
  sim.setScenario('flood')
  assert.ok(sim.state.memory.flood>0.6 && sim.state.memory.waterLevel>0.3)
  sim.seek(july+40*DAY)
  const peak = sim.state.memory
  sim.seek(july-90*DAY)
  sim.seek(july+40*DAY)
  assert.deepEqual(sim.state.memory,peak)
  sim.seek(july-DAY*7)
  sim.setScenario('gale')
  assert.ok(sim.state.memory.damage>0.5)
  sim.setScenario('natural')
  sim.seek(july+40*DAY)
  assert.equal(sim.state.memory.damage,0)
  assert.ok(sim.state.memory.flood<peak.flood)
  const restored = new Simulation(geography,sim.state.hours,undefined,{},JSON.parse(JSON.stringify(sim.timeline)))
  assert.deepEqual(restored.state.memory,sim.state.memory)
  sim.resetWeather()
  assert.deepEqual(sim.state.memory,new Simulation(geography,sim.state.hours).state.memory)
})

test('changing only the weather solver replays history and can return to model B',()=>{
  const sim = new Simulation(geography,july)
  const summer = sim.state.memory
  const cold = (hour,seed) => simplified.weather(hour,seed,'blizzard')
  sim.setModels({weather:cold})
  assert.ok(sim.state.memory.snow>summer.snow && sim.state.memory.ice>summer.ice)
  assert.equal(sim.state.plants.growth('birch',sim.state,0).density,0)
  sim.setModels({})
  assert.deepEqual(sim.state.memory,summer)
})
