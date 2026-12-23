import * as T from 'three/webgpu'
import type { District } from './generate'
import type { Navigation } from './navigation'
import { cell, type WorldState } from './simulation/contracts'
import { random } from './world'

// Keep a rolling print trail rather than making the entire terrain mutable.
const PRINTS = 160 // about 100 m of the player's last walk
const STRIDE = 0.64 // m per alternating step
const PUFFS = 7, FLUES = 32 // fixed particle budget even in a city

// A travelling gust shared by the plume and the drops passing through it.
function gust(x:number,z:number,wind:T.Vector2,seconds:number) {
  return 1+0.25*Math.sin((x*wind.x+z*wind.y)*0.12-seconds*1.6)
}

export function life(scene:T.Scene, nav:Navigation, district:District) {
  const marks = new T.InstancedMesh(new T.IcosahedronGeometry(),new T.MeshLambertMaterial(),PRINTS*2)
  const smoke = new T.InstancedMesh(new T.IcosahedronGeometry(),
    new T.MeshBasicMaterial({color:0xe6e1d8,transparent:true,opacity:0.19,depthWrite:false}),PUFFS*FLUES)
  smoke.frustumCulled=marks.frustumCulled=false
  marks.count=smoke.count=0
  scene.add(marks,smoke)
  const last = new T.Vector3(), obj = new T.Object3D()
  const wind = new T.Vector2(), anchor = new T.Vector3(Infinity,0,Infinity)
  const flues: number[] = []
  const rng = random(631)
  const heating = Float32Array.from({length:district.chimneys.length},rng)
  const color = new T.Color()
  let print = 0, onFoot = false, revision = -1
  let fall: ((nav:Navigation,seconds:number,night:number,state:WorldState,wind:T.Vector2)=>void) | undefined
  return (seconds:number, night:number, state:WorldState) => {
    const p = nav.target
    const {environment,weather,memory} = state
    if (revision!==state.revision) {
      // A seek, snowfall or thaw can replace the surface beneath old prints.
      revision = state.revision
      print = marks.count = 0
      onFoot = false
    }
    if (weather.rain && !fall) fall = precipitation(scene)
    if (fall) fall(nav,seconds,night,state,wind)
    const walking = nav.mode==='walk' && !nav.doors.indoors
    const dx=p.x-last.x, dz=p.z-last.z, distance=Math.hypot(dx,dz)
    if (!walking || !onFoot || distance>3) last.copy(p)
    else if (distance>=STRIDE) {
      const k = cell(environment,p.x,p.z)
      const snow = environment.snow[k]>0.008
      const wet = state.detail?.sample(p.x,p.z)?.wetness ?? environment.wetness[k]
      if (snow || wet>0.2 || memory.mud>0.35) {
        const side=print%2 ? 0.105 : -0.105
        color.setHex(snow ? 0x94a7ba : 0x655137)
        obj.rotation.set(0,Math.atan2(dx,dz),0)
        for (let k=0;k<2;k++) {
          const along = k ? 0.06 : -0.077
          const x=last.x+(side*dz+along*dx)/distance, z=last.z+(along*dz-side*dx)/distance
          obj.position.set(x,nav.height(x,z)+0.055,z)
          obj.scale.set(0.067,0.015,k ? 0.102 : 0.059)
          obj.updateMatrix()
          const index = 2*(print%PRINTS)+k
          marks.setMatrixAt(index,obj.matrix)
          marks.setColorAt(index,color)
        }
        marks.count = Math.min(PRINTS,++print)*2
        marks.instanceMatrix.needsUpdate = marks.instanceColor!.needsUpdate = true
      }
      last.copy(p)
    }
    onFoot = walking
    smoke.count=0
    if (anchor.distanceToSquared(p)>20**2) {
      anchor.copy(p)
      flues.length = 0
      for (let i=0;i<district.chimneys.length;i++) {
        const [x,,z] = district.chimneys[i]
        if ((x-p.x)**2+(z-p.z)**2<=175**2) flues.push(i)
      }
    }
    smoke.material.opacity=(0.24-0.12*T.MathUtils.smoothstep(weather.temperature,-8,17))*(1-0.58*night)
    for (const index of flues) {
      const [x,y,z] = district.chimneys[index]
      if ((x-p.x)**2+(z-p.z)**2>155**2) continue
      const site = cell(environment,x,z)
      if (heating[index]<T.MathUtils.smoothstep(environment.temperature[site],-10,18)) continue
      wind.set(environment.windX[site],environment.windZ[site]).normalize()
      const speed = (state.detail?.sample(x,z)?.wind ?? environment.wind[site])*gust(x,z,wind,seconds)
      for (let i=0;i<PUFFS;i++) {
        const t = (seconds/6+i/PUFFS+Math.abs(x*0.17))%1
        const size = (0.18+t*0.92)*Math.min(1,(1-t)*4)
        const drift = t*t*speed*1.3, swirl = Math.sin(seconds+t*6)*0.3*t
        obj.position.set(x+wind.x*drift-wind.y*swirl,y+t*5.6/(1+speed*0.036),z+wind.y*drift+wind.x*swirl)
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

// Wrap a fixed budget around the current view, not around the whole map.
// Integrate metre offsets so a change of wind cannot teleport the particles.
function precipitation(scene:T.Scene) {
  const count = 2200
  const drops = new T.InstancedMesh(new T.OctahedronGeometry(),
    new T.MeshBasicMaterial({transparent:true,depthWrite:false}),count)
  drops.frustumCulled = false
  drops.instanceMatrix.setUsage(T.DynamicDrawUsage)
  scene.add(drops)
  const rng = random(1927)
  const seeds = Float32Array.from({length:count*4},rng)
  const matrix = new T.Matrix4(), last = new T.Vector3()
  let previous = 0
  return (nav:Navigation,seconds:number,night:number,state:WorldState,wind:T.Vector2) => {
    const {weather,environment} = state
    drops.visible = weather.rain>0 && !nav.doors.indoors
    if (!drops.visible) return
    const p = nav.target
    const site = cell(environment,p.x,p.z)
    const snow = T.MathUtils.clamp((1-environment.temperature[site])/2,0,1)
    const intensity = Math.min(1,Math.sqrt(weather.rain*(1+2*snow)/5))
    const candidates = Math.ceil(count*intensity)
    drops.count = 0
    drops.material.opacity = (0.38+snow*0.42)*(1-0.58*night)
    drops.material.color.setHex(snow>0.5 ? 0xf6fbff : 0xb9daf8)
    const dt = Math.min(0.15,seconds-previous)
    previous = seconds
    const width = nav.mode==='walk' ? 36 : Math.max(36,nav.distance*2)
    const height = width*0.53
    const scale = width/36
    const dx = (p.x-last.x)/width, dy = (p.y-last.y)/height, dz = (p.z-last.z)/width
    last.copy(p)
    for (let i=0;i<candidates;i++) {
      const k = i*4, phase = seeds[k+3]
      const x = seeds[k], y = seeds[k+1], z = seeds[k+2]
      const east=p.x+(x-0.5)*width, south=p.z+(z-0.5)*width
      const local=cell(environment,east,south)
      const flake=phase<(1-environment.temperature[local])/2
      wind.set(environment.windX[local],environment.windZ[local]).normalize()
      const breeze = environment.wind[local]*gust(east,south,wind,seconds)
      const drift = breeze*(flake ? 0.74 : 0.42)
      const flutter = flake ? Math.sin(seconds*2.7+i)*0.7 : 0
      const vx = wind.x*drift-flutter, vz = wind.y*drift+flutter
      const fall = (flake ? 1.65 : 9)*(0.8+phase*0.4) // m/s
      const u = x+vx*dt/width-dx, v = y-fall*dt/height-dy, w = z+vz*dt/width-dz
      seeds[k] = u-Math.floor(u)
      seeds[k+1] = v-Math.floor(v)
      seeds[k+2] = w-Math.floor(w)
      // Integrate all candidates, including the dry side, so the first
      // drops crossing a front keep their world positions and velocities.
      if (environment.rain[local]*candidates<=i*weather.rain) continue
      const radius = scale*(flake ? 0.039 : 0.012)*(0.7+phase*0.6)
      matrix.makeScale(radius,flake ? radius : fall*0.029*scale,radius)
      if (!flake) {
        // Shear the long drop axis along its path during one exposure.
        matrix.elements[4] = -vx*0.029*scale
        matrix.elements[6] = -vz*0.029*scale
      }
      matrix.setPosition(p.x+(seeds[k]-0.5)*width,p.y+seeds[k+1]*height-4,p.z+(seeds[k+2]-0.5)*width)
      drops.setMatrixAt(drops.count++,matrix)
    }
    drops.instanceMatrix.needsUpdate = true
  }
}
