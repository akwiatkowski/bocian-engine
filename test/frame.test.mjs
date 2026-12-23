import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera } from 'three'
import { createServer } from 'vite'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Frame }=await vite.ssrLoadModule('/src/frame.ts')

test('idle throttling does not delay a seek, a camera move or an explicit redraw',()=>{
  const camera=new PerspectiveCamera(), frame=new Frame(0,0)
  function tick(now,hours,dirty=false) {
    frame.begin(now,false,false)
    frame.inspect(camera,80,hours)
    return frame.shouldDraw(dirty,false)
  }
  assert.ok(tick(10,12))
  assert.ok(!tick(20,12))
  assert.ok(tick(30,12.01))
  assert.equal(frame.changed,false,'a fractional clock tick needs light but not scene detail')
  camera.position.x=0.1
  assert.ok(tick(40,12.01))
  assert.ok(tick(50,12.01,true))
  assert.ok(!tick(110,12.01))
  assert.ok(tick(120,12.01))
  assert.equal(frame.animationStep,0.07)
})

test('lab frames freeze train time and force a return draw even at the same pose',()=>{
  const frame=new Frame(0,50), camera=new PerspectiveCamera()
  for (const [ms,preview] of [[100,false],[200,true],[400,true],[410,false]]) {
    frame.begin(ms,false,preview)
    frame.inspect(camera,0,12)
    assert.ok(frame.shouldDraw(false,false))
    if (preview) {
      assert.equal(frame.seconds,50.1)
      assert.equal(frame.navigationStep,0)
      assert.equal(frame.animationStep,0)
    }
  }
  assert.ok(frame.changed)
  assert.ok(Math.abs(frame.motionSeconds-50.11)<1e-8)
})
