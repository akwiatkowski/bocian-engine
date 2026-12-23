import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { MeshPhongMaterial, Scene, Vector3 } from 'three/webgpu'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate} = await vite.ssrLoadModule('/src/generate.ts')
const {Cover} = await vite.ssrLoadModule('/src/batch.ts')
const {vegetation} = await vite.ssrLoadModule('/src/foliage.ts')
const {surfaces} = await vite.ssrLoadModule('/src/surfaces.ts')
const {Simulation, SEASON_DAY} = await vite.ssrLoadModule('/src/simulation/engine.ts')
const {lakeLife} = await vite.ssrLoadModule('/src/lakeLife.ts')
const {reflection} = await vite.ssrLoadModule('/src/reflection.ts')

const cols = 49
function pond() {
  const district = generate({
    name:'Pond',sizeMeters:96,terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},
    water:[[[-32,-32],[32,-32],[32,32],[-32,32]]],waterways:[],
    buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],forests:[],forestLeaf:[],
    trees:[],grass:[],farmland:[],lamps:[],barriers:[],
  },'European')
  const scene = new Scene(), water = []
  const sim = new Simulation({...district.ground,zones:district.zones,lake:district.lake,level:district.level,shore:district.shore})
  vegetation(scene,[],district)
  const ground = surfaces(scene,district,new MeshPhongMaterial(),water)
  const life = lakeLife(scene,district)
  let revision = 0
  function render(day,{level=0,ice=0,debris=0,temperature=16}={}) {
    sim.seek(day*24+12)
    const state = {...sim.state,revision:++revision,memory:{...sim.state.memory,iceDebris:debris}}
    const grid = state.environment
    grid.waterLevel.fill(level)
    grid.ponding.fill(0)
    grid.temperature.fill(temperature)
    grid.ice.fill(ice)
    grid.snow.fill(0)
    ground(state)
    life(state,new Vector3(0,2,0))
    return state
  }
  return {scene,district,water,life,render}
}

test('fall rafts and thaw fragments follow liquid water, disappear over ice, and replay independently of camera travel',()=>{
  const {scene,render,district,life} = pond()
  const leaves = scene.getObjectByName('Floating leaves'), floes = scene.getObjectByName('Ice floes')
  function poses(mesh) {
    const values = mesh.instanceMatrix.array.slice(0,mesh.count*16)
    assert.ok(mesh.visible && mesh.count>0)
    for (let i=12; i<values.length; i+=16) {
      const p = Math.floor(values[i]/2+24)+cols*Math.floor(values[i+2]/2+24)
      for (const k of [p,p+1,p+cols,p+cols+1]) {
        assert.ok(district.clearance[k]<0 && district.landing[k]===2)
        assert.ok(Math.abs(values[i+1]-district.surface[k])<0.04)
      }
    }
    return values
  }
  const fall = render(SEASON_DAY.autumn,{level:-0.6})
  const first = poses(leaves)
  assert.equal(floes.visible,false)
  life(fall,new Vector3(400,4,0))
  assert.equal(leaves.visible,false)
  life(fall,new Vector3(0,2,0))
  assert.deepEqual(poses(leaves),first)
  render(SEASON_DAY.autumn,{ice:0.36,debris:0.1})
  assert.equal(leaves.visible || floes.visible,false)
  render(70,{ice:0.085,debris:0.1,temperature:5})
  poses(floes)
  assert.equal(leaves.visible,false)
  render(70,{debris:0.1,temperature:-4})
  assert.equal(floes.visible,false)
  render(70,{temperature:6})
  assert.equal(floes.visible,false)
  render(SEASON_DAY.autumn,{level:-3})
  assert.equal(leaves.visible,false)
})

test('falling water shifts live reeds offshore and strands pads and their flowers; freezing closes the rest',()=>{
  const {scene,district,render} = pond()
  function active(kind) {
    const sites = []
    scene.traverse(mesh=>{
      if (mesh.userData.cover!==kind || !mesh.visible) return
      const {plant,waterline} = mesh.geometry.attributes
      for (let i=0; i<mesh.count; i++) {
        if (!waterline.getX(i)) continue
        const p = Math.round(plant.getX(i)/2+24)+cols*Math.round(plant.getZ(i)/2+24)
        sites.push(district.shore[p])
      }
    })
    return sites
  }
  render(160,{level:0.52})
  const high = active(Cover.Reed)
  const blossoms = active(Cover.WaterFlower).length
  assert.ok(blossoms>0 && active(Cover.Lily).length>=blossoms)
  render(160,{level:0.52,temperature:4})
  assert.deepEqual(active(Cover.WaterFlower),[])
  assert.ok(active(Cover.Lily).length>=blossoms)
  render(160,{level:-0.68})
  const low = active(Cover.Reed)
  const mean = sites=>sites.reduce((sum,d)=>sum+d,0)/sites.length
  assert.ok(mean(low)<mean(high)-1)
  assert.ok(active(Cover.WaterFlower).length<blossoms)
  render(160,{ice:0.32})
  assert.deepEqual(active(Cover.Lily),[])
  assert.deepEqual(active(Cover.WaterFlower),[])
})

test('local heat and runoff change water pigments in both reflection modes without following the eye',()=>{
  const {scene,render,water} = pond()
  const state = render(SEASON_DAY.summer)
  const grid = state.environment
  state.memory.heat = 1200
  grid.temperature.fill(26)
  grid.runoff.fill(0)
  grid.flow.fill(0)
  grid.flood.fill(0)
  const center = Math.floor(grid.runoff.length/2)
  grid.temperature[center-1] = 4
  grid.runoff[center+1] = 50
  const reflect = reflection(scene,water)
  function pigments(eye,mirror) {
    reflect(eye,mirror,state)
    let raster
    water[0].material.colorNode.traverse(node=>{
      if (node.isTextureNode && node.value.isDataTexture) raster = node.value.image.data
    })
    return raster.slice((center-1)*2,(center+2)*2)
  }
  const colors = pigments(new Vector3(0,3,0),false)
  const [cold,,warm,clear,fed,muddy] = colors
  assert.ok(cold<warm && warm<fed && clear<muddy)
  assert.deepEqual(pigments(new Vector3(23,3,0),true),colors)
  state.revision++
  state.memory.heat = 0
  const winter = pigments(new Vector3(0,3,0),true)
  assert.equal(winter[4],0)
  assert.equal(winter[5],muddy)
})
