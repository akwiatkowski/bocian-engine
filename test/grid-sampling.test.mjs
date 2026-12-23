import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { Scene, Vector3 } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null,ws:false}})
after(()=>vite.close())
const {Grid,GridTriangle}=await vite.ssrLoadModule('/src/land/grid.ts')
const {forestGaps}=await vite.ssrLoadModule('/src/forestGaps.ts')
const {SNAG}=await vite.ssrLoadModule('/src/simulation/succession.ts')
const {TILE}=await vite.ssrLoadModule('/src/batch.ts')

// A non-planar first quad makes the choice of diagonal observable.
const grid=new Grid(3,2,2)
const heights=Float32Array.of(2,6,9,10,26,4)

test('terrain follows the east-south diagonal, while survey fields stay bilinear',()=>{
  const triangle=new GridTriangle(grid)
  assert.equal(triangle.at(-1.5,-0.5).sample(heights),5)
  assert.equal(triangle.at(-0.5,0.5).sample(heights),17)
  assert.equal(triangle.at(-1,0).sample(heights),8)
  assert.equal(grid.sample(heights)(-1,0),11)
  const clearance=Float32Array.of(2,-1,0,-1,2,0)
  assert.equal(triangle.sample(clearance),-1)
  clearance[1]=clearance[3]=0.5
  assert.equal(triangle.sample(clearance),0.5)
})

test('outer vertices and edge segments do not wrap into the next row or read past the field',()=>{
  const triangle=new GridTriangle(grid)
  for (const [x,z,height] of [[-2,-1,2],[2,-1,9],[-2,1,10],[2,1,4],[2,0,6.5],[1,1,15],[9,0,6.5],[-8,-7,2]]) {
    assert.equal(triangle.at(x,z).sample(heights),height)
  }
  assert.equal(grid.index(2,1),5)
  assert.equal(grid.index(-1,0),4)
  assert.equal(grid.index(2.01,-1),-1)
  assert.equal(grid.index(-2,-1.01),-1)
  assert.equal(grid.nearest(3,-1),2)
  assert.equal(grid.nearest(-3,1),3)
})

test('distant forest tiles with formerly colliding keys stay separate on a same-quarter teleport',()=>{
  const scene=new Scene()
  const trees=[{x:0,z:0},{x:-TILE,z:TILE*65536}]
  const ground={cols:3,rows:3,spacing:2*trees[1].z}
  const forest={age:[SNAG,SNAG],death:[0,0],scale:[1,1]}
  const draw=forestGaps(scene,{trees,ground,zones:new Uint8Array(9)},forest,()=>0)
  const plates=scene.getObjectByName('Root plates')
  for (const {x,z} of trees) {
    draw(new Vector3(x,1,z),1,0)
    assert.equal(plates.count,1)
    assert.equal(plates.instanceMatrix.array[12],x)
    assert.equal(plates.instanceMatrix.array[14],z)
  }
})
