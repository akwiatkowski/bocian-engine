import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Color, Raycaster, Scene, Vector3 } from 'three/webgpu'
import Rapier from '@dimforge/rapier3d-compat'

const vite = await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Batch} = await vite.ssrLoadModule('/src/batch.ts')
const {Wall,facade} = await vite.ssrLoadModule('/src/architecture/facade.ts')
const {church} = await vite.ssrLoadModule('/src/architecture/church.ts')
const {design} = await vite.ssrLoadModule('/src/architecture/design.ts')
const {Doors,obstacles} = await vite.ssrLoadModule('/src/doors.ts')
const {generate} = await vite.ssrLoadModule('/src/generate.ts')
const {scenery} = await vite.ssrLoadModule('/src/scenery.ts')
const {Simulation} = await vite.ssrLoadModule('/src/simulation/engine.ts')
await Rapier.init()

// A real east-facing facade. The landmark two metres outside is deliberately
// in the same static batch as the walls: an inside ray must reach the street.
function street(t, kind='house', style='European') {
  const batch = new Batch(style), random = ()=>0.5
  const ring = [[12,20.5],[12,11.5],[2,11.5],[2,20.5]]
  const walls = ring.map((p,i)=>new Wall(batch,p,ring[(i+1)%ring.length]))
  const front = walls[0], finish = design({kind,levels:1},90,9,random,batch,0.5)
  const width = finish.church ? 1.94 : 1.28
  front.opening = {u:front.door(finish),width}
  const home = {ring,origin:front.point(front.opening.u,0),yaw:front.yaw,floor:0.285,width,
    height:finish.height-0.055,kind,era:finish.era,wood:finish.wood,trim:finish.trim,
    derelict:batch.derelict,seed:42,windows:walls.map(wall=>wall.windows=[])}
  for (const wall of walls) facade(wall,finish,-0.5,0.23,wall===front,()=>0,random,0)
  if (finish.church) church(walls,front,finish,0.23,()=>0)
  batch.box(14,1.5,16,0.1,3,9,0xc80c11)
  const cols = 51
  const district = generate({name:'Street',sizeMeters:100,terrain:{cols,rows:cols,resolution:2,heights:Array(cols*cols).fill(0)},
    water:[],waterways:[],buildings:[],plots:[],roads:[],rails:[],platforms:[],stations:[],wetlands:[],
    forests:[],forestLeaf:[],trees:[],grass:[],farmland:[],lamps:[],barriers:[]},style)
  const {ground,zones,shore,level,lake} = district
  const {state} = new Simulation({...ground,zones,shore,level,lake},0)
  district.tiles = batch.finish().tiles
  const scene = new Scene()
  scenery(scene,district,state)
  const physics = new Rapier.World({x:0,y:0,z:0})
  t.after(()=>physics.free())
  obstacles(physics,[[front.point(front.opening.u+width/2,0),...ring.slice(1),ring[0],front.point(front.opening.u-width/2,0)]])
  const doors = new Doors(scene,physics,[home])
  physics.step()
  function cast(origin,direction,far=12) {
    scene.updateMatrixWorld()
    return new Raycaster(origin,direction,0,far).intersectObjects(scene.children,true)[0]
  }
  return {scene,home,doors,physics,cast,state}
}

const west = new Vector3(-1,0,0), east = new Vector3(1,0,0)
const sky = night=>({direction:new Vector3(1,1,0).normalize(),night,dark:night,dusk:0})

test('closed-door view passes through the actual casing into a room and back out to the street',t=>{
  const {scene,home,doors,physics,cast} = street(t)
  const z = home.ring[0][1]-home.windows[0][0].u
  const outside = new Vector3(13.3,1.58,z+0.24)
  const cards = cast(outside,west).object
  assert.ok(cards.isInstancedMesh)
  const closed = physics.colliders.len()
  doors.update(0,outside,home.yaw)
  assert.equal(physics.colliders.len(),closed,'looking through glass never installs indoor colliders')
  const view = cast(outside,west)
  assert.ok(view.point.x<11.6 && view.point.x>2,'the ray reaches actual room geometry behind the shell')
  const curtain = cast(new Vector3(13.3,1.58,z+home.windows[0][0].width/2-0.09),west)
  assert.ok(curtain.point.x<12 && curtain.point.x>11.78 && curtain.object===view.object)
  const door = new Vector3(13.3,1.58,16)
  assert.ok(cast(door,west).point.x>=12,'the leaf is still closed')
  doors.update(0,door,home.yaw)
  doors.toggle()
  doors.update(0.5,door,home.yaw)
  assert.ok(cast(door,west).point.x<11.5)
  assert.ok(physics.colliders.len()>closed)
  const inside = new Vector3(11.4,1.58,z+0.24)
  doors.update(0,inside,home.yaw+Math.PI)
  assert.ok(doors.indoors)
  assert.ok(Math.abs(cast(inside,east).point.x-13.95)<0.001,'real street landmark is visible')
  assert.equal(view.object.parent.parent,scene,'entry promotes the same furnished room')
  doors.reset()
  assert.equal(physics.colliders.len(),closed)
  assert.equal(cast(outside,west).object,cards)
})

