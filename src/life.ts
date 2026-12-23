import * as T from 'three/webgpu'
import type { District } from './generate'
import type { Navigation } from './navigation'
import type { Season } from './options'

// Keep a rolling print trail rather than making the entire terrain mutable.
const PRINTS = 160 // about 100 m of the player's last walk
const STRIDE = 0.64 // m per alternating step
const PUFFS = 7, FLUES = 32 // fixed particle budget even in a city

export function life(scene:T.Scene, nav:Navigation, district:District, season:Season) {
  const winter = season==='winter'
  const marks = new T.InstancedMesh(new T.IcosahedronGeometry(),
    new T.MeshLambertMaterial({color:winter ? 0x94a7ba : 0x655137}),PRINTS*2)
  const smoke = new T.InstancedMesh(new T.IcosahedronGeometry(),
    new T.MeshBasicMaterial({color:0xe6e1d8,transparent:true,opacity:0.19,depthWrite:false}),PUFFS*FLUES)
  smoke.frustumCulled=marks.frustumCulled=false
  marks.count=smoke.count=0
  scene.add(marks,smoke)
  const last = new T.Vector3(), obj = new T.Object3D()
  let print = 0, onFoot = false
  const heating = {spring:0.3, summer:0.12, autumn:0.48, winter:0.8}
  const flues = district.chimneys.filter(([x,,z])=> Math.abs(Math.sin(x*5.36+z*9.15))<heating[season])
  return (seconds:number, night:number, wet:boolean) => {
    const p = nav.target
    const walking = nav.mode==='walk'
    const dx=p.x-last.x, dz=p.z-last.z, distance=Math.hypot(dx,dz)
    if (!walking || !onFoot || distance>3) last.copy(p)
    else if (distance>=STRIDE) {
      if (winter || wet) {
        const side=print%2 ? 0.105 : -0.105
        obj.rotation.set(0,Math.atan2(dx,dz),0)
        for (let k=0;k<2;k++) {
          const along = k ? 0.06 : -0.077
          const x=last.x+(side*dz+along*dx)/distance, z=last.z+(along*dz-side*dx)/distance
          obj.position.set(x,nav.height(x,z)+0.055,z)
          obj.scale.set(0.067,0.015,k ? 0.102 : 0.059)
          obj.updateMatrix()
          marks.setMatrixAt(2*(print%PRINTS)+k,obj.matrix)
        }
        marks.count = Math.min(PRINTS,++print)*2
        marks.instanceMatrix.needsUpdate = true
      }
      last.copy(p)
    }
    onFoot = walking
    smoke.count=0
    smoke.material.opacity=(winter ? 0.23 : 0.14)*(1-0.58*night)
    for (const [x,y,z] of flues) {
      if ((x-p.x)**2+(z-p.z)**2>155**2) continue
      for (let i=0;i<PUFFS;i++) {
        const t = (seconds/6+i/PUFFS+Math.abs(x*0.17))%1
        const size = (0.18+t*0.92)*Math.min(1,(1-t)*4)
        obj.position.set(x+t*t*4.6,y+t*5.6,z+t+Math.sin(seconds+t*6)*0.23*t)
        obj.scale.set(size,size*1.35,size)
        obj.rotation.set(t,t*3,0)
        obj.updateMatrix()
        smoke.setMatrixAt(smoke.count++,obj.matrix)
      }
      if (smoke.count===PUFFS*FLUES) break
    }
    if (smoke.count) smoke.instanceMatrix.needsUpdate=true
  }
}
