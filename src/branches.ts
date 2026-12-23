import * as T from 'three/webgpu'
import { attribute, positionLocal, time, vec3 } from 'three/tsl'
import type { Canopy } from './batch'
import { random } from './world'

// A reusable unit crown per growth habit. Its original instance transform supplies
// the metres, aspect, azimuth and tint. Only the small branch templates live here.
class Geometry {
  positions: number[] = []
  colors: number[] = []
  bend: number[] = []
  indices: number[] = []

  point(p:T.Vector3, light:number, flexibility:number) {
    this.positions.push(p.x,p.y,p.z)
    this.colors.push(light,light,light)
    return this.bend.push(flexibility)-1
  }

  // Triangular tapered branch, with a fixed base and a flexible tip.
  branch(from:T.Vector3, to:T.Vector3, radius:number, base:number, tip:number) {
    const axis = to.clone().sub(from).normalize()
    const normal = new T.Vector3(-axis.z,0,axis.x).normalize()
    const p = new T.Vector3()
    const first = this.bend.length
    for (let i=0;i<3;i++) {
      this.point(p.copy(from).addScaledVector(normal,radius),0.8,base)
      this.point(p.copy(to).addScaledVector(normal,radius*0.52),1,tip)
      normal.applyAxisAngle(axis,2*Math.PI/3)
      const a=first+i*2, b=first+(i+1)%3*2
      this.indices.push(a,b,a+1,b,b+1,a+1)
    }
  }

  finish() {
    const geo = new T.BufferGeometry()
    geo.setIndex(this.indices)
    geo.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    geo.setAttribute('color',new T.Float32BufferAttribute(this.colors,3))
    geo.setAttribute('flex',new T.Float32BufferAttribute(this.bend,1))
    geo.computeVertexNormals()
    return geo
  }
}

export function branchGeometry(kind:Canopy) {
  const fir=kind==='spruce', broad=kind==='leaves'
  const wood=new Geometry(), foliage=new Geometry()
  const rand=random(fir ? 292 : broad ? 719 : 117)
  const limbs=fir ? 32 : 22
  // Sweep a spiral around the trunk. Stagger the shoots so the crown reads
  // as tufts rather than a stack of identical horizontal rings.
  const goldenAngle=Math.PI*(3-Math.sqrt(5))
  for (let i=0;i<limbs;i++) {
    const a=goldenAngle*i+rand()*0.32
    const f=(i+0.5)/limbs
    const height=fir ? f*0.93-0.44 : f*1.72-0.82
    const reach=(fir ? 1-f*0.89 : Math.sqrt(1-height*height))*(0.78+rand()*0.24)
    const axis=new T.Vector3(Math.cos(a),0,Math.sin(a))
    const across=new T.Vector3(-axis.z,0,axis.x)
    const base=new T.Vector3(0,fir ? Math.min(0.5,height+0.17) : -0.22,0)
    const end=axis.clone().multiplyScalar(reach).setY(height)
    const fork=base.clone().lerp(end,0.56)
    fork.y-=fir ? 0.06 : 0.08
    wood.branch(base,fork,0.026,0,0.13)
    wood.branch(fork,end,0.016,0.13,0.46)
    const shoots=broad ? 5 : 6
    for (let j=0;j<shoots;j++) {
      const t=(j+1)/shoots
      const root=fork.clone().lerp(end,t)
      const side=j%2 ? 1 : -1
      const size=fir ? reach*0.32+0.07 : 0.25
      const tip=root.clone().addScaledVector(across,side*size*(0.45+rand()*0.55)).addScaledVector(axis,size*0.32)
      tip.y+=fir ? -0.08 : (rand()-0.34)*0.43
      wood.branch(root,tip,0.009,0.13+0.33*t,0.65)
      const scale=(broad ? 0.2 : 0.23)*(fir ? 0.5+reach*0.58 : 1)
      const count=broad ? 9 : 8
      for (let k=0;k<count;k++) {
        const u=(k+rand())/count
        const stalk=root.clone().lerp(tip,u)
        const dir=a+side*0.7+(k%2 ? 1 : -1)*(0.4+rand())
        const len=scale*(0.68+0.55*rand())
        const flap=new T.Vector3(Math.cos(dir),fir ? -0.32 : rand()-0.42,Math.sin(dir))
        const edge=new T.Vector3(-Math.sin(dir),rand()-0.5,Math.cos(dir))
        const blade=stalk.clone().addScaledVector(flap,len)
        const mid=stalk.clone().lerp(blade,0.5)
        const width=len*(broad ? 0.37 : 0.23)
        const value=(0.66+0.82*rand())*(0.94+0.24*height)
        const flexibility=0.13+0.33*t+(0.52-0.33*t)*u
        const start=foliage.point(stalk,value*0.63,flexibility)
        foliage.point(mid.clone().addScaledVector(edge,width),value,0.78)
        foliage.point(blade,value*1.15,1)
        foliage.point(mid.addScaledVector(edge,-width),value*0.88,0.78)
        foliage.indices.push(start,start+1,start+2,start,start+2,start+3)
      }
    }
  }
  return { leaves:foliage.finish(), branches:wood.finish() }
}

export function crownMaterial(wind:boolean, wood:boolean) {
  const params={side:T.DoubleSide, vertexColors:true, color:wood ? 0x614431 : 0xffffff}
  if (!wind) return new T.MeshLambertMaterial(params)
  const material=new T.MeshLambertNodeMaterial(params)
  // positionLocal already includes the instance matrix. Neighbouring crowns see
  // the same gust in world space. Flex is zero where the branch meets the trunk.
  const flex=attribute('flex','float')
  const phase=positionLocal.x.mul(0.43).add(positionLocal.z.mul(0.24))
  const breeze=phase.add(time.mul(1.7)).sin().mul(0.094)
  const flutter=phase.mul(13).sub(time.mul(5.2)).sin().mul(0.022).mul(flex)
  const sweep=breeze.add(flutter).mul(flex)
  material.positionNode=positionLocal.add(vec3(sweep,sweep.mul(0.27),sweep.mul(0.41)))
  return material
}
