import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, PerspectiveCamera, Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {vegetation}=await vite.ssrLoadModule('/src/foliage.ts')
const {YEAR}=await vite.ssrLoadModule('/src/simulation/models.ts')
const {environmentGrid}=await vite.ssrLoadModule('/src/simulation/environment.ts')
const {forestStage}=await vite.ssrLoadModule('/src/simulation/succession.ts')
const {plants}=await vite.ssrLoadModule('/src/simulation/plants.ts')

function stand(points,shape='leaves') {
  const scene=new Scene(), camera=new PerspectiveCamera(100,1,0.1,100)
  const trees=points.map(([x,z])=>({x,z,height:10,radius:2,species:shape==='leaves' ? 'birch' : 'spruce',offsetDays:0}))
  const ground={cols:9,rows:9,spacing:10,heights:new Float32Array(81),zones:new Uint8Array(81)}
  const state={plants,environment:environmentGrid(ground),hours:0,day:195,memory:{heat:1350,damage:0},revision:0,rewildSince:null}
  const mesh=new InstancedMesh(new IcosahedronGeometry(),undefined,trees.length)
  const sites=new Float32Array(4*trees.length)
  for (const [i,{x,z}] of trees.entries()) {
    sites[i*4]=i
    mesh.setMatrixAt(i,new Matrix4().makeRotationY(0.7+i).scale(new Vector3(1.2,1.5,0.9)).setPosition(x,8,z))
    mesh.setColorAt(i,new Color(0x73913b+i))
  }
  scene.add(mesh)
  const draw=vegetation(scene,[{mesh,shape,x:0,z:0,sites}],{trees,tiles:[],ground,zones:ground.zones})
  const original=mesh.instanceMatrix.array.slice()
  camera.position.set(0,8,0)
  function view(foliage=20) {
    state.revision++
    draw(camera,camera.position,1.6,{foliage,wind:false},state)
  }
  view()
  const parts=scene.children.filter(m=>m!==mesh && m.isInstancedMesh && m.visible && m.count)
  const leaves=parts.find(m=>m.geometry.hasAttribute('tint')), wood=parts.find(m=>!m.geometry.hasAttribute('tint'))
  function check(expected) {
    assert.equal(leaves.visible,expected.length>0)
    assert.equal(wood.visible,expected.length>0)
    for (const part of [leaves,wood]) {
      const roots=[]
      for (let slot=0;slot<part.count;slot++) {
        const root=part.geometry.getAttribute('maturity').getX(slot)-1
        roots.push(root)
        assert.deepEqual(part.instanceMatrix.array.slice(slot*16,slot*16+16),original.slice(root*16,root*16+16))
        for (const name of ['plant','fork','cycle','tint']) {
          const detail=part.geometry.getAttribute(name), coarse=mesh.geometry.getAttribute(name)
          if (part===wood && name==='tint') continue
          for (let j=0;j<detail.itemSize;j++) assert.equal(detail.getComponent(slot,j),coarse.getComponent(root,j))
        }
      }
      assert.deepEqual(roots.sort((a,b)=>a-b),expected)
    }
    for (let i=0;i<mesh.count;i++) {
      const pose=mesh.instanceMatrix.array.slice(i*16,i*16+16), base=original.slice(i*16,i*16+16)
      if (expected.includes(i)) assert.notDeepEqual(pose,base)
      else assert.deepEqual(pose,base)
    }
  }
  return {view,check,camera,state,mesh,leaves,wood,trees}
}

test('range changes, turns and clipping planes keep exactly one matching detail pair per selected crown',()=>{
  const {view,check,camera}=stand([[0,-19],[0,-5],[0,-17],[0,-8],[0,-7],[0,6]])
  check([0,1,2,3,4])
  view(10); check([1,3,4])
  camera.far=3; camera.updateProjectionMatrix(); view(10); check([1])
  camera.far=100; camera.updateProjectionMatrix(); view(10); check([1,3,4])
  camera.rotation.y=Math.PI; view(10); check([5])
  camera.rotation.y=0; view(); check([0,1,2,3,4])
  view(0); check([])
  view(); check([0,1,2,3,4])
  camera.position.x=150; view(); check([])
})

test('a short walk only changes the coarse transition band, without compounding its scale',()=>{
  const {view,check,camera,mesh,leaves}=stand([[0,-5],[1,-17],[-1,-6]],'spruce')
  const start=mesh.instanceMatrix.array.slice()
  const axes=mesh.geometry.getAttribute('axisX').data
  const detail=[leaves.instanceMatrix,leaves.geometry.getAttribute('plant'),leaves.geometry.getAttribute('tint'),
    leaves.geometry.getAttribute('fork').data,leaves.geometry.getAttribute('axisX').data]
  const versions=detail.map(attr=>attr.version)
  for (const attr of [axes,mesh.instanceMatrix,...detail]) attr.clearUpdateRanges()
  camera.position.z=0.4; view()
  assert.deepEqual(mesh.instanceMatrix.array,start)
  camera.position.z=0.6; view()
  assert.notDeepEqual(mesh.instanceMatrix.array,start)
  for (const attr of [mesh.instanceMatrix,axes]) assert.deepEqual(attr.updateRanges,[{start:16,count:16}])
  for (let step=0;step<24;step++) {
    camera.position.z=step%2 ? 0 : -0.75
    view(); check([0,1,2])
  }
  assert.deepEqual(mesh.instanceMatrix.array,start)
  assert.deepEqual(detail.map(attr=>attr.version),versions)
  camera.position.z=4; view(); check([0,2])
  camera.position.z=0; view(); check([0,1,2])
  assert.deepEqual(mesh.instanceMatrix.array,start)
})

test('a stationary viewpoint tracks storm deflection, bare branches, ageing and rewind',()=>{
  const {view,check,camera,state,leaves,wood,trees}=stand([[0,0]])
  camera.position.z=7; view(10); check([0])
  state.memory.damage=1; view(10); check([])
  state.memory.damage=0; view(10); check([0])
  state.day=350; view(10)
  assert.equal(leaves.visible,false)
  assert.equal(wood.visible,true)
  state.day=195; view(10); check([0])
  const decay=Array.from({length:100},(_,year)=>year).find(year=>forestStage(trees[0],year*YEAR).endsWith('Decaying deadwood'))
  assert.ok(decay>0)
  state.hours=decay*YEAR; view(10); check([])
  state.hours=0; view(10); check([0])
})
