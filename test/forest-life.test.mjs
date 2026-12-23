import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, PerspectiveCamera, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {forestGrowth, forestStage}=await vite.ssrLoadModule('/src/simulation/succession.ts')
const {YEAR}=await vite.ssrLoadModule('/src/simulation/models.ts')
const {environmentGrid}=await vite.ssrLoadModule('/src/simulation/environment.ts')
const {plants}=await vite.ssrLoadModule('/src/simulation/plants.ts')
const {vegetation}=await vite.ssrLoadModule('/src/foliage.ts')
const {Zone}=await vite.ssrLoadModule('/src/land/grid.ts')

const dominant={x:0,z:0,height:14,radius:3,species:'fruit',offsetDays:0}
const oak={x:-1,z:0,height:6,radius:2,species:'oak',offsetDays:0}
function stageYear(stage) {
  for (let year=0;year<100;year++) if (forestStage(dominant,year*YEAR).endsWith(stage)) return year
  assert.fail(`Missing ${stage}`)
}

test('a shaded oak keeps its growth rings when a taller neighbour dies, then competes with the next generation',()=>{
  const stand=forestGrowth([oak,dominant]), open=forestGrowth([oak])
  const death=stageYear('Standing deadwood'), birth=stageYear('Generation 2 · Sapling')
  function oakGrowth(year) {
    stand.seek(year)
    open.seek(year)
    return {light:stand.light[0],size:stand.scale[0],gain:stand.next[0]-stand.scale[0],openGain:open.next[0]-open.scale[0]}
  }
  const suppressed=oakGrowth(1), released=oakGrowth(death)
  assert.ok(suppressed.gain>0 && suppressed.gain<suppressed.openGain*0.6)
  assert.ok(released.light>suppressed.light)
  assert.ok(Math.abs(released.gain-released.openGain)<1e-6,'released crowns add a full annual ring')
  assert.ok(released.size<open.scale[0],'old shade cannot be undone by receiving more light today')
  const young=oakGrowth(birth+3), mature=oakGrowth(birth+30)
  assert.ok(mature.light<young.light && mature.gain<mature.openGain)
  assert.ok(mature.size>young.size && young.size>released.size)
  assert.deepEqual(oakGrowth(death),released)
  assert.deepEqual(oakGrowth(birth+30),mature)
  const reversed=forestGrowth([dominant,oak])
  reversed.seek(birth+30)
  assert.equal(reversed.scale[1],mature.size)
})

function clearing() {
  const scene=new Scene(), camera=new PerspectiveCamera(110,1,0.1,200)
  camera.position.set(0,1.6,6)
  const mesh=new InstancedMesh(new IcosahedronGeometry(),undefined,1)
  mesh.setMatrixAt(0,new Matrix4().makeTranslation(0,8,0))
  mesh.setColorAt(0,new Color(0x73913b))
  scene.add(mesh)
  const zones=new Uint8Array(33*33).fill(Zone.Forest)
  for (let row=0;row<33;row++) zones[row*33+20]=Zone.Road
  const ground={cols:33,rows:33,spacing:1,heights:new Float32Array(zones.length),zones}
  const environment=environmentGrid(ground)
  const draw=vegetation(scene,[{mesh,shape:'leaves',x:0,z:0,sites:Float32Array.of(0,0,4,0)}],
    {trees:[dominant],tiles:[],zones,ground})
  let revision=0
  return (year,x=0)=>{
    camera.position.x=x
    draw(camera,camera.position,1.6,{wind:false,foliage:24},{hours:year*YEAR,day:195,revision:++revision,
      plants,environment,rewildSince:null,memory:{heat:1350,damage:0}})
    function poses(name) {
      const part=scene.getObjectByName(name)
      return part.visible ? part.instanceMatrix.array.slice(0,part.count*16) : new Float32Array()
    }
    const upright=scene.children.some(part=>part!==mesh && part.visible && part.count>0)
    return {upright,logs:poses('Windthrow logs'),plates:poses('Root plates'),saplings:poses('Gap saplings')}
  }
}

test('the standing snag gives way to terrain-bound logs, exposed roots and a new understorey before canopy closure',()=>{
  const draw=clearing(), fall=stageYear('Decaying deadwood'), birth=stageYear('Generation 2 · Sapling')
  const snag=draw(fall-1), fresh=draw(fall), decayed=draw(birth-1)
  assert.ok(snag.upright && !snag.logs.length && !snag.plates.length)
  assert.ok(!fresh.upright && fresh.logs.length && fresh.plates.length && !fresh.saplings.length)
  for (let i=0;i<fresh.logs.length;i+=16) {
    assert.ok(fresh.logs[i+12]+Math.abs(fresh.logs[i+4])*0.5<4,'a windthrow must stop before the road')
    assert.ok(fresh.logs[i+13]>0 && fresh.logs[i+13]<0.5)
  }
  assert.ok(decayed.plates[5]<fresh.plates[5] && decayed.plates[5]>0)
  assert.ok(decayed.logs[13]<fresh.logs[13] && decayed.logs[13]>0)
  assert.ok(decayed.saplings[5]>draw(fall+3).saplings[5])
  assert.ok(Math.hypot(decayed.saplings[12],decayed.saplings[14])>1,'pioneers grow beside the former trunk')
  const turnover=draw(birth)
  assert.ok(!turnover.logs.length && !turnover.plates.length && turnover.saplings.length)
  const closed=draw(birth+24)
  assert.ok(closed.upright && !closed.saplings.length)
  assert.ok(!draw(fall,400).logs.length)
  assert.deepEqual(draw(fall),fresh)
  assert.deepEqual(clearing()(birth-1),decayed)
})
