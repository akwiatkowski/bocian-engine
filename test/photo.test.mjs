import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three/webgpu'
import { createServer } from 'vite'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { applyFocalLength, readPostcard, shotKey } = await vite.ssrLoadModule('/src/photo.ts')
const { postcardURL, shareLink } = await vite.ssrLoadModule('/src/postcard.ts')
const { createSimulation } = await vite.ssrLoadModule('/src/simulation/protocol.ts')
const { options } = await vite.ssrLoadModule('/src/options.ts')
const geography = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),zones:new Uint8Array(9)}
const base = new URL('https://viewer.example/bocian/?season=winter&wet&token=secret&scene=lake.json.gz#old')
const card = {style:'Heritage',light:2,hours:117.75,motionSeconds:62.125,rewildSince:0,fog:0.21,
  timeline:[{start:-5,scenario:'rain'},{start:103,scenario:'natural'},{start:121,scenario:'gale'}],
  pose:{mode:'orbit',landmark:'Łąka & river',x:-12.25,z:6.5,yaw:5.7,tilt:0.45,distance:74,moved:true},
  optics:{focalLength:85,focus:73.5,depth:8,exposure:-1.3}}

test('a shared shot opens paused on the same styled view, including past weather and events after rewind',()=>{
  const url = new URL(shareLink(base,card))
  assert.equal(url.pathname,base.pathname)
  assert.equal(url.searchParams.get('scene'),'lake.json.gz')
  assert.equal(options(url.searchParams).style,card.style)
  assert.equal(Number(url.searchParams.get('light')),card.light)
  assert.doesNotMatch(url.href,/secret|winter|wet|#old/)
  const shot = readPostcard(url)
  assert.deepEqual(shot.pose,card.pose)
  assert.equal(shot.motionSeconds,card.motionSeconds)
  assert.deepEqual(shot.optics,card.optics)
  const restored = createSimulation(geography,shot.clock)
  const original = createSimulation(geography,{...card,speed:1})
  assert.equal(restored.speed,0)
  assert.equal(restored.hours,card.hours)
  assert.equal(restored.fog,card.fog)
  assert.equal(restored.state.rewildSince,0)
  assert.deepEqual(restored.state.memory,original.state.memory)
  assert.deepEqual(restored.state.weather,original.state.weather)
  restored.seek(124)
  assert.equal(restored.state.scenario,'gale')
  restored.seek(78)
  assert.equal(restored.state.scenario,'rain')
})

test('auto fog, a managed field, and a navigation lens are distinct from manual zero settings',()=>{
  const managed = {...card,fog:null,rewildSince:null,optics:{focalLength:null,focus:5,depth:0,exposure:0}}
  const shot = readPostcard(postcardURL(base,managed))
  assert.equal(shot.clock.rewildSince,null)
  assert.equal(shot.clock.fog,null)
  assert.deepEqual(shot.optics,managed.optics)
  assert.equal(readPostcard(postcardURL(base,{...card,fog:0})).clock.fog,0)
})

test('optical zoom projects a subject at the requested focal length across resize, then restores walk FOV',()=>{
  const camera = new PerspectiveCamera(46,16/9,0.07,1700)
  const subject = new Vector3(1,0,-10)
  for (const mm of [24,85,200]) {
    applyFocalLength(camera,mm)
    assert.ok(Math.abs(subject.clone().project(camera).x - 2*mm/(35*10))<1e-10)
  }
  camera.aspect = 0.75
  camera.fov = 71
  camera.updateProjectionMatrix()
  applyFocalLength(camera,85)
  assert.ok(Math.abs(subject.clone().project(camera).x - 2*85/(35*0.75*10))<1e-10)
  applyFocalLength(camera,null)
  assert.ok(Math.abs(camera.getEffectiveFOV()-71)<1e-10)
  assert.deepEqual(camera.position,new Vector3())
})

test('the same local slot keeps separate shot lists for different surveys and never offers a public URL',async()=>{
  const local = new URL('?local',base)
  const survey = new Blob(['survey A'])
  const key = await shotKey(local,survey)
  assert.equal(key,await shotKey(local,new Blob(['survey A'])))
  assert.notEqual(key,await shotKey(local,new Blob(['survey B'])))
  const url = postcardURL(local,card)
  assert.equal(url.searchParams.has('local'),true)
  assert.deepEqual(readPostcard(url).pose,card.pose)
  for (const query of ['?local','?experiment=private','?scene=blob:private','?scene=data:text/plain,private',
    '?scene=private.json%3Ftoken%3Dsecret','?scene=https://user:pass@example.org/map']) {
    assert.throws(()=>shareLink(new URL(query,base),card),/Private survey/)
  }
})

test('truncated, out-of-range and unordered shared state cannot enter navigation or the simulation',()=>{
  const url = postcardURL(base,card)
  const broken = new URL(url.href.slice(0,-2))
  assert.equal(readPostcard(broken),undefined)
  const prefix = url.hash.slice(0,url.hash.indexOf('=')+1)
  for (const patch of [{pose:{...card.pose,yaw:null}},{timeline:card.timeline.toReversed()},{motionSeconds:-1},
    {optics:{...card.optics,focalLength:-10}},{optics:{...card.optics,focus:0}},
    {optics:{...card.optics,depth:-1}},{optics:{...card.optics,exposure:99}}]) {
    url.hash = prefix+encodeURIComponent(JSON.stringify({...card,...patch}))
    assert.equal(readPostcard(url),undefined)
  }
})
