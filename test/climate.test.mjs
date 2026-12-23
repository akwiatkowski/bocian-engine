import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation }=await vite.ssrLoadModule('/src/simulation/engine.ts')
const { geography }=await vite.ssrLoadModule('/src/geography.ts')
const { climate }=JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
const ground={cols:3,rows:3,spacing:10,heights:new Float32Array(9)}
const district={ground,zones:new Uint8Array(9),climate}
const noon=195*24+12

test('survey normals alter the annual cycle but preserve a deterministic rewind and fork',()=>{
  const sim=new Simulation(geography(district),noon)
  const initial=sim.state
  assert.notEqual(initial.weather.temperature,new Simulation({...ground,zones:district.zones},noon).state.weather.temperature)
  sim.seek(0)
  sim.seek(noon)
  assert.deepEqual(sim.state.memory,initial.memory)
  assert.deepEqual(sim.fork().state.weather,initial.weather)
  sim.setScenario('blizzard')
  assert.ok(sim.state.memory.snow>0.3)
})

test('winter in the bundled snowy climate keeps pond ice and ground cover until a thaw',()=>{
  const sim=new Simulation(geography(district),15*24+12)
  const {snow,ice}=sim.state.memory
  assert.ok(snow>0.04 && ice>0.12,`snow ${snow} m, pond ice ${ice} m`)
  sim.setScenario('thaw')
  assert.ok(sim.state.memory.snow<snow && sim.state.memory.ice<ice)
  sim.resetWeather()
  assert.equal(sim.state.memory.snow,snow)
})

test('hot arid and cold wet surveys at the same latitude give different habitats',()=>{
  function site(temperature,precipitation,windSpeed) {
    const daily={temperatureMean:Array(365).fill(temperature),precipitation:Array(365).fill(precipitation)}
    const weekly={windSpeed:Array(52).fill(windSpeed)}
    return new Simulation({...geography(district),climate:{daily,weekly}},noon).state
  }
  const cold=site(-9,6,36), hot=site(27,0,0)
  assert.ok(cold.memory.ice>0.1 && cold.memory.snow>0.1 && hot.memory.snow===0)
  assert.ok(hot.memory.drought>cold.memory.drought && hot.memory.heat>cold.memory.heat)
  assert.equal(Math.hypot(hot.weather.windX,hot.weather.windZ),0)
  assert.ok(Math.hypot(cold.weather.windX,cold.weather.windZ)>0)
})

test('missing or truncated normals leave regional weather intact',()=>{
  const base=geography({...district,climate:undefined})
  const partial={daily:{temperatureMean:[0],precipitation:Array(365).fill(null)}}
  assert.deepEqual(new Simulation({...base,climate:partial},0).state.memory,new Simulation(base,0).state.memory)
})
