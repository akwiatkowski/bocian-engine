import * as T from 'three/webgpu'
import { Grid } from './land/grid'
import type { District } from './generate'
import { cell, type WorldState } from './simulation/contracts'
import { lightning } from './simulation/fronts'
import { random } from './world'

// The close particle volume in life.ts covers the observer. Feathered shafts
// make an approaching rain band visible from the dry side and in plan view.
const STEP = 65 // m between shafts; overlap the feathered edges
const REACH = 8 // square of sites on either side of the current view centre
const SPAN = 125 // m, stylised cloud base above the miniature landscape
const SEGMENTS = 14 // connected sections between cloud and strike

export function stormEffects(scene:T.Scene,district:District) {
  const {cols,rows,spacing}=district.ground
  const ground=new Grid(cols,rows,spacing).sample(district.surface)
  const plane=new T.PlaneGeometry(1,1,8,6)
  const pos=plane.getAttribute('position')
  const color=new T.BufferAttribute(new Float32Array(pos.count*4),4)
  for (let i=0;i<pos.count;i++) {
    const edge=1-4*pos.getX(i)**2, top=1-4*pos.getY(i)**2
    color.setXYZW(i,1,1,1,edge**2*top)
  }
  plane.setAttribute('color',color)
  const material=new T.MeshBasicMaterial({transparent:true,vertexColors:true,side:T.DoubleSide,depthWrite:false})
  material.forceSinglePass=true
  const rain=new T.InstancedMesh(plane,material,(2*REACH+1)**2)
  rain.frustumCulled=false
  rain.count=0
  const bolt=new T.Line(new T.BufferGeometry(),new T.LineBasicMaterial({color:0xe6f4ff,transparent:true,fog:false}))
  const path=new T.BufferAttribute(new Float32Array(3*(SEGMENTS+1)),3)
  bolt.geometry.setAttribute('position',path)
  bolt.frustumCulled=false
  const flash=new T.PointLight(0xc5ddff,0,240)
  scene.add(rain,bolt,flash)
  const matrix=new T.Matrix4(), right=new T.Vector3(), slope=new T.Vector3(), normal=new T.Vector3()
  const colour=new T.Color(), last=new T.Vector3(Infinity,0,0)
  let minute=-1, revision=-1, strikeId=-1, struckAt=-Infinity
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)')
  return (state:WorldState,hours:number,seconds:number,eye:T.Vector3,anchor:T.Vector3,night:number,preview:boolean)=>{
    const env=state.environment
    const tick=Math.floor(hours*60)
    const changed=tick!==minute || state.revision!==revision
    if (changed) {
      minute=tick
      revision=state.revision
      const strike=state.weather.rain && !preview && !reduceMotion.matches ? lightning(hours,env) : null
      if (strike && strike.id!==strikeId && seconds-struckAt>2) {
        strikeId=strike.id
        struckAt=seconds
        const {x,z}=strike,y=ground(x,z), rand=random(strike.id)
        flash.position.set(x,y+36,z)
        for (let i=0;i<=SEGMENTS;i++) {
          const t=i/SEGMENTS
          path.setXYZ(i,x+t*25+t*(rand()-0.5)*20,y+t*SPAN,z+t*(rand()-0.5)*18)
        }
        path.needsUpdate=true
      }
    }
    const energy=preview ? 0 : Math.max(0,1-(seconds-struckAt)/0.28)
    flash.intensity=energy*7500
    bolt.visible=energy>0
    bolt.material.opacity=energy
    if (!changed && last.distanceToSquared(eye)<4) return
    last.copy(eye)
    rain.count=0
    if (!state.weather.rain) return
    material.opacity=0.16*(1-night*0.68)
    const x0=Math.round(anchor.x/STEP), z0=Math.round(anchor.z/STEP)
    for (let j=-REACH;j<=REACH;j++) for (let i=-REACH;i<=REACH;i++) {
      const x=(x0+i)*STEP, z=(z0+j)*STEP
      if (Math.max(Math.abs(x),Math.abs(z))>district.size/2) continue
      const k=cell(env,x,z), rainfall=env.rain[k]
      if (rainfall<0.25) continue
      const y=ground(x,z)
      normal.set(eye.x-x,eye.y-y,eye.z-z)
      if (normal.lengthSq()<STEP*STEP) continue
      normal.normalize()
      right.set(normal.z,0,-normal.x).normalize().multiplyScalar(STEP*2)
      slope.set(-env.windX[k]*2,SPAN,-env.windZ[k]*2)
      matrix.makeBasis(right,slope,normal).setPosition(x+slope.x/2,y+SPAN*0.42,z+slope.z/2)
      rain.setMatrixAt(rain.count,matrix)
      colour.setHex(env.temperature[k]<0 ? 0xc3d7e4 : 0x7895aa)
      rain.setColorAt(rain.count++,colour.multiplyScalar(Math.min(1,rainfall/3)))
    }
    if (rain.count) rain.instanceMatrix.needsUpdate=rain.instanceColor!.needsUpdate=true
  }
}
