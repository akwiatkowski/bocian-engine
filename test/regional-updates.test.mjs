import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {Scene, MeshPhongMaterial,Vector3} from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {surfaces}=await vite.ssrLoadModule('/src/surfaces.ts')
const {agriculture}=await vite.ssrLoadModule('/src/fields.ts')
const {Simulation}=await vite.ssrLoadModule('/src/simulation/engine.ts')
const {cell}=await vite.ssrLoadModule('/src/simulation/contracts.ts')

function meadow() {
  const cols=129,rows=33,n=cols*rows
  const ground={cols,rows,spacing:2,heights:new Float32Array(n),colors:new Uint32Array(n).fill(0x739157)}
  const zones=new Uint8Array(n)
  const district={ground,zones,surface:ground.heights.slice(),landing:new Uint8Array(n),clearance:new Float32Array(n),
    level:new Float32Array(n).fill(-1),shore:new Float32Array(n).fill(18),lake:new Uint8Array(n),decks:[],
    fields:[],fieldIds:new Uint16Array(n)}
  const state=new Simulation({...ground,zones},195*24).state
  return {state,district,grid:state.environment,scene:new Scene()}
}

test('a flood crossing a patch seam wets both sides; a colour change leaves both shorelines intact',()=>{
  const {scene,state,district,grid}=meadow()
  const water=[]
  const paint=surfaces(scene,district,new MeshPhongMaterial(),water)
  const middle=Math.floor(district.landing.length/2)
  const k=cell(grid,0,0)
  paint(state)
  grid.ponding[k]=0.5
  assert.equal(paint(state).patches,2)
  assert.equal(district.landing[middle],2)
  assert.equal(water.filter(m=>m.visible).length,2)
  const before=water.map(m=>m.geometry.index.version)
  const west=cell(grid,-60,0)
  grid.drought[west]=1-grid.drought[west]
  assert.equal(paint(state).patches,1)
  assert.deepEqual(water.map(m=>m.geometry.index.version),before)
  assert.equal(district.landing[middle],2)
  grid.ponding[k]=0
  paint(state)
  assert.equal(district.landing[middle],1)
  assert.ok(water.every(m=>!m.visible))
})

test('a remote shower leaves nearby stalks alone; a local shower tints them and a rewind restores them',()=>{
  const {scene,state,district,grid}=meadow()
  district.fieldIds.fill(1)
  district.fields.push({crop:'wheat',offsetDays:0,ring:[[-120,-30],[120,-30],[120,30],[-120,30]]})
  const update=agriculture(scene,district), eye=new Vector3(0,1.7,0)
  grid.wetness.fill(0)
  update(state,eye)
  const crop=scene.children[0]
  assert.ok(crop.count>0)
  const tint=crop.instanceColor, version=tint.version
  const dry=tint.array.slice(0,crop.count*3)
  grid.wetness[cell(grid,110,0)]=1
  update({...state,revision:state.revision+1},eye)
  assert.equal(tint.version,version)
  grid.wetness.fill(1)
  update({...state,revision:state.revision+2},eye)
  assert.notDeepEqual(tint.array.subarray(0,dry.length),dry)
  grid.wetness.fill(0)
  update(state,eye)
  assert.deepEqual(tint.array.subarray(0,dry.length),dry)
})
