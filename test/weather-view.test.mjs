import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Mesh, MeshPhongNodeMaterial, PlaneGeometry, Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const geography = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),zones:new Uint8Array(9)}

test('a seasonal seek changes the weather without rewinding a moving cab',async()=>{
  const { railTraffic } = await vite.ssrLoadModule('/src/trains.ts')
  const climate = new Simulation(geography,195*24)
  const points = new Float32Array([-180,0,0,0,0,0,180,0,0])
  const district = {routes:[{points,stop:-1}],views:[]}
  const drive = railTraffic(new Scene(),district)
  drive(0,climate.state)
  const cab = district.views[0]
  const departure = cab.target[0]
  drive(5,climate.state)
  const inMotion = cab.target[0]
  assert.ok(inMotion>departure)
  climate.seek(15*24)
  climate.setScenario('blizzard')
  drive(5,climate.state)
  assert.equal(cab.target[0],inMotion)
  drive(6,climate.state)
  assert.ok(cab.target[0]>inMotion)
})

test('a low eye reflects the lowered pond but not a flooded surface overhead',async()=>{
  const { reflection } = await vite.ssrLoadModule('/src/reflection.ts')
  const climate = new Simulation(geography,195*24)
  const eye = new Vector3(0,-0.1,0)
  const plain = new MeshPhongNodeMaterial()
  const pond = new Mesh(new PlaneGeometry(10,10).rotateX(-Math.PI/2),plain)
  const reflect = reflection(new Scene(),[pond])
  pond.position.y = -0.4
  reflect(eye,true,climate.state)
  assert.notEqual(pond.material,plain)
  pond.position.y = 0.6
  reflect(eye,true,climate.state)
  assert.equal(pond.material,plain)
})
