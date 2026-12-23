import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { railTraffic } = await vite.ssrLoadModule('/src/trains.ts')
const { caller, doppler, insectActivity, soundSpeed, thunderClock } = await vite.ssrLoadModule('/src/sound.ts')
const { lightning } = await vite.ssrLoadModule('/src/simulation/fronts.ts')

test('a moving listener hears the range rate, not just train speed',()=>{
  const c=soundSpeed(20)
  assert.ok(c>342 && c<344)
  const approaching=doppler(100,98,0.1,c)
  const receding=doppler(98,100,0.1,c)
  assert.ok(approaching>1.05 && approaching<1.07)
  assert.ok(receding<0.95 && receding>0.94)
  assert.equal(doppler(27,27,0.1,c),1,'riding along with the moving motor')
  assert.equal(doppler(100,98,0,c),1,'paused audio clock')
  assert.equal(doppler(500,20,0.01,c),1,'teleport to the platform')
})

test('thunder follows flash distance and cannot retrigger through pause or backlog',()=>{
  const grid={cols:3,rows:1,spacing:686,rain:[4,0,0],temperature:[20,20,20],cloud:[1,0,0]}
  const strike=lightning(1,grid)
  const schedule=thunderClock()
  assert.equal(schedule(strike.id,0,Math.hypot(strike.x,strike.z),343),2)
  assert.equal(schedule(lightning(1,grid).id,10,686,343),undefined)
  const next=lightning(1.2,grid)
  assert.equal(schedule(next.id,11,343,343),1)
  const skipped=lightning(1.4,grid)
  assert.equal(schedule(skipped.id,11.1,343,343),undefined)
  assert.equal(schedule(skipped.id,21,343,343),undefined)
})

test('only nearby active animals can call, and rain and cold silence summer insects',()=>{
  const eye=new Vector3()
  const distant={kind:'duck',position:new Vector3(30,0,140),feed:0}
  const nearby={kind:'crane',position:new Vector3(3,14,9),feed:0}
  assert.equal(caller([distant],eye,0,0),undefined)
  assert.equal(caller([distant,nearby],eye,0,0),nearby)
  nearby.feed=1
  assert.equal(caller([nearby],eye,0,0),undefined)
  const summer=insectActivity(180,23,1,0,1)
  assert.ok(summer>insectActivity(180,23,1,0,0))
  assert.equal(insectActivity(180,23,1,5,1),0)
  assert.equal(insectActivity(180,8,1,0,1),0)
  assert.equal(insectActivity(5,23,1,0,1),0)
})

test('the motor goes quiet at a stop and stays on the same car through a reversal',()=>{
  const points = new Float32Array([-180,3,0,0,3,0,180,3,0])
  const district = {routes:[{points,stop:180}],views:[]}
  const drive = railTraffic(new Scene(),district)
  const cab = district.views[0]
  drive(0)
  const {motor} = cab
  const offset = cab.target[0]-motor.position.x
  assert.ok(offset>20,'the sound should come from the powered car, not the cab')
  let previous = cab.target[0], stopped = false, reversed = false
  for (let second=1;second<=90;second++) {
    drive(second)
    const travel = cab.target[0]-previous
    assert.ok(Math.abs(cab.target[0]-motor.position.x-offset)<0.01)
    assert.ok(Math.abs(motor.speed-Math.abs(travel))<0.01)
    if (travel===0) stopped = true
    if (travel<0) reversed = true
    previous = cab.target[0]
  }
  assert.ok(stopped && reversed)
})
