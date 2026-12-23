import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate}=await vite.ssrLoadModule('/src/generate.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {reflection}=await vite.ssrLoadModule('/src/reflection.ts')
const {waterMotion}=await vite.ssrLoadModule('/src/waterMotion.ts')
const {motionTime}=await vite.ssrLoadModule('/src/motionTime.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const eye=new Vector3(0,5,0)

function crossing(direction=1) {
  const cols=49
  const district=generate({name:'Crossing',sizeMeters:96,
    terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},water:[],
    waterways:direction ? [{path:[[0,-48*direction],[0,48*direction]],width:26}] : [],
    roads:[{path:[[-48,0],[48,0]],width:6,surface:'asphalt',highway:'residential'}],
    buildings:[],plots:[],rails:[],platforms:[],stations:[],wetlands:[],forests:[],forestLeaf:[],
    trees:[],grass:[],farmland:[],lamps:[],barriers:[],
  },'European')
  const scene=new Scene(), water=[]
  const reflect=reflection(scene,water)
  const apply=surfaces(scene,district,new MeshPhongMaterial(),water)
  const {state}=new Simulation({...district.ground,zones:district.zones,lake:district.lake,level:district.level,shore:district.shore},195*24)
  const grid=state.environment
  for (const field of [grid.waterLevel,grid.ponding,grid.rain,grid.ice,grid.snow,grid.windX,grid.windZ]) field.fill(0)
  grid.temperature.fill(14)
  apply(state)
  const draw=waterMotion(scene,district)
  function render(seconds,mirror=true) {
    motionTime(scene).value=seconds
    reflect(eye,mirror,state)
    draw(state,seconds,eye,[])
  }
  return {scene,water,grid,state,apply,render,district}
}

function crests(mesh) {
  const crests=[]
  for (let i=0;i<mesh.count;i++) {
    const matrix=mesh.instanceMatrix.array, p=16*i
    crests.push({x:matrix[p+12],z:matrix[p+14],yaw:Math.atan2(matrix[p+8],matrix[p+10])})
  }
  return crests
}

test('current reversal switches the shedding end of a bridge and the two wakes spin in opposite directions',()=>{
  for (const direction of [1,-1]) {
    const {scene,render,grid,apply,state}=crossing(direction)
    const foam=scene.getObjectByName('Eddy foam'), ripples=scene.getObjectByName('River ripples')
    render(0.25)
    const first=crests(foam), channel=crests(ripples)
    assert.ok(first.length>=4 && channel.length>10)
    assert.ok(first.every(p=>p.z*direction>3))
    assert.ok(channel.every(p=>Math.cos(p.yaw)*direction>0.99))
    render(0.35)
    const next=crests(foam)
    const spin=next.map((p,i)=>Math.sin(p.yaw-first[i].yaw))
    assert.ok(spin[0]*spin[1]<0)
    assert.ok(next.every((p,i)=>(p.z-first[i].z)*direction>0.05))
    grid.ice.fill(0.5); grid.snow.fill(0.5); state.revision++; apply(state); render(8)
    assert.equal(foam.count,0)
    assert.equal(ripples.count,0)
    grid.ice.fill(0); grid.snow.fill(0); state.revision++; apply(state); render(0.25,false)
    assert.deepEqual(crests(foam),first)
  }
})

test('bed depth follows the wet/dry contour and rising stage without moving the bed or changing navigation on draw',()=>{
  const {water,district,grid,state,apply,render}=crossing()
  const {waterDepth,position}=water[0].geometry.attributes
  const center=24*49+24, before=waterDepth.getX(center)
  assert.ok(before>0)
  assert.ok(waterDepth.array.some(d=>d<0))
  const bed=position.getY(center)-before
  grid.waterLevel.fill(0.35); state.revision++; apply(state)
  assert.ok(Math.abs(waterDepth.getX(center)-before-0.35)<1e-5)
  assert.ok(Math.abs(position.getY(center)-waterDepth.getX(center)-bed)<1e-5)
  const clearance=district.clearance.slice(), landing=district.landing.slice()
  render(6.75); render(1.2,false)
  for (let i=0;i<waterDepth.count;i++) assert.equal(waterDepth.getX(i),-clearance[i])
  assert.deepEqual(district.clearance,clearance)
  assert.deepEqual(district.landing,landing)
})

test('mirror and plain water replay the same wave phase and respond to wind even on a stationary camera',()=>{
  const {water,grid,state,render}=crossing()
  render(7.25)
  const mirror=water[0].material, calm=mirror.roughness
  const uniforms=new Set()
  mirror.normalNode.traverse(node=>{ if (node.isUniformNode) uniforms.add(node) })
  const phase=[...uniforms].find(node=>node.value===7.25)
  grid.windX.fill(-3); grid.windZ.fill(4); state.revision++
  render(12.5)
  assert.ok(mirror.roughness>calm)
  assert.ok([...uniforms].some(({value})=>value?.isVector2 && Math.hypot(value.x+0.6,value.y-0.8)<1e-6))
  assert.equal(phase.value,12.5)
  render(7.25,false)
  assert.notEqual(water[0].material,mirror)
  assert.equal(phase.value,7.25)
  const plain=new Set()
  water[0].material.colorNode.traverse(node=>{ if (node.isUniformNode) plain.add(node) })
  assert.ok(plain.has(phase))
})

test('a dry district has no water sheets or active spray even under heavy rain',()=>{
  const {scene,water,state,grid,render}=crossing(0)
  state.weather.rain=10; grid.rain.fill(10)
  render(1)
  assert.equal(water.length,0)
  for (const name of ['Rain rings','River ripples','Eddy foam','River foam']) assert.equal(scene.getObjectByName(name).visible,false)
})
