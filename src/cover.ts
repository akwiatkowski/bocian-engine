import * as T from 'three/webgpu'
import { bindAxes } from './instanceSpace'
import { Cover, COVER_STRIDE, TILE, type Tile, type Vec } from './batch'
import type { Species } from './simulation/contracts'

// A tuft, not a blade, is the unit of instancing. Dimensions are fractions of
// the pose supplied by the worker. The foot stays planted as stems grow.
function template(kind: Cover) {
  if (kind === Cover.Moss) return new T.IcosahedronGeometry()
  const points: number[] = [], accents: number[] = []
  function triangle(a: Vec, b: Vec, c: Vec, accent = 0) {
    points.push(...a, ...b, ...c)
    accents.push(accent, accent, accent)
  }
  function stem(width: number, base: number) {
    triangle([-width,base,0],[width,base,0],[0,1.04,0],1)
    triangle([0,base,-width],[0,base,width],[0,1.04,0],1)
  }
  if (kind === Cover.Litter) {
    triangle([-1,0,0],[1,1,-0.66],[1,0,0.66])
  } else if (kind === Cover.Lily) {
    // Leave a radial notch in the pad.
    for (let i=0; i<8; i++) {
      const a=i*0.72, b=a+0.72
      triangle([0,0,0],[Math.cos(a),0.009,Math.sin(a)],[Math.cos(b),0.009,Math.sin(b)])
    }
  } else if (kind === Cover.Flower || kind === Cover.WaterFlower || kind === Cover.Mushroom) {
    const mushroom=kind===Cover.Mushroom
    const water=kind===Cover.WaterFlower
    if (!water) stem(mushroom ? 0.24 : 0.13, -0.08)
    for (let i=0; i<7; i++) {
      const a=i*Math.PI*2/7, b=(i+1)*Math.PI*2/7
      const x=Math.cos(a), z=Math.sin(a)
      if (mushroom) {
        triangle([0,1.35,0],[x,0.86,z],[Math.cos(b),0.86,Math.sin(b)])
      } else {
        const y=water ? 0.1 : 0.97
        triangle([-z*0.44,y,x*0.44],[z*0.44,y,-x*0.44],[x,water ? 1 : 1.15,z])
      }
    }
  } else if (kind === Cover.Fern) {
    for (let i=0; i<4; i++) {
      const a=i*2.4, x=Math.cos(a), z=Math.sin(a)
      triangle([-z*0.05,0,x*0.05],[z*0.05,0,-x*0.05],[x,1,z])
      for (let j=1; j<=3; j++) {
        const t=j*0.22, w=0.31-t*0.24
        for (const sign of [-1,1]) triangle([x*t,t,z*t],[x*(t+0.18),t+0.18,z*(t+0.18)],
          [x*(t+0.24)+sign*z*w,t+0.3,z*(t+0.24)-sign*x*w])
      }
    }
  } else {
    const reed=kind===Cover.Reed
    const count=reed ? 13 : kind===Cover.Sedge ? 6 : 4
    for (let i=0; i<count; i++) {
      const a=i*2.4, x=Math.cos(a), z=Math.sin(a)
      const width=reed && i>=4 ? 0.07 : 0.15
      const radius=reed ? 0.29 : 0.1, y=reed ? -0.72 : 0
      const reach=(reed ? 0.72 : 0.38)+0.23*Math.sin(a)
      triangle([x*radius-z*width,y,z*radius+x*width],[x*radius+z*width,y,z*radius-x*width],
        [x*reach,0.76+0.23*Math.cos(a*3),z*reach])
    }
    if (reed) {
      stem(0.026,-0.72)
      for (let i=0; i<4; i++) {
        const a=i*Math.PI/2, x=Math.cos(a)*0.064, z=Math.sin(a)*0.064
        triangle([0,0.86,0],[x,1,z],[-z,1,x],1)
        triangle([0,1.14,0],[x,1,z],[-z,1,x],1)
      }
    }
  }
  const geometry=new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3))
  geometry.setAttribute('accent',new T.Float32BufferAttribute(accents,1))
  geometry.computeVertexNormals()
  return geometry
}

function species(kind: Cover): Species {
  switch (kind) {
    case Cover.Litter: return 'oak'
    case Cover.Reed: case Cover.Sedge: return 'sedge'
    case Cover.Flower: case Cover.WaterFlower: case Cover.Lily: return 'flower'
    default: return 'grass'
  }
}

// Only the instanced attributes differ from tile to tile.
export function poses(base: T.BufferGeometry) {
  const geometry=new T.BufferGeometry()
  geometry.index=base.index
  geometry.attributes={...base.attributes}
  geometry.boundingSphere=base.boundingSphere
  return geometry
}

export function groundCover(scene: T.Scene, tiles: Tile[], material: (kind:Cover)=>T.Material,
                            growthKey: (species:Species,offset:number)=>number) {
  const templates=new Map<Cover,T.BufferGeometry>()
  const layers: { group:T.Group; range:number; x:number; z:number }[]=[]
  const matrix=new T.Matrix4(), scale=new T.Vector3(), color=new T.Color()
  const counts=new Map<Cover,number>()
  for (const {cover,x,z,level} of tiles) {
    if (!cover) continue
    const group=new T.Group()
    scene.add(group)
    if (level) {
      const range=(level===1 ? 145 : 55)+TILE/Math.SQRT2
      layers.push({group,range:range*range,x,z})
    }
    counts.clear()
    for (let i=0; i<cover.length; i+=COVER_STRIDE) counts.set(cover[i],(counts.get(cover[i]) ?? 0)+1)
    for (const [kind,count] of counts) {
      let base=templates.get(kind)
      if (!base) {
        base=template(kind)
        base.computeBoundingSphere()
        templates.set(kind,base)
      }
      const geo=poses(base)
      const roots=new T.InstancedBufferAttribute(new Float32Array(count*4),4)
      const tints=new T.InstancedBufferAttribute(new Float32Array(count*3),3)
      geo.setAttribute('plant',roots)
      geo.setAttribute('tint',tints)
      const mesh=new T.InstancedMesh(geo,material(kind),count)
      mesh.userData.cover=kind
      bindAxes(mesh)
      mesh.receiveShadow=true
      mesh.castShadow=kind===Cover.Reed
      group.add(mesh)
      const plant=species(kind)
      for (let i=0,n=0; i<cover.length; i+=COVER_STRIDE) {
        if (cover[i]!==kind) continue
        const u=cover[i+1], y=cover[i+2], v=cover[i+3]
        const yaw=cover[i+7]
        matrix.makeRotationY(yaw).scale(scale.fromArray(cover,i+4)).setPosition(u,y,v)
        mesh.setMatrixAt(n,matrix)
        roots.setXYZW(n,u,y,v,growthKey(plant, Math.floor(yaw*13/(Math.PI*2))-6))
        color.setHex(cover[i+8]).toArray(tints.array,n*3)
        n++
      }
      mesh.computeBoundingSphere()
      mesh.boundingSphere!.radius+=1 // water level change and wind, metres
    }
  }
  const previous=new T.Vector3(Infinity,0,Infinity)
  return (eye:T.Vector3, altitude:number)=>{
    if ((previous.x-eye.x)**2+(previous.z-eye.z)**2+(previous.y-altitude)**2<1) return
    previous.set(eye.x,altitude,eye.z)
    for (const {group,range,x,z} of layers) group.visible=(x-eye.x)**2+(z-eye.z)**2+altitude*altitude<range
  }
}
