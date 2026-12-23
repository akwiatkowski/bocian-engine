import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import * as T from 'three/webgpu'
import { reflector } from 'three/tsl'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const {resources,releaseResources} = await vite.ssrLoadModule('/src/resources.ts')
const {Underground} = await vite.ssrLoadModule('/src/underground.ts')
const {lens} = await vite.ssrLoadModule('/src/air.ts')

function observe(...assets) {
  const counts = assets.map(()=>0)
  for (const [i,asset] of assets.entries()) asset.addEventListener('dispose',()=>counts[i]++)
  return ()=>counts
}

test('districts retain shared primitives, material arrays, maps and render target attachments until the last owner',()=>{
  const west = new T.Scene(), east = new T.Scene()
  const geometry = new T.BoxGeometry(), map = new T.DataTexture()
  const target = new T.RenderTarget(8,8)
  const paint = new T.MeshBasicMaterial({map}), glass = new T.MeshBasicMaterial({map:target.texture})
  const doors = new T.InstancedMesh(geometry,[paint,glass,paint],2)
  doors.setColorAt(0,new T.Color(0xff0000))
  west.add(doors,new T.Mesh(geometry,paint))
  east.add(new T.Mesh(geometry,paint))
  east.background = map
  resources(east).own(target)
  resources(west).capture()
  resources(east).capture()
  const shared = observe(geometry,paint,map,target), local = observe(doors,glass)
  releaseResources(west)
  releaseResources(west)
  assert.deepEqual(local(),[1,1])
  assert.deepEqual(shared(),[0,0,0,0])
  assert.equal(east.children[0].material.map,map)
  releaseResources(east)
  assert.deepEqual(shared(),[1,1,1,1])
})

test('room unload releases detached meshes without releasing their district or retaining old rooms',()=>{
  const scene = new T.Scene(), geometry = new T.BoxGeometry()
  const wall = new T.MeshBasicMaterial(), district = observe(geometry,wall)
  scene.add(new T.Mesh(geometry,wall))
  resources(scene).capture()
  for (let i=0;i<3;i++) {
    const room = new T.Group(), map = new T.DataTexture()
    const furniture = new T.MeshLambertMaterial({map})
    const patches = new T.InstancedMesh(geometry,furniture,4)
    room.add(patches,new T.Mesh(geometry,furniture))
    resources(scene).attach(room)
    const released = observe(patches,furniture,map)
    room.removeFromParent()
    releaseResources(room)
    releaseResources(room)
    assert.deepEqual(released(),[1,1,1])
    assert.deepEqual(district(),[0,0])
  }
  releaseResources(scene)
  assert.deepEqual(district(),[1,1])
})

test('a suspended, detached underground visit is released even when the district unloads before reset',()=>{
  const district = {size:64,ground:{cols:2,rows:2,spacing:32,heights:new Float32Array(4)},
    entrances:[],subsurface:[{kind:'well',x:0,z:0,yaw:0}]}
  const level = new Underground(district,new T.Scene(),new T.Vector3(),0.3)
  resources(level.scene).capture()
  level.locate(false)
  level.enter({})
  const room = level.scene.children.find(child=>child.isMesh)
  const released = observe(room.geometry,room.material)
  level.suspend()
  room.removeFromParent()
  releaseResources(level.scene)
  assert.deepEqual(released(),[1,1])
  level.reset()
  assert.deepEqual(released(),[1,1])
})

test('late surfaces, shadow maps and reflector targets are released even if the mirror never appears on a mesh',()=>{
  const scene = new T.Scene(), sun = new T.DirectionalLight()
  const mirror = reflector({bounces:false})
  scene.add(sun,mirror.target)
  resources(scene).own(mirror)
  resources(scene).capture()
  const virtual = mirror._reflectorBaseNode
  const target = virtual.getRenderTarget(virtual.getVirtualCamera(new T.PerspectiveCamera()))
  sun.shadow.map = new T.RenderTarget(8,8)
  const mesh = new T.Mesh(new T.PlaneGeometry(),new T.MeshBasicMaterial())
  scene.add(mesh)
  const released = observe(target,sun.shadow.map,mesh.material,mesh.geometry)
  releaseResources(scene)
  releaseResources(scene)
  assert.deepEqual(released(),[1,1,1,1])
})

test('sharp and lazy blurred photo paths release their shared scene pass, effect targets and quad materials once',()=>{
  // Build real Three chains without initializing a GPU device or submitting a frame.
  const renderer = new T.WebGPURenderer({canvas:{width:8,height:8}})
  for (const effects of [false,true]) {
    const scene = new T.Scene()
    const select = lens(renderer,scene,new T.PerspectiveCamera(),effects)
    const sharp = select(0,10,0), blurred = select(0,10,2)
    const nodes = new Set([sharp.outputNode,blurred.outputNode])
    for (const node of nodes) for (const child of node.getChildren()) nodes.add(child)
    const graph = [...nodes]
    const pass = graph.find(node=>node.isPassNode)
    const bokeh = graph.find(node=>node._CoCRT)
    const builder = new T.NodeBuilder(blurred._quadMesh,renderer)
    bokeh.setup(builder)
    const blur = bokeh._CoCBlurredMaterial.colorNode
    blur.setup(builder)
    const assets = [sharp._quadMesh.material,blurred._quadMesh.material,pass.renderTarget,
      bokeh._CoCRT,bokeh._compositeRT,bokeh._compositeMaterial,blur._horizontalRT,blur._verticalRT,blur._material]
    if (effects) {
      const shade = graph.find(node=>node._aoRenderTarget), halo = graph.find(node=>node._renderTargetBright)
      halo.setup(builder)
      assets.push(shade._aoRenderTarget,shade._noiseNode.value,halo._renderTargetBright,
        halo._highPassFilterMaterial,halo._compositeMaterial,...halo._separableBlurMaterials,
        ...halo._renderTargetsHorizontal,...halo._renderTargetsVertical,
        bokeh.textureNode.renderTarget,bokeh.textureNode._quadMesh.material)
    }
    const released = observe(...assets)
    releaseResources(scene)
    releaseResources(scene)
    assert.deepEqual(released(),assets.map(()=>1))
  }
})
