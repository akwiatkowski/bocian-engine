import * as T from 'three/webgpu'
import { attribute, dot, float, positionGeometry, texture, uniform, vec3 } from 'three/tsl'
import { axisX, axisY, axisZ, bindAxes } from './instanceSpace'
import { resources } from './resources'
import { motionTime } from './motionTime'

// Model B: pressure underfoot has a 55 cm radius and decays at 2.8/s.
// Keep the peak and its time, not one updated transform per visible tuft.
const FOOT=0.55, RECOVERY=2.8
export class FootPressure {
  readonly values:Float32Array
  dirty=false
  constructor(side:number) { this.values=new Float32Array(side*side*2) }

  clear() {
    this.values.fill(0)
    this.dirty=true
  }

  forget(slot:number) {
    if (!this.values[2*slot]) return
    this.values[2*slot]=0
    this.dirty=true
  }

  at(slot:number,now:number) {
    return this.values[slot*2]*Math.exp(-RECOVERY*(now-this.values[slot*2+1]))
  }

  press(slot:number,dx:number,dz:number,now:number) {
    const weight=1-(dx*dx+dz*dz)/(FOOT*FOOT)
    if (weight<=0 || weight<=this.at(slot,now)) return
    this.values[slot*2]=weight
    this.values[slot*2+1]=now
    this.dirty=true
  }
}

// Keep the original gust envelope. Wind speed saturates at 11 m/s.
export function grassWind(scene:T.Scene,mesh:T.InstancedMesh,side:number,step:number) {
  const pressure=new FootPressure(side)
  const map=new T.DataTexture(pressure.values,side,side,T.RGFormat,T.FloatType)
  resources(scene).own(map)
  const axes=bindAxes(mesh)
  mesh.geometry.setAttribute('bladeRoot',new T.InterleavedBufferAttribute(axes,3,12))
  const root=attribute('bladeRoot','vec3')
  const seconds=motionTime(scene), wind=uniform(new T.Vector2())
  // Cell centres wrap at the window diameter, including negative world positions.
  const uv=root.xz.div(step).round().add(0.5).div(side).fract()
  const footprint=texture(map,uv,0)
  const bend=footprint.r.mul(seconds.sub(footprint.g).max(0).mul(-RECOVERY).exp())
  const phase=root.x.mul(1.7).add(root.z.mul(0.9)).sub(seconds.mul(3))
  const gust=wind.mul(phase.sin().mul(0.32).add(0.68)).mul(bend.oneMinus())
  // Three r180 applies positionNode before instancing. Invert the horizontal
  // rotation and scale, then subtract the vertical shear of the terrain plane.
  const height=axisY.y
  const dx=dot(axisX.xz,gust).div(dot(axisX.xz,axisX.xz)).add(bend).mul(height)
  const dz=dot(axisZ.xz,gust).div(dot(axisZ.xz,axisZ.xz)).mul(height)
  const dy=float(-0.83).mul(bend).sub(axisX.y.mul(dx).add(axisZ.y.mul(dz)).div(height))
  const material=new T.MeshLambertNodeMaterial({vertexColors:true,side:T.DoubleSide,flatShading:true})
  material.positionNode=positionGeometry.add(vec3(dx,dy,dz).mul(positionGeometry.y))
  mesh.material=material

  function update(x:number,z:number,blowing:boolean) {
    const strength=blowing ? 0.52/Math.max(11,Math.hypot(x,z)) : 0
    wind.value.set(x*strength,z*strength)
    if (pressure.dirty) {
      map.needsUpdate=true
      pressure.dirty=false
    }
  }
  return {axes,pressure,update}
}
