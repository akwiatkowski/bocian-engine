import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate} = await vite.ssrLoadModule('/src/generate.ts')
const {Batch} = await vite.ssrLoadModule('/src/batch.ts')
const {lighting} = await vite.ssrLoadModule('/src/light.ts')
const {scenery} = await vite.ssrLoadModule('/src/scenery.ts')
const {surfaces} = await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation} = await vite.ssrLoadModule('/src/simulation/engine.ts')
const {CONTACT_HEIGHT,RAIL_TOP} = await vite.ssrLoadModule('/src/land/rail.ts')
const cols = 51
const world = {
  name:'Crossing',sizeMeters:100,terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},
  water:[],waterways:[],buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],
  forests:[],forestLeaf:[],trees:[],grass:[],farmland:[],lamps:[],barriers:[],
}
function simulation(district,hours=0) {
  const {ground,zones,shore,level,lake} = district
  return new Simulation({...ground,zones,shore,level,lake},hours)
}

test('a dead bulb leaves the post but gives no light; a passing storm cuts just one block and reconnects it',()=>{
  const district = generate({...world,lamps:[[1,5],[15,5],[-15,5],[30,5]]},'European')
  const windows = new Batch('European')
  for (const x of [-15,15]) windows.window(x,2,7,1,1,0.1,0x446677)
  district.tiles.push(...windows.finish().tiles)
  const scene = new Scene(), {state} = simulation(district)
  const {illumination} = scenery(scene,district,state)
  const light = lighting(scene,district.lights)
  const eye = new Vector3(1,2,5)
  function night(minute,wind) {
    state.environment.wind.fill(wind)
    state.environment.rain.fill(0)
    const sky = light(eye,eye,0,2,state,minute/60)
    illumination(sky.night,state,minute/60)
    const sources = [], bulbs = [], pools = [], panes = [], posts = []
    scene.traverseVisible(mesh=>{
      if (mesh.isPointLight && mesh.intensity>0) sources.push(mesh.position.x)
      if (!mesh.isInstancedMesh) return
      const {geometry,material} = mesh
      for (let i=0;i<mesh.count;i++) {
        const p = i*16, matrix = mesh.instanceMatrix.array, x = matrix[p+12]
        if (geometry.type==='CircleGeometry' && material.visible && material.opacity>0) pools.push(x)
        if (geometry.type!=='BoxGeometry') continue
        if (matrix[p+14]===5 && matrix[p+5]===4) posts.push(x)
        if (material.emissive?.r>0 && material.emissiveIntensity>0) bulbs.push(x)
        if (matrix[p+14]===7 && material.emissiveNode) panes.push(x)
      }
    })
    for (const xs of [sources,bulbs,pools,panes,posts]) xs.sort((a,b)=>a-b)
    return {sources,bulbs,pools,panes,posts}
  }
  const lit = [-15,15,30], posts = [-15,1,15,30]
  const before = night(0,0)
  assert.deepEqual(before,{sources:lit,bulbs:lit,pools:lit,panes:[-15,15],posts})
  assert.deepEqual(night(1,34),{sources:[-15],bulbs:[-15],pools:[-15],panes:[-15],posts})
  assert.deepEqual(night(2,0),before)
  assert.deepEqual(night(0,0),before)
})

test('local glaze thickens the conductor, snow settles above the shoe and thaw restores bare metal',()=>{
  const rails = [{path:[[-45,0],[45,0]],electrified:true}]
  const district = generate({...world,rails},'European')
  const scene = new Scene(), {state} = simulation(district)
  const {environment} = scenery(scene,district,state)
  const grid = state.environment
  const contacts = []
  scene.traverse(mesh=>{
    if (!mesh.isInstancedMesh || !mesh.material.isMeshPhongMaterial) return
    const matrix = mesh.instanceMatrix.array
    for (let i=0;i<mesh.count;i++) {
      const p = 16*i
      if (Math.abs(matrix[p+13]-CONTACT_HEIGHT-RAIL_TOP)>0.001) continue
      contacts.push({x:matrix[p+12],sample:()=>({height:matrix[p+5],y:matrix[p+13],blue:mesh.instanceColor.getZ(i)})})
    }
  })
  const west = contacts.find(w=>w.x < -15), east = contacts.find(w=>w.x > 15)
  const bare = east.sample()
  grid.wetness.fill(1)
  grid.snow.fill(0)
  for (let i=0;i<grid.temperature.length;i++) grid.temperature[i] = i%grid.cols<grid.cols/2 ? 6 : -4
  environment(state)
  const ice = east.sample()
  assert.deepEqual(west.sample(),bare)
  assert.ok(ice.height>bare.height && ice.blue>bare.blue)
  grid.snow.fill(0.25)
  environment(state)
  const cap = east.sample()
  assert.ok(cap.height>ice.height && cap.y>ice.y && cap.blue>ice.blue)
  assert.ok(Math.abs((cap.y-cap.height/2)-(ice.y-ice.height/2))<1e-5)
  grid.temperature.fill(8)
  environment(state)
  assert.deepEqual(east.sample(),bare)
})

test('routed floodwater fills the culvert opening beneath a still walkable road and recedes on replay',()=>{
  const road = {path:[[-50,0],[0,0],[50,0]],width:4,surface:'asphalt',highway:'residential'}
  const waterways = [{path:[[0,-50],[0,0],[0,50]],width:2}]
  const district = generate({...world,roads:[road],waterways},'European')
  const scene = new Scene(), water = []
  const apply = surfaces(scene,district,new MeshPhongMaterial(),water)
  const sim = simulation(district,195*24)
  const center = 25*cols+25
  const soffits = []
  for (const {parts:{box}} of district.tiles) {
    if (!box) continue
    for (let i=0;i<box.length;i+=13) {
      // A concrete roof spans both ditch banks and extends past both road edges.
      if (box[i+9]===0 && box[i+11]===0 && box[i]>waterways[0].width && box[i+8]>road.width)
        soffits.push(box[i+10]-box[i+4]/2)
    }
  }
  assert.equal(soffits.length,1,'no duplicate portals at shared road and stream nodes')
  apply(sim.state)
  const dry = district.surface[center]
  assert.ok(dry<soffits[0])
  sim.setScenario('flood')
  apply(sim.state)
  assert.ok(water[0].visible && water[0].geometry.attributes.position.getY(center)>soffits[0])
  assert.equal(district.landing[center],1)
  sim.resetWeather()
  apply(sim.state)
  assert.equal(district.surface[center],dry)
})
