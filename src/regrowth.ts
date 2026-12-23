import * as T from 'three/webgpu'
import { TILE, type TreePart } from './batch'
import { poses } from './cover'
import type { District } from './generate'
import { bindAxes } from './instanceSpace'
import { Grid, Zone } from './land/grid'
import { cell, type Environment, type Species } from './simulation/contracts'
import { type CanopyLight, lifespan, PROTECTED, treeSeed } from './simulation/succession'
import { random } from './world'

interface PlantAttributes {
  plant:T.InstancedBufferAttribute
  stems:T.InstancedInterleavedBuffer
  fork:T.InterleavedBufferAttribute
  maturity:T.InterleavedBufferAttribute
  cycle:T.InterleavedBufferAttribute
  tint:T.InstancedBufferAttribute
}

export interface CrownTile {
  shape: TreePart
  x: number
  z: number
  mesh: T.InstancedMesh
  attrs: PlantAttributes
  reach: number
}

// Keep the hinge and development curve together: detailed foliage already
// needs all eight guaranteed vertex buffers, including the instance matrix.
export function attributes(geometry:T.BufferGeometry, count:number, tint=new T.InstancedBufferAttribute(new Float32Array(count*3),3)) {
  const plant=new T.InstancedBufferAttribute(new Float32Array(count*4),4)
  const stems=new T.InstancedInterleavedBuffer(new Float32Array(count*11),11)
  const fork=new T.InterleavedBufferAttribute(stems,4,0)
  const maturity=new T.InterleavedBufferAttribute(stems,3,4)
  // Survey age, lifespan (zero for shrubs), available light, fork above ground (m).
  const cycle=new T.InterleavedBufferAttribute(stems,4,7)
  geometry.setAttribute('plant',plant)
  geometry.setAttribute('fork',fork)
  geometry.setAttribute('maturity',maturity)
  geometry.setAttribute('cycle',cycle)
  geometry.setAttribute('tint',tint)
  return {plant,stems,fork,maturity,cycle,tint}
}

// Model B cohorts: (emergence, full size) in local succession units.
// Alder's leaf calendar also describes the low deciduous thicket.
interface Cohort {
  kind:Species; start:number; end:number; height:number; width:number; bark:number; leaf:number
}
const shrub:Cohort={kind:'alder',start:0.045,end:0.15,height:1.9,width:1.42,bark:0x594634,leaf:0x73913b}
const birch:Cohort={kind:'birch',start:0.125,end:0.48,height:13,width:2.35,bark:0xd9d3ba,leaf:0x95b052}
const oak:Cohort={kind:'oak',start:0.29,end:0.87,height:15,width:3.85,bark:0x604735,leaf:0x577f32}
const spruce:Cohort={kind:'spruce',start:0.31,end:0.8,height:18,width:3.1,bark:0x614737,leaf:0x39674c}
interface Recruit {
  x:number; y:number; z:number; yaw:number; size:number; delay:number; cohort:Cohort; light:number
}

