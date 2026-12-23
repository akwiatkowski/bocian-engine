import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { PerspectiveCamera, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null,ws:false},optimizeDeps:{noDiscovery:true}})
after(()=>vite.close())
const {foreground}=await vite.ssrLoadModule('/src/foreground.ts')
const {plants}=await vite.ssrLoadModule('/src/simulation/plants.ts')

function clearing() {
  const cols=49,count=cols*cols
  const heights=Float32Array.from({length:count},(_,i)=>0.03*(i%cols)+0.01*Math.floor(i/cols))
  const ground={cols,rows:cols,spacing:1,heights}
  const district={ground,trees:[],surface:heights.slice(),zones:new Uint8Array(count),fieldIds:new Uint16Array(count),
    landing:new Uint8Array(count).fill(1),clearance:new Float32Array(count).fill(1)}
  const environment={...ground,windX:new Float32Array(count).fill(3),windZ:new Float32Array(count).fill(-2),
    succession:new Float32Array(count),drought:new Float32Array(count)}
  const state={plants,day:165,memory:{heat:720},environment,revision:1}
  return {state,district}
}

function view(district) {
  const scene=new Scene(),draw=foreground(scene,district)
  const layers=scene.getObjectByName('Foreground').children
  return {draw,layers}
}

// Draw order can change when a departing instance leaves a hole in a batch.
function poses(mesh) {
  const result=[]
  for (let i=0;i<mesh.count;i++) {
    const matrix=mesh.instanceMatrix.array.subarray(i*16,i*16+16)
    const tint=mesh.instanceColor.array.subarray(i*3,i*3+3)
    result.push([...matrix,...tint])
  }
  return result.sort((a,b)=>a[12]-b[12] || a[14]-b[14])
}

test('rolling batches match full rescatters, including terrain, fading, tint and pressure history',()=>{
  const {district,state}=clearing()
  const {succession,drought}=state.environment
  for (let i=0;i<succession.length;i++) {
    if (i%49<23) succession[i]=1
    if (i%49===28) district.fieldIds[i]=1
    if (i%49===32) district.clearance[i]=-1
    drought[i]=i%13/13
  }
  const rolling=view(district),full=view(district),camera=new PerspectiveCamera()
  let frame=0
  function walk(x,z,foliage=24) {
    camera.position.set(x,5,z)
    const quality={foliage,wind:true},seconds=++frame/30
    rolling.draw(camera,true,seconds,state,quality)
    full.draw(camera,true,seconds,{...state,revision:frame},quality)
    for (const [i,mesh] of rolling.layers.entries()) {
      assert.equal(mesh.visible,full.layers[i].visible)
      assert.deepEqual(poses(mesh),poses(full.layers[i]),`${mesh.name} at ${x}, ${z}`)
    }
  }
  for (const [x,z] of [[-2,-1.2],[-1.6,-1.2],[-1.6,-0.8],[-1.2,-0.4],[0.4,0.8],[0,0.4],[3.6,-2]]) walk(x,z)
  walk(3.2,-2.4,12)
  walk(2.8,-2,12)
  walk(2.4,-2)
  for (let i=0;i<district.surface.length;i++) district.surface[i]+=0.09
  state.revision++
  walk(2.4,-2)
  walk(2,-2)
  walk(2.4,-2)
  district.surface.set(district.ground.heights)
  state.revision++
  walk(23,0)
  walk(22.6,0.4)
  walk(-2,0)
})

test('a step samples only the incoming strip and never transfers footprints to newly exposed grass',()=>{
  const {district,state}=clearing()
  const camera=new PerspectiveCamera(),rolling=view(district),fresh=view(district)
  const quality={foliage:24,wind:false}
  const sampled=[]
  state.environment.succession=new Proxy(state.environment.succession,{
    get(field,index) { sampled.push(Number(index));return field[index] },
  })
  rolling.draw(camera,true,0,state,quality)
  sampled.length=0
  camera.position.x=0.4
  rolling.draw(camera,true,0.01,state,quality)
  assert.equal(sampled.length,29)
  assert.ok(sampled.every(index=>index%49===30)) // New column at 6 m east, jittered by at most 0.2 m.
  for (let step=2;step<=20;step++) {
    camera.position.x=step*0.4
    rolling.draw(camera,true,step*0.01,state,quality)
  }
  fresh.draw(camera,true,0.2,state,quality)
  const ahead=mesh=>poses(mesh).filter(pose=>pose[12]>camera.position.x+1)
  const grass=layers=>layers.find(mesh=>mesh.name==='Grass blades')
  assert.deepEqual(ahead(grass(rolling.layers)),ahead(grass(fresh.layers)))
})
