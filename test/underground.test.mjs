import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import Rapier from '@dimforge/rapier3d-compat'
import { Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Navigation}=await vite.ssrLoadModule('/src/navigation.ts')
await Rapier.init()

function district(subsurface=[]) {
  const cols=61, count=cols*cols, heights=new Float32Array(count)
  return {size:60,ground:{cols,rows:cols,spacing:1,heights},surface:heights,
    clearance:new Float32Array(count).fill(1),landing:new Uint8Array(count).fill(1),
    walls:[],trunks:new Float32Array(),decks:[],entrances:[],subsurface,
    views:[{name:'Square',feet:[0,0],target:[0,0],yaw:0,distance:32}]}
}
function walk(t,map,x=0,z=0) {
  const scene=new Scene(), nav=new Navigation(new EventTarget(),map,scene)
  t.after(()=>nav.physics.free())
  nav.restore({...nav.pose(),mode:'walk',x,z,yaw:0,tilt:0.1,moved:true})
  nav.update(0)
  return {scene,nav,level:nav.underground}
}
function advance(nav,metres,key='KeyW') {
  nav.keys.add(key)
  nav.update(metres/2.2)
  nav.keys.delete(key)
}

test('cellar requires the inside of a real door, blocks piers and returns to the furnished room',t=>{
  const map=district(),ring=[[-4,0],[4,0],[4,-8],[-4,-8]]
  map.entrances.push({ring,origin:[0,0],yaw:0,width:1.28,height:2.9,floor:0.28,
    kind:'house',era:'Traditional',wood:0x654120,trim:0xbc9768,seed:42,derelict:false})
  map.walls.push([[0.64,0],ring[1],ring[2],ring[3],ring[0],[-0.64,0]])
  const {nav,level}=walk(t,map,0,1.3)
  assert.equal(level.action,'')
  assert.match(nav.doors.action,/Open/)
  nav.doors.toggle()
  nav.update(0.5)
  advance(nav,2.1)
  assert.equal(nav.doors.indoors,true)
  assert.match(level.action,/cellar/)
  const entry=nav.target.clone()
  level.use()
  assert.ok(nav.update(0).position.y<entry.y)
  advance(nav,2.5,'KeyD')
  advance(nav,12)
  assert.ok(nav.target.z> -2,'cannot sprint through a supporting pier')
  advance(nav,2.5,'KeyA')
  advance(nav,3)
  assert.ok(nav.target.z< -4)
  assert.equal(level.action,'')
  level.use()
  assert.equal(level.active,true)
  advance(nav,6,'KeyS')
  level.use()
  assert.ok(nav.target.equals(entry))
  assert.equal(nav.doors.indoors,true)
  assert.equal(level.active,false)
})

test('a submerged culvert is traversable both ways, with dry landings on the deck',t=>{
  const map=district([{kind:'culvert',x:0,z:0,yaw:Math.PI/2,run:4,width:2}])
  map.clearance.fill(-1)
  map.decks.push({start:[0,-6],end:[0,6],y:1,halfWidth:3.3})
  const {nav,level}=walk(t,map,-3,0)
  for (const sign of [1,-1]) {
    assert.match(level.action,/culvert/)
    level.use()
    const camera=nav.update(0)
    assert.ok(camera.position.y<1 && camera.position.y-nav.target.y<1.3)
    advance(nav,4)
    assert.equal(level.action,'')
    advance(nav,7,'KeyD')
    assert.ok(Math.abs(nav.target.z)<0.7)
    advance(nav,10)
    level.use()
    assert.ok(nav.target.x*sign>=3 && nav.target.x*sign<=3.3)
    assert.equal(nav.target.y,1)
    assert.equal(level.active,false)
  }
})

test('a bunker passage has a narrow escape tunnel and an accessible return hatch',t=>{
  const map=district([{kind:'bunker',x:3,z:-6,yaw:0}])
  const {nav,level}=walk(t,map,3,-6)
  assert.match(level.action,/bunker/)
  level.use()
  advance(nav,2,'KeyD')
  advance(nav,16)
  assert.ok(nav.target.z< -2,'blast wall blocks the side of the tunnel')
  advance(nav,2,'KeyA')
  advance(nav,16)
  level.use()
  assert.equal(nav.target.z,8)
  level.use()
  advance(nav,16)
  level.use()
  assert.equal(nav.target.z,-6)
})

test('well gallery stops at water; lab restores position and camera; exiting disposes every visit',t=>{
  const map=district([{kind:'well',x:1.5,z:0,yaw:0}])
  const {nav,level,scene}=walk(t,map)
  const surface=nav.pose(), position=nav.target.clone(), draws=scene.children.length
  for (const mode of ['walk','plan','orbit']) {
    assert.match(level.action,/well/)
    level.use()
    const mesh=level.scene.children.find(child=>child.isMesh)
    assert.ok(mesh && !scene.children.includes(mesh))
    const lights=level.scene.children.filter(child=>child.isPointLight && child.visible)
    level.daylight=0
    const night=lights.map(light=>light.intensity)
    level.daylight=1
    assert.ok(lights.some((light,i)=>light.intensity>night[i]),'shaft admits daylight')
    assert.ok(lights.some((light,i)=>night[i]>0 && light.intensity===night[i]),'lamp stays on at night')
    let released=0
    for (const part of [mesh.geometry,mesh.material]) part.addEventListener('dispose',()=>released++)
    assert.deepEqual(nav.pose(),surface)
    advance(nav,20)
    assert.ok(nav.target.z>2 && nav.target.z<3.3)
    const depth=nav.target.clone(), rotation=nav.update(0).quaternion.clone()
    nav.mode='orbit'
    nav.visit(0,true)
    nav.update(0,true)
    assert.equal(level.active,false)
    nav.restore(surface,true)
    assert.ok(level.active && nav.target.equals(depth))
    assert.ok(nav.update(0).quaternion.equals(rotation))
    if (mode==='walk') {
      advance(nav,8,'KeyS')
      level.use()
    } else nav.switchTo(mode)
    assert.ok(nav.target.equals(position))
    assert.equal(level.active,false)
    assert.equal(released,2)
    assert.equal(level.scene.children.some(child=>child.isMesh),false)
    assert.equal(scene.children.length,draws)
    nav.restore(surface)
    nav.update(0)
  }
})

test('no escape connections crossing the survey boundary',t=>{
  const map=district([{kind:'bunker',x:0,z:24,yaw:0},{kind:'culvert',x:0,z:27,yaw:0,run:3,width:2}])
  const {level}=walk(t,map,0,24)
  assert.equal(level.action,'')
  level.use()
  assert.equal(level.active,false)
})
