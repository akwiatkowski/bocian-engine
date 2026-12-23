import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate}=await vite.ssrLoadModule('/src/generate.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation,SEASON_DAY}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const {wildlife}=await vite.ssrLoadModule('/src/wildlife.ts')
const {lakeLife}=await vite.ssrLoadModule('/src/lakeLife.ts')
const {waterMotion}=await vite.ssrLoadModule('/src/waterMotion.ts')
const eye=new Vector3(0,3,0)

function sceneAt({water=[],waterways=[],roads=[]}) {
  const cols=49
  const district=generate({name:'River',sizeMeters:96,
    terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},water,waterways,roads,
    buildings:[],plots:[],rails:[],platforms:[],stations:[],wetlands:[],forests:[],forestLeaf:[],
    trees:[],grass:[],farmland:[],lamps:[],barriers:[],
  },'European')
  const scene=new Scene()
  const apply=surfaces(scene,district,new MeshPhongMaterial(),[])
  const sim=new Simulation({...district.ground,zones:district.zones,lake:district.lake,level:district.level,shore:district.shore},SEASON_DAY.autumn*24+12)
  const state={...sim.state,weather:{...sim.state.weather,rain:0}}
  const env=state.environment
  env.waterLevel.fill(0); env.ponding.fill(0); env.temperature.fill(12)
  env.ice.fill(0); env.snow.fill(0); env.rain.fill(0)
  apply(state)
  return {scene,district,state,apply,draw:waterMotion(scene,district)}
}

const lake={water:[[[-20,-20],[20,-20],[20,20],[-20,20]]]}
function positions(mesh) {
  const result=[]
  for (let i=0;i<mesh.count;i++) result.push(new Vector3().fromArray(mesh.instanceMatrix.array,16*i+12))
  return result
}

test('impacts expand in place on exposed liquid only, stop with snow or ice and return at the new waterline',()=>{
  const {scene,district,state,apply,draw}=sceneAt(lake)
  const rings=scene.getObjectByName('Rain rings'), env=state.environment
  state.weather.rain=10; env.rain.fill(10)
  draw(state,1,eye,[])
  const first=positions(rings), sizes=rings.instanceMatrix.array.slice(0,rings.count*16)
  assert.ok(first.length>50)
  for (const {x,y,z} of first) {
    const i=Math.round(z/2+24)*49+Math.round(x/2+24)
    assert.equal(district.landing[i],2)
    assert.ok(district.clearance[i]<0 && Math.abs(y-district.surface[i])<0.03)
  }
  draw(state,1.04,eye,[])
  const expanded=positions(rings).filter((p,i)=>{
    const start=first.findIndex(q=>q.equals(p))
    return start>=0 && rings.instanceMatrix.array[i*16]>sizes[start*16]
  })
  assert.ok(expanded.length>first.length*0.8)
  env.rain.fill(0)
  draw(state,1,eye,[])
  assert.equal(rings.count,0)
  env.rain.fill(10); env.temperature.fill(-5)
  draw(state,1,eye,[])
  assert.equal(rings.count,0)
  env.temperature.fill(3); env.ice.fill(0.35); state.revision++; apply(state)
  draw(state,1,eye,[])
  assert.equal(rings.count,0)
  env.ice.fill(0); env.waterLevel.fill(0.4); state.revision++; apply(state)
  draw(state,1,eye,[])
  assert.ok(positions(rings).some(p=>Math.abs(p.y-first[0].y-0.4)<0.001))
  assert.equal(scene.getObjectByName('River leaves').count,0)
})

test('wakes trail swimming wildlife, not airborne birds, old positions after a seek or frozen water',()=>{
  const {scene,district,state,draw}=sceneAt(lake)
  district.views=[{name:'Lake',feet:[0,-22],target:[0,0],yaw:0}]
  const animals=wildlife(scene,district), wakes=scene.getObjectByName('Duck wakes')
  const voices=animals(0.1,state,eye,false,false)
  const duck=voices.find(a=>a.kind==='duck' && !a.spread)
  assert.ok(duck)
  const start=duck.position.clone()
  draw(state,0,eye,[duck])
  animals(0.1,state,eye,false,false)
  const forward=duck.position.clone().sub(start)
  draw(state,0.1,eye,[duck])
  assert.ok(wakes.visible && wakes.count>0)
  for (const crest of positions(wakes)) {
    assert.ok(crest.distanceTo(duck.position)<2 && crest.sub(duck.position).dot(forward)<0)
  }
  duck.position.x+=0.1
  draw(state,0.2,eye,[{...duck,spread:1}])
  assert.equal(wakes.count,0)
  draw(state,0.3,eye,[duck])
  duck.position.x+=0.1
  draw({...state,hours:state.hours-24},0.4,eye,[duck])
  assert.equal(wakes.count,0)
  district.clearance.fill(0.05)
  duck.position.x+=0.1
  draw({...state,hours:state.hours-24},0.5,eye,[duck])
  assert.equal(wakes.count,0)
})

test('drift follows both arms of a mapped bend, replays at the same time and leaves no autumn rafts on the stream',()=>{
  const {scene,district,state,draw}=sceneAt({waterways:[{path:[[-48,0],[0,0],[0,48]],width:12}]})
  lakeLife(scene,district)(state,eye)
  assert.equal(scene.getObjectByName('Floating leaves').count,0)
  for (const name of ['River leaves','River foam']) {
    const mesh=scene.getObjectByName(name)
    draw(state,2,eye,[])
    const first=positions(mesh)
    draw(state,3,eye,[])
    const next=positions(mesh)
    for (const east of [true,false]) {
      const arm=first.filter(p=>east ? p.x< -12 : p.z>12 && p.z<46)
      assert.ok(arm.length>1)
      for (const p of arm) {
        const moved=next.find(q=>q.distanceTo(p)<1 && (east ? q.x-p.x : q.z-p.z)>0.6)
        assert.ok(moved && Math.abs(moved.y-p.y)<0.03)
      }
    }
    draw(state,8,new Vector3(400,4,0),[])
    assert.equal(mesh.count,0)
    draw(state,2,eye,[])
    assert.deepEqual(positions(mesh),first)
  }
  district.clearance.fill(0.05)
  draw(state,2,eye,[])
  assert.equal(scene.getObjectByName('River leaves').count,0)
  assert.equal(scene.getObjectByName('River foam').count,0)
})

test('eddies expand at the actual concrete supports, not every road segment, and stop on ice',()=>{
  const {scene,district,state,draw}=sceneAt({waterways:[{path:[[0,-48],[0,48]],width:26}],
    roads:[{path:[[-48,0],[48,0]],width:6,surface:'asphalt',highway:'residential'}]})
  const eddies=scene.getObjectByName('Pillar ripples')
  draw(state,0,eye,[])
  const first=positions(eddies)
  assert.ok(first.length>0)
  for (const p of first) {
    assert.ok(district.decks.some(deck=>deck.pillar?.some(([x,,z])=>Math.hypot(x-p.x,z-p.z)<1.3)))
    assert.ok(Math.abs(p.z)>=3)
  }
  draw(state,0.15,eye,[])
  assert.ok(Math.abs(positions(eddies)[0].z)>Math.abs(first[0].z))
  district.clearance.fill(0.05)
  draw(state,0.2,eye,[])
  assert.equal(eddies.count,0)
})
