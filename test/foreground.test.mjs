import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, PerspectiveCamera, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate}=await vite.ssrLoadModule('/src/generate.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const {foreground}=await vite.ssrLoadModule('/src/foreground.ts')

function meadow() {
  const cols=49
  const district=generate({name:'Clearing',sizeMeters:96,
    terrain:{cols,rows:cols,resolution:2,heights:Array.from({length:cols*cols},(_,i)=>(i%cols)*0.18)},
    forests:[[[-44,-38],[-8,-38],[-8,38],[-44,38]]],forestLeaf:['mixed'],
    farmland:[[[9,-38],[40,-38],[40,38],[9,38]]],crops:['wheat'],
    buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],water:[],waterways:[],
    trees:[],grass:[],lamps:[],barriers:[],
  },'European')
  const scene=new Scene(),camera=new PerspectiveCamera()
  const ground=surfaces(scene,district,new MeshPhongMaterial(),[])
  const sim=new Simulation({...district.ground,zones:district.zones,shore:district.shore,
    lake:district.lake,level:district.level})
  sim.seek(165*24+12)
  const state={...sim.state,memory:{...sim.state.memory,heat:720}}
  const draw=foreground(scene,district)
  const group=scene.getObjectByName('Foreground')
  const layer=name=>group.getObjectByName(name)
  function climate(snow=0,ponding=0) {
    state.revision++
    const env=state.environment
    for (const [key,value] of Object.entries({snow,ponding,windX:4,windZ:-2,ice:0})) env[key].fill(value)
    ground(state)
  }
  climate()
  function walk(x=0,z=0,seconds=0,wind=false,walking=true,foliage=24) {
    camera.position.set(x,6,z)
    draw(camera,walking,seconds,state,{wind,foliage})
  }
  return {walk,group,layer,state,climate,district}
}

function poses(mesh) {
  const result=[]
  for (let i=0;i<mesh.count;i++) result.push(mesh.instanceMatrix.array.slice(16*i,16*i+16))
  return result
}

test('near detail stays on the terrain triangles and out of fields, floodwater and snow',()=>{
  const {walk,group,layer,climate,district}=meadow()
  walk(6)
  const grass=layer('Grass blades')
  assert.ok(grass.count>50)
  assert.ok(layer('Wildflowers').count>0)
  const {heights,cols,spacing}=district.ground
  for (const mesh of group.children) for (const m of poses(mesh)) {
    assert.ok(m[12]<9)
    const x=m[12]/spacing+24,z=m[14]/spacing+24
    const a=Math.floor(x)+Math.floor(z)*cols,u=x%1,v=z%1
    const y=u+v<=1 ? heights[a]*(1-u-v)+heights[a+1]*u+heights[a+cols]*v :
      heights[a+cols+1]*(u+v-1)+heights[a+1]*(1-v)+heights[a+cols]*(1-u)
    assert.ok(Math.abs(y-m[13])<0.00001)
  }
  walk(21)
  assert.ok(group.children.every(mesh=>!mesh.count))
  walk()
  const roots=poses(grass)
  climate(0.7); walk()
  assert.ok(group.children.every(mesh=>!mesh.count))
  climate(0,20); walk()
  assert.ok(group.children.every(mesh=>!mesh.count))
  climate(); walk()
  assert.deepEqual(poses(grass),roots)
})

test('wind and pressure leave the rooted poses intact without streaming new matrices on every draw',()=>{
  const {walk,layer}=meadow()
  const grass=layer('Grass blades')
  walk()
  const roots=poses(grass)
  const version=grass.instanceMatrix.version
  walk(0.1,0,0.01)
  walk(0.1,0,2,true)
  walk(0.1,0,3,false)
  assert.deepEqual(poses(grass),roots)
  assert.equal(grass.instanceMatrix.version,version)
})

test('pressure is local, recovers over elapsed time and cannot leak into a reused cell',async()=>{
  const {FootPressure}=await vite.ssrLoadModule('/src/grassWind.ts')
  const map=new FootPressure(3)
  map.press(0,0,0,0)
  map.press(1,0.3,0,0)
  map.press(2,0.6,0,0)
  assert.ok(map.at(0,0)>map.at(1,0) && map.at(1,0)>0)
  assert.equal(map.at(2,0),0)
  const held=map.at(0,0.1)
  map.press(0,0.45,0,0.1)
  assert.equal(map.at(0,0.1),held,'a lighter contact cannot cancel a stronger one')
  assert.ok(map.at(0,2)<0.01)
  map.press(0,0,0,2)
  assert.equal(map.at(0,2),1)
  map.forget(0)
  assert.equal(map.at(0,2),0)
  map.clear()
  assert.equal(map.at(1,0),0)
})

test('woodland floor, seasonal blooms and bounded walk-only batches',()=>{
  const {walk,group,layer,state}=meadow()
  walk(-22)
  for (const name of ['Fallen leaves','Pine needles','Moss','Twigs','Pebbles']) assert.ok(layer(name).count>0,name)
  const buffers=group.children.map(mesh=>mesh.instanceMatrix)
  for (let x=-40;x<=40;x+=2) {
    walk(x)
    for (const [index,mesh] of group.children.entries()) {
      assert.equal(mesh.instanceMatrix,buffers[index])
      assert.ok(mesh.count<=mesh.instanceMatrix.count && mesh.instanceMatrix.count<1000)
      for (const m of poses(mesh)) assert.ok(Math.hypot(m[12]-x,m[14])<6)
    }
  }
  walk()
  assert.ok(layer('Wildflowers').count>0)
  const summer=layer('Grass blades').count
  state.day=350; state.revision++; walk()
  assert.equal(layer('Wildflowers').count,0)
  assert.ok(layer('Grass blades').count<summer)
  walk(0,0,1,false,false)
  assert.equal(group.visible,false)
  walk(0,0,2,false,true,0)
  assert.equal(group.visible,false)
})
