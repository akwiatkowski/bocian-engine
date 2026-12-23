import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import Rapier from '@dimforge/rapier3d-compat'
import { Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null,ws:false}})
after(()=>vite.close())
const {compareReports}=await vite.ssrLoadModule('/src/benchmarkReport.ts')
const {benchmarkRoutes,timings}=await vite.ssrLoadModule('/src/benchmark.ts')
const {Navigation}=await vite.ssrLoadModule('/src/navigation.ts')
const {railTraffic}=await vite.ssrLoadModule('/src/trains.ts')
await Rapier.init()

function report() {
  const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const intervals=[...Array(19).fill(20),120]
  return {route:'benchmark',district:'Test',location:{latitude:51,longitude:19,utcOffset:1},size:200,
    width:800,height:640,backend:'WebGPU',style:'realistic',light:'Day',torch:false,
    quality:{resolution:1,foliage:24,wind:true,reflections:true,effects:true},adaptive:true,profileGpu:false,
    hours:90,timeline:[{start:0,scenario:'rain'}],fog:null,rewildSince:null,
    warmFrames:12,runFrames:20,imageWidth:1,imageHeight:1,
    runs:[{route:{name:'Walk',length:3.3},intervals,stats:timings(intervals),maxDraws:20,maxTriangles:6000,peakHeap:8192,
      samples:[{x:0,y:0,z:0,png},{x:0,y:0,z:-3.3,png}]}]}
}

test('current minus baseline preserves the signs, long frame, and unavailable heap',()=>{
  const current=report(),baseline=report(),intervals=Array(20).fill(10)
  Object.assign(current.runs[0],{intervals,stats:timings(intervals),maxDraws:27,maxTriangles:5000,peakHeap:1024})
  baseline.timeline=[{scenario:'rain',start:0}]
  assert.deepEqual(compareReports(current,JSON.stringify(baseline))[0].delta,
    {fps:60,p95Ms:-10,worstMs:-110,maxDraws:7,maxTriangles:-1000,peakHeap:-7168,gpuMs:null})
  baseline.runs[0].peakHeap=null
  assert.equal(compareReports(current,JSON.stringify(baseline))[0].delta.peakHeap,null)
})

test('only compare GPU passes under matching profiling conditions and with valid readbacks',()=>{
  const current=report(),baseline=report()
  current.profileGpu=true
  assert.throws(()=>compareReports(current,JSON.stringify(baseline)),/profileGpu/)
  baseline.profileGpu=true
  baseline.runs[0].gpuMs={samples:10,scene:3,shadows:1,reflections:2,postprocess:4}
  current.runs[0].gpuMs={samples:8,scene:2,shadows:2,reflections:0,postprocess:4}
  assert.deepEqual(compareReports(current,JSON.stringify(baseline))[0].delta.gpuMs,
    {scene:-1,shadows:1,reflections:-2,postprocess:0})
  baseline.runs[0].gpuMs.samples=0
  assert.throws(()=>compareReports(current,JSON.stringify(baseline)),/Invalid GPU/)
})

test('rejects unmatched conditions, altered routes, invalid metrics and untrusted images',()=>{
  const current=report()
  for (const mismatch of [{route:'views'},{runs:[]},{adaptive:false},{quality:{...current.quality,wind:false}},
    {backend:'WebGL'},{width:1024},{hours:91},{timeline:[]},{rewildSince:0},{light:'Night'},{district:'Other'},
    {warmFrames:3},{runFrames:10}]) {
    assert.throws(()=>compareReports(current,JSON.stringify({...current,...mismatch})))
  }
  for (const change of [run=>run.route.length++,run=>run.stats.fps++,run=>run.intervals.pop(),run=>run.maxDraws=-1,
    run=>run.samples.pop(),run=>run.samples[0].x++,run=>run.samples[0].png='https://invalid.example/remote.png',
    run=>run.samples[0].png=run.samples[0].png.replace('AAAAEAAAAB','AAAAIAAAAB')]) {
    const baseline=report()
    change(baseline.runs[0])
    assert.throws(()=>compareReports(current,JSON.stringify(baseline)))
  }
})

