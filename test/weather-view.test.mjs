import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Mesh, MeshPhongNodeMaterial, PlaneGeometry, Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({ server: { middlewareMode:true, hmr:false, watch:null } })
after(() => vite.close())
const { Simulation } = await vite.ssrLoadModule('/src/simulation/engine.ts')
const geography = {cols:3,rows:3,spacing:10,heights:new Float32Array(9),zones:new Uint8Array(9)}

test('sunrise moves the shadows and dims lamps between weather ticks; pause freezes both',async()=>{
  const {lighting,AUTO_LIGHT} = await vite.ssrLoadModule('/src/light.ts')
  const scene = new Scene()
  const light = lighting(scene,[[1,4,0]])
  const lamp = scene.children.find(child=>child.isPointLight)
  const sun = scene.children.find(child=>child.isDirectionalLight)
  const eye = new Vector3()
  const sim = new Simulation(geography,172*24+4) // low morning sun after midsummer sunrise
  const render = () => light(eye,eye,0,AUTO_LIGHT,sim.state,sim.hours)
  const snapshot = sim.state
  render()
  const sunrise = sun.position.clone(), brightness = lamp.intensity
  sim.speed = 1
  sim.update(0.5)
  render()
  assert.equal(sim.state,snapshot)
  assert.ok(sun.position.x>0 && sun.position.y>sunrise.y)
  assert.ok(lamp.intensity>0 && lamp.intensity<brightness)
  const paused = sun.position.clone()
  sim.speed = 0
  sim.update(30)
  render()
  assert.deepEqual(sun.position,paused)
  sim.seek(172*24+4)
  render()
  assert.deepEqual(sun.position,sunrise)
  assert.equal(lamp.intensity,brightness)
})

test('clock light follows the seasons and moves from east to west without overriding manual lighting',async()=>{
  const {lighting,AUTO_LIGHT} = await vite.ssrLoadModule('/src/light.ts')
  const light = lighting(new Scene(),[])
  const sim = new Simulation(geography)
  const eye = new Vector3()
  function at(day,hour,mode=AUTO_LIGHT) {
    sim.seek(day*24+hour)
    const {night,direction} = light(eye,eye,0,mode,sim.state,sim.hours)
    return {night,x:direction.x,y:direction.y}
  }
  assert.ok(at(172,7).x>0 && at(172,17).x<0)
  assert.ok(at(172,12).y>at(355,12).y)
  assert.ok(at(355,6).night>at(172,6).night)
  assert.ok(at(172,19.5).night<at(172,20).night)
  assert.ok(at(172,20).night<at(172,20.5).night)
  assert.equal(at(172,0,0).night,0)
  assert.equal(at(172,12,2).night,1)
  assert.equal(at(172,12,1).night,at(172,0,1).night)
})

test('night shadows follow the moon and crossing a cloud dims them even while paused',async()=>{
  const {lighting,AUTO_LIGHT} = await vite.ssrLoadModule('/src/light.ts')
  const {astronomy} = await vite.ssrLoadModule('/src/simulation/astronomy.ts')
  const scene = new Scene()
  const light = lighting(scene,[])
  const key = scene.children.find(child=>child.isDirectionalLight)
  const sim = new Simulation(geography,2*24) // full moon high above the southern horizon
  const {moon} = astronomy(sim.hours,sim.state.location)
  const center = new Vector3()
  const render = () => light(center,center,0,AUTO_LIGHT,sim.state,sim.hours)
  sim.state.environment.cloud.fill(0)
  sim.state.environment.cloud[5] = 1
  const {direction} = render()
  assert.ok(direction.dot(moon)>0.999)
  const clear = key.intensity
  assert.ok(clear>0)
  center.x = 10
  render()
  assert.ok(key.intensity<clear/2)
  sim.seek(18*24) // new moon below the horizon
  render()
  assert.equal(key.intensity,0)
})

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
