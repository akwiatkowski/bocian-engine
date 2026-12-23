import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { experimentFile, inspectExperiment, readExperiment } = await vite.ssrLoadModule('/src/experiment-file.ts')
const { experimentClock, experimentScene } = await vite.ssrLoadModule('/src/experiment.ts')
const { createSimulation } = await vite.ssrLoadModule('/src/simulation/protocol.ts')
const { generate } = await vite.ssrLoadModule('/src/generate.ts')
const { geography } = await vite.ssrLoadModule('/src/geography.ts')
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const { options } = await vite.ssrLoadModule('/src/options.ts')

// A real local survey, without a URL: a farm and a road across a flat tile.
const world = {name:'Łąka',lat:51,lon:17,sizeMeters:160,
  terrain:{cols:41,rows:41,resolution:4,heights:Array(41*41).fill(1)},
  roads:[{path:[[-80,0],[80,0]],width:5,highway:'residential',name:null,surface:'asphalt'}],
  farmland:[[[-65,-17],[-65,-60],[-12,-60],[-12,-17]]],buildings:[],plots:[],rails:[],platforms:[],
  stations:[],waterways:[],water:[],wetlands:[],forests:[],forestLeaf:[],trees:[],grass:[],lamps:[],barriers:[]}
const text = JSON.stringify(world)
const pose = {mode:'walk',landmark:'Village',x:10,z:0,yaw:3.7,tilt:0.1,distance:74,moved:true}
const district = generate(world,'Heritage')
const state = {hours:115.25,rate:24,playing:false,light:3,style:'Heritage',pose,
  timeline:[{start:-5,scenario:'rain'},{start:103,scenario:'natural'},{start:121,scenario:'gale'}],
  fog:0.22,rewildSince:0,bookmarks:[{name:'Across the field',pose:{...pose,mode:'plan',yaw:0.4}}],
  visited:[district.sites[0].name],journal:{version:1,scene:world.name,entries:[]}}
async function load(url,search) {
  assert.equal(new URL(url).protocol,'blob:')
  const scene = await (await fetch(url)).json()
  return generate(scene,options(new URLSearchParams(search)).style)
}
const journal = {validate:(notes,incoming)=>notes.version===1 && notes.scene===incoming.name}
const file = await experimentFile(new Blob([text]),state)

test('portable JSON includes the exact local map, discoveries, named views, playback rate and journal',async()=>{
  const {name,state:opened} = await inspectExperiment(file,load,journal)
  assert.equal(name,world.name)
  assert.deepEqual(opened,state)
  const {scene} = await readExperiment(file)
  assert.deepEqual(JSON.parse(await scene.text()),world)
  const engine = createSimulation(geography(district),experimentClock(opened))
  assert.equal(engine.speed,0)
  assert.equal(engine.hours,state.hours)
  assert.equal(engine.fog,state.fog)
  assert.equal(engine.state.rewildSince,0)
  assert.equal(engine.state.scenario,'natural')
  engine.seek(124)
  assert.equal(engine.state.scenario,'gale')
})

test('a running compressed survey freezes one instant and replays its weather, soil and succession',async()=>{
  const engine = new Simulation(geography(district),0)
  engine.setScenario('drought')
  engine.seek(200)
  engine.setScenario('rain')
  engine.setRewildSince(120)
  engine.seek(210.25)
  const memory = engine.state.memory
  const soil = engine.state.environment.soil.slice()
  const saved = experimentFile(new Blob([gzipSync(text)]),{...state,playing:true,rewildSince:120,fog:null,
    hours:engine.hours,timeline:engine.timeline})
  engine.resetWeather()
  const {scene,state:opened} = await readExperiment(await saved)
  const survey = generate(JSON.parse(await scene.text()),opened.style)
  const replay = createSimulation(geography(survey),experimentClock(opened))
  assert.equal(replay.hours,210.25)
  assert.equal(replay.speed,24)
  assert.equal(replay.fog,null)
  assert.equal(replay.state.rewildSince,120)
  assert.deepEqual(replay.state.memory,memory)
  assert.deepEqual(replay.state.environment.soil,soil)
})

test('out-of-tile cadastral outliers round-trip in the original survey but cannot affect active plots',async()=>{
  const demo = new Blob([readFileSync('public/mialy.json.gz')])
  const exported = await experimentFile(demo,state)
  const {scene} = await readExperiment(exported)
  const survey = JSON.parse(await scene.text())
  assert.equal(survey.name,'Miały')
  const original=JSON.parse(await new Response(demo.stream().pipeThrough(new DecompressionStream('gzip'))).text())
  assert.deepEqual(survey.plots,original.plots)
  const crossing = {...world,plots:[{id:'bad',footprint:[[0,0],[1,1],[1e10,8]]}]}
  await assert.rejects(experimentFile(new Blob([JSON.stringify(crossing)]),state),/plots/)
})

test('bad versions, invalid clocks, unordered events and unsafe camera data are not silently normalized',async()=>{
  const save = JSON.parse(await file.text())
  await assert.rejects(readExperiment(new Blob(['{'])),SyntaxError)
  await assert.rejects(readExperiment(new Blob([JSON.stringify({...save,version:2})])),/version/)
  for (const patch of [{hours:-1},{hours:1e10},{playing:1},{rate:0},{light:9},{style:'https://example.test'},
    {fog:-0.1},{rewildSince:1.5},{timeline:[...state.timeline].reverse()},{timeline:[{start:0,scenario:'constructor'}]},
    {pose:{...pose,x:null}},{bookmarks:[{name:'test',pose:{...pose,mode:'drive'}}]},
    {bookmarks:[...state.bookmarks,...state.bookmarks]},{visited:[1]}]) {
    const altered = {...save,state:{...state,...patch}}
    await assert.rejects(readExperiment(new Blob([JSON.stringify(altered)])),/Invalid/)
  }
})

test('rejects URL-only saves, missing terrain samples and malformed map geometry before loading',async()=>{
  const save = JSON.parse(await file.text())
  for (const scene of ['https://example.test/map',{...world,sizeMeters:1e15},
    {...world,terrain:{...world.terrain,heights:[0]}},{...world,water:[[1,2]]},
    {...world,roads:[{width:3,path:[[0,1],[0,null]]}]}]) {
    const altered = new Blob([JSON.stringify({...save,scene})])
    await assert.rejects(inspectExperiment(altered,load,journal),/Invalid/)
  }
  await assert.rejects(experimentScene(new URLSearchParams({experiment:'../map',scene:'https://example.test'})),/identifier/)
})

test('a broken scene, unknown discovery or mismatched journal leaves the previous experiment intact',async()=>{
  const session = {file,entries:['Earlier observation']}
  const notes = {...journal,restore:incoming=>{session.entries=incoming.entries}}
  const save = JSON.parse(await file.text())
  for (const patch of [{visited:['Unknown site']},{journal:{...state.journal,scene:'Other survey'}}]) {
    const incoming = new Blob([JSON.stringify({...save,state:{...state,...patch}})])
    await assert.rejects(inspectExperiment(incoming,load,notes),/for this scene/)
  }
  await assert.rejects(inspectExperiment(file,async()=>{throw new Error('Generation failed')},notes),/Generation failed/)
  assert.deepEqual(session.entries,['Earlier observation'])
  assert.deepEqual((await inspectExperiment(session.file,load,notes)).state,state)
})
