import * as T from 'three/webgpu'
import { float, mix, mrt, output, pass, transformedNormalView, vec2, vec3, uv } from 'three/tsl'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import type { District } from './generate'
import { Grid } from './land/grid'
import { random } from './world'

// GTAO is evaluated from scene depth at half resolution. Geometry is still
// rendered at native resolution; the final glow uses only HDR highlights.
export function lens(renderer: T.WebGPURenderer, scene: T.Scene, camera: T.Camera) {
  const image = pass(scene,camera)
  const color = image.getTextureNode('output')
  image.setMRT(mrt({output, normal:transformedNormalView}))
  const shade = ao(image.getTextureNode('depth'),image.getTextureNode('normal'),camera)
  shade.resolutionScale = 0.5
  shade.radius.value = 1.1 // m: contact from eaves, walls and tree bases, not whole blocks
  shade.samples.value = 8
  const occlusion = mix(float(0.52),float(1),shade.getTextureNode().r)
  const lit = color.rgb.mul(occlusion)
  const halo = bloom(color,0.42,0.5,1.04)
  const falloff = uv().sub(vec2(0.5)).length().smoothstep(0.32,0.74)
  const framed = lit.add(halo.rgb).mul(float(1).sub(falloff.mul(0.14)))
  const luminance = framed.dot(vec3(0.2126,0.7152,0.0722)) // Rec. 709 linear luminance
  return new T.PostProcessing(renderer,mix(vec3(luminance),framed,1.08))
}

// Axially feathered ribbons: no sprites or painted fog. Each cross-section
// goes to zero at both edges so overlapping layers add softly in linear light.
function veil(color: number, additive: boolean) {
  const geometry = new T.PlaneGeometry(2,1,8,8)
  const position = geometry.getAttribute('position')
  const rgba = new T.BufferAttribute(new Float32Array(position.count*4),4)
  for (let i=0; i<position.count; i++) {
    const x = position.getX(i), y = position.getY(i)
    const strength = (1-x*x)**3 * (1-4*y*y)**2
    rgba.setXYZW(i,1,1,1,strength)
    if (additive) position.setX(i,x*(1-y))
  }
  geometry.setAttribute('color',rgba)
  const material = new T.MeshBasicMaterial({color, vertexColors:true, depthWrite:false, side:T.DoubleSide,
    transparent:true, fog:false, blending:additive ? T.AdditiveBlending : T.NormalBlending})
  material.forceSinglePass = true
  // Bound overdraw even in a forest with thousands of possible shafts.
  const mesh = new T.InstancedMesh(geometry,material,additive ? 48 : 80)
  mesh.frustumCulled = false
  mesh.count = 0
  return mesh
}

export function atmosphere(scene: T.Scene, district: District) {
  const {cols, rows, spacing} = district.ground
  const height = new Grid(cols,rows,spacing).sample(district.surface)
  const shafts = veil(0xffe6ac,true), mist = veil(0xc5d7de,false)
  scene.add(shafts,mist)
  const woods: T.Vector3[] = [], banks: T.Vector3[] = []
  const rng = random(3743)
  const trunks = district.trunks
  for (let i=0; i<trunks.length; i+=3) {
    if (trunks[i+2]<0.16 || rng()>0.052) continue
    const x=trunks[i]+1.6, z=trunks[i+1]+2.4
    woods.push(new T.Vector3(x,height(x,z),z))
  }
  // Pools of cold air sit in low ground and over open water, not on rooftops.
  const stride = Math.max(1,Math.round(19/spacing))
  for (let j=0; j<rows; j+=stride) for (let i=0; i<cols; i+=stride) {
    const p=j*cols+i
    const water=district.landing[p]===2
    if (!water && (district.surface[p]>-1 || rng()>0.14)) continue
    banks.push(new T.Vector3((i-(cols-1)/2)*spacing,district.surface[p],(j-(rows-1)/2)*spacing))
  }
  const right=new T.Vector3(), axis=new T.Vector3(), toward=new T.Vector3(), third=new T.Vector3()
  const matrix=new T.Matrix4()
  return (eye:T.Vector3, center:T.Vector3, time:number, wet:boolean) => {
    const dusk = time===1
    shafts.material.opacity = dusk ? 0.15 : 0.067
    mist.material.opacity = (dusk ? 0.19 : time===2 ? 0.12 : 0.045) + (wet ? 0.085 : 0)
    shafts.count = 0
    if (time!==2 && !wet) {
      axis.set(325,dusk ? 139 : 336,-90).normalize()
      for (const p of woods) {
        if (p.distanceToSquared(center)>85**2) continue
        toward.subVectors(eye,p).normalize()
        right.crossVectors(axis,toward).normalize()
        third.crossVectors(right,axis)
        matrix.makeBasis(right.multiplyScalar(1.7),axis,third)
        matrix.scale(toward.set(1,24,1))
        matrix.setPosition(toward.copy(p).addScaledVector(axis,9))
        shafts.setMatrixAt(shafts.count++,matrix)
        if (shafts.count===shafts.instanceMatrix.count) break
      }
    }
    mist.count = 0
    for (const p of banks) {
      if (p.distanceToSquared(center)>165**2 || p.distanceToSquared(eye)<8**2) continue
      toward.subVectors(eye,p).normalize()
      right.set(toward.z,0,-toward.x).normalize()
      axis.crossVectors(toward,right).normalize()
      matrix.makeBasis(right.multiplyScalar(27),axis.multiplyScalar(5+11*Math.abs(toward.y)),toward)
      matrix.setPosition(p.x,p.y+1.4,p.z)
      mist.setMatrixAt(mist.count++,matrix)
      if (mist.count===mist.instanceMatrix.count) break
    }
    shafts.instanceMatrix.needsUpdate = true
    mist.instanceMatrix.needsUpdate = true
  }
}
