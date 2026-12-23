import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {recoveryHandler,takeRecovery}=await vite.ssrLoadModule('/src/recovery.ts')
const {LayerTimings}=await vite.ssrLoadModule('/src/layerTimings.ts')

function session() {
  const data=new Map()
  return {getItem:key=>data.get(key),setItem:(k,v)=>data.set(k,v),removeItem:key=>data.delete(key)}
}
const url='https://example.org/?local'
const state={pose:{mode:'walk',x:13,z:7,yaw:3},hours:815.5,motionSeconds:74,
  timeline:[{scenario:'rain',start:700}],rate:6,playing:true,fog:0.25,bookmarks:[{name:'Station'}]}

test('device and context loss together resume the exact live view and timeline once',()=>{
  const tab=session()
  let reloads=0
  const lost=recoveryHandler(tab,url,false,()=>state,()=>reloads++,assert.fail)
  lost('GPU reset')
  lost('context lost')
  assert.equal(reloads,1)
  assert.deepEqual(takeRecovery(tab,url),state)
  assert.equal(takeRecovery(tab,url),undefined)
})

test('a second loss does not loop; never apply an old camera to another survey',()=>{
  const tab=session()
  let error=''
  recoveryHandler(tab,url,true,()=>state,assert.fail,message=>error=message)('driver failure')
  assert.match(error,/driver failure/)
  assert.equal(takeRecovery(tab,'https://example.org/?scene=another'),undefined)
  assert.equal(takeRecovery(tab,url),undefined)
})

test('when the browser cannot store a handoff, keep the page instead of discarding state',()=>{
  let error=''
  const tab={setItem(){throw new Error('quota exceeded')}}
  recoveryHandler(tab,url,false,()=>state,assert.fail,message=>error=message)('reset')
  assert.match(error,/quota exceeded/)
})

test('layer timings exclude time between frames and amortize one-off terrain work',()=>{
  const profile=new LayerTimings()
  profile.begin(100); profile.mark('terrain',108); profile.mark('lighting',110); profile.mark('submit',114)
  profile.begin(500); profile.mark('lighting',501); profile.mark('submit',505)
  const cost=profile.average()
  assert.equal(cost.terrain,4)
  assert.equal(cost.lighting,1.5)
  assert.equal(cost.submit,4)
  assert.equal(cost.water,0)
})
