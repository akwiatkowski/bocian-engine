import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { wildlife }=await vite.ssrLoadModule('/src/wildlife.ts')
const { habitatQuality }=await vite.ssrLoadModule('/src/wildlife/ecology.ts')
const { Zone }=await vite.ssrLoadModule('/src/land/grid.ts')
const { Simulation }=await vite.ssrLoadModule('/src/simulation/engine.ts')
const { caller }=await vite.ssrLoadModule('/src/sound.ts')
const eye=new Vector3(0,1.7,0)

function district(size,bank=Infinity) {
  const cols=size/2+1, length=cols*cols
  const ground={cols,rows:cols,spacing:2,heights:new Float32Array(length)}
  const zones=new Uint8Array(length), clearance=new Float32Array(length).fill(1)
  for (let i=0;i<length;i++) {
    if (Math.floor(i/cols)*2-size/2<bank) continue
    zones[i]=Zone.Water
    clearance[i]=-0.4
  }
  const views=[{name:'Lake',feet:[0,0],target:[0,30],yaw:0}]
  return {name:'Wetlands',size,ground,zones,views,clearance,surface:new Float32Array(length),
    walls:[],trunks:new Float32Array(),decks:[],fields:[],fieldIds:new Uint16Array(length)}
}

function summer(map) {
  return new Simulation({...map.ground,zones:map.zones},175*24+12)
}

test('storks arrive in formation, feed on land, depart and return to the same territories after rewind',()=>{
  const map=district(440), sim=summer(map)
  const animals=wildlife(new Scene(),map)
  function storks(day) {
    sim.seek(day*24+12)
    return animals(0,sim.state,eye,false,false).filter(a=>a.kind==='stork')
  }
  const resident=storks(175).map(a=>a.position.toArray())
  assert.ok(resident.length && resident.every(([,y])=>y===0))
  const south=storks(238).slice(0,5)
  assert.equal(south.length,5)
  assert.ok(south.every(a=>a.position.y>30 && a.spread===1))
  assert.ok(south[0].position.z>south[1].position.z)
  assert.equal(storks(15).length,0)
  const north=storks(83)
  assert.ok(north[0].position.z<north[1].position.z)
  assert.deepEqual(storks(175).map(a=>a.position.toArray()),resident)
})

test('a frozen flock goes silent, then relocates to an open channel rather than standing on ice',()=>{
  const map=district(96,-Infinity), sim=summer(map)
  const animals=wildlife(new Scene(),map)
  function draw() { return animals(0,sim.state,eye,false,false) }
  const open=draw()
  assert.equal(caller(open,eye,0,0),open[0])
  assert.ok(open.some(a=>a.position.z<18))
  map.clearance.fill(0.08)
  sim.seek(sim.hours+1)
  assert.equal(caller(draw(),eye,0,0),undefined)
  map.clearance.fill(-0.2,35*map.ground.cols) // +22 m and south
  sim.seek(sim.hours+1)
  const refuge=draw()
  assert.ok(refuge.length && refuge.every(a=>a.position.z>20 && a.position.y===0))
  assert.equal(caller(refuge,eye,0,0).kind,'duck')
})

test('a fox on the bank flushes ducks even without a walker',()=>{
  const map=district(96,8)
  map.views.push({name:'Village',feet:[8,-9],target:[8,30],yaw:0})
  const sim=summer(map), animals=wildlife(new Scene(),map)
  const env=sim.state.environment
  env.rain.fill(0); env.wind.fill(1); env.soil.fill(0.25); env.drought.fill(0)
  const voices=animals(0.1,sim.state,eye,false,false)
  const fox=voices.find(a=>a.kind==='fox')
  const duck=voices.find(a=>a.kind==='duck')
  assert.ok(fox.position.distanceTo(duck.position)<14)
  assert.ok(duck.spread>0 && duck.position.y>0)
})

test('dawn forage gives way to storm refuge and mature scrub displaces meadow feeders',()=>{
  const map=district(40), sim=summer(map), {state}=sim
  const quality=habitatQuality(map), env=state.environment
  env.drought.fill(0); env.wind.fill(1); env.rain.fill(0); env.snow.fill(0)
  quality.update(state)
  const dawn=quality.at(state,'roe',0,0,0).feed
  assert.ok(dawn>quality.at(state,'roe',0,0,-6).feed)
  const meadow=quality.at(state,'stork',0,0,-6).feed
  env.rain.fill(14)
  const exposed=quality.at(state,'roe',0,0,0).score
  assert.ok(quality.at(state,'roe',0,0,0).feed<dawn/2)
  env.succession.fill(1)
  assert.ok(quality.at(state,'roe',0,0,0).score>exposed)
  env.rain.fill(0)
  assert.ok(quality.at(state,'stork',0,0,-6).feed<meadow/2)
})
