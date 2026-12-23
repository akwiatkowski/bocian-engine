import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import * as T from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {reflection} = await vite.ssrLoadModule('/src/reflection.ts')
const {motionTime} = await vite.ssrLoadModule('/src/motionTime.ts')
const {Simulation} = await vite.ssrLoadModule('/src/simulation/engine.ts')

// One 8 m pond in a 64 m patch. Record the actual nested render requested by
// Three's reflector, not just the decision to schedule a node update.
function pond() {
  const scene = new T.Scene(), plain = new T.MeshPhongNodeMaterial()
  const sheet = new T.Mesh(new T.PlaneGeometry(64,64).rotateX(-Math.PI/2),plain)
  scene.add(sheet)
  const ground = {cols:65,rows:65,spacing:1,heights:new Float32Array(65*65)}
  const {state} = new Simulation({...ground,zones:new Uint8Array(65*65)},12)
  const clearance = new Float32Array(65*65).fill(1)
  for (let z=28; z<=36; z++) clearance.fill(-1,z*65+28,z*65+37)
  const district = {ground,clearance,surface:new Float32Array(65*65)}
  const clock = {value:12}, twilight = {value:0}, moon = new T.Vector4(0,0,0,0)
  const reflect = reflection(scene,[sheet],moon,{district,clock,twilight})
  const camera = new T.OrthographicCamera(-32,32,32,-32,0.1,1500)
  camera.position.y = 800
  camera.rotation.x = -Math.PI/2
  const anchor = new T.Vector3(0,2,0)
  function select(enabled=true) { reflect(anchor,enabled,state) }
  select()
  let mirror
  sheet.material.emissiveNode.traverse(node=>{ if (node instanceof T.ReflectorNode) mirror = node })
  const passes = [], size = new T.Vector2(1000,1000), frame = new T.NodeFrame()
  let target = null, mrt = null
  frame.scene = scene
  frame.renderer = {
    getDrawingBufferSize:out=>out.copy(size),
    getMRT:()=>mrt, setMRT:next=>{ mrt=next },
    getRenderTarget:()=>target, setRenderTarget:next=>{ target=next },
    render:(_,view)=>passes.push({width:target.width,height:target.height,eye:view.position.clone(),target}),
  }
  function draw(seconds,view=camera) {
    motionTime(scene).value=seconds
    scene.updateMatrixWorld()
    view.updateMatrixWorld()
    frame.frameId++
    frame.camera = view
    frame.material = sheet.material
    if (sheet.material!==plain) frame.updateBeforeNode(mirror.reflector)
  }
  return {draw,select,sheet,plain,camera,clock,twilight,moon,passes,size,state,mirror}
}

test('projected shoreline, not patch size, controls render pixels and idle cadence while ripples keep moving',()=>{
  const {draw,sheet,camera,passes} = pond()
  draw(7.25)
  let wave
  sheet.material.normalNode.traverse(node=>{ if (node.isUniformNode && node.value===7.25) wave=node })
  draw(7.26)
  assert.equal(passes.length,1)
  assert.equal(wave.value,7.26)
  for (let i=1;i<60;i++) draw(7.25+i/60)
  const small = passes.length
  assert.ok(small>1 && small<10)
  camera.zoom = 5
  camera.updateProjectionMatrix()
  for (let i=0;i<60;i++) draw(8.25+i/60)
  assert.ok(passes.length-small>small && passes.length-small<60)
  assert.ok(passes[0].width<passes[small].width)
  assert.equal(passes[small].width,400)
  assert.equal(passes[small].target,passes[0].target)
})

test('camera cuts, portrait resize, and simulated sky changes never reuse the previous view',()=>{
  const {draw,camera,clock,twilight,moon,passes,size,mirror} = pond()
  draw(0)
  draw(0)
  assert.equal(passes.length,1)
  camera.position.x = 5
  draw(0)
  assert.equal(passes.at(-1).eye.x,5)
  camera.rotation.z = 0.3
  draw(0)
  assert.equal(passes.length,3)
  let disposed = false
  passes[0].target.addEventListener('dispose',()=>{ disposed=true })
  const portrait = new T.PerspectiveCamera(60,0.5,0.1,500)
  portrait.position.y = 6
  portrait.rotation.x = -Math.PI/2
  size.set(600,1200)
  draw(0,portrait)
  assert.ok(disposed)
  assert.equal(mirror.reflector.renderTargets.size,1)
  assert.equal(passes.at(-1).width,240)
  assert.equal(passes.at(-1).height,480)
  size.set(400,800)
  draw(0,portrait)
  assert.equal(passes.at(-1).height,320)
  clock.value += 0.1
  draw(0,portrait)
  clock.value -= 0.01
  draw(0,portrait)
  twilight.value = 1
  draw(0,portrait)
  moon.set(1,0,0,0.2)
  draw(0,portrait)
  assert.equal(passes.length,9)
})

test('quality off, changed water level, postcard rewind and a new simulation revision invalidate cached water',()=>{
  const {draw,select,sheet,plain,state,passes} = pond()
  draw(5)
  select(false)
  draw(5.01)
  assert.equal(sheet.material,plain)
  assert.equal(passes.length,1)
  select()
  draw(5.02)
  assert.equal(passes.length,2)
  sheet.position.y = 0.25
  select()
  draw(5.03)
  assert.equal(passes.at(-1).eye.y,-799.5)
  draw(2)
  state.revision++
  select()
  draw(2)
  assert.equal(passes.length,5)
})