// Once per district, on first abandonment only. No changes to the surveyed
// trees or collision map. Each tile retains only its mature poses on the GPU.
export function regrowth(scene:T.Group,district:District,env:Environment,lightAt:CanopyLight,
                         material:(kind:'coarse'|'limb')=>T.Material,growthKey:(kind:Species,offset:number)=>number) {
  const {ground,zones}=district
  const grid=new Grid(ground.cols,ground.rows,ground.spacing)
  const height=grid.sample(ground.heights)
  const crowns:CrownTile[]=[]
  const leaves=new T.IcosahedronGeometry(), cone=new T.ConeGeometry(1,1,7)
  const stem=new T.CylinderGeometry(0.35,1,1,5,1,true)
  const scale=new T.Vector3(), matrix=new T.Matrix4(), turn=new T.Matrix4(), tint=new T.Color()
  const broad:Recruit[]=[], needles:Recruit[]=[]
  const halfX=Math.ceil(grid.halfWidth/TILE), halfZ=Math.ceil(grid.halfDepth/TILE)
  const step=TILE/12
  for (let j=-halfZ;j<halfZ;j++) for (let i=-halfX;i<halfX;i++) {
    const roll=random(Math.imul(i,73856093)^Math.imul(j,19349663)^239177)
    broad.length=needles.length=0
    for (let v=0;v<TILE;v+=step) for (let u=0;u<TILE;u+=step) {
      const x=i*TILE+u+step*(0.1+0.8*roll()), z=j*TILE+v+step*(0.1+0.8*roll())
      if (Math.abs(x)>grid.halfWidth || Math.abs(z)>grid.halfDepth || !env.succession[cell(env,x,z)]) continue
      const col=Math.round((x+grid.halfWidth)/grid.step), row=Math.round((z+grid.halfDepth)/grid.step)
      if (zones[row*grid.cols+col]&PROTECTED) continue
      const draw=roll()
      let cohort=shrub
      if (draw>0.81) cohort=spruce
      else if (draw>0.60) cohort=oak
      else if (draw>0.29) cohort=birch
      // A low hedge can grow closer to a ruin than a mature crown can.
      const margin=Math.ceil(cohort.width/grid.step)
      let nearby=0
      for (let r=Math.max(0,row-margin);r<=Math.min(grid.rows-1,row+margin);r++) {
        for (let c=Math.max(0,col-margin);c<=Math.min(grid.cols-1,col+margin);c++) nearby|=zones[r*grid.cols+c]
      }
      if (nearby & (Zone.Road | Zone.Rail | Zone.Building)) continue
      const patch=Math.sin(x*0.095+Math.sin(z*0.12))+Math.cos(z*0.084-x*0.069)
      if (roll()<0.13+0.14*patch) continue
      const recruits=cohort===spruce ? needles : broad
      const yaw=roll()*Math.PI*2, size=0.74+0.39*roll()
      const light=lightAt(x,z,cohort.height*size,cohort.width*size)
      recruits.push({x,y:height(x,z)-0.07,z,yaw,size,delay:roll()*0.055,cohort,light})
    }
    const x=(i+0.5)*TILE, z=(j+0.5)*TILE
    if (broad.length) stand(x,z,broad,'leaves')
    if (needles.length) stand(x,z,needles,'spruce')
    broad.push(...needles)
    if (broad.length) stand(x,z,broad,'limb')
  }
  return crowns

  function stand(x:number,z:number,recruits:Recruit[],shape:'leaves'|'spruce'|'limb') {
    const wood=shape==='limb', fir=shape==='spruce'
    const geometry=poses(wood ? stem : fir ? cone : leaves)
    const mesh=new T.InstancedMesh(geometry,material(wood ? 'limb' : 'coarse'),recruits.length*2)
    const attrs=attributes(geometry,mesh.count)
    bindAxes(mesh)
    mesh.receiveShadow=mesh.castShadow=true
    let n=0
    for (const {x,y,z,yaw,size,delay,cohort,light} of recruits) {
      const h=cohort.height*size, r=cohort.width*size, low=cohort===shrub
      const death=low ? 0 : lifespan(cohort.kind,treeSeed(x,z),0)
      const key=growthKey(cohort.kind,Math.floor(yaw*13/(Math.PI*2))-6)
      const dx=Math.cos(yaw), dz=Math.sin(yaw)
      const spread=cohort===spruce ? 0 : r*0.38
      for (let side=0;side<2;side++,n++) {
        if (wood && side && cohort===spruce) break
        const offset=side ? -spread : 0
        const rise=h*(side ? (low ? 0.42 : 0.56) : (low ? 0.67 : 0.78))
        const u=x+dx*offset, v=z+dz*offset
        if (wood) {
          const base=side ? rise*0.54 : 0, depth=rise-base
          const radius=h*(side ? 0.009 : 0.016)
          matrix.makeRotationZ(-Math.atan2(offset,depth)).premultiply(turn.makeRotationY(-yaw))
            .scale(scale.set(radius,Math.hypot(depth,offset),radius)).setPosition(x+dx*offset/2,y+base+depth/2,z+dz*offset/2)
        } else {
          const width=r*(side ? 1 : 0.79)
          const depth=fir ? h*0.61 : h*(low ? 0.48 : 0.31)
          matrix.makeRotationY(yaw+side).scale(scale.set(width,depth,width*0.87)).setPosition(u,y+rise,v)
        }
        mesh.setMatrixAt(n,matrix)
        const m=matrix.elements
        attrs.plant.setXYZW(n,m[12],m[13],m[14],key)
        attrs.fork.setXYZW(n,x,y,z,1)
        attrs.maturity.setXYZ(n,0,cohort.start+delay,cohort.end+delay)
        attrs.cycle.setXYZW(n,0,death,light,0)
        tint.setHex(wood ? cohort.bark : cohort.leaf).multiplyScalar((side ? 0.78 : 1.18)*size).toArray(attrs.tint.array,n*3)
      }
    }
    mesh.count=n
    mesh.computeBoundingSphere()
    mesh.boundingSphere!.radius+=20 // the entire crown descends to its root at germination
    scene.add(mesh)
    if (!wood) crowns.push({shape,x,z,mesh,attrs,reach:0})
  }
}
