import * as T from 'three/webgpu'
import { instanceIndex, time, uniform, vec3 } from 'three/tsl'
import { TILE, type Ground, type Shape, type Tile } from './batch'
import type { District } from './generate'
import { horizon } from './horizon'
import { reflection } from './reflection'
import { foliage, type Stand } from './foliage'
import type { Quality } from './quality'

// One upload per RGB value, including the sRGB -> linear colour conversion.
const colors = new Map<number,T.Color>()
function pigment(rgb: number) {
  let value = colors.get(rgb)
  if (!value) { value = new T.Color(rgb); colors.set(rgb,value) }
  return value
}

function faces(data: Float32Array, material: T.Material) {
  const positions = new Float32Array(data.length/10*9)
  const rgb = new Float32Array(positions.length)
  for (let i=0, p=0; i<data.length; i+=10, p+=9) {
    const color = pigment(data[i+9])
    for (let j=0; j<9; j++) positions[p+j]=data[i+j]
    for (let j=0; j<9; j+=3) color.toArray(rgb,p+j)
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(positions,3))
  geo.setAttribute('color',new T.BufferAttribute(rgb,3))
  geo.computeVertexNormals()
  return new T.Mesh(geo,material)
}

function instances(data: Float32Array, geo: T.BufferGeometry, mat: T.Material) {
  const mesh = new T.InstancedMesh(geo,mat,data.length/13)
  const matrices = mesh.instanceMatrix.array
  for (let i=0, p=0, n=0; i<data.length; i+=13, p+=16, n++) {
    for (let j=0; j<4; j++) {
      matrices[p+4*j] = data[i+3*j]
      matrices[p+4*j+1] = data[i+3*j+1]
      matrices[p+4*j+2] = data[i+3*j+2]
    }
    mesh.setColorAt(n,pigment(data[i+12]))
  }
  mesh.computeBoundingSphere()
  return mesh
}

// Shared edge samples keep adjacent terrain patches watertight. Smaller patches
// let first-person cameras skip everything outside the frustum, including underfoot.
function terrain(scene: T.Scene, {cols, rows, spacing, heights, colors}: Ground) {
  const material = new T.MeshLambertMaterial({vertexColors:true})
  const patch = 64 // cells; at 2 m/sample one patch covers a few streets
  for (let z=0; z<rows-1; z+=patch) {
    for (let x=0; x<cols-1; x+=patch) {
      const w = Math.min(cols-1-x,patch), h = Math.min(rows-1-z,patch)
      const geo = new T.PlaneGeometry(w*spacing,h*spacing,w,h).rotateX(-Math.PI/2)
      const pos = geo.getAttribute('position')
      const rgb = new Float32Array(pos.count*3)
      for (let j=0, p=0; j<=h; j++) {
        for (let i=0; i<=w; i++, p++) {
          const idx = (z+j)*cols + x+i
          pos.setY(p,heights[idx])
          pigment(colors[idx]).toArray(rgb,p*3)
        }
      }
      geo.setAttribute('color',new T.BufferAttribute(rgb,3))
      geo.computeVertexNormals()
      const mesh = new T.Mesh(geo,material)
      mesh.position.set((x+(w-cols+1)/2)*spacing,0,(z+(h-rows+1)/2)*spacing)
      mesh.receiveShadow = true
      scene.add(mesh)
    }
  }
}

