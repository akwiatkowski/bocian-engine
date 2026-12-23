import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Matrix3, RGFormat, Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const { equatorialFrame, sunlightThroughAir } = await vite.ssrLoadModule('/src/sky.ts')
const { lighting, AUTO_LIGHT } = await vite.ssrLoadModule('/src/light.ts')

function simulation() {
  return new Simulation({cols:13,rows:11,spacing:80,heights:new Float32Array(143),zones:new Uint8Array(143)},172*24+12)
}

test('grazing sunlight reddens and fades without a singularity at sunset',()=>{
  const noon = sunlightThroughAir(new Vector3(),1)
  const low = sunlightThroughAir(new Vector3(),0.1)
  const horizon = sunlightThroughAir(new Vector3(),0)
  assert.ok(noon.z>0.65 && noon.x<1)
  assert.ok(low.x>low.y && low.y>low.z && low.x/low.z>5)
  assert.ok(horizon.x>0 && horizon.x<low.x && low.x<noon.x)
  assert.deepEqual(sunlightThroughAir(new Vector3(),-1),horizon)
})

test('a star on the equator transits south then sets in the west; the north pole stays fixed',()=>{
  const latitude = Math.PI/3, frame = new Matrix3()
  const pole = new Vector3(0,Math.sin(latitude),-Math.cos(latitude))
  const star = new Vector3(1,0,0)
  equatorialFrame(frame,latitude,0)
  assert.ok(new Vector3(0,0.5,Math.sqrt(0.75)).applyMatrix3(frame).distanceTo(star)<1e-10)
  equatorialFrame(frame,latitude,Math.PI/2)
  assert.ok(new Vector3(-1,0,0).applyMatrix3(frame).distanceTo(star)<1e-10)
  assert.ok(pole.applyMatrix3(frame).distanceTo(new Vector3(0,0,1))<1e-10)
})

test('a distant rain front survives a dry observer; a seek restores the exact deck without per-frame uploads',()=>{
  const sim = simulation(), scene = new Scene(), eye = new Vector3()
  const light = lighting(scene,[])
  const render = () => light(eye,eye,0,AUTO_LIGHT,sim.state,sim.hours)
  sim.setScenario('rain')
  const env = sim.state.environment
  env.rain.fill(0)
  env.rain[75] = env.rain[76] = 6
  env.temperature[75] = 3
  env.temperature[76] = -4
  render()
  const textures = new Set()
  scene.children.find(child=>child.isMesh).material.colorNode.traverse(node=>{
    if (node.isTextureNode) textures.add(node.value)
  })
  const weather = [...textures].find(map=>map.format===RGFormat)
  const {data} = weather.image
  assert.equal(data[2*71+1],0)
  assert.equal(data[2*75+1],255)
  assert.equal(data[2*76+1],0,'snow must not produce liquid rain curtains')
  const version = weather.version
  eye.x += 40
  render()
  assert.equal(weather.version,version)
  sim.seek(sim.hours+1)
  render()
  const front = data.slice()
  assert.ok(front.some((value,i)=>i%2 && value>0))
  sim.seek(sim.hours+2)
  render()
  assert.notDeepEqual(data,front)
  sim.seek(sim.hours-2)
  render()
  assert.equal(weather.image.data,data)
  assert.deepEqual(data,front)
})

test('manual night keeps a blue horizon and warm pools while the sky follows the clock',()=>{
  const sim = simulation(), scene = new Scene(), eye = new Vector3()
  const light = lighting(scene,[[1,4,0]])
  light(eye,eye,0,2,sim.state,sim.hours)
  const lamp = scene.children.find(child=>child.isPointLight)
  assert.ok(lamp.intensity>0 && lamp.color.r>lamp.color.b)
  assert.ok(scene.fog.color.b>scene.fog.color.r)
  let frame
  scene.children.find(child=>child.isMesh).material.colorNode.traverse(node=>{
    if (node.value?.isMatrix3) frame = node.value
  })
  const zenith = new Vector3(0,1,0).applyMatrix3(frame)
  light(eye,eye,0,2,sim.state,sim.hours+6)
  const later = new Vector3(0,1,0).applyMatrix3(frame)
  assert.ok(zenith.distanceTo(later)>0.5)
  assert.ok(Math.abs(zenith.z-later.z)<1e-10)
})
