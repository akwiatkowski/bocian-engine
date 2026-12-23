import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const { DAY,YEAR } = await vite.ssrLoadModule('/src/simulation/models.ts')
const { trial,compareAt,difference,changedPercent } = await vite.ssrLoadModule('/src/scenarios.ts')
const site = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),zones:new Uint8Array(9)}

for (const [route,years] of [['year',1],['years',5]]) {
  test(`${route}: weekly playback agrees with seeks and a fresh run across New Year`,async ()=>{
    const live = new Simulation(site,YEAR+3.5,73)
    live.setScenario('blizzard')
    live.seek(YEAR+DAY)
    live.setScenario('natural')
    live.setRewildSince(DAY)
    live.seek(7.25)
    live.speed = DAY
    const history = structuredClone(live.timeline)
    const {playback,seek,stops} = trial(live,route)
    for (const hours of stops) assert.equal(await compareAt(playback,seek,hours),null,`hour ${hours}`)
    assert.equal(playback.hours,years*YEAR)
    const fresh = new Simulation(site,years*YEAR,73,{},history)
    fresh.setRewildSince(DAY)
    assert.deepEqual(playback.state.memory,fresh.state.memory)
    assert.deepEqual(playback.state.environment.succession,fresh.state.environment.succession)
    assert.equal(live.hours,7.25)
    assert.equal(live.speed,DAY)
    assert.deepEqual(live.timeline,history)
  })
}

test('extremes exercise weather memory without editing the live storm or fog',async ()=>{
  const live = new Simulation(site,111.5)
  live.setScenario('gale')
  live.setFog(0.35)
  const original = live.state
  const history = structuredClone(live.timeline)
  const {playback,seek,stops} = trial(live,'extremes')
  const weather = {}
  for (const hours of stops) {
    assert.equal(await compareAt(playback,seek,hours),null)
    weather[playback.state.scenario] = playback.state.memory
  }
  assert.ok(weather.blizzard.snow>weather.thaw.snow)
  assert.ok(weather.rain.wetness>weather.drought.wetness)
  assert.ok(weather.flood.waterLevel>weather.rain.waterLevel)
  assert.ok(weather.gale.damage>0)
  assert.equal(live.state,original)
  assert.equal(live.fog,0.35)
  assert.deepEqual(live.timeline,history)
})

test('the lab catches a single divergent cell and invalid values even when both branches fail',()=>{
  const a = new Simulation(site)
  const b = a.fork()
  b.state.environment.soil[7] += 0.01
  assert.match(difference(a.state,b.state),/soil\[7\]/)
  a.state.environment.soil[7] = b.state.environment.soil[7] = NaN
  assert.match(difference(a.state,b.state),/NaN/)
})

test('image drift counts changed pixels only once and ignores alpha and small shader noise',()=>{
  const a = new Uint8ClampedArray(12)
  const b = Uint8ClampedArray.of(0,0,0,255,16,16,16,0,30,17,255,0)
  assert.equal(changedPercent(a,b),100/3)
  assert.throws(()=>changedPercent(a,b.subarray(4)),/dimensions/)
})
