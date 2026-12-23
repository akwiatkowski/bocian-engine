import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import RAPIER from '@dimforge/rapier3d-compat'
const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null,ws:false}})
after(()=>vite.close())
const {SpatialIndex}=await vite.ssrLoadModule('/src/spatial.ts')
const {LocalColliders}=await vite.ssrLoadModule('/src/localColliders.ts')

test('radius and box include their boundaries across negative tile seams without square corner hits',()=>{
  const sites=new SpatialIndex(4)
  for(const [x,z,id] of [[-4,-1,'west'],[0,2,'north'],[0,-4,'south'],[0,-1,'here'],[-4,-4,'corner']]) sites.add(x,z,id)
  const found={}
  sites.within(0,-1,4,(id,d)=>found[id]=d)
  assert.deepEqual(found,{west:16,north:9,south:9,here:0})
  const seam=[]
  sites.box(-4,-4,-4,0,id=>seam.push(id))
  assert.deepEqual(seam.sort(),['corner','west'])
})

test('a teleport replaces distant obstacles and a slow crossing retains shoulder clearance',async()=>{
  await RAPIER.init()
  const world=new RAPIER.World({x:0,y:0,z:0})
  try {
    const nearby=new LocalColliders(world,new Float32Array([0,0,0.3,9,0,1.1,500,0,0.4]))
    const intersects=x=>!!world.intersectionWithShape({x,y:0,z:0},{x:0,y:0,z:0,w:1},new RAPIER.Cylinder(0.8,0.32))
    nearby.focus(0,0)
    nearby.focus(7.9,0)
    assert.equal(intersects(7.9),true)
    assert.equal(intersects(500),false)
    nearby.focus(500,0)
    assert.equal(intersects(500),true)
    assert.equal(intersects(0),false)
    nearby.focus(0,0)
    assert.equal(intersects(0),true)
  } finally { world.free() }
})
