import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { observeSite, observeAnimal, compareYears, journalKey, validateJournal, readJournal, writeJournal } =
  await vite.ssrLoadModule('/src/journal.ts')
const { plants } = await vite.ssrLoadModule('/src/simulation/plants.ts')
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const { Zone } = await vite.ssrLoadModule('/src/land/grid.ts')
const { wildlife } = await vite.ssrLoadModule('/src/wildlife.ts')

function district(size=4) {
  const cols = size/2+1, length = cols*cols
  const ground = {cols,rows:cols,spacing:2,heights:new Float32Array(length),colors:new Uint32Array(length)}
  const trees = [{x:0,z:0,species:'fruit',offsetDays:0},{x:2,z:0,species:'fruit',offsetDays:10}]
  return {name:'Wetlands',size,ground,location:{latitude:52,longitude:16,utcOffset:1},derelict:false,
    trees,lake:new Uint8Array(length),zones:new Uint8Array(length),fields:[],fieldIds:new Uint16Array(length),
    walls:[],trunks:new Float32Array(),decks:[],views:[{name:'Lake',feet:[0,0],target:[0,30],yaw:0}],
    clearance:new Float32Array(length).fill(1),surface:new Float32Array(length)}
}
const site = {x:0,z:0,tree:0,field:0}
function state(day,heat=150) {
  const environment = {cols:1,rows:1,spacing:10,ice:new Float32Array(1),snow:new Float32Array(1)}
  return {hours:day*24,day:day%365,scenario:'natural',memory:{heat},plants,environment}
}

test('earliest logged blossom follows the individual tree, not the visit order or unobserved days',()=>{
  const map = district()
  const late = observeSite(map,site,state(125))
  const next = observeSite(map,site,state(365+119))
  const early = observeSite(map,site,state(113))
  const other = observeSite(map,{...site,tree:1,x:2},state(113))
  const gap = observeSite(map,site,state(365*2+200,500))
  assert.notEqual(other.id,early.id)
  assert.equal(compareYears([other]).get(2026).Blossom,undefined)
  const seasons = compareYears([next,late,gap,early])
  assert.equal(seasons.get(2026).Blossom,early)
  assert.equal(seasons.get(2027).Blossom,next)
  assert.equal(seasons.get(2028).Blossom,undefined)
  assert.equal(compareYears([next,late]).get(2026).Blossom,late)
})

test('stork IDs survive migration and rewind; departing and settled birds do not count as returns',()=>{
  const map = district(440)
  const sim = new Simulation({...map.ground,zones:map.zones},83*24+12)
  const draw = wildlife(new Scene(),map)
  const eye = new Vector3(0,1.7,0)
  function storks(day) {
    sim.seek(day*24+12)
    return draw(0,sim.state,eye,false,false).filter(v=>v.kind==='stork').map(v=>observeAnimal(v,sim.state))
  }
  const spring = storks(83)
  assert.ok(spring.length>=2)
  assert.equal(new Set(spring.map(entry=>entry.id)).size,spring.length)
  const summer = storks(175), autumn = storks(238)
  assert.equal(compareYears([...summer,...autumn]).get(2026)['Storks north'],undefined)
  assert.deepEqual(storks(83),spring)
  assert.equal(compareYears([...autumn,...spring]).get(2026)['Storks north'],spring[0])
})

test('snow and lake closure use local surface evidence, not just cold weather or ice in the reservoir',()=>{
  const map = district(), winter = state(4,0)
  const point = {...site,tree:-1}
  winter.environment.snow[0] = 0.1
  winter.environment.ice[0] = 0.2
  const land = observeSite(map,point,winter)
  assert.ok(land.snow>0)
  assert.equal(land.ice,0)
  map.zones[4] = Zone.Water
  map.ground.heights[4] = -1
  map.clearance[4] = -1
  map.lake[4] = 1
  const open = observeSite(map,point,winter)
  assert.deepEqual(compareYears([open]).get(2026),{})
  map.clearance[4] = map.surface[4] = 0.06
  const frozen = observeSite(map,point,winter)
  map.lake[4] = 0
  assert.equal(observeSite(map,point,winter).ice,0)
  winter.environment.ice.fill(0)
  winter.environment.snow.fill(0)
  const seen = compareYears([land,frozen]).get(2026)
  assert.equal(seen.Snow,land)
  assert.equal(seen['Lake ice'],frozen)
  assert.ok(frozen.ice>0)
})

test('scene profiles isolate same-name imports and journal merge preserves local notes across rewinds',t=>{
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  const records = new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>records.get(key) ?? null,setItem:(key,value)=>records.set(key,value),removeItem:key=>records.delete(key),
  }})
  t.after(()=>{
    if (previous) Object.defineProperty(globalThis,'localStorage',previous)
    else delete globalThis.localStorage
  })
  const map = district(), other = district()
  other.trees[0].species = 'oak'
  const entry = observeSite(map,site,state(113))
  const book = {version:1,scene:journalKey(map),entries:[{...entry,note:'By the footpath'}]}
  assert.equal(writeJournal(map,book),true)
  assert.equal(writeJournal(other,book),false)
  assert.deepEqual(readJournal(other).entries,[])
  assert.equal(validateJournal({...book,entries:[entry,entry]},map),false)
  assert.equal(writeJournal(map,{...book,entries:[{...entry,x:Infinity}]}),false)
  const next = observeSite(map,site,state(365+121))
  assert.equal(writeJournal(map,{...book,entries:[entry,next]}),true)
  assert.deepEqual(readJournal(district()).entries,[book.entries[0],next])
  records.set(book.scene,'invalid')
  assert.equal(writeJournal(map,book),false)
  assert.equal(records.get(book.scene),'invalid')
})
