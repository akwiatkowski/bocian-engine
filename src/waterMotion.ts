import * as T from 'three/webgpu'
import type { District } from './generate'
import { clamp, Grid, GridTriangle } from './land/grid'
import { setWaterTime } from './reflection'
import { cell, type WorldState } from './simulation/contracts'
import type { Voice } from './wildlife'
import { random } from './world'

const RANGE = 64 // metres
const RAIN_RANGE = 24
const noise = Float32Array.from({length:4096},random(78439))

// Fit the same diagonal and water heights as surfaces.inundate. Near an ice
// edge or bank, require the entire crest to fit on the liquid side of every
// triangle it touches. A bridge changes landing, not the water underneath it.
function liquid(district:District, grid:Grid, plane:T.Vector3) {
  const {surface,clearance} = district
  const {cols,rows,step:spacing} = grid
  const triangle=new GridTriangle(grid)
  function height(i:number) { return surface[i]-Math.max(0,clearance[i]) }
  return (x:number,z:number,radius:number)=>{
    const u=x/spacing+(cols-1)/2, v=z/spacing+(rows-1)/2, r=radius/spacing
    if (u-r<0 || v-r<0 || u+r>=cols-1 || v+r>=rows-1) return false
    const {origin,east,south,lower,a,b}=triangle.atCell(u,v)
    if (clearance[origin]>=0 && clearance[east]>=0 && clearance[south]>=0) return false
    for (let j=Math.floor(v-r);j<=v+r;j++) for (let i=Math.floor(u-r);i<=u+r;i++) {
      const k=j*cols+i, left=clearance[k], right=clearance[k+cols+1]
      const east=clearance[k+1], south=clearance[k+cols]
      if (Math.max(left,right,east,south)<0) continue
      const dx=u-i, dz=v-j
      if (dx+dz<=1+r*Math.SQRT2 && left+(east-left)*dx+(south-left)*dz+r*Math.hypot(east-left,south-left)>=0) return false
      if (dx+dz>=1-r*Math.SQRT2 && right+(south-right)*(1-dx)+(east-right)*(1-dz)+r*Math.hypot(south-right,east-right)>=0) return false
    }
    const step=lower ? 1 : -1
    const y=height(origin), dx=(height(origin+step)-y)*step, dz=(height(origin+step*cols)-y)*step
    plane.set(dx/spacing,y+dx*(lower ? a : a-1)+dz*(lower ? b : b-1),dz/spacing)
    return true
  }
}

// OSM waterway paths run downstream. A common distance coordinate and shared
// bank normals carry each floater through bends, even on very short segments.
function channels(district:District) {
  const segments:{
    x:number; z:number; ux:number; uz:number; length:number; width:number; distance:number
    seed:number; ax:number; az:number; bx:number; bz:number
  }[]=[]
  for (const {width,path} of district.waterways) {
    let distance=0
    const seed=segments.length*1777
    for (let i=1;i<path.length;i++) {
      const [x,z]=path[i-1], dx=path[i][0]-x, dz=path[i][1]-z
      const length=Math.hypot(dx,dz)
      if (!length) continue
      const ux=dx/length, uz=dz/length
      const segment={x,z,ux,uz,length,width,distance,seed,ax:-uz,az:ux,bx:-uz,bz:ux}
      if (distance) {
        const last=segments[segments.length-1]
        last.bx=segment.ax=-(last.uz+uz)/2
        last.bz=segment.az=(last.ux+ux)/2
      }
      segments.push(segment)
      distance+=length
    }
  }
  return segments
}

