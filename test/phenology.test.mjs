import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {plants,fieldsFor}=await vite.ssrLoadModule('/src/simulation/plants.ts')
const {agriculture,fieldColor}=await vite.ssrLoadModule('/src/fields.ts')

function growth(kind,day,heat,offsetDays=0) {
  return plants.growth(kind,{day,memory:{heat}},offsetDays)
}

test('heat history, species and individual timing separate leaf-out on the same day',()=>{
  const birch=growth('birch',117,155)
  assert.ok(birch.density>growth('oak',117,155).density)
  assert.ok(birch.density>growth('birch',117,85).density)
  assert.ok(birch.density>growth('birch',117,155,6).density)
  assert.ok(growth('fruit',117,155).bloom>0.5)
  assert.equal(growth('fruit',195,1180).fruit,1)
  assert.equal(growth('fruit',195,1180).bloom,0)
  assert.equal(growth('birch',27,145).density,0,'winter thaw is not spring')
})

test('the January heat reset neither strips needles nor sprouts a second crop',()=>{
  for (const kind of ['pine','spruce','birch','oak','alder','fruit','grass','sedge','flower',
    'wheat','rapeseed','potato','maize','meadow']) {
    for (const offset of [-8,8]) {
      const december=growth(kind,364,2100,offset), january=growth(kind,0,0,offset)
      for (const key of ['density','height','bloom','autumn','fruit']) {
        assert.equal(december[key],january[key],`${kind} ${key} at offset ${offset}`)
      }
    }
  }
  assert.ok(growth('spruce',10,0).density>0.9)
  assert.ok(growth('pine',10,0).density>0.9)
  assert.equal(growth('oak',10,0).density,0)
  assert.ok(growth('wheat',10,0).height>0)
  assert.equal(growth('maize',10,0).height,0)
})

test('harvest waits for both maturity and the field window; cut hay regrows',()=>{
  const standing=growth('wheat',212,980), harvested=growth('wheat',212,1200)
  assert.ok(standing.height>harvested.height && harvested.height>0)
  assert.equal(harvested.fruit,0)
  assert.ok(growth('wheat',212,1200,7).height>harvested.height)
  assert.ok(growth('wheat',195,1300).height>harvested.height)
  assert.ok(growth('rapeseed',195,1200).height<growth('maize',195,1200).height)
  assert.equal(growth('potato',255,1900).height,0)
  for (const day of [152,223]) {
    assert.ok(growth('meadow',day,750).height<growth('meadow',day-1,750).height)
    assert.ok(growth('meadow',day+20,750).height>growth('meadow',day,750).height)
  }
})

test('crop choice survives polygon reordering and tags override it without reseeding',()=>{
  const a=[[0,0],[20,0],[15,11],[0,0]], b=[[30,9],[42,8],[40,20]]
  const [first,second]=fieldsFor({farmland:[a,b]})
  const [other,rotated]=fieldsFor({farmland:[b,[a[1],a[0],a[2]]]})
  assert.deepEqual(other,second)
  assert.equal(rotated.crop,first.crop)
  assert.equal(rotated.offsetDays,first.offsetDays)
  const tagged=fieldsFor({farmland:[a,b],crops:['potatoes','corn']})
  assert.deepEqual(tagged.map(f=>f.crop),['potato','maize'])
  assert.equal(tagged[0].offsetDays,first.offsetDays)
})

test('nearby stalks respect the exact diagonal and the blocked grid strip, then become stubble in place',()=>{
  const field={crop:'wheat',offsetDays:0,ring:[[-8,-8],[8,-8],[-8,8]]}
  const ground={cols:9,rows:9,spacing:2,heights:new Float32Array(81)}
  const fieldIds=new Uint16Array(81).fill(1)
  for (let i=4;i<81;i+=9) fieldIds[i]=0
  const scene=new Scene(), eye=new Vector3(0,1.6,0)
  const update=agriculture(scene,{fields:[field],ground,fieldIds})
  const summer={day:195,memory:{heat:1100},revision:1,plants,weather:{windX:3,windZ:0},
    rewildSince:null,environment:{cols:1,rows:1,spacing:32,drought:[0],wind:[3],windX:[3],windZ:[0],wetness:[0],snow:[0],succession:[0],shade:[0]}}
  update(summer,eye)
  const stalks=scene.children.find(mesh=>mesh.count && mesh.instanceMatrix.array[5]>0.5)
  assert.ok(stalks,'standing grain should be visible')
  const matrices=stalks.instanceMatrix.array
  for (let i=0;i<stalks.count;i++) {
    const x=matrices[i*16+12], z=matrices[i*16+14]
    assert.ok(x>=-8 && z>=-8 && x+z<=0 && Math.abs(x)>=1,`misplaced stalk at ${x}, ${z}`)
  }
  const firstX=matrices[12], firstZ=matrices[14]
  const harvest={...summer,day:218,memory:{heat:1470},revision:2}
  update(harvest,eye)
  assert.ok(stalks.count && matrices[5]>0 && matrices[5]<0.2)
  assert.equal(matrices[12],firstX)
  assert.equal(matrices[14],firstZ)
  assert.notEqual(fieldColor(field,harvest),fieldColor(field,summer))
})
