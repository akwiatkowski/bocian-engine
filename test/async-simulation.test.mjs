import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {enqueue,applyActions,createSimulation,publish}=await vite.ssrLoadModule('/src/simulation/protocol.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {cell}=await vite.ssrLoadModule('/src/simulation/contracts.ts')
const {difference}=await vite.ssrLoadModule('/src/scenarios.ts')
const cols=193, rows=65, length=cols*rows
const ground={cols,rows,spacing:2,heights:new Float32Array(length),colors:new Uint32Array(length).fill(0x739157)}
const source={...ground,zones:new Uint8Array(length)}
const start={hours:195*24,timeline:[],fog:null,rewildSince:null,speed:0}

test('coalescing scrub commands preserves the instant of weather edits and the final rewind',()=>{
  const live=createSimulation(source,start), expected=live.fork(), pending=[]
  const actions=[{kind:'seek',hours:110},{kind:'seek',hours:4620},{kind:'weather',scenario:'gale'},
    {kind:'seek',hours:5000},{kind:'seek',hours:4650},{kind:'weather',scenario:'natural'},
    {kind:'seek',hours:380},{kind:'seek',hours:4631.75}]
  for(const action of actions) enqueue(pending,action)
  applyActions(live,structuredClone(pending))
  applyActions(expected,actions)
  assert.equal(live.state.scenario,'gale')
  assert.deepEqual(live.timeline,expected.timeline)
  assert.equal(difference(live.state,expected.state),null)
  const full=structuredClone(publish(live))
  const prior=live.state
  live.seek(4631.9)
  const tick=structuredClone(publish(live,prior))
  assert.notDeepEqual(tick.air.wind,full.grid.wind)
  assert.deepEqual(tick.air.rain,live.state.environment.rain)
  assert.deepEqual(full.grid.snow,live.state.environment.snow)
  assert.equal(tick.grid,undefined,'minute updates must not upload hourly terrain')
})

test('fog alone leaves terrain untouched and one local flood updates only its intersecting patch',()=>{
  const sim=createSimulation(source,start)
  const district={ground,zones:source.zones,surface:ground.heights.slice(),landing:new Uint8Array(length),
    clearance:new Float32Array(length),level:new Float32Array(length).fill(-1),shore:new Float32Array(length).fill(18),
    lake:new Uint8Array(length),fields:[],fieldIds:new Uint16Array(length),decks:[]}
  const scene=new Scene(), water=[]
  const paint=surfaces(scene,district,new MeshPhongMaterial(),water)
  const cells=sim.state.environment
  assert.equal(paint(sim.state).patches,3)
  const versions=scene.children.map(mesh=>mesh.geometry.attributes.color.version)
  sim.setFog(0.9)
  assert.equal(paint(sim.state).patches,0)
  assert.deepEqual(scene.children.map(mesh=>mesh.geometry.attributes.color.version),versions)
  cells.ponding[cell(cells,0,0)]=0.5
  assert.equal(paint(sim.state).patches,1)
  assert.equal(district.landing[Math.floor(length/2)],2)
  assert.equal(scene.children[0].geometry.attributes.color.version,versions[0])
  cells.ponding.fill(0)
  assert.equal(paint(sim.state).patches,1)
  assert.equal(district.landing[Math.floor(length/2)],1)
  assert.equal(water[0].visible,false)
})
