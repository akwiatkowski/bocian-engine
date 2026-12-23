import * as T from 'three/webgpu'
import { attribute, positionLocal, time, vec3 } from 'three/tsl'
import type { Canopy } from './batch'
import { random } from './world'

const goldenAngle=Math.PI*(3-Math.sqrt(5))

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

// Spruce limbs grow in whorls down the leader. A pine crown is flatter, with
// upright shoots at the ends. Geometry is in unit-crown coordinates, not metres.
function evergreen(spruce:boolean) {
  const wood=new Geometry(), foliage=new Geometry()
  const rand=random(spruce ? 292 : 117)
  const tiers=spruce ? 7 : 4
  const down=spruce ? 0.13 : 0.24
  const up=new T.Vector3(0,1,0)
  for (let tier=0;tier<tiers;tier++) {
    const f=tier/tiers
    const arms=spruce ? 9-Math.floor(f*4) : 7
    const ringRotation=tier*goldenAngle+rand()*0.36
    for (let j=0;j<arms;j++) {
      const angle=ringRotation+(j+rand()*0.38)*2*Math.PI/arms
      const axis=new T.Vector3(Math.cos(angle),0,Math.sin(angle))
      const across=new T.Vector3(-axis.z,0,axis.x)
      const reach=(spruce ? 1-f*0.9 : 0.93-0.18*f)*(0.78+rand()*0.36)
      const base=new T.Vector3(0,spruce ? -0.29+0.8*f : -0.21,0)
      const elbow=base.clone().addScaledVector(axis,reach*0.56)
      elbow.y-=spruce ? reach*0.13 : 0.17-f*0.45
      const end=elbow.clone().addScaledVector(axis,reach*0.44).addScaledVector(across,(rand()-0.5)*0.23)
      end.y+=spruce ? (rand()-0.54)*0.09 : f*0.69-0.05
      const thickness=0.009+0.015*reach
      wood.branch(base,elbow,thickness,0,0.18)
      wood.branch(elbow,end,thickness*0.61,0.18,0.41)
      // Independent, alternating side shoots break the hard lower edge of the
      // silhouette. A shaded central spray and separate needles share a stem.
      for (let k=0;k<10;k++) {
        const t=0.17+(k+rand()*0.55)*0.085
        const root=t<0.56 ? base.clone().lerp(elbow,t/0.56) : elbow.clone().lerp(end,(t-0.56)/0.44)
        const side=k%2 ? 1 : -1
        const size=(0.56+reach*0.61)*(1-0.42*t)*(0.78+rand()*0.42)
        const growth=axis.clone().multiplyScalar(0.23*size).addScaledVector(across,side*0.21*size)
        growth.y=(spruce ? -1 : 1)*down*size*(0.5+rand()*0.65)
        const tip=root.clone().add(growth)
        const normal=new T.Vector3().crossVectors(up,growth).normalize()
        const bend=0.35*t
        const light=0.65+0.42*f+rand()*0.45
        const w=(spruce ? 0.105 : 0.15)*size
        const mid=root.clone().lerp(tip,0.55)
        const start=foliage.point(root,light*0.51,bend)
        foliage.point(mid.clone().addScaledVector(normal,w),light,0.45)
        foliage.point(tip,light*1.27,0.74)
        foliage.point(mid.clone().addScaledVector(normal,-w),light*0.85,0.45)
        foliage.indices.push(start,start+1,start+2,start,start+2,start+3)
        for(let n=0;n<12;n++) {
          const s=(n+rand()*0.5)/12
          const foot=root.clone().lerp(tip,s)
          const dir=n%2 ? 1 : -1
          const blade=foot.clone().addScaledVector(growth,0.39+rand()*0.26)
            .addScaledVector(normal,dir*w*(0.7+rand()*0.86)*(1-0.45*s))
          blade.y+=size*(spruce ? rand()*0.09-0.028 : rand()*0.19)
          const flex=bend+(0.74-bend)*s
          const id=foliage.point(foot,light*0.74,flex)
          foliage.point(foot.addScaledVector(growth,0.17),light,flex+0.05)
          foliage.point(blade,light*(1.12+rand()*0.41),0.93)
          foliage.indices.push(id,id+1,id+2)
        }
      }
    }
  }
  return {leaves:foliage.finish(), branches:wood.finish()}
}

export function branchGeometry(kind:Canopy) {
  if (kind!=='leaves') return evergreen(kind==='spruce')
  const wood=new Geometry(), foliage=new Geometry()
  const rand=random(719)
  const limbs=22
  // Sweep a spiral around the trunk. Stagger the shoots so the crown reads
  // as tufts rather than a stack of identical horizontal rings.
  for (let i=0;i<limbs;i++) {
    const a=goldenAngle*i+rand()*0.32
    const f=(i+0.5)/limbs
    const height=f*1.72-0.82
    const reach=Math.sqrt(1-height*height)*(0.78+rand()*0.24)
    const axis=new T.Vector3(Math.cos(a),0,Math.sin(a))
    const across=new T.Vector3(-axis.z,0,axis.x)
    const base=new T.Vector3(0,-0.22,0)
    const end=axis.clone().multiplyScalar(reach).setY(height)
    const fork=base.clone().lerp(end,0.56)
    fork.y-=0.08
    wood.branch(base,fork,0.026,0,0.13)
    wood.branch(fork,end,0.016,0.13,0.46)
    const shoots=5
    for (let j=0;j<shoots;j++) {
      const t=(j+1)/shoots
      const root=fork.clone().lerp(end,t)
      const side=j%2 ? 1 : -1
      const size=0.25
      const tip=root.clone().addScaledVector(across,side*size*(0.45+rand()*0.55)).addScaledVector(axis,size*0.32)
      tip.y+=(rand()-0.34)*0.43
      wood.branch(root,tip,0.009,0.13+0.33*t,0.65)
      const scale=0.2
      const count=9
      for (let k=0;k<count;k++) {
        const u=(k+rand())/count
        const stalk=root.clone().lerp(tip,u)
        const dir=a+side*0.7+(k%2 ? 1 : -1)*(0.4+rand())
        const len=scale*(0.68+0.55*rand())
        const flap=new T.Vector3(Math.cos(dir),rand()-0.42,Math.sin(dir))
        const edge=new T.Vector3(-Math.sin(dir),rand()-0.5,Math.cos(dir))
        const blade=stalk.clone().addScaledVector(flap,len)
        const mid=stalk.clone().lerp(blade,0.5)
        const width=len*0.37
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
