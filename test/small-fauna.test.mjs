import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate}=await vite.ssrLoadModule('/src/generate.ts')
const {Cover}=await vite.ssrLoadModule('/src/batch.ts')
const {Grid}=await vite.ssrLoadModule('/src/land/grid.ts')
const {vegetation}=await vite.ssrLoadModule('/src/foliage.ts')
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const {smallFauna}=await vite.ssrLoadModule('/src/smallFauna.ts')

const eye=new Vector3(0,1.7,0)
const species=['Butterflies','Dragonflies','Frogs','Midges','Fireflies']

function lakeside() {
  const cols=49
  const district=generate({name:'Lakeside',sizeMeters:96,
    terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},
    water:[[[0,-42],[42,-42],[42,42],[0,42]]],waterways:[],
    farmland:[[[-42,-42],[-9,-42],[-9,-3],[-42,-3]]],crops:['meadow'],
    buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],forests:[],forestLeaf:[],
    trees:[],grass:[],lamps:[],barriers:[],
  },'European')
  const scene=new Scene(), flowers=[]
  vegetation(scene,[],district)
  scene.traverse(mesh=>{
    if (mesh.userData.cover!==Cover.Flower) return
    const plants=mesh.geometry.attributes.plant
    for (let i=0;i<mesh.count;i++) flowers.push([plants.getX(i),plants.getZ(i)])
  })
  const ground=surfaces(scene,district,new MeshPhongMaterial(),[])
  const draw=smallFauna(scene,district)
  const sim=new Simulation({...district.ground,zones:district.zones,shore:district.shore,
    lake:district.lake,level:district.level})
  let revision=0
  function climate(day=165,hour=12,{heat=720,humidity=0.95,soil=0.35,temperature=24,snow=0,ice=0,level=0}={}) {
    sim.seek(day*24+hour)
    const state={...sim.state,revision:++revision,memory:{...sim.state.memory,heat},weather:{...sim.state.weather,humidity}}
    const env=state.environment
    for (const [layer,value] of Object.entries({temperature,soil,snow,ice,waterLevel:level,
      ponding:0,wetness:0,rain:0,wind:1,cloud:0,drought:0})) env[layer].fill(value)
    ground(state)
    return state
  }
  function poses(name) {
    const mesh=scene.getObjectByName(name), points=[]
    if (mesh.visible) for (let i=0;i<mesh.count;i++) points.push(new Vector3().fromArray(mesh.instanceMatrix.array,16*i+12))
    return points
  }
  function frame(state,seconds=0,camera=eye) {
    draw(state,state.hours,seconds,camera)
    return Object.fromEntries(species.map(name=>[name,poses(name)]))
  }
  const grid=new Grid(cols,cols,district.ground.spacing)
  return {flowers,climate,frame,gap:grid.sample(district.clearance),shore:grid.sample(district.shore)}
}

test('summer flights follow actual flowers, hay cuts and open water; frogs keep to damp margins',()=>{
  const {climate,frame,flowers,gap,shore}=lakeside()
  const {Butterflies,Dragonflies,Frogs,Midges,Fireflies}=frame(climate())
  assert.ok(Butterflies.length && Dragonflies.length && Frogs.length && Midges.length)
  assert.equal(Fireflies.length,0)
  assert.ok(Butterflies.every(({x,z})=>flowers.some(([u,v])=>Math.hypot(u-x,v-z)<1.2)))
  assert.ok(Dragonflies.every(({x,z})=>gap(x,z)<0))
  assert.ok(Frogs.every(({x,z})=>gap(x,z)>0 && Math.abs(shore(x,z))<5.6))
  const uncut=frame(climate(143,12,{heat:580}))
  assert.ok(uncut.Butterflies.some(({x,z})=>x< -10 && z< -5))
  assert.equal(frame(climate(165,12,{heat:100})).Butterflies.length,0)
  const drained=frame(climate(165,12,{level:-3}))
  assert.equal(drained.Dragonflies.length+drained.Frogs.length,0)
})

test('June evening flashes, local temperature and moisture, snow and ice control activity',()=>{
  const {climate,frame}=lakeside()
  const dusk=frame(climate(165,21))
  assert.ok(dusk.Fireflies.length && dusk.Frogs.length)
  assert.equal(dusk.Butterflies.length+dusk.Dragonflies.length,0)
  assert.equal(frame(climate(165,2)).Fireflies.length,0)
  assert.equal(frame(climate(181,21)).Fireflies.length,0)
  const dry=frame(climate(165,21,{soil:0.06,humidity:0.15}))
  assert.equal(dry.Fireflies.length+dry.Frogs.length+dry.Midges.length,0)
  const state=climate(), env=state.environment
  const warm=frame(state).Dragonflies
  for (let i=0;i<env.temperature.length;i++) if (i%env.cols>(env.cols-1)/2) env.temperature[i]=2
  const local=frame(state)
  assert.ok(local.Butterflies.length && local.Dragonflies.length<warm.length)
  assert.ok(local.Dragonflies.every(({x})=>x<env.spacing/2+2))
  for (const cover of [{snow:0.12},{ice:0.24},{temperature:4}]) {
    for (const hour of [12,21]) assert.ok(Object.values(frame(climate(165,hour,cover))).every(points=>!points.length))
  }
})

test('motion stays near home, hops rise and land, and camera travel and calendar seeks leave no history',()=>{
  const {climate,frame}=lakeside()
  const state=climate(), first=frame(state)
  let low=first.Frogs[0].y, peak=low, landed=false
  for (let i=1;i<=50;i++) {
    const poses=frame(state,i/10)
    const y=poses.Frogs[0].y
    low=Math.min(low,y)
    peak=Math.max(peak,y)
    if (peak-low>0.15 && peak-y>0.15) landed=true
    for (const name of ['Butterflies','Dragonflies','Midges','Frogs']) {
      assert.ok(poses[name][0].distanceTo(first[name][0])<4)
    }
  }
  assert.ok(landed)
  const moving=frame(state,0.3)
  for (const name of ['Butterflies','Dragonflies','Midges']) assert.notDeepEqual(moving[name],first[name])
  assert.ok(Object.values(frame(state,15,new Vector3(0,300,0))).every(points=>!points.length))
  frame(climate(15))
  assert.deepEqual(frame(climate()),first)
})
