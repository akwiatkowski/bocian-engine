import * as T from 'three/webgpu'
import { TILE } from './batch'
import type { District } from './generate'
import { clamp, Zone } from './land/grid'
import { DEADWOOD, type Forest, REPLACEMENT, SNAG, treeSeed } from './simulation/succession'
import { CellMap } from './spatial'
import type { Height } from './world'

const ROT_YEARS=DEADWOOD-SNAG
const BLOCKED=Zone.Road|Zone.Rail|Zone.Building|Zone.Water|Zone.Marsh|Zone.Shore|Zone.Farm
const ROOTS=5, SEGMENTS=3, SEEDLINGS=3

// Ground-level detail in the camera tile and its eight neighbours. A tile
// change or a quarter-year tick rebuilds the same four instance buffers.
export function forestGaps(scene:T.Scene,district:District,forest:Forest,height:Height) {
  const {trees,ground}=district
  const tiles=new CellMap<number[]>()
  let densest=0
  for (let i=0;i<trees.length;i++) {
    const {x,z}=trees[i]
    const col=Math.floor(x/TILE), row=Math.floor(z/TILE)
    let indices=tiles.get(col,row)
    if (!indices) tiles.set(col,row,indices=[])
    indices.push(i)
    densest=Math.max(densest,indices.length)
  }
  const capacity=Math.min(trees.length,9*densest)
  const group=new T.Group()
  group.name='Forest gaps'
  scene.add(group)
  const material=new T.MeshLambertMaterial()
  const cylinder=new T.CylinderGeometry(0.78,1,1,7)
  const logs=instances('Windthrow logs',cylinder,SEGMENTS)
  const plates=instances('Root plates',new T.IcosahedronGeometry(),1)
  const sticks=instances('Torn roots and stems',cylinder,ROOTS+SEEDLINGS)
  const saplings=instances('Gap saplings',new T.ConeGeometry(1,1,7),SEEDLINGS*2)
  const matrix=new T.Matrix4(), scale=new T.Vector3(), up=new T.Vector3(0,1,0)
  const along=new T.Vector3(), turn=new T.Quaternion(), color=new T.Color()
  const bark=new T.Color(0x714937), moss=new T.Color(0x4d612d)
  let lastCol=Infinity,lastRow=Infinity,lastQuarter=-1

  function instances(name:string,geometry:T.BufferGeometry,perTree:number) {
    const mesh=new T.InstancedMesh(geometry,material,capacity*perTree)
    mesh.name=name
    mesh.count=0
    mesh.castShadow=mesh.receiveShadow=true
    mesh.frustumCulled=false
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    group.add(mesh)
    return mesh
  }

  function place(mesh:T.InstancedMesh,x:number,y:number,z:number,w:number,h:number,d:number) {
    matrix.scale(scale.set(w,h,d)).setPosition(x,y,z)
    mesh.setMatrixAt(mesh.count,matrix)
    mesh.setColorAt(mesh.count++,color)
  }

  function branch(mesh:T.InstancedMesh,x:number,y:number,z:number,dx:number,dy:number,dz:number,r:number) {
    const length=along.set(dx,dy,dz).length()
    matrix.makeRotationFromQuaternion(turn.setFromUnitVectors(up,along.normalize()))
    place(mesh,x+dx/2,y+dy/2,z+dz/2,r,length,r)
  }

  function clear(x:number,z:number) {
    const col=Math.round(x/ground.spacing+(ground.cols-1)/2)
    const row=Math.round(z/ground.spacing+(ground.rows-1)/2)
    if (col<0 || row<0 || col>=ground.cols || row>=ground.rows) return false
    return !(district.zones?.[row*ground.cols+col]&BLOCKED)
  }

  function windthrow(x:number,z:number,yaw:number,h:number,rot:number) {
    const dx=Math.cos(yaw), dz=Math.sin(yaw), remaining=1-rot
    // Stop at the first road, building or wet margin; follow the relief
    // in sections. As the bole rots, cracks open and expose mossy bark.
    let length=0
    for (let d=0.5;d<=h*0.78;d+=0.5) {
      if (!clear(x+dx*d,z+dz*d)) break
      length=d
    }
    const y=height(x,z), r=Math.max(0.12,Math.min(0.45,h*0.021))*remaining
    color.copy(bark).lerp(moss,rot)
    for (let n=0;n<SEGMENTS && length;n++) {
      const a=n*length/SEGMENTS, b=(n+1-rot*0.32)*length/SEGMENTS
      const u=x+dx*a, v=z+dz*a, base=height(u,v)
      branch(logs,u,base+r*0.74,v,dx*(b-a),height(x+dx*b,z+dz*b)-base,dz*(b-a),r*(1-n*0.14))
    }
    const size=Math.max(0.6,Math.min(1.6,h*0.095))*remaining
    color.setHex(0x493326).lerp(moss,rot)
    matrix.makeRotationY(-yaw)
    place(plates,x,y+size*0.57,z,size*0.4,size,size*1.14)
    color.setHex(0x866043)
    for (let n=0;n<ROOTS;n++) {
      const angle=0.12+n*0.72, span=Math.cos(angle)*size*1.42
      branch(sticks,x,y+r,z,-dz*span-dx*size*0.6,Math.sin(angle)*size*1.62,dx*span-dz*size*0.6,r*0.24)
    }
  }

  function gap(i:number,years:number) {
    const death=forest.death[i], period=death+DEADWOOD
    const elapsed=forest.age[i]+years-death-SNAG
    if (elapsed<0) return
    const sinceFall=elapsed%period
    if (sinceFall>=ROT_YEARS+REPLACEMENT) return
    const {x,z,height:h=10,radius=2}=trees[i]
    const yaw=treeSeed(x,z)/4294967296*537
    if (sinceFall<ROT_YEARS) windthrow(x,z,yaw,h*forest.scale[i],sinceFall/ROT_YEARS)
    // Shade-tolerant spruce establishes beside the log, then self-thins
    // as the next canopy closes. Keep the surveyed stem's own bed free.
    for (let n=0;n<SEEDLINGS;n++) {
      const age=sinceFall-1-n*1.4
      if (age<=0) break
      const angle=yaw+1.4+n*1.72, reach=Math.max(1.1,radius*(0.62+0.12*n))
      const u=x+Math.cos(angle)*reach, v=z+Math.sin(angle)*reach
      if (!clear(u,v)) continue
      const sun=forest.lightAt(u,v,1,0.65)
      const release=clamp((sun-0.09-n*0.12)*2)
      const closure=clamp((ROT_YEARS+REPLACEMENT-sinceFall)/(6+n*3))
      const size=Math.min(4.5,age*0.42)*release*closure
      if (size<0.08) continue
      const y=height(u,v)
      color.setHex(0x644936)
      branch(sticks,u,y,v,0,size*0.65,0,size*0.026)
      color.setHex(0x386341)
      matrix.makeRotationY(angle)
      place(saplings,u,y+size*0.48,v,size*0.22,size*0.59,size*0.22)
      color.setHex(0x729344)
      matrix.makeRotationY(angle+0.5)
      place(saplings,u,y+size*0.76,v,size*0.15,size*0.48,size*0.15)
    }
  }

  const meshes=[logs,plates,sticks,saplings]
  return (eye:T.Vector3,altitude:number,years:number)=>{
    group.visible=altitude<120
    if (!group.visible) return
    const col=Math.floor(eye.x/TILE), row=Math.floor(eye.z/TILE)
    const quarter=Math.floor(years*4)
    if (col===lastCol && row===lastRow && quarter===lastQuarter) return
    lastCol=col
    lastRow=row
    lastQuarter=quarter
    for (const mesh of meshes) mesh.count=0
    for (let c=col-1;c<=col+1;c++) for (let r=row-1;r<=row+1;r++) {
      const indices=tiles.get(c,r)
      if (indices) for (const i of indices) gap(i,quarter/4)
    }
    for (const mesh of meshes) {
      mesh.visible=mesh.count>0
      if (!mesh.visible) continue
      for (const attr of [mesh.instanceMatrix,mesh.instanceColor!]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0,mesh.count*attr.itemSize)
        attr.needsUpdate=true
      }
    }
  }
}
