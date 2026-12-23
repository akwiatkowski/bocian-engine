import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene } from 'three/webgpu'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { railTraffic } = await vite.ssrLoadModule('/src/trains.ts')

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
