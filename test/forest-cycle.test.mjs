import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Color, IcosahedronGeometry, InstancedMesh, Matrix4, PerspectiveCamera, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {YEAR}=await vite.ssrLoadModule('/src/simulation/models.ts')
const {forestStage,siteGrowth,treeAge}=await vite.ssrLoadModule('/src/simulation/succession.ts')
const {environmentGrid}=await vite.ssrLoadModule('/src/simulation/environment.ts')
const {plants}=await vite.ssrLoadModule('/src/simulation/plants.ts')
const {vegetation}=await vite.ssrLoadModule('/src/foliage.ts')

const tree=Object.freeze({x:0,z:0,height:10,radius:2,species:'birch',offsetDays:0})
const summer={day:195,memory:{heat:1350,damage:0},plants}
function stageYear(stage) {
  for (let year=0;year<=180;year++) if (forestStage(tree,year*YEAR)===stage) return year
  assert.fail(`Never reached ${stage}`)
}

test('a stand thins, dies, decays, recruits and repeats on direct seeks without seasonal resurrection',()=>{
  const dying=stageYear('Generation 1 · Senescent')
  const death=stageYear('Generation 1 · Standing deadwood')
  const decay=stageYear('Generation 1 · Decaying deadwood')
  const birth=stageYear('Generation 2 · Sapling')
  assert.ok(dying<death && death<decay && decay<birth)
  const growth=year=>siteGrowth(tree,{...summer,hours:year*YEAR},0)
  const mature=growth(dying-1)
  assert.ok(mature.density>growth(death-2).density && growth(death-2).density>0)
  for (const year of [death,decay,birth-1]) {
    const {density,bloom,fruit}=growth(year)
    assert.deepEqual([density,bloom,fruit],[0,0,0])
    assert.equal(treeAge(tree,year*YEAR),treeAge(tree,death*YEAR))
  }
  assert.equal(treeAge(tree,birth*YEAR),0)
  assert.ok(growth(birth+3).density>0)
  assert.equal(growth(birth+3).fruit,0)
  assert.ok(growth(birth+20).fruit>0)
  assert.equal(siteGrowth(tree,{...summer,day:345,hours:(birth+20)*YEAR},0).density,0)
  assert.equal(treeAge(tree,stageYear('Generation 3 · Sapling')*YEAR),0)
  assert.deepEqual(growth(dying-1),mature)
  assert.match(forestStage({...tree,species:'oak'},death*YEAR),/Mature/)
})

// A real instance three metres above its fork. Observe the rendered LOD cut
// rather than depending on the internal light or age attributes.
function stand(neighbours=[]) {
  const scene=new Scene(), camera=new PerspectiveCamera(110,1,0.1,100)
  camera.position.set(0,1.6,6)
  const mesh=new InstancedMesh(new IcosahedronGeometry(),undefined,1)
  mesh.setMatrixAt(0,new Matrix4().makeTranslation(0,7,0))
  mesh.setColorAt(0,new Color(0x73913b))
  scene.add(mesh)
  const ground={cols:3,rows:3,spacing:10,heights:new Float32Array(9),zones:new Uint8Array(9)}
  const environment=environmentGrid(ground)
  const district={trees:[tree,...neighbours],ground,tiles:[]}
  const draw=vegetation(scene,[{mesh,shape:'leaves',x:0,z:0,sites:Float32Array.of(0,0,4,0)}],district)
  let revision=0
  return (year,foliage)=>{
    const state={...summer,environment,hours:year*YEAR,rewildSince:null,revision:++revision}
    draw(camera,camera.position,1.6,{wind:false,foliage},state)
    return scene.children.some(part=>part!==mesh && part.visible && part.count>0)
  }
}

test('overlapping taller neighbours slow crown expansion across a spatial bucket boundary',()=>{
  const open=stand(), shaded=stand([{...tree,x:-1,height:17,radius:3}])
  const short=stand([{...tree,x:-1,height:7,radius:3}])
  assert.ok(open(0,8.35) && shaded(0,8.35))
  assert.equal(open(15,8.35),false,'the growing crown passes the detail radius')
  assert.equal(short(15,8.35),false)
  assert.equal(shaded(15,8.35),true,'the suppressed crown stays closer to its fork')
})

test('a stationary camera loses rotten branches, sees a new low crown, and rewinds to the original stand',()=>{
  const draw=stand(), birth=stageYear('Generation 2 · Sapling')
  assert.equal(draw(0,7),false)
  assert.equal(draw(stageYear('Generation 1 · Standing deadwood'),20),true)
  assert.equal(draw(birth-1,20),false)
  assert.equal(draw(birth+8,7),true)
  assert.equal(draw(birth+25,7),false)
  assert.equal(draw(0,7),false)
  assert.equal(draw(0,20),true)
})