export function waterMotion(scene:T.Scene,district:District) {
  const {cols,rows,spacing}=district.ground
  const grid=new Grid(cols,rows,spacing)
  const plane=new T.Vector3(), water=liquid(district,grid,plane)
  const matrix=new T.Matrix4(), scale=new T.Vector3()
  const segments=channels(district), nearby:typeof segments=[]
  const pillars=district.decks.flatMap(({pillar})=>{
    if (!pillar) return []
    const x=(pillar[0][0]+pillar[1][0])/2, z=(pillar[0][2]+pillar[1][2])/2
    let nearest=Infinity, flow:typeof segments[number] | undefined
    for (const segment of segments) {
      const {ux,uz,length,width}=segment
      const dx=x-segment.x, dz=z-segment.z
      const along=Math.min(length,Math.max(0,dx*ux+dz*uz))
      const distance=(dx-along*ux)**2+(dz-along*uz)**2
      if (distance<nearest && distance<=(width/2+0.33)**2) {
        nearest=distance
        flow=segment
      }
    }
    return [{pillar,flow}]
  })
  const lastEye=new T.Vector3(Infinity,0,0)
  const ducks=new Map<number,{x:number; z:number; time:number}>()
  let previous=-Infinity, hours=-Infinity

  function pool(name:string,geometry:T.BufferGeometry,limit:number,color:number,opacity:number) {
    const material=new T.MeshLambertMaterial({color,transparent:true,opacity,depthWrite:false})
    const mesh=new T.InstancedMesh(geometry.rotateX(-Math.PI/2),material,limit)
    mesh.name=name
    mesh.count=0
    mesh.frustumCulled=false
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    scene.add(mesh)
    return mesh
  }
  const rain=pool('Rain rings',new T.RingGeometry(0.86,1,16),512,0xd3f5ff,0.64)
  const wakes=pool('Duck wakes',new T.RingGeometry(0.87,1,14,1,Math.PI*1.08,Math.PI*0.84),96,0xd4faff,0.74)
  const eddies=pool('Pillar ripples',new T.RingGeometry(0.9,1,16,1,Math.PI,Math.PI),64,0xd4faff,0.77)
  const leaves=pool('River leaves',new T.CircleGeometry(1,5),180,0xe89c31,0.98)
  const foam=pool('River foam',new T.CircleGeometry(1,7),360,0xe5ffff,0.8)
  const swirls=pool('Eddy foam',new T.RingGeometry(0.82,1,14,1,0,Math.PI*1.35),64,0xe5ffff,0.81)
  const riffles=pool('River ripples',new T.RingGeometry(0.92,1,12,1,Math.PI*1.2,Math.PI*0.6),180,0xb6ebe8,0.46)
  const pools=[rain,wakes,eddies,leaves,foam,swirls,riffles]

  function place(mesh:T.InstancedMesh,x:number,z:number,yaw:number,width:number,length:number,eye:T.Vector3) {
    if (mesh.count===mesh.instanceMatrix.count || !water(x,z,Math.max(width,length))) return
    const range=mesh===rain ? RAIN_RANGE : RANGE
    if ((x-eye.x)**2+(plane.y-eye.y)**2+(z-eye.z)**2>range**2) return
    matrix.makeRotationY(yaw).scale(scale.set(width,1,length)).setPosition(x,plane.y+0.018,z)
    const m=matrix.elements
    m[1]=plane.x*m[0]+plane.z*m[2]
    m[9]=plane.x*m[8]+plane.z*m[10]
    mesh.setMatrixAt(mesh.count++,matrix)
  }

  function impacts(state:WorldState,seconds:number,eye:T.Vector3) {
    if (!state.weather.rain) return
    const env=state.environment
    // Fixed two-metre squares: moving the eye never drags a splash along.
    for (let j=Math.floor((eye.z-RAIN_RANGE)/2);j<=(eye.z+RAIN_RANGE)/2;j++) {
      for (let i=Math.floor((eye.x-RAIN_RANGE)/2);i<=(eye.x+RAIN_RANGE)/2;i++) {
        const seed=Math.imul(i,73856093)^Math.imul(j,19349663)
        const phase=seconds*1.55+noise[seed&4095], cycle=Math.floor(phase)
        const n=seed+cycle*31
        const x=2*(i+noise[(n+1)&4095]), z=2*(j+noise[(n+2)&4095])
        const k=cell(env,x,z)
        const intensity=clamp((env.temperature[k]+1)/2)*clamp(Math.sqrt(env.rain[k]/6))
        if (noise[(n+3)&4095]>=intensity) continue
        const p=grid.index(x,z)
        if (district.landing[p]!==2) continue
        const radius=0.045+(phase-cycle)*0.27
        place(rain,x,z,0,radius,radius,eye)
      }
    }
  }

  function swim(voices:readonly Voice[],seconds:number,eye:T.Vector3) {
    for (const {id,kind,position,spread} of voices) {
      if (kind!=='duck' || spread || position.distanceToSquared(eye)>RANGE**2) continue
      const {x,y,z}=position
      if (!water(x,z,0.08) || Math.abs(y-plane.y)>0.12) continue
      const last=ducks.get(id)
      if (!last) { ducks.set(id,{x,z,time:seconds}); continue }
      const dx=x-last.x, dz=z-last.z, distance=Math.hypot(dx,dz)
      const moving=last.time===previous && distance>0 && distance<1
      last.x=x; last.z=z; last.time=seconds
      if (!moving) continue
      const yaw=Math.atan2(dx,dz)
      for (let i=0;i<3;i++) {
        const phase=(i+(seconds*1.4+id*0.37)%1)/3
        const behind=0.35+phase*1.26
        place(wakes,x-behind*dx/distance,z-behind*dz/distance,yaw,0.26+phase*0.55,0.25+phase*0.13,eye)
      }
    }
  }

  function current(seconds:number,eye:T.Vector3) {
    if (lastEye.distanceToSquared(eye)>8**2) {
      lastEye.copy(eye)
      nearby.length=0
      for (const segment of segments) {
        const {x,z,ux,uz,length,width}=segment
        const d=Math.min(length,Math.max(0,(eye.x-x)*ux+(eye.z-z)*uz))
        if ((x+d*ux-eye.x)**2+(z+d*uz-eye.z)**2<(RANGE+8+width/2)**2) nearby.push(segment)
      }
    }
    for (const {x,z,ux,uz,length,width,distance,seed,ax,az,bx,bz} of nearby) {
      const at=(eye.x-x)*ux+(eye.z-z)*uz, reach=RANGE+width/2
      const start=Math.max(0,at-reach), end=Math.min(length,at+reach)
      const pitch=1.8, offset=seconds*0.67-distance
      for (let i=Math.floor((start-offset)/pitch);i*pitch+offset<end;i++) {
        const n=seed+i*173, d=i*pitch+offset+noise[n&4095]*pitch
        if (d<start || d>=end) continue
        const t=d/length, side=(noise[(n+1)&4095]-0.5)*width*0.75
        const px=x+d*ux+side*(ax+(bx-ax)*t), pz=z+d*uz+side*(az+(bz-az)*t)
        const yaw=Math.atan2(ux,uz), size=0.12+noise[(n+2)&4095]*0.1
        place(riffles,px,pz,yaw,size*3.4,size*1.8,eye)
        if (noise[(n+3)&4095]<0.46) {
          place(leaves,px,pz,yaw+n+seconds*0.65,size*0.51,size,eye)
        } else {
          place(foam,px,pz,yaw,size*0.47,size*1.5,eye)
          place(foam,px-ux*0.32+uz*0.12,pz-uz*0.32-ux*0.12,yaw,size*0.31,size*0.7,eye)
        }
      }
    }
    for (const {pillar,flow} of pillars) for (let i=0;i<2;i++) {
      const [x,y,z]=pillar[i], other=pillar[1-i]
      if ((x-eye.x)**2+(z-eye.z)**2>RANGE**2 || !water(x,z,0) || Math.abs(plane.y-y)>2) continue
      const yaw=Math.atan2(x-other[0],z-other[2])
      for (let j=0;j<3;j++) {
        const phase=(j+(seconds*1.2+i*0.5)%1)/3
        const d=phase*1.25
        place(eddies,x+Math.sin(yaw)*d,z+Math.cos(yaw)*d,yaw,0.44+phase*0.65,0.25+phase*0.48,eye)
      }
      // Only the downstream end of a bridge pier sheds vortices. Alternate
      // sides, counter-rotate the foam and carry it away with the current.
      if (!flow) continue
      const {ux,uz}=flow
      if ((x-other[0])*ux+(z-other[2])*uz<0) continue
      for (let j=0;j<4;j++) {
        const side=j%2 ? 1 : -1
        const age=(seconds*0.24+j/4)%1
        const along=0.5+age*2.8, across=side*(0.32+age*0.23)
        const px=x+ux*along-uz*across, pz=z+uz*along+ux*across
        const radius=0.34*Math.sin(age*Math.PI)
        if (radius<0.03) continue
        place(swirls,px,pz,Math.atan2(ux,uz)+side*age*10,radius,radius,eye)
      }
    }
  }

  return (state:WorldState,seconds:number,eye:T.Vector3,voices:readonly Voice[])=>{
    setWaterTime(scene,seconds)
    for (const mesh of pools) mesh.count=0
    if (seconds<previous || (state.hours!==hours && state.hours!==hours+1)) ducks.clear()
    impacts(state,seconds,eye)
    swim(voices,seconds,eye)
    current(seconds,eye)
    previous=seconds; hours=state.hours
    for (const mesh of pools) {
      mesh.visible=mesh.count>0
      if (mesh.visible) mesh.instanceMatrix.needsUpdate=true
    }
  }
}
