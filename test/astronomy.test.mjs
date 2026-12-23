import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { astronomy, solarElevation } = await vite.ssrLoadModule('/src/simulation/astronomy.ts')
const site = {latitude:52.86,longitude:16.17,utcOffset:1}
const june = 171*24, december = 354*24

test('summer in western Poland has a long day and astronomical twilight at midnight',()=>{
  const summer = astronomy(june,site)
  const winter = astronomy(december,site)
  // Fixed standard time, not daylight saving time.
  assert.ok(Math.abs(summer.sunrise-3.5)<0.1 && Math.abs(summer.sunset-20.4)<0.1)
  assert.ok(Math.abs(summer.daylight-16.9)<0.1 && Math.abs(winter.daylight-7.6)<0.15)
  assert.equal(summer.twilight,'astronomical')
  assert.equal(winter.twilight,'night')
  assert.equal(astronomy(june+summer.sunset+0.25,site).twilight,'civil')
  assert.equal(astronomy(june+summer.sunset+1,site).twilight,'nautical')
})

test('standard time changes the clock, longitude changes the sun, and weather follows the same path',()=>{
  const local = astronomy(june+7,site)
  const utc = astronomy(june+6,{...site,utcOffset:0})
  assert.deepEqual(utc.sun,local.sun)
  assert.deepEqual(utc.moon,local.moon)
  assert.ok(Math.abs(local.sunrise-utc.sunrise-1)<0.01)
  const east = astronomy(june+7,{...site,longitude:site.longitude+15})
  assert.ok(Math.abs(local.sunrise-east.sunrise-1)<0.01 && east.sun.y>local.sun.y)
  for (const hour of [-12.5,june,june+7.25,december+12,99*365*24+16]) {
    const {sun,solar} = astronomy(hour,site)
    assert.equal(solarElevation(hour,site),solar)
    assert.equal(solar,Math.max(0,sun.y))
  }
})

test('polar day and polar night have no fictional rise or set and swap between hemispheres',()=>{
  for (const latitude of [78,90,-78,-90]) {
    const summer = astronomy(latitude>0 ? june : december,{...site,latitude})
    const winter = astronomy(latitude>0 ? december : june,{...site,latitude})
    assert.equal(summer.daylight,24)
    assert.equal(winter.daylight,0)
    assert.ok(summer.solar>0 && winter.solar===0)
    for (const sky of [summer,winter]) {
      assert.equal(sky.sunrise,null)
      assert.equal(sky.sunset,null)
    }
  }
})

test('January 2026 full, new and first-quarter moons follow the synodic cycle, not a calendar month',()=>{
  const full = astronomy(2*24+11,site) // Jan 3, 10 UTC
  const dark = astronomy(17*24+21,site) // Jan 18, 20 UTC
  const quarter = astronomy(25*24+6,site) // Jan 26, 05 UTC
  assert.ok(Math.abs(full.moonPhase-0.5)<0.01 && full.moonIllumination>0.99)
  assert.ok(Math.min(dark.moonPhase,1-dark.moonPhase)<0.01 && dark.moonIllumination<0.01)
  assert.ok(Math.abs(quarter.moonPhase-0.25)<0.01 && Math.abs(quarter.moonIllumination-0.5)<0.03)
  const midnight = astronomy(2*24,site).moon
  assert.ok(midnight.y>0.8 && full.moon.y<0)
  assert.ok(Math.abs(Math.hypot(midnight.x,midnight.y,midnight.z)-1)<1e-12)
})
