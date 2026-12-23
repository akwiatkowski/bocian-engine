import * as T from 'three/webgpu'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import { DAM_HEAD, damProgress, drowningLevel, type BeaverDam } from './simulation/beaverDams'
import type { WorldState } from './simulation/contracts'
import { DAY } from './simulation/models'
import { random } from './world'

const SIDES=[-1,1]
const TWIG=0xa36b3c, BARK=0x613720, ROOT=0x432d24
const CLUMPS=90, SNAGS=8

export function beavers(scene:T.Scene,district:District) {
  const {ground,surface,shore,zones}=district
  const {cols,rows,spacing}=ground
  const grid=new Grid(cols,rows,spacing), top=grid.sample(surface)
  const material=new T.MeshLambertMaterial({flatShading:true})
  const frame=new T.Matrix4(), matrix=new T.Matrix4(), scale=new T.Vector3(), tint=new T.Color()
  const rotation=new T.Euler(0,0,0,'YXZ')
  let revision=-1
  let timber:T.InstancedMesh, reeds:T.InstancedMesh, animals:T.InstancedMesh
  function batch(name:string,geometry:T.BufferGeometry,capacity:number) {
    const mesh=new T.InstancedMesh(geometry,material,capacity)
    mesh.name=name
    mesh.castShadow=mesh.receiveShadow=true
    mesh.count=0
    mesh.setColorAt(0,tint)
    scene.add(mesh)
    return mesh
  }
  function part(mesh:T.InstancedMesh,rgb:number,x:number,y:number,z:number,w:number,h:number,d:number,
                pitch=0,yaw=0,roll=0) {
    matrix.makeRotationFromEuler(rotation.set(pitch,yaw,roll)).scale(scale.set(w,h,d))
    matrix.setPosition(x,y,z).premultiply(frame)
    mesh.setColorAt(mesh.count,tint.setHex(rgb))
    mesh.setMatrixAt(mesh.count++,matrix)
  }
  function upload(mesh:T.InstancedMesh) {
    if (!mesh.count) return
    mesh.instanceMatrix.needsUpdate=mesh.instanceColor!.needsUpdate=true
    if (mesh.frustumCulled) mesh.computeBoundingSphere()
  }

  function branches(dam:BeaverDam,built:number) {
    const rand=random(dam.cell)
    frame.makeRotationY(Math.atan2(dam.dx,dam.dz)).setPosition(dam.x,dam.level,dam.z)
    const span=dam.width+1.6, posts=Math.ceil(span/0.4)
    for (let i=0;i<posts;i++) {
      const x=span*((i+0.5)/posts-0.5)
      const crest=(DAM_HEAD+0.1+rand()*0.22)*built
      // Mud and brush packed against leaning stakes, with lighter cut ends.
      part(timber,ROOT,x,(crest-1.6)/2,0,0.46,crest+1.6,0.75,-0.17)
      part(timber,BARK,x,(crest-0.45)/2,-0.35,0.09,crest+0.7,0.09,-0.36,0,rand()*0.5-0.25)
      for (let j=0;j<Math.ceil(8*built);j++) {
        const y=crest-j*0.16, side=j%2 ? 1 : -1
        part(timber,j%3 ? TWIG : BARK,x,y,side*rand()*0.48,0.07,0.85+rand()*1.3,0.07,
          0,rand()*0.95-0.47,Math.PI/2+rand()*0.55-0.275)
      }
    }
  }

  function margins(dam:BeaverDam,state:WorldState) {
    const age=state.hours-dam.start, growth=clamp((age/DAY-56)/180)
    if (!growth) return
    const env=state.environment, rand=random(dam.cell*31337)
    const death=drowningLevel(dam,state.hours)
    let clumps=0, snags=0
    for (const {k,sill} of dam.basin) {
      const cx=(k%env.cols-(env.cols-1)/2)*env.spacing
      const cz=(Math.floor(k/env.cols)-(env.rows-1)/2)*env.spacing
      for (let i=0;i<12;i++) {
        const x=cx+(rand()-0.5)*env.spacing, z=cz+(rand()-0.5)*env.spacing
        if (Math.abs(x)>grid.halfWidth || Math.abs(z)>grid.halfDepth) continue
        const p=Math.round((z+grid.halfDepth)/spacing)*cols+Math.round((x+grid.halfWidth)/spacing)
        if (shore[p]<0 || zones[p]&(Zone.Road|Zone.Rail|Zone.Building)) continue
        const y=bed(x,z), depth=dam.level+DAM_HEAD-y
        if (depth<0.03 || depth>0.85) continue
        frame.makeRotationY(rand()*Math.PI).setPosition(x,y,z)
        if (snags<SNAGS && i%4===0 && death>Math.max(y+0.1,sill) && zones[p]&Zone.Forest) {
          snags++
          const h=2+rand()*2.2
          part(timber,0x89796a,0,h/2,0,0.095,h,0.095)
          for (const side of SIDES) part(timber,0xb0a18a,side*0.29,h*0.74,0,0.055,1,0.055,0,0,-0.78*side)
        } else if (clumps<CLUMPS && env.ponding[k]>0 && top(x,z)-y<0.9) {
          clumps++
          const h=growth*(1.2+rand()*0.68)
          const leaf=state.day<85 || state.day>285 ? 0xb39655 : 0x7b983a
          for (const side of SIDES) part(reeds,leaf,side*h*0.14,h*0.4,0,0.07,h*0.87,0.028,0,0,-side*0.34)
          part(reeds,0xb8ab56,0,h/2,0,0.026,h,0.026)
          part(reeds,0x713421,0,h*0.97,0,0.053,h*0.16,0.053)
        }
      }
    }
  }
  const bed=grid.sample(ground.heights)

  // Each swimmer fetches a forked stick from its own bank, turns, ferries
  // it to the crest and pushes it into the weave before swimming back.
  function builder(dam:BeaverDam,side:number,seconds:number,built:number) {
    const t=(seconds/14+(side<0 ? 0.5 : 0))%1
    const haul=clamp((t-0.09)/0.34)-clamp((t-0.61)/0.33)
    const across=side*(dam.width*(0.54-0.41*haul)+0.4*(1-haul))
    const distance=0.9+3.1*(1-haul)
    const x=dam.x+dam.dx*distance+dam.dz*across, z=dam.z+dam.dz*distance-dam.dx*across
    const turn=clamp((t-0.01)/0.08)-clamp((t-0.53)/0.08)
    const yaw=Math.atan2(dam.dx,dam.dz)+side*(Math.atan2(dam.width*0.41+0.4,3.1)-turn*Math.PI)
    const nod=Math.sin(seconds*7)*0.024
    const y=top(x,z)+0.075+nod+0.115*haul**5
    frame.makeRotationY(yaw).setPosition(x,y,z)
    part(animals,0x834326,0,0,0,0.235,0.23,0.42)
    part(animals,0x3c2923,0,-0.035,-0.51,0.15,0.043,0.33,-0.13,0.23*Math.sin(seconds*5))
    part(animals,0x9b552c,0,0.145+nod,0.31,0.2,0.18,0.208)
    part(animals,0x281a1c,0,0.18+nod,0.53,0.059,0.042,0.042)
    for (const s of SIDES) {
      part(animals,BARK,s*0.12,0.295+nod,0.245,0.057,0.075,0.047)
      part(animals,0x231b1c,s*0.136,0.212+nod,0.434,0.032,0.038,0.032)
      part(animals,0xdd9759,s*0.067,0.132+nod,0.47,0.091,0.072,0.084)
      part(animals,0xffdb9c,s*0.024,0.067+nod,0.527,0.023,0.05,0.019)
      part(animals,ROOT,s*0.158,0,0.27,0.064,0.062,0.145,-0.28+s*nod*10)
    }
    if (t>=0.06 && t<0.53) {
      const drop=clamp((t-0.43)/0.1)
      const lift=0.07+nod+drop*(dam.level+DAM_HEAD*built+0.1-y)
      part(animals,0xc98847,0,lift,0.58+drop*0.27,0.78,0.048,0.048,0,0.1,0.06)
      part(animals,TWIG,0.42,lift+0.09,0.58+drop*0.27,0.23,0.033,0.033,0,0,0.46)
    }
  }

  return (state:WorldState,seconds:number,eye:T.Vector3)=>{
    const dams=state.environment.beaverDams
    if (!dams?.length) return
    if (!animals) {
      const sticks=new T.CylinderGeometry(0.7,1,1,6)
      timber=batch('Beaver dams',sticks,dams.length*(30*10+SNAGS*3))
      reeds=batch('Beaver marsh',sticks,dams.length*CLUMPS*4)
      animals=batch('Beavers',new T.IcosahedronGeometry(1,1),dams.length*2*16)
      animals.frustumCulled=false
      animals.instanceMatrix.setUsage(T.DynamicDrawUsage)
      animals.instanceColor!.setUsage(T.DynamicDrawUsage)
    }
    const changed=revision!==state.revision
    if (changed) timber.count=reeds.count=0
    animals.count=0
    for (const dam of dams) {
      const built=damProgress(dam,state.hours)
      if (!built) continue
      if (changed) {
        branches(dam,built)
        margins(dam,state)
      }
      if ((eye.x-dam.x)**2+(eye.z-dam.z)**2+(eye.y-dam.level)**2>85**2 || state.environment.ice[dam.cell]>0.09) continue
      for (const side of SIDES) builder(dam,side,seconds,built)
    }
    if (changed) {
      upload(timber)
      upload(reeds)
      revision=state.revision
    }
    upload(animals)
  }
}
