import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const {generate} = await vite.ssrLoadModule('/src/generate.ts')

// A small stand beside a pond, at the same two-metre resolution as render3d.
// Keep the real scene schema; replace spatial layers so tests are independent of
// the particular buildings and paths in the current data export.
const source = JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
const size = 100, samples = size/2+1
const stand = Object.fromEntries(Object.entries(source).map(([k,v])=>[k,Array.isArray(v) ? [] : v]))
stand.sizeMeters=size
stand.terrain={cols:samples,rows:samples,resolution:2,heights:Array(samples*samples).fill(0)}
stand.forests=[[[-50,-50],[50,-50],[50,50],[-50,50]]]
stand.forestLeaf=['needleleaf']
stand.water=[[[-18,-20],[18,-20],[18,20],[-18,20]]]
stand.waterways=[{path:[[-50,0],[50,0]],width:6}]

const {Simulation, SEASON_DAY} = await vite.ssrLoadModule('/src/simulation/engine.ts')
const {surfaces} = await vite.ssrLoadModule('/src/surfaces.ts')
const {Scene, MeshPhongMaterial} = await import('three/webgpu')

test('a rotated house admits a walker only through its open door and unloads the interior from above',async()=>{
  const {Doors,obstacles}=await vite.ssrLoadModule('/src/doors.ts')
  const {Vector3}=await import('three/webgpu')
  const {default:Rapier}=await import('@dimforge/rapier3d-compat')
  await Rapier.init()
  const house={...source.buildings[0],kind:'house',name:null,footprint:[[-8,2],[-2,8],[8,-2],[2,-8]]}
  const district=generate({...stand,buildings:[house],forests:[],water:[],waterways:[]},'European')
  const home=district.entrances[0]
  const scene=new Scene()
  const world=new Rapier.World({x:0,y:0,z:0})
  try {
    obstacles(world,district.walls)
    const doors=new Doors(scene,world,district.entrances)
    world.step()
    const c=Math.cos(home.yaw),s=Math.sin(home.yaw)
    const point=(d,u=0)=>new Vector3(home.origin[0]+s*d+c*u,0,home.origin[1]+c*d-s*u)
    const shoulder=new Rapier.Cylinder(0.8,0.32)
    const hit=(d,u)=>world.intersectionWithShape(point(d,u),{x:0,y:0,z:0,w:1},shoulder)
    const closedCount=world.colliders.len()
    assert.ok(hit(0))
    doors.update(0,point(1.7),home.yaw)
    doors.toggle()
    doors.update(0.5,point(1.7),home.yaw)
    assert.ok(hit(0,1.3),'wall beside the opening must still block the walker')
    for(let d=1.2;d>=-1.2;d-=0.1) assert.ok(!hit(d),`obstructed at depth ${d}`)
    assert.ok(world.colliders.len()>closedCount,'the furnishings must be solid')
    doors.update(0,point(-1.6),home.yaw+Math.PI)
    assert.ok(doors.indoors)
    doors.toggle()
    doors.update(0.5,point(-1.6),home.yaw+Math.PI)
    assert.ok(hit(0),'can close the door from inside')
    assert.ok(doors.indoors)
    doors.toggle()
    doors.update(0.5,point(-1.6),home.yaw+Math.PI)
    assert.ok(!hit(0),'the walker can leave again')
    doors.reset()
    assert.ok(hit(0))
    assert.equal(world.colliders.len(),closedCount)
    assert.equal(scene.children.filter(child=>child.isGroup).length,0,'no indoor mesh retained after switching cameras')
  } finally { world.free() }
})

test('a crown or rock cannot span the entire map',()=>{
  const district = generate(stand,'European')
  let widest=0
  for (const {parts} of district.tiles) for (const data of [parts.blob,parts.leaves,parts.spruce,parts.needles]) {
    if (!data) continue
    // Scale is encoded by the length of each basis column of the instance matrix.
    for (let i=0;i<data.length;i+=13) for(let j=i;j<i+9;j+=3) {
      widest=Math.max(widest,Math.hypot(data[j],data[j+1],data[j+2]))
    }
  }
  assert.ok(widest>0 && widest<size/2,`largest crown or rock radius: ${widest} m`)
})

test('the same pond and running channel change walkability through winter, blizzard and thaw',()=>{
  const district = generate(stand,'European')
  const engine = new Simulation({...district.ground,zones:district.zones},SEASON_DAY.summer*24)
  const apply = surfaces(new Scene(),district,new MeshPhongMaterial(),[])
  const pond=20*samples+25, stream=25*samples+25
  const {landing,clearance} = district
  apply(engine.state)
  assert.equal(landing[pond],2)
  engine.seek(SEASON_DAY.winter*24)
  apply(engine.state)
  assert.equal(landing[pond],1)
  assert.equal(landing[stream],2)
  assert.ok(clearance[pond]>0 && clearance[stream]<0)
  engine.setScenario('blizzard')
  apply(engine.state)
  assert.equal(landing[stream],1)
  engine.seek(engine.state.hours+72)
  engine.setScenario('thaw')
  apply(engine.state)
  assert.equal(landing[pond],2)
  assert.equal(landing[stream],2)
})

// The second OSM way is reversed. Its joint must be a point on one smooth
// curve, not a sharp corner or a terminus for a short train.
const railway = {...stand, forests:[], water:[], waterways:[], rails:[
  {electrified:true, path:[[-60,0],[0,16]]},
  {electrified:true, path:[[60,0],[0,16]]},
]}
test('running rails meet tangentially and the train follows the bend through the way boundary',async()=>{
  const district = generate(railway,'European')
  assert.equal(district.routes.length,1)
  const {points} = district.routes[0]
  assert.equal(points[0],-50)
  assert.equal(points.at(-3),50)
  const apex = points.findIndex((x,i)=>i%3===0 && x===0)
  assert.equal(points[apex+2],16)
  for (const i of [apex-3,apex+3]) {
    const slope = (points[i+2]-16)/points[i]
    assert.ok(Math.abs(slope)<0.04,`kink at the summit: ${slope}`)
  }
  const {railTraffic} = await vite.ssrLoadModule('/src/trains.ts')
  const {Scene} = await import('three/webgpu')
  const drive = railTraffic(new Scene(),district)
  const view = district.views.find(v=>v.moving)
  drive(0)
  const [x,z] = view.target
  drive(5)
  assert.ok(view.target[0]>x && view.target[1]<z,'cab should advance around the curve')
  for (let t=6; t<60; t++) {
    drive(t)
    assert.ok(Math.abs(view.target[0])<50 && view.target[1]>0,'turnback must stay on the visible line')
  }
})

test('no electric service across an unpowered gap or an off-map excursion',()=>{
  const rails = [
    {electrified:true,path:[[-50,-25],[80,-25],[80,25],[50,25],[0,25]]},
    {electrified:false,path:[[0,25],[-50,25]]},
  ]
  const district = generate({...railway,rails},'European')
  assert.equal(district.routes.length,2)
  for (const {points} of district.routes) {
    for (let i=2; i<points.length; i+=3) {
      assert.equal(Math.sign(points[i]),Math.sign(points[2]))
      if (points[i]>0) assert.ok(points[i-2]>=0)
    }
  }
})