export function scenery(scene: T.Scene, district: District) {
  terrain(scene,district.ground)
  scene.add(horizon(district))
  const box = new T.BoxGeometry()
  const pool = new T.CircleGeometry(1,16).rotateX(-Math.PI/2)
  const fade = new Float32Array(pool.attributes.position.count*3)
  fade.set([1,1,1]) // interpolate from the lamp at the centre to zero at the rim
  pool.setAttribute('color',new T.BufferAttribute(fade,3))
  const blob=new T.IcosahedronGeometry(), cone=new T.ConeGeometry(1,1,6).toNonIndexed()
  cone.computeVertexNormals()
  const primitives = { box, window:box, lamp:box, pool, blob, cone, leaves:blob, needles:blob, spruce:cone }
  const lamp = new T.MeshLambertMaterial({emissive:0xffae51,emissiveIntensity:0})
  const pane = new T.MeshStandardNodeMaterial({roughness:0.38})
  const twilight = uniform(0)
  // Stagger the windows over a minute. Only the occupied subset is emissive;
  // switching takes a fraction of a second and never affects street lamps.
  const room = instanceIndex.toFloat().mul(2.39996)
  const phase = time.mul(room.sin().mul(0.026).add(0.105)).add(room)
  const occupied = phase.sin().smoothstep(-0.74,-0.68)
  pane.emissiveNode = vec3(1,0.42,0.095).mul(occupied).mul(twilight)
  const spill = new T.MeshBasicMaterial({vertexColors:true,transparent:true,blending:T.AdditiveBlending,depthWrite:false,fog:false})
  const matte = new T.MeshLambertMaterial()
  const surface = new T.MeshLambertMaterial({side:T.DoubleSide, vertexColors:true})
  const lake = new T.MeshPhongMaterial({side:T.DoubleSide, vertexColors:true,shininess:54,specular:0x82b7c8})
  const pavement = new T.MeshPhongMaterial({side:T.DoubleSide,vertexColors:true,shininess:27})
  const materials = {box:matte, cone:matte, blob:matte, face:surface, water:lake, pavement, window:pane,
    lamp, pool:spill, leaves:matte, needles:matte, spruce:matte}
  const stands: Stand[] = []
  const water: T.Mesh[] = []
  const tiles = district.tiles.map(({x,z,level,parts}: Tile) => {
    const group = new T.Group()
    for (const shape of Object.keys(parts) as Shape[]) {
      const data = parts[shape]!, material = materials[shape]
      const mesh = shape === 'water' || shape === 'face' || shape === 'pavement'
        ? faces(data,material) : instances(data,primitives[shape],material)
      mesh.castShadow = shape !== 'water' && shape !== 'pool' && shape !== 'window'
      mesh.receiveShadow = shape !== 'pool'
      if (shape === 'water') water.push(mesh)
      if (mesh instanceof T.InstancedMesh && (shape==='leaves' || shape==='needles' || shape==='spruce')) {
        stands.push({shape,x,z,mesh})
      }
      group.add(mesh)
    }
    scene.add(group)
    return {x,z,level,group}
  })
  const reflect = reflection(scene,water)
  const canopy = foliage(scene,stands)
  district.tiles.length = 0
  colors.clear()
  // Include half a tile's diagonal in the LOD budget to preserve nearby detail
  // when the eye crosses a tile border. Layers are authored as additions, not duplicates.
  const margin = TILE / Math.SQRT2
  const near = 55 + margin, middle = 145 + margin
  return (eye: T.Vector3, altitude: number, night: number, wet:boolean, quality:Quality) => {
    reflect(eye,quality.reflections)
    canopy(eye,altitude>quality.foliage+20 ? 0 : quality.foliage,quality.wind)
    // Smooth wet asphalt catches the sun and the specular streak under each lamp.
    pavement.color.setHex(wet ? 0x919ba4 : 0xffffff)
    pavement.specular.setHex(wet ? 0xacbdcf : 0x101010)
    twilight.value = night*3.1
    lamp.emissiveIntensity = night*3.5
    spill.visible = night > 0
    spill.opacity = night*0.52
    for (const {x,z,level,group} of tiles) {
      const d = (eye.x-x)**2 + (eye.z-z)**2 + altitude*altitude
      group.visible = level === 0 || (level === 1 && d < middle*middle) || (level === 2 && d < near*near)
        || (level === 3 && d >= middle*middle) || (level === 4 && d >= near*near && d < middle*middle)
    }
  }
}
