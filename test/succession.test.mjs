import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { PerspectiveCamera, Scene } from 'three/webgpu'

const vite=await createServer({server:{middlewareMode:true,hmr:false,watch:null}})
after(()=>vite.close())
const {Zone}=await vite.ssrLoadModule('/src/land/grid.ts')
const {YEAR}=await vite.ssrLoadModule('/src/simulation/models.ts')
const {environmentGrid}=await vite.ssrLoadModule('/src/simulation/environment.ts')
const {plants}=await vite.ssrLoadModule('/src/simulation/plants.ts')
const {succession,successionStage,treeAge}=await vite.ssrLoadModule('/src/simulation/succession.ts')
const {agriculture}=await vite.ssrLoadModule('/src/fields.ts')
const {vegetation}=await vite.ssrLoadModule('/src/foliage.ts')

function field(cols,rows,spacing=10) {
  return {cols,rows,spacing,heights:new Float32Array(cols*rows),zones:new Uint8Array(cols*rows).fill(Zone.Farm)}
}

test('seed rain speeds up near woodland; direct seeks, rewind and clearing do not alter the survey',()=>{
  const source=field(31,3)
  const edge=source.cols
  source.zones[edge]=Zone.Forest
  const grid=environmentGrid(source), grow=succession(source,grid)
  const start=4*YEAR+111
  const stages=[]
  for (const years of [1,4,10,40]) {
    grow(grid,start+years*YEAR,start)
    stages.push(successionStage(grid.succession[edge+1]))
    assert.ok(grid.succession[edge+1]>grid.succession[edge+29])
    assert.equal(grid.succession[edge],0)
  }
  assert.deepEqual(stages,['Tall grass','Shrubs','Pioneer birch','Mixed mature forest'])
  const mature=grid.succession.slice()
  grow(grid,start-1,start)
  assert.ok(grid.succession.every(f=>f===0))
  grow(grid,start+40*YEAR,start)
  assert.deepEqual(grid.succession,mature)
  grow(grid,start+40*YEAR,null)
  assert.ok(grid.succession.every(f=>f===0))
  assert.equal(source.zones[edge+1],Zone.Farm)
  const tree={x:11,z:27,species:'birch',height:7,offsetDays:0}
  assert.equal(treeAge(tree,40*YEAR)-treeAge(tree,0),40)
  assert.ok(treeAge(tree,0)<treeAge({...tree,height:14},0))
})

test('steep, wet and occupied sites stay clear; only derelict plots expand up to homes',()=>{
  const source=field(11,3)
  source.zones.set([Zone.Road,Zone.Building,0,Zone.Rail,Zone.Water,Zone.Marsh,Zone.Shore,Zone.Forest,Zone.Farm],11)
  source.heights[19]=20
  for (const derelict of [false,true]) {
    const grid=environmentGrid(source)
    succession({...source,derelict},grid)(grid,120*YEAR,0)
    for (let k=11;k<=19;k++) assert.equal(grid.succession[k],k===13 && derelict ? 1 : 0)
  }
})

test('a stationary camera sees uncut grass replace maize, then woodland, and recovers the original field',()=>{
  const ground=field(49,49,2)
  const {zones}=ground
  for (let p=24;p<zones.length;p+=49) zones[p]=Zone.Road
  const district={ground,zones,fieldIds:Uint16Array.from(zones,z=>z===Zone.Farm ? 1 : 0),tiles:[],trees:[],
    fields:[{crop:'maize',offsetDays:0,ring:[[-48,-48],[48,-48],[48,48],[-48,48]]}]}
  const environment=environmentGrid(ground), grow=succession(ground,environment)
  const scene=new Scene(), camera=new PerspectiveCamera(65,1,0.1,200)
  camera.position.set(-40,1.6,15)
  const crops=agriculture(scene,district), canopy=vegetation(scene,[],district)
  let revision=0
  function render(years,rewildSince) {
    const hours=years*YEAR
    grow(environment,hours,rewildSince)
    const state={hours,rewildSince,environment,plants,revision:++revision,day:195,memory:{heat:1350,damage:0}}
    crops(state,camera.position)
    canopy(camera,camera.position,1.6,{wind:true,foliage:24},state)
    let tallest=0, trees=0
    scene.traverseVisible(mesh=>{
      if (!mesh.isInstancedMesh) return
      const roots=mesh.geometry.getAttribute('fork')
      for (let i=0;i<mesh.count;i++) {
        if (roots) {
          assert.ok(Math.abs(roots.getX(i))>1,'new trees avoid the road')
          trees++
        } else tallest=Math.max(tallest,mesh.instanceMatrix.array[i*16+5])
      }
    })
    return {tallest,trees}
  }
  const planted=render(0,null)
  assert.ok(planted.tallest>2)
  const grass=render(3,0)
  assert.ok(grass.tallest>0.8 && grass.tallest<1.5)
  const forest=render(65,0)
  assert.ok(forest.trees>0 && forest.tallest<grass.tallest)
  assert.equal(district.trees.length,0)
  assert.deepEqual(render(65,null),planted)
})
