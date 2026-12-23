import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {PerspectiveCamera,Scene,Vector3} from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {nightVision}=await vite.ssrLoadModule('/src/night.ts')
const {lighting}=await vite.ssrLoadModule('/src/light.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')

test('eyes slowly adapt away from lamps; torch turns with the walker, follows into a cellar and never lights the map',()=>{
  const scene=new Scene(), cellar=new Scene(), camera=new PerspectiveCamera()
  const vision=nightVision(scene)
  const fill=scene.children.find(n=>n.isHemisphereLight), torch=scene.children.find(n=>n.isSpotLight)
  vision(camera,true,false,1,0,0.2)
  const first=fill.intensity
  vision(camera,true,false,1,0,4)
  assert.ok(first>0 && fill.intensity>first*3)
  vision(camera,true,false,1,1,1)
  assert.ok(fill.intensity<first)
  camera.position.set(1,2,3)
  camera.lookAt(12,2,3)
  vision(camera,true,true,1,0,0.2,cellar)
  assert.ok(torch.intensity>0 && torch.target.position.x>8 && torch.parent===cellar)
  vision(camera,false,true,1,0,0.2)
  assert.equal(torch.intensity+fill.intensity,0)
  assert.equal(torch.parent,scene)
})

test('night glint follows the visible moon, clouds mask it, and lamp adaptation follows the street',()=>{
  const {state}=new Simulation({cols:3,rows:3,spacing:50,heights:new Float32Array(9),zones:new Uint8Array(9)},170*24+12)
  const eye=new Vector3(), light=lighting(new Scene(),[[0,4,0]])
  state.environment.cloud.fill(0)
  const moon=light(eye,eye,0,2,state,state.hours)
  assert.ok(moon.moonlight.w>0 && moon.moonlight.y>0 && moon.lamplight>0)
  eye.x=40
  assert.equal(light(eye,eye,0,2,state,state.hours).lamplight,0)
  assert.equal(light(eye,eye,0,0,state,state.hours).moonlight.w,0)
  state.environment.cloud.fill(1)
  assert.equal(light(eye,eye,0,2,state,state.hours).moonlight.w,0)
})

test('a ready car throws two pools ahead of its bumper, never in abandoned yards',async()=>{
  const {Batch}=await vite.ssrLoadModule('/src/batch.ts')
  const {Wall}=await vite.ssrLoadModule('/src/architecture/facade.ts')
  const {car}=await vite.ssrLoadModule('/src/yards/street.ts')
  for(const style of ['European','Abandoned']) {
    const b=new Batch(style)
    car(new Wall(b,[0,0],[1,0]),0,()=>0.5)
    const lights=b.finish().tiles.flatMap(t=>t.parts.pool ? [t.parts.pool[11]] : [])
    assert.equal(lights.length,style==='European' ? 2 : 0)
    assert.ok(lights.every(z=>z>2.1))
  }
})