test('shopfronts, derelict houses and nave windows leave two-way optical paths',t=>{
  for (const [kind,style] of [['shop','European'],['house','Abandoned'],['church','Heritage']]) {
    const {home,doors,cast} = street(t,kind,style)
    const edge = kind==='church' ? 1 : 0
    const pane = home.windows[edge][0]
    const point = new Vector3(home.ring[edge][0],0,home.ring[edge][1])
    const out = edge ? new Vector3(0,0,-1) : east
    if (edge) point.x -= pane.u
    else point.z -= pane.u
    let clear = 0
    for (let a=-3; a<=3; a++) for (let b=1; b<=7; b++) {
      const p = point.clone()
      p.y = pane.sill+(pane.head-pane.sill)*b/8
      if (edge) p.x += a*pane.width/8
      else p.z += a*pane.width/8
      const outside = p.clone().addScaledVector(out,0.6)
      doors.update(0,new Vector3(outside.x,1.6,outside.z),edge ? Math.PI : home.yaw)
      if (!cast(outside,out.clone().negate(),0.95) && !cast(p.addScaledVector(out,-0.35),out,0.95)) clear++
    }
    assert.ok(clear>5,`${kind} ${style}: ${clear} clear sight lines`)
  }
})

test('a back window beyond door reach loads one room, reuses it and releases its GPU resources above town',t=>{
  const {scene,doors,physics,state} = street(t)
  const eye = new Vector3(1,50,16)
  const count = scene.children.length, colliders = physics.colliders.len()
  doors.update(0,eye,-Math.PI/2)
  assert.equal(scene.children.length,count)
  eye.y = 1.6
  doors.update(0,eye,-Math.PI/2)
  assert.equal(scene.children.length,count+1)
  const room = scene.children.at(-1), mesh = room.children[0]
  let released = 0
  for (const resource of [mesh.geometry,mesh.material]) resource.addEventListener('dispose',()=>released++)
  for (let i=0;i<60;i++) doors.update(1/60,eye,-Math.PI/2)
  assert.equal(scene.children.at(-1),room)
  assert.equal(physics.colliders.len(),colliders)
  doors.illuminate(sky(0),state)
  const day = mesh.material.color.clone()
  doors.illuminate(sky(1),state)
  const night = mesh.material.color.clone()
  assert.ok(night.r/night.b>day.r/day.b)
  const cards = scene.getObjectByName('Distant windows'), colour = new Color()
  cards.getColorAt(0,colour)
  assert.ok(colour.r>colour.b)
  const version = cards.instanceColor.version
  doors.illuminate(sky(1),state)
  assert.equal(cards.instanceColor.version,version,'stationary lighting does not re-upload the town')
  const colours = cards.instanceColor.array.slice()
  let dimmed = false
  for (let hour=1;hour<=24;hour++) {
    state.hours = hour
    doors.illuminate(sky(1),state)
    if (mesh.material.color.r<night.r && cards.instanceColor.array[0]<colours[0]) dimmed = true
  }
  assert.ok(dimmed,'occupancy dims both the distant card and the visible room')
  state.hours = 0
  doors.illuminate(sky(1),state)
  assert.deepEqual(cards.instanceColor.array,colours)
  assert.ok(mesh.material.color.equals(night))
  eye.y = 40
  doors.update(0,eye,-Math.PI/2)
  assert.equal(released,2)
  assert.equal(scene.children.length,count)
  assert.equal(physics.colliders.len(),colliders)
})
