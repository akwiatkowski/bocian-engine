import * as T from 'three/webgpu'
import { TILE, type Canopy } from './batch'
import { branchGeometry, crownMaterial } from './branches'

export interface Stand {
  shape: Canopy
  x: number
  z: number
  mesh: T.InstancedMesh
}

// A fixed upper bound on the number of detailed clusters, never on the number
// of trees in the world. The nearest clusters win if the radius is very dense.
const BUDGET = {leaves:560,needles:440,spruce:230}
const MARGIN = TILE / Math.SQRT2
interface Choice { mesh:T.InstancedMesh; index:number; distance:number }

export function foliage(scene:T.Scene, stands:Stand[]) {
  const moving={leaves:crownMaterial(true,false),wood:crownMaterial(true,true)}
  const still={leaves:crownMaterial(false,false),wood:crownMaterial(false,true)}
  const matrix=new T.Matrix4(), scale=new T.Vector3(), color=new T.Color()
  const layers = (['leaves','needles','spruce'] as const).map(shape=>{
    const geo=branchGeometry(shape)
    const limit=BUDGET[shape]
    const leaves=new T.InstancedMesh(geo.leaves,moving.leaves,limit)
    const wood=new T.InstancedMesh(geo.branches,moving.wood,limit)
    // Leaves and branches use the same poses. The coarse geometry remains as
    // a dark inner canopy, and is the only geometry in the shadow pass.
    leaves.instanceMatrix.setUsage(T.DynamicDrawUsage)
    wood.instanceMatrix=leaves.instanceMatrix
    leaves.setColorAt(0,color)
    leaves.instanceColor!.setUsage(T.DynamicDrawUsage)
    leaves.count=wood.count=0
    leaves.frustumCulled=wood.frustumCulled=false
    leaves.receiveShadow=wood.receiveShadow=true
    scene.add(leaves,wood)
    const candidates:Choice[]=[]
    return {shape,leaves,wood,limit,candidates,tiles:stands.filter(s=>s.shape===shape)}
  })
  const previous=new T.Vector3(Infinity,0,Infinity)
  let lastRadius=-1, blowing=true
  return (eye:T.Vector3, radius:number, wind:boolean)=>{
    if (wind!==blowing) {
      blowing=wind
      const materials=wind ? moving : still
      for (const layer of layers) {
        layer.leaves.material=materials.leaves
        layer.wood.material=materials.wood
      }
    }
    // No CPU updates during wind animation, camera rotation or sub-metre steps.
    if (lastRadius===radius && (!radius || previous.distanceToSquared(eye)<1)) return
    previous.copy(eye)
    lastRadius=radius
    for (const {shape,leaves,wood,limit,candidates,tiles} of layers) {
      // Restore exact source transforms before selecting the next neighbourhood.
      for (let i=0;i<leaves.count;i++) {
        const {mesh,index}=candidates[i]
        leaves.getMatrixAt(i,matrix)
        mesh.setMatrixAt(index,matrix)
        mesh.instanceMatrix.needsUpdate=true
      }
      let count=0
      if (radius) for (const {x,z,mesh} of tiles) {
        if ((x-eye.x)**2+(z-eye.z)**2>(radius+MARGIN)**2) continue
        const data=mesh.instanceMatrix.array
        for (let i=0; i<mesh.count; i++) {
          const p=i*16+12
          const distance=(data[p]-eye.x)**2+(data[p+1]-eye.y)**2+(data[p+2]-eye.z)**2
          if (distance>radius*radius) continue
          const entry=candidates[count] ??= {mesh,index:i,distance}
          entry.mesh=mesh; entry.index=i; entry.distance=distance
          count++
        }
      }
      // Reuse candidate records between updates, including in an over-budget forest.
      if (count>limit) {
        for (let i=count;i<candidates.length;i++) candidates[i].distance=Infinity
        candidates.sort((a,b)=>a.distance-b.distance)
      }
      leaves.count=wood.count=Math.min(count,limit)
      leaves.visible=wood.visible=leaves.count>0
      if (!leaves.count) continue
      for (let n=0;n<leaves.count;n++) {
        const {mesh,index,distance}=candidates[n]
        mesh.getMatrixAt(index,matrix)
        mesh.getColorAt(index,color)
        leaves.setMatrixAt(n,matrix)
        leaves.setColorAt(n,color)
        // Ease the opaque core back as the individual sprays become legible.
        const blend=T.MathUtils.smoothstep(Math.sqrt(distance)/radius,0.65,1)
        const inner=T.MathUtils.lerp(0.52,0.95,blend)
        scale.set(inner,shape==='spruce' ? 0.94 : inner,inner)
        mesh.setMatrixAt(index,matrix.scale(scale))
        mesh.instanceMatrix.needsUpdate=true
      }
      leaves.instanceMatrix.needsUpdate=true
      leaves.instanceColor!.needsUpdate=true
    }
  }
}
