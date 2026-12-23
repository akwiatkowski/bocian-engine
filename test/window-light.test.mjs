import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Matrix4, Scene, Vector3 } from 'three/webgpu'
import Rapier from '@dimforge/rapier3d-compat'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Doors} = await vite.ssrLoadModule('/src/doors.ts')
const {furnish} = await vite.ssrLoadModule('/src/interior.ts')
const {Batch} = await vite.ssrLoadModule('/src/batch.ts')
const {design} = await vite.ssrLoadModule('/src/architecture/design.ts')
const {Wall,facade} = await vite.ssrLoadModule('/src/architecture/facade.ts')

// The entrance faces east: local +Z is world +X.
const home = {
  ring:[[12,20.5],[12,11.5],[5,11.5],[5,20.5]],origin:[12,16],yaw:Math.PI/2,
  floor:0.3,height:3,width:1.28,kind:'house',era:'Postwar',wood:0x673510,trim:0xefe2cd,derelict:false,seed:42,
}
const state = wind => ({hours:0,environment:{cols:1,rows:1,spacing:48,wind:[wind],cloud:[0],rain:[0],temperature:[12]}})
const day = (x,y,z) => ({direction:new Vector3(x,y,z).normalize(),night:0,dark:0,dusk:0})
const night = {...day(1,1,0),night:1,dark:1}

test('projected panes follow solar altitude and azimuth in a rotated house, without crossing its far wall',()=>{
  const {group,illuminate} = furnish(home)
  const sun = group.children.find(child=>child.isInstancedMesh)
  group.updateMatrixWorld()
  function patches(sky) {
    illuminate(sky,state(0),0)
    if (!sun.visible) return []
    const matrices = []
    for (let i=0;i<sun.count;i++) {
      const m = new Matrix4()
      sun.getMatrixAt(i,m)
      matrices.push(m.premultiply(sun.matrixWorld).elements)
    }
    return matrices
  }
  const east = patches(day(1,1,0))
  assert.ok(east.length && east.every(m=>m[12]>9 && m[12]<12 && m[13]>home.floor && m[8]<0))
  const high = patches(day(1,2,0))
  assert.ok(high[0][12]>east[0][12] && Math.abs(2*high[0][8]-east[0][8])<1e-5)
  const oblique = patches(day(1,1,-0.5)).filter(m=>Math.abs(m[0])<1e-5)
  assert.ok(oblique.length && oblique.every(m=>Math.abs(m[10]/m[8]+0.5)<1e-5))
  const west = patches(day(-1,1,0))
  assert.ok(west.length && west.every(m=>m[12]>5 && m[12]<8 && m[8]>0))
  const low = patches(day(6,1,0))
  assert.ok(low.length && low.every(m=>m[12]+m[8]/2>=5-1e-5))
  assert.deepEqual(patches(day(20,1,0)),[],'at grazing incidence even the sill projects beyond the opposite wall')
  assert.deepEqual(patches(night),[],'a positive lunar elevation must not cast sunshine')
  assert.deepEqual(patches(day(1,1,0)),east)
})

test('a warm cone follows the clear doorway onto the approach; closing, outage and unloading extinguish it',async()=>{
  await Rapier.init()
  const world = new Rapier.World({x:0,y:0,z:0}), scene = new Scene()
  try {
    const doors = new Doors(scene,world,[home])
    const outside = new Vector3(13.6,2,16), inside = new Vector3(10.4,2,16)
    doors.update(0,outside,home.yaw)
    doors.toggle()
    const spill = scene.getObjectByProperty('isSpotLight',true)
    const sun = scene.getObjectByProperty('isGroup',true).children.find(child=>child.isInstancedMesh)
    const clear = state(0)
    doors.illuminate(night,clear)
    assert.equal(spill.intensity,0)
    doors.update(0.16,outside,home.yaw)
    doors.illuminate(night,clear)
    const partial = spill.intensity
    assert.ok(partial>0 && spill.position.x>0)
    doors.update(0.16,outside,home.yaw)
    doors.illuminate(night,clear)
    const full = spill.intensity
    assert.ok(spill.visible && full>partial && spill.color.r>spill.color.b)
    const source = spill.getWorldPosition(new Vector3())
    const axis = spill.target.getWorldPosition(new Vector3()).sub(source)
    const ground = new Vector3(14,0,16).sub(source)
    assert.ok(ground.angleTo(axis)<spill.angle && ground.length()<spill.distance)
    doors.illuminate(day(1,1,0),clear)
    assert.equal(spill.intensity,0)
    doors.illuminate(night,state(34))
    assert.equal(spill.intensity,0,'local circuit tripped')
    doors.illuminate(night,clear)
    assert.equal(spill.intensity,full)
    doors.update(0,inside,home.yaw+Math.PI)
    doors.toggle()
    doors.update(0.4,inside,home.yaw+Math.PI)
    doors.illuminate(night,clear)
    assert.ok(doors.indoors && spill.intensity===0)
    doors.illuminate(day(1,1,0),clear)
    assert.ok(sun.visible && sun.count>0,'closing the door must not shutter the windows')
    let released = 0
    for (const resource of [sun,sun.material,sun.geometry]) resource.addEventListener('dispose',()=>released++)
    doors.reset()
    assert.equal(released,3)
    assert.equal(scene.getObjectByProperty('isSpotLight',true),undefined)
  } finally { world.free() }
})

test('the entrance has an outward-facing lit pane even if all other rooms are unoccupied, except in ruins',()=>{
  for (const style of ['European','Abandoned']) {
    const batch = new Batch(style), random = ()=>0.99
    const finish = design({kind:'house',levels:1},63,7,random,batch,0.5)
    const front = new Wall(batch,home.ring[0],home.ring[1])
    front.opening = {u:front.door(finish),width:home.width}
    facade(front,finish,-0.5,home.floor-0.055,true,()=>0,random,0)
    const panes = batch.finish().tiles.find(tile=>tile.parts.window)?.parts.window
    if (style==='Abandoned') assert.equal(panes,undefined)
    else assert.ok(panes[9]>12 && panes[10]>home.floor && panes[11]>16+home.width/2)
  }
})
