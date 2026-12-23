import * as T from 'three/webgpu'
import { TILE, type Canopy } from './batch'
import { branchGeometry, crownMaterial } from './branches'
import type { Quality } from './quality'

export interface Stand {
  shape: Canopy
  x: number
  z: number
  mesh: T.InstancedMesh
}

const MARGIN = TILE / Math.SQRT2 // tile centre to corner, metres
const MAX_RADIUS = 100 // maximum range offered in Graphics
const TURN = 0.035 // rebuild after two degrees of rotation, or half a metre of travel

// Upper bound on simultaneous instances, not a cut-off. At most N×N distinct
// ground tiles intersect the range square. Combine all detail layers per tile.
function capacity(tiles:Stand[]) {
  const counts=new Map<number,number>()
  for (const {x,z,mesh} of tiles) {
    const key=x*65536+z
    counts.set(key,(counts.get(key) ?? 0)+mesh.count)
  }
  const n=1+Math.ceil(2*MAX_RADIUS/TILE)
  const densest=[...counts.values()].sort((a,b)=>b-a).slice(0,n*n)
  return Math.max(1,densest.reduce((a,b)=>a+b,0))
}

export function foliage(scene:T.Scene, stands:Stand[]) {
  const moving={leaves:crownMaterial(true,false),wood:crownMaterial(true,true)}
  const still={leaves:crownMaterial(false,false),wood:crownMaterial(false,true)}
  const matrix=new T.Matrix4(), scale=new T.Vector3(), color=new T.Color()
  const frustum=new T.Frustum(), bounds=new T.Sphere()
  const layers = (['leaves','needles','spruce'] as const).map(shape=>{
    const tiles=stands.filter(s=>s.shape===shape)
    const geo=branchGeometry(shape)
    const limit=capacity(tiles)
    const leaves=new T.InstancedMesh(geo.leaves,moving.leaves,limit)
    const wood=new T.InstancedMesh(geo.branches,moving.wood,limit)
    // Leaves and branches share poses. The coarse geometry remains as a dark
    // inner canopy, and is the only geometry in the shadow pass.
    leaves.instanceMatrix.setUsage(T.DynamicDrawUsage)
    wood.instanceMatrix=leaves.instanceMatrix
    leaves.setColorAt(0,color)
    leaves.instanceColor!.setUsage(T.DynamicDrawUsage)
    leaves.count=wood.count=0
    leaves.frustumCulled=wood.frustumCulled=false
    leaves.receiveShadow=wood.receiveShadow=true
    scene.add(leaves,wood)
    const sources:T.InstancedMesh[]=[]
    const indices=new Uint32Array(limit)
    return {shape,leaves,wood,sources,indices,tiles}
  })
  const previous=new T.Vector3(Infinity,0,Infinity), rotation=new T.Quaternion()
  let lastRadius=-1, blowing=true, lastZoom=0
  return (camera:T.Camera, eye:T.Vector3, altitude:number, quality:Quality)=>{
    const radius=altitude>quality.foliage+20 ? 0 : quality.foliage
    if (quality.wind!==blowing) {
      blowing=quality.wind
      const materials=blowing ? moving : still
      for (const layer of layers) {
        layer.leaves.material=materials.leaves
        layer.wood.material=materials.wood
      }
    }
    const zoom=camera.projectionMatrix.elements[0]
    if (lastRadius===radius && (!radius || (previous.distanceToSquared(eye)<0.25 &&
      rotation.angleTo(camera.quaternion)<TURN && lastZoom===zoom))) return
    previous.copy(eye)
    rotation.copy(camera.quaternion)
    lastZoom=zoom
    lastRadius=radius
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem)
    for (const {shape,leaves,wood,sources,indices,tiles} of layers) {
      for (let i=0;i<leaves.count;i++) {
        leaves.getMatrixAt(i,matrix)
        sources[i].setMatrixAt(indices[i],matrix)
        sources[i].instanceMatrix.needsUpdate=true
      }
      let count=0
      if (radius) for (const {x,z,mesh} of tiles) {
        if ((x-eye.x)**2+(z-eye.z)**2>(radius+MARGIN)**2) continue
        const data=mesh.instanceMatrix.array
        for (let i=0; i<mesh.count; i++) {
          const p=i*16+12
          bounds.center.fromArray(data,p)
          const distance=bounds.center.distanceToSquared(eye)
          if (distance>radius*radius) continue
          mesh.getMatrixAt(i,matrix)
          // Include outer twigs plus enough motion to cover the next pose refresh.
          bounds.radius=matrix.getMaxScaleOnAxis()*1.5+0.5+Math.sqrt(distance)*TURN
          if (!frustum.intersectsSphere(bounds)) continue
          sources[count]=mesh
          indices[count]=i
          mesh.getColorAt(i,color)
          leaves.setMatrixAt(count,matrix)
          leaves.setColorAt(count++,color)
          const blend=T.MathUtils.smoothstep(Math.sqrt(distance)/radius,0.65,1)
          const inner=T.MathUtils.lerp(shape==='spruce' ? 0.26 : 0.52,0.95,blend)
          scale.set(inner,shape==='spruce' ? 0.94 : inner,inner)
          mesh.setMatrixAt(i,matrix.scale(scale))
          mesh.instanceMatrix.needsUpdate=true
        }
      }
      leaves.count=wood.count=count
      leaves.visible=wood.visible=count>0
      if (!count) continue
      for (const attr of [leaves.instanceMatrix,leaves.instanceColor!]) {
        attr.clearUpdateRanges()
        attr.addUpdateRange(0,count*attr.itemSize)
        attr.needsUpdate=true
      }
    }
  }
}
