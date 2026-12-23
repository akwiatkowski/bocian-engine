import * as T from 'three/webgpu'

export type Kind = 'roe' | 'boar' | 'fox' | 'crane' | 'stork' | 'duck'
export interface Pose {
  kind:Kind; x:number; z:number; heading:number; scale:number; male:boolean
  phase:number; stride:number; speed:number; feed:number; watch:number; spread:number
  young?:boolean; crouch?:number
}

const DARK=0x241d21, IVORY=0xffefcd, WHITE=0xfaf8eb, INK=0x212631, SIDES=[-1,1]
const LIMIT=40

// Two dynamic batches for the whole population. All poses are in local metres,
// facing +Z. One shared pivot is enough for each leg, neck, tail or wing.
export function models(scene:T.Scene) {
  const material=new T.MeshLambertMaterial({flatShading:true})
  const bodies=new T.InstancedMesh(new T.IcosahedronGeometry(),material,LIMIT*38)
  const tips=new T.InstancedMesh(new T.ConeGeometry(1,1,5),material,LIMIT*12)
  const batches=[bodies,tips]
  const color=new T.Color(), palette=new Map<number,T.Color>()
  for (const mesh of batches) {
    mesh.frustumCulled=false
    mesh.castShadow=mesh.receiveShadow=true
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.setColorAt(0,color)
    mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
    mesh.count=0
    scene.add(mesh)
  }
  const root=new T.Matrix4(), joint=new T.Matrix4(), transform=new T.Matrix4()
  const rotation=new T.Euler(0,0,0,'YXZ'), size=new T.Vector3()
  let drawn=0
  function pivot(x:number,y:number,z:number,pitch=0,yaw=0,roll=0) {
    joint.makeRotationFromEuler(rotation.set(pitch,yaw,roll)).setPosition(x,y,z).premultiply(root)
  }
  function part(rgb:number,x:number,y:number,z:number,w:number,h:number,d:number,pitch=0,roll=0,yaw=0,mesh:T.InstancedMesh=bodies) {
    transform.makeRotationFromEuler(rotation.set(pitch,yaw,roll)).scale(size.set(w,h,d))
    transform.setPosition(x,y,z).premultiply(joint)
    let pigment=palette.get(rgb)
    if (!pigment) { pigment=new T.Color(rgb); palette.set(rgb,pigment) }
    mesh.setColorAt(mesh.count,pigment)
    mesh.setMatrixAt(mesh.count++,transform)
  }
  function point(rgb:number,x:number,y:number,z:number,r:number,h:number,pitch:number,roll=0) {
    part(rgb,x,y,z,r,h,r,pitch,roll,0,tips)
  }

  function mammal(a:Pose,t:number,close:boolean) {
    const roe=a.kind==='roe', fox=a.kind==='fox', boar=a.kind==='boar'
    const coat=roe ? 0xb86731 : fox ? 0xe46823 : 0x594236
    const shade=roe ? 0x824728 : fox ? 0xa73919 : 0x392d29
    const gait=Math.min(1,a.speed*2), run=Math.min(1,a.speed/6)
    const swing=Math.sin(a.stride)*gait
    const bounce=Math.abs(swing)*(0.022+run*0.085)+Math.sin(t*2.7)*0.007
    const y=(roe ? 0.71 : fox ? 0.36 : 0.51)+bounce
    const hip=roe ? 0.31 : fox ? 0.22 : 0.34
    const width=roe ? 0.123 : fox ? 0.075 : 0.16
    pivot(0,y,0)
    if (roe) {
      part(coat,0,0,0,0.235,0.28,0.61)
      part(0xe4b479,0,-0.116,0.03,0.199,0.178,0.43)
      part(IVORY,0,0.01,-0.41,0.164,0.166,0.131)
    } else if (fox) {
      part(coat,0,0,0,0.153,0.173,0.438)
      part(IVORY,0,-0.042,0.235,0.136,0.156,0.17)
      pivot(0,0,-0.26,0,Math.sin(t*2.4)*0.33)
      const drop=0.16-run*0.2
      part(0xd5551d,0,-drop,-0.32,0.146,0.149,0.42,-drop*0.9)
      part(IVORY,0,-1.4*drop,-0.62,0.103,0.106,0.196,-drop*0.5)
    } else {
      part(coat,0,0,0,0.349,0.371,0.76)
      part(0x6a5040,0,0.09,0.265,0.337,0.405,0.404)
      part(shade,0,0.315,0.142,0.164,0.143,0.432,-0.18)
      part(shade,0,-0.053,-0.628,0.026,0.171,0.026,-0.38)
      if (close) for (let i=0;i<5;i++) point(shade,0,0.37+i*0.022,i*0.095-0.09,0.065,0.15,-0.62)
    }
    for (const side of SIDES) for (const end of SIDES) {
      const reach=(roe ? 0.55 : 0.68)*swing*end*(run>0.65 ? 0.85+side*0.15 : side)
      const leg=y*0.9
      pivot(width*side,leg,hip*end,reach)
      const thigh=roe ? 0.084 : fox ? 0.059 : 0.108
      part(coat,0,-leg*0.175,0,thigh,leg*0.39,thigh*1.35,end*0.17)
      part(fox ? DARK : shade,0,-leg*0.72,0,thigh*0.53,leg*0.408,thigh*0.54)
      if (close) part(DARK,0,-leg+0.02,0.016,thigh*0.55,0.045,thigh*0.86)
    }

    const nod=Math.sin(t*(boar ? 8 : 3))*a.feed*0.103+0.035*Math.sin(t*1.9)
    if (roe) {
      pivot(0,y+0.03,0.32,0.52+1.79*a.feed+nod,a.watch+0.1*Math.sin(t))
      part(coat,0,0.2,0,0.133,0.347,0.15)
      part(0xe5bd8a,0,0.23,0.075,0.111,0.25,0.091)
      part(coat,0,0.46,0.02,0.126,0.169,0.145)
      part(0xd89a68,0,0.472,0.139,0.094,0.081,0.156)
      part(DARK,0,0.474,0.25,0.063,0.051,0.06)
      for (const s of SIDES) {
        part(shade,s*0.134,0.57,-0.043,0.052,0.153,0.065,-0.4,-s*0.78)
        if (close) part(IVORY,s*0.14,0.589,0.001,0.029,0.093,0.036,-0.4,-s*0.78)
        if (a.male) {
          point(0x825c40,s*0.096,0.7,-0.055,0.036,0.39,-0.44,-s*0.22)
          point(0xb3946e,s*0.103,0.735,-0.026,0.022,0.183,0.54,-s*0.16)
          if (close) point(0xb3946e,s*0.12,0.8,-0.12,0.021,0.156,-0.93,-s*0.19)
        }
        if (close) part(DARK,s*0.093,0.5,0.1,0.029,0.031,0.028)
      }
    } else if (fox) {
      pivot(0,y,0.245,-0.19+a.feed*0.93+nod,a.watch+Math.sin(t*2)*0.1)
      part(coat,0,0.11,0.117,0.169,0.172,0.19)
      part(IVORY,0,0.054,0.227,0.138,0.086,0.18)
      part(coat,0,0.098,0.252,0.096,0.073,0.153)
      part(DARK,0,0.083,0.38,0.049,0.044,0.047)
      for (const s of SIDES) {
        point(DARK,s*0.097,0.249,0.082,0.085,0.204,-0.11,-s*0.22)
        if (close) {
          point(0xe89054,s*0.097,0.236,0.119,0.064,0.138,0,-s*0.22)
          part(DARK,s*0.086,0.156,0.233,0.027,0.024,0.031)
        }
      }
    } else {
      pivot(0,y,0.37,0.25+a.feed*0.52+nod,a.watch*0.69+Math.sin(t*4)*0.21*a.feed)
      part(coat,0,0.026,0.24,0.259,0.28,0.346)
      part(0x715242,0,-0.063,0.412,0.163,0.133,0.263)
      part(0x33262a,0,-0.061,0.615,0.128,0.087,0.061)
      for (const s of SIDES) {
        point(shade,s*0.158,0.23,0.154,0.113,0.236,0.31,-s*0.43)
        point(IVORY,s*0.129,-0.014,0.481,0.036,0.163,0.21,-s*0.32)
        if (close) part(DARK,s*0.178,0.085,0.385,0.032,0.031,0.032)
      }
    }
  }

  function bird(a:Pose,t:number,close:boolean) {
    const duck=a.kind==='duck', crane=a.kind==='crane'
    const feather=duck ? (a.male ? 0xcac5af : 0xa7784b) : crane ? 0x969da2 : WHITE
    const bill=duck ? 0xf0af26 : crane ? 0xb99052 : a.young ? 0x563e39 : 0xf34520
    const flight=a.spread, wave=Math.sin(t*(duck ? 29 : 14))
    const legs=1-(a.crouch ?? 0)*0.68
    const y=(duck ? 0.085 : 0.695*legs)+0.012*Math.sin(t*3.2)+flight*(0.1+wave*0.047)
    pivot(0,y,0)
    if (duck) {
      part(feather,0,0,0,0.158,0.158,0.36)
      part(a.male ? 0x874329 : 0xc39664,0,0.025,0.162,0.15,0.163,0.164)
      part(INK,0,0.043,-0.28,0.114,0.078,0.16,0.37)
      if (!flight && close && a.speed>0.1) {
        for (const s of SIDES) part(0x9ecbd0,s*0.255,0.012-y,-0.45,0.017,0.007,0.505,0,0,-s*0.32)
      }
    } else {
      part(feather,0,0,0,0.211,0.22,0.475)
      part(crane ? 0x44464a : WHITE,0,0.027,-0.363,0.153,0.09,0.239,crane ? -0.29 : 0)
      for (const s of SIDES) {
        const leg=crane ? INK : bill
        pivot(s*0.066,y,0,flight*1.49+(1-flight)*Math.sin(a.stride)*s*0.32*Math.min(1,a.speed*2))
        part(leg,0,-0.337*legs,0,0.024,0.405*legs,0.025)
        if (close) {
          part(leg,0,-0.405*legs,0,0.036,0.045,0.036)
          part(leg,0,-0.678*legs,0.033,0.029,0.021,0.093)
        }
      }
    }
    const dip=a.feed*(duck ? 2 : 2.45)+0.045*Math.sin(t*3.7)
    const neck=0.13+dip+(1.38-dip)*flight
    pivot(0,y+0.033,duck ? 0.17 : 0.282,neck,a.watch+0.09*Math.sin(t*1.6))
    const h=duck ? 0.183 : 0.54, head=duck ? (a.male ? 0x146046 : 0x93633b) : crane ? INK : WHITE
    part(duck ? head : feather,0,h*0.32,0,duck ? 0.075 : 0.091,h*0.56,0.085)
    part(head,0,h*0.78,0,0.064,h*0.35,0.067)
    if (duck && a.male) part(WHITE,0,h*0.5,0,0.077,0.037,0.082)
    if (crane) {
      part(WHITE,0,h*0.84,-0.046,0.063,0.135,0.039)
      part(0xbd2722,0,h+0.082,0.013,0.053,0.031,0.067)
    }
    part(head,0,h,0.017,0.098,0.111,0.119)
    const tilt=0.03-neck*flight
    if (duck) part(bill,0,h-0.019+flight*0.136,0.139-flight*0.122,0.055,0.025,0.103,tilt)
    else point(bill,0,h+flight*0.199,0.207-flight*0.177,0.042,0.317,Math.PI/2+tilt)
    if (close) for (const s of SIDES) part(DARK,s*0.082,h+0.018,0.057,0.02,0.022,0.022)

    for (const s of SIDES) {
      if (flight<0.7) {
        pivot(s*(duck ? 0.109 : 0.134),y+0.05,0,0,0,s*flight)
        part(duck ? 0x685c50 : a.young && a.scale<0.6 ? 0xcac5bd : INK,0,0,-0.173,0.088,duck ? 0.09 : 0.151,duck ? 0.183 : 0.337)
        part(feather,0,0.025,0.01,0.111,duck ? 0.108 : 0.174,duck ? 0.202 : 0.315)
        if (duck) part(0x274898,s*0.063,0.016,-0.162,0.035,0.048,0.087)
      }
      if (flight>0) {
        const span=flight*(duck ? 0.57 : 1.16)
        const glide=duck ? 1 : 0.19+0.81*T.MathUtils.smoothstep(Math.sin(t*1.6),-0.4,0.2)
        pivot(0,y+0.043,0,0,s*0.12,s*(0.2+wave*0.84*glide))
        part(feather,s*span*0.36,0,0,span*0.47,0.069,duck ? 0.168 : 0.292)
        part(INK,s*span*0.74,0,-0.062,span*0.39,0.04,duck ? 0.153 : 0.27)
        if (close) for (let i=0;i<4;i++) {
          part(INK,s*span*(0.835-0.029*i),0,-0.02-0.073*i,span*0.31,0.026,0.057,0,0,s*(i*0.16-0.12))
        }
      }
    }
  }

  return {
    begin() { drawn=bodies.count=tips.count=0 },
    animal(a:Pose,y:number,t:number,close:boolean,pitch:number,bank:number) {
      if (drawn===LIMIT) return false
      drawn++
      root.makeRotationFromEuler(rotation.set(pitch,a.heading,bank)).scale(size.setScalar(a.scale)).setPosition(a.x,y,a.z)
      if (a.kind==='duck' || a.kind==='crane' || a.kind==='stork') bird(a,t,close)
      else mammal(a,t,close)
      return true
    },
    end() {
      for (const mesh of batches) {
        mesh.visible=mesh.count>0
        if (!mesh.visible) continue
        mesh.instanceMatrix.needsUpdate=mesh.instanceColor!.needsUpdate=true
      }
    },
  }
}
