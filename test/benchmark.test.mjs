import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null,ws:false}})
after(()=>vite.close())
const {traverses,flightPose,timings}=await vite.ssrLoadModule('/src/benchmark.ts')

test('benchmark flies the local sites and densest block, not a fictional city',()=>{
  const views=['Village','Forest','River','Train'].map(name=>({name,target:[80,-13],yaw:0}))
  const map={views,size:200,obstacles:[{x:74,z:9},{x:85,z:20},{x:-33,z:-12},{x:111,z:-43}]}
  const paths=traverses(map)
  assert.deepEqual(paths.map(p=>p.name),['Village','Forest','Water','Built-up core'])
  assert.equal(paths.at(-1).x,79.5)
  const route=paths.at(-1)
  assert.notDeepEqual(flightPose(route,0,map.size,'Village'),flightPose(route,1,map.size,'Village'))
  assert.ok(flightPose(route,1,map.size,'Village').x<=98)
  const urban=traverses({...map,views:[],obstacles:Array.from({length:1000},(_,i)=>({x:i%40-20,z:Math.floor(i/40)}))})
  assert.equal(urban[0].name,'City centre')
  assert.equal(urban.length,1)
})

test('one long frame is included in throughput and worst time without inflating the 95th percentile',()=>{
  const frames=[110,...Array(19).fill(10)]
  const result=timings(frames)
  assert.equal(result.fps,1000/15)
  assert.equal(result.p95Ms,10)
  assert.equal(result.worstMs,110)
  assert.equal(frames[0],110)
})
