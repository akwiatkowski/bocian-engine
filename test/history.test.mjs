import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const { historySamples } = await vite.ssrLoadModule('/src/simulation/history.ts')
const { DAY,YEAR } = await vite.ssrLoadModule('/src/simulation/models.ts')
const { Zone } = await vite.ssrLoadModule('/src/land/grid.ts')
const geography = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),
  zones:Uint8Array.of(Zone.Water,0,0,0,Zone.Farm,0,0,0,Zone.Forest)}
const lake = {x:-10,z:-10,water:true,lake:true}
const field = {x:0,z:0,water:false,lake:false,specimen:{crop:'wheat',offsetDays:-6,ring:[]}}

test('partial years keep brief storms and seasonal changes without touching the live grid or clock',()=>{
  const sim = new Simulation(geography,160*DAY)
  sim.setScenario('drought')
  sim.seek(175*DAY+7)
  sim.setScenario('gale')
  sim.seek(175*DAY+8)
  sim.setScenario('natural')
  sim.seek(200*DAY)
  sim.setScenario('flood')
  sim.seek(225*DAY+12.75)
  const state = sim.state
  const revision = sim.historyRevision
  const timeline = structuredClone(sim.timeline)
  const soil = state.environment.soil.slice()
  const points = [...historySamples(sim,field,YEAR)]
  assert.equal(sim.state,state)
  assert.equal(sim.hours,225*DAY+12.75)
  assert.equal(sim.historyRevision,revision)
  assert.deepEqual(sim.timeline,timeline)
  assert.deepEqual(sim.state.environment.soil,soil)
  assert.equal(points[0].hours,0)
  assert.equal(points.at(-1).hours,state.hours)
  assert.equal(points.at(-1).values.soil,soil[4])
  assert.equal(points.find(point=>point.events.includes('Storm')).hours,timeline[1].start)
  for (const event of ['Drought','Flood','flowering']) assert.ok(points.some(point=>point.events.includes(event)),event)
  assert.ok(points.some(point=>point.stage!==point.baseline))
  assert.ok(points.length<=121)
  sim.seek(0)
  assert.equal(points[0].values.soil,sim.state.environment.soil[4])
  assert.equal(points.at(-1).values.soil,soil[4])
})

test('rewinding excludes future weather and day zero has one real observation, including overrides',()=>{
  const sim = new Simulation(geography,180*DAY)
  sim.setScenario('flood')
  sim.seek(DAY)
  const past = [...historySamples(sim,lake,YEAR)]
  assert.equal(past.at(-1).hours,DAY)
  assert.ok(past.every(point=>!point.events.includes('Flood')))
  sim.seek(0)
  sim.setScenario('blizzard')
  const initial = [...historySamples(sim,lake,90*DAY)]
  assert.deepEqual(initial.map(point=>point.hours),[0])
  assert.ok(initial[0].events.includes('Freeze'))
  assert.equal(initial[0].values.ice,sim.state.environment.ice[0])
  assert.ok(initial[0].values.ice>0)
  sim.seek(DAY)
  const changed = [...historySamples(sim,lake,YEAR)]
  assert.equal(changed.at(-1).values.waterLevel,sim.state.environment.waterLevel[0])
  assert.notEqual(changed.at(-1).values.temperature,past.at(-1).values.temperature)
})

test('abandoned farmland stops producing crop events once recolonised',()=>{
  const sim = new Simulation(geography,45*YEAR+190*DAY)
  sim.setRewildSince(0)
  const points = [...historySamples(sim,field,YEAR)]
  assert.ok(points.every(p=>p.values.height===0 && p.values.fruit===0 && p.values.density===0))
  assert.ok(points.every(p=>p.stage===p.succession))
  sim.setRewildSince(null)
  assert.ok([...historySamples(sim,field,YEAR)].some(p=>p.values.height>0))
})

test('multi-year replay preserves tree age and samples the actual selected phenology model',()=>{
  const specimen = {x:10,z:10,species:'oak',offsetDays:5,height:12}
  const sim = new Simulation(geography,5*YEAR)
  sim.setModels({vegetation:{growth(kind,state,offset){
    const stage = state.hours<3*YEAR ? 'young' : 'mature'
    return {stage,density:state.hours/(5*YEAR),height:1,bloom:0,fruit:0,autumn:0}
  }}})
  const points = [...historySamples(sim,{...specimen,water:false,lake:false,specimen},50*YEAR)]
  assert.equal(points.at(-1).values.age-points[0].values.age,5)
  assert.equal(points[0].values.density,0)
  assert.equal(points.at(-1).values.density,1)
  assert.deepEqual(points.filter(point=>point.events.includes('mature')).map(point=>point.stage),['mature'])
  assert.ok(points.length<=121)
})
