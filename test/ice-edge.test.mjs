import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, MeshPhongMaterial } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate} = await vite.ssrLoadModule('/src/generate.ts')
const {surfaces} = await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation} = await vite.ssrLoadModule('/src/simulation/engine.ts')

// A single terrain patch, with a stream through the middle of a pond.
const cols = 31, center = 15*cols+15
const world = {
  name:'Crossing',sizeMeters:60,terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},
  water:[[[-14,-16],[14,-16],[14,16],[-14,16]]],waterways:[{path:[[-30,0],[30,0]],width:6}],
  buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],forests:[],forestLeaf:[],
  trees:[],grass:[],farmland:[],lamps:[],barriers:[],
}

test('deep channel reopens on thaw even if banks stay snow-covered; replay restores the same visible ice',()=>{
  const district = generate(world,'European')
  const scene = new Scene()
  const apply = surfaces(scene,district,new MeshPhongMaterial(),[])
  const simulation = new Simulation({...district.ground,zones:district.zones})
  const state = simulation.state
  const environment = {...state.environment,ice:state.environment.ice.slice(),snow:state.environment.snow.slice()}
  const position = scene.children[0].geometry.attributes.position
  const pond = center-4*cols
  function freeze(ice,snow) {
    environment.ice.fill(ice)
    environment.snow.fill(snow)
    apply({...state,environment})
    for (const i of [pond,center]) {
      const submerged = position.getY(i)<district.level[i]+state.memory.waterLevel
      assert.equal(district.landing[i]===2,submerged)
      assert.equal(district.clearance[i]<0,submerged)
    }
  }
  freeze(0.42,0.65)
  const frozen = position.getY(center)
  assert.equal(district.landing[center],1)
  freeze(0.18,0.45)
  assert.equal(district.landing[center],2)
  assert.equal(district.landing[pond],1)
  freeze(0,0.4)
  assert.equal(district.landing[pond],2)
  freeze(0.42,0.65)
  assert.equal(position.getY(center),frozen)
})

test('flood covers low banks, not dry districts below the survey datum',()=>{
  const terrain = {...world.terrain,heights:Array(cols*cols).fill(-7)}
  for (const waterways of [world.waterways,[]]) {
    const district = generate({...world,water:[],waterways,terrain},'European')
    const scene = new Scene()
    const apply = surfaces(scene,district,new MeshPhongMaterial(),[])
    const {state} = new Simulation({...district.ground,zones:district.zones},195*24)
    const bank = center+2*cols // 4 m off centre, 1 m above the surveyed river edge in plan
    function stage(waterLevel) {
      state.environment.waterLevel.fill(waterLevel)
      state.environment.ponding.fill(0)
      apply({...state,memory:{...state.memory,waterLevel}})
      assert.equal(district.landing[0],1)
      assert.ok(district.clearance[0]>0)
    }
    stage(0.65)
    assert.equal(district.landing[bank],waterways.length ? 2 : 1)
    stage(-0.5)
    assert.equal(district.landing[bank],1)
  }
})