function fixture(t,flooded=false) {
  const cols=201, count=cols*cols, heights=new Float32Array(count)
  const map={size:200,ground:{cols,rows:cols,spacing:1,heights},surface:heights,
    clearance:new Float32Array(count).fill(1),landing:new Uint8Array(count).fill(1),
    walls:[],trunks:new Float32Array(),decks:[],entrances:[],obstacles:[{x:-3,z:2}],
    subsurface:[{kind:'well',x:0,z:0,yaw:0}],routes:[{points:new Float32Array([-100,0,0,0,0,0,100,0,0]),stop:-1}],
    views:['Village','Forest','River'].map(name=>({name,feet:[0,0],target:[0,0],yaw:0,distance:32}))}
  if (flooded) {
    map.clearance.fill(-1)
    map.routes.length=map.subsurface.length=0
  }
  const scene=new Scene(),drive=railTraffic(scene,map)
  drive(0)
  const nav=new Navigation(new EventTarget(),map,scene)
  t.after(()=>nav.physics.free())
  return {map,drive,nav}
}

test('the same flight, collision walk, moving cab and real gallery repeat after live rail motion',t=>{
  const {map,drive,nav}=fixture(t)
  nav.keys.add('KeyW')
  function measure() {
    const saved=nav.pose(),finish=nav.beginBenchmark(),positions=[],names=[]
    try {
      for (const {route,step} of benchmarkRoutes(nav,map,10)) {
        names.push(route.name)
        drive(0)
        nav.update(0,true)
        const start=nav.target.clone()
        for (let i=1;i<=10;i++) {
          const seconds=step(i)
          if (route.name==='Walk') assert.ok(Math.abs(seconds-i*0.15)<1e-8)
          drive(seconds)
          nav.update(0,true)
          positions.push(nav.target.toArray())
          if (route.name==='Train follow') {
            assert.equal(nav.pose().moved,false)
            assert.equal(nav.target.x,map.views.at(-1).target[0])
          }
        }
        if (route.name==='Walk') {
          assert.equal(nav.mode,'walk')
          assert.ok(Math.abs(nav.target.distanceTo(start)-3.3)<1e-5)
        }
        if (route.name==='Underground') {
          assert.equal(nav.underground.active,true)
          assert.ok(nav.target.y<0 && nav.target.distanceTo(start)>1)
        }
        if (route.name==='Train follow') assert.ok(nav.target.distanceTo(start)>1)
      }
    } finally { finish(); nav.restore(saved,true) }
    assert.equal(nav.underground.active,false)
    assert.deepEqual(nav.pose(),saved)
    assert.deepEqual(names,['Village','Forest','Water','Built-up core','Walk','Train follow','Underground'])
    return positions
  }
  const first=measure()
  drive(57)
  assert.deepEqual(measure(),first)
})

test('a flooded survey without rail or portals never substitutes aerial routes for them',t=>{
  const {map,nav}=fixture(t,true)
  const saved=nav.pose(),finish=nav.beginBenchmark()
  try {
    assert.deepEqual(Array.from(benchmarkRoutes(nav,map,10),({route})=>route.name),
      ['Village','Forest','Water','Built-up core'])
  } finally { finish(); nav.restore(saved,true) }
})

test('cancelling above or below ground preserves the occupied room, position and look',t=>{
  const {map,nav}=fixture(t)
  nav.switchTo('walk')
  nav.update(0)
  nav.underground.use()
  nav.walkForward(1)
  nav.keys.add('KeyQ')
  const rotation=nav.update(0.7).quaternion.clone()
  nav.keys.clear()
  const level=nav.underground,position=nav.target.clone(),saved=nav.pose()
  for (const stop of ['Village','Underground']) {
    const finish=nav.beginBenchmark()
    try {
      for (const {route,step} of benchmarkRoutes(nav,map,10)) {
        step(1)
        nav.update(0,true)
        if (route.name===stop) break
      }
      assert.equal(nav.underground.active,stop==='Underground')
      assert.ok(!nav.target.equals(position))
    } finally { finish(); nav.restore(saved,true) }
    assert.equal(nav.underground,level)
    assert.ok(level.active && nav.target.equals(position))
    assert.ok(nav.update(0).quaternion.equals(rotation))
    assert.deepEqual(nav.pose(),saved)
  }
})
