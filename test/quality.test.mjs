import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {adaptiveQuality} = await vite.ssrLoadModule('/src/quality.ts')
const balanced = {foliage:24,wind:true,resolution:1,reflections:true,effects:true}

function play(controller,fps,seconds,active=true) {
  let changes=0
  for (let i=0;i<fps*seconds;i++) if (controller.adapt(1/fps,active)) changes++
  return changes
}

test('sustained load steps down one feature at a time and sustained headroom restores the manual settings',()=>{
  const controller=adaptiveQuality({...balanced})
  const {quality}=controller
  assert.equal(play(controller,16,30),0)
  controller.configure(true)
  assert.equal(play(controller,16,1),0)
  assert.equal(play(controller,16,1),1)
  assert.deepEqual(quality,{...balanced,foliage:14})
  assert.equal(play(controller,16,2),0)
  assert.equal(play(controller,16,1),1)
  assert.deepEqual(quality,{...balanced,foliage:14,reflections:false})
  assert.equal(play(controller,16,30),2)
  assert.deepEqual(quality,{...balanced,foliage:0,reflections:false,resolution:0.75})
  assert.equal(play(controller,40,30),0)
  assert.equal(play(controller,64,5),0)
  assert.equal(play(controller,64,30),4)
  assert.deepEqual(quality,balanced)
})

test('manual ceilings skip disabled features and opting out restores even edits made while degraded',()=>{
  const manual={foliage:0,wind:false,resolution:1.5,reflections:false,effects:false}
  const controller=adaptiveQuality(manual)
  controller.configure(true)
  assert.equal(play(controller,16,20),2)
  assert.deepEqual(controller.quality,{...manual,resolution:0.75})
  assert.equal(play(controller,64,30),2)
  assert.deepEqual(controller.quality,manual)
  play(controller,16,20)
  manual.resolution=1
  controller.configure(true)
  assert.equal(controller.quality.resolution,0.75)
  controller.configure(false)
  assert.deepEqual(controller.quality,{foliage:0,wind:false,resolution:1,reflections:false,effects:false})
})

test('idle throttling breaks a slow streak and idle time never earns a recovery',()=>{
  const controller=adaptiveQuality({...balanced})
  controller.configure(true)
  play(controller,16,1)
  assert.equal(play(controller,15,120,false),0)
  assert.equal(play(controller,16,1),0)
  assert.deepEqual(controller.quality,balanced)
  assert.equal(play(controller,16,1),1)
  assert.equal(play(controller,64,60,false),0)
  assert.equal(controller.quality.foliage,14)
})

test('a failed promotion backs off instead of repeatedly toggling the last tier',()=>{
  const controller=adaptiveQuality({...balanced,foliage:14,resolution:0.75,reflections:false})
  controller.configure(true)
  assert.equal(play(controller,16,2),1)
  assert.equal(play(controller,64,7),1)
  assert.equal(play(controller,16,3),1)
  assert.equal(play(controller,64,7),0)
  assert.equal(controller.quality.foliage,0)
  assert.equal(play(controller,64,6),1)
  assert.equal(controller.quality.foliage,14)
})
