import {after,test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Scene,Vector3} from 'three/webgpu'
import {createServer} from 'vite'
import {readFileSync} from 'node:fs'
import {gunzipSync} from 'node:zlib'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {generate}=await vite.ssrLoadModule('/src/generate.ts')
const {hierarchy}=await vite.ssrLoadModule('/src/hierarchy.ts')
const {BLOCK}=await vite.ssrLoadModule('/src/batch.ts')

test('parent blocks swap as a unit at negative seams, with a return band, including overhead zoom',()=>{
  const scene=new Scene(), blocks=hierarchy(scene), eye=new Vector3(-1,0,-1)
  const far=new Group(), near=new Group(), next=new Group()
  blocks.attach({x:-BLOCK/2,z:-BLOCK/2,layer:'proxy'},far)
  blocks.attach({x:-24,z:-24,layer:'detail'},near)
  blocks.attach({x:-120,z:-120,layer:'detail'},next)
  assert.equal(near.parent,next.parent)
  for(const [distance,coarse] of [[0,false],[207,false],[280,true],[207,true],[150,false]]) {
    blocks.update(eye,distance)
    assert.equal(far.parent.visible,coarse)
    assert.equal(near.parent.visible,!coarse)
  }
  eye.x=300
  blocks.update(eye,0)
  assert.equal(near.parent.visible,false)
})

test('distant village keeps its skyline and forest roots but submits fewer faces, limbs and crowns',()=>{
  const source=JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
  const world=Object.fromEntries(Object.entries(source).map(([k,v])=>[k,Array.isArray(v)?[]:v]))
  world.sizeMeters=200
  world.terrain={cols:101,rows:101,resolution:2,heights:Array(101**2).fill(0)}
  world.forests=[[[-98,-98],[-10,-98],[-10,98],[-98,98]]]
  world.forestLeaf=['needleleaf']
  world.buildings=[20,45,68].map(x=>({kind:'house',footprint:[[x,10],[x+10,10],[x+10,22],[x,22]]}))
  const {tiles}=generate(world,'European')
  const parents=tiles.filter(t=>t.layer==='proxy'), children=tiles.filter(t=>t.layer==='detail')
  assert.ok(tiles.some(t=>t.layer==='skyline' && t.parts.face?.length))
  assert.ok(parents.some(t=>t.parts.face?.length>=240))
  function roots(tiles) {
    const ids=[]
    for (const tile of tiles) for(const key of ['spruce','leaves','needles']) {
      const sites=tile.sites?.[key]
      if(sites) for(let i=0;i<sites.length;i+=4) ids.push(sites[i])
    }
    return ids
  }
  const fine=roots(children), coarse=roots(parents)
  assert.ok(coarse.length>10 && fine.length>=3*coarse.length)
  assert.deepEqual(new Set(fine),new Set(coarse))
  const parts=tiles=>tiles.reduce((n,t)=>n+Object.values(t.parts).reduce((sum,p)=>sum+p.length,0),0)
  assert.ok(parts(parents)<parts(children)/3)
})
