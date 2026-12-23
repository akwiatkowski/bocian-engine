import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const { wildlife }=await vite.ssrLoadModule('/src/wildlife.ts')
const { Simulation }=await vite.ssrLoadModule('/src/simulation/engine.ts')
const { Zone }=await vite.ssrLoadModule('/src/land/grid.ts')

function wetland(support) {
  const size=96, cols=49, length=cols*cols
  const ground={cols,rows:cols,spacing:2,heights:new Float32Array(length)}
  const zones=new Uint8Array(length)
  const map={name:'Wetlands',size,ground,zones,views:[{name:'Lake',feet:[0,0],target:[0,30],yaw:0}],
    walls:[],trunks:new Float32Array(),decks:[],fields:[],fieldIds:new Uint16Array(length),
    clearance:new Float32Array(length).fill(1),surface:new Float32Array(length),lights:[],obstacles:[],chimneys:[]}
  if (support==='roof') {
    map.obstacles.push({x:8,z:7,height:6,ring:[[2,1],[2,13],[14,13],[14,1]]})
    map.chimneys.push([10,8,7])
  } else if (support==='lamp') map.lights.push([6,4,10])
  else zones.fill(Zone.Farm)
  const sim=new Simulation({...ground,zones},0)
  const scene=new Scene(), draw=wildlife(scene,map), eye=new Vector3(0,1.7,0)
  function birds(dt) {
    return draw(dt,sim.state,eye,false,false).filter(v=>v.kind==='stork')
  }
  function seek(day,hour=12) {
    sim.seek(day*24+hour)
    sim.state.environment.wind.fill(1)
    sim.state.environment.rain.fill(0)
    return birds(0)
  }
  return {birds,seek,map,scene}
}

function snapshot(birds) {
  return birds.map(a=>[a.id,...a.position.toArray(),a.spread,a.feed,a.scale,a.heading])
}

test('the same roof pair returns north without chicks, raises a brood and leaves with it',()=>{
  const {seek,birds,scene}=wetland('roof')
  const pair=seek(115,0).filter(a=>a.position.y>0)
  assert.equal(pair.length,2)
  const adults=pair.map(a=>a.id)
  const nest=pair[1].position.clone()
  assert.ok(Math.abs(nest.x-8)<0.01 && nest.z===7 && nest.y>8)
  const spring=snapshot(pair)
  const chicks=seek(147,0).filter(a=>a.position.distanceTo(nest)<1 && !adults.includes(a.id))
  assert.equal(chicks.length,3)
  const family=[...adults,...chicks.map(a=>a.id)]
  const small=chicks.map(a=>a.scale)
  const grown=seek(185,0).filter(a=>family.includes(a.id))
  assert.equal(grown.length,5)
  assert.ok(grown.slice(2).every((a,i)=>a.scale>small[i] && a.spread===0))
  function passing(day,season) {
    seek(day)
    const seen=new Set()
    for (let frame=0;frame<100;frame++) for (const a of birds(0.15)) {
      if (!family.includes(a.id)) continue
      assert.equal(a.season,season)
      assert.ok(a.position.y>30 && a.spread===1)
      seen.add(a.id)
    }
    return seen
  }
  assert.deepEqual(passing(238,'south'),new Set(family))
  assert.equal(seek(280).length,0)
  const basket=scene.children.find(mesh=>mesh.visible && mesh.isInstancedMesh)
  basket.computeBoundingBox()
  assert.ok(basket.boundingBox.containsPoint(nest))
  assert.deepEqual(passing(365+83,'north'),new Set(adults))
  assert.deepEqual(snapshot(seek(365+115,0).filter(a=>a.position.y>0)),spring)
  assert.deepEqual(snapshot(seek(115,0).filter(a=>a.position.y>0)),spring)
})

test('adults alternate feeding trips from a lamp platform, fledglings return, seeks replay the flight',()=>{
  const {seek,birds}=wetland('lamp')
  const nest=seek(170,0).filter(a=>a.position.y>4)
  assert.equal(nest.length,5)
  const home=new Vector3().lerpVectors(nest[0].position,nest[1].position,0.5)
  assert.ok(home.distanceTo(new Vector3(6,home.y,10))<0.01)
  const ids=nest.map(a=>a.id)
  const family=dt=>birds(dt).filter(a=>ids.includes(a.id))
  const grounded=new Set(), fed=new Set()
  seek(170)
  for (let i=0;i<350;i++) {
    const flock=family(0.15), parents=flock.slice(0,2), chicks=flock.slice(2)
    assert.equal(flock.length,5)
    assert.ok(parents.some(a=>a.position.distanceTo(home)<1))
    assert.ok(chicks.every(a=>a.position.distanceTo(home)<1 && a.spread===0))
    for (const parent of parents) {
      if (parent.position.y===0 && parent.feed>0.5) grounded.add(parent.id)
      if (parent.feed>0.5 && parent.position.distanceTo(home)<1 && chicks.every(a=>a.feed>0.5)) fed.add(parent.id)
    }
  }
  assert.deepEqual(grounded,new Set(ids.slice(0,2)))
  assert.deepEqual(fed,grounded)
  seek(210)
  const first=snapshot(family(0.15))
  const flying=new Set(), landed=new Set()
  for (let i=0;i<225;i++) for (const a of family(0.15).slice(2)) {
    if (a.spread>0.9 && a.position.y>home.y+2) flying.add(a.id)
    if (flying.has(a.id) && a.position.distanceTo(home)<1 && a.spread===0) landed.add(a.id)
  }
  assert.deepEqual(landed,new Set(ids.slice(2)))
  seek(20)
  seek(210)
  assert.deepEqual(snapshot(family(0.15)),first)
})

test('a flood leaves both parents with the young on their freestanding meadow pole',()=>{
  const {seek,map}=wetland('meadow')
  const perched=seek(162,0).filter(a=>a.position.y>6)
  assert.ok(perched.length>=5)
  const ids=perched.map(a=>a.id)
  map.clearance.fill(-1)
  const flooded=seek(162).filter(a=>ids.includes(a.id))
  assert.deepEqual(flooded.map(a=>a.id),ids)
  assert.ok(flooded.every(a=>a.position.y>6 && !a.spread && !a.feed))
  assert.equal(seek(15).length,0)
  assert.equal(seek(113,0).filter(a=>ids.includes(a.id)).length,ids.length/5*2)
})
