import * as T from 'three/webgpu'
import { Cover } from './batch'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import { solarElevation } from './simulation/astronomy'
import { cell, type WorldState } from './simulation/contracts'
import { GRASS_COVER } from './simulation/succession'
import { random } from './world'

const STEP=4, RANGE=24 // metres; one home per square, independent of the camera
const SIDE=2*RANGE/STEP+1
const BLOCKED=Zone.Road|Zone.Rail|Zone.Building
const TAU=2*Math.PI
const SIDES=[-1,1]

// Read actual flower roots after scenery has released the worker tiles. Mirror
// groundCover's yaw-based growing-day offset, keeping one flower per square.
function flowerSites(scene:T.Scene) {
  const sites=new Map<number,{x:number; z:number; offset:number}>()
  scene.traverse(mesh=>{
    if (mesh.userData.cover!==Cover.Flower || !(mesh instanceof T.InstancedMesh)) return
    const plants=mesh.geometry.getAttribute('plant'), matrices=mesh.instanceMatrix.array
    for (let i=0;i<mesh.count;i++) {
      const x=plants.getX(i), z=plants.getZ(i)
      const key=Math.round(x/STEP)*65536+Math.round(z/STEP)
      if (sites.has(key)) continue
      const yaw=Math.atan2(matrices[i*16+8],matrices[i*16+10])
      sites.set(key,{x,z,offset:Math.floor((yaw<0 ? yaw+TAU : yaw)*13/TAU)})
    }
  })
  return sites
}

export function smallFauna(scene:T.Scene,district:District) {
  const {ground,zones,surface,landing,clearance,shore,fields,fieldIds}=district
  const {cols,rows,spacing}=ground
  const grid=new Grid(cols,rows,spacing)
  // Match the rendered diagonal for both the waterline and frog landings.
  function sample(field:Float32Array,x:number,z:number) {
    const col=(x+grid.halfWidth)/spacing, row=(z+grid.halfDepth)/spacing
    const index=Math.floor(row)*cols+Math.floor(col), a=col%1, b=row%1
    if (a+b<=1) return field[index]*(1-a-b)+field[index+1]*a+field[index+cols]*b
    return field[index+cols+1]*(a+b-1)+field[index+1]*(1-b)+field[index+cols]*(1-a)
  }
  const flowers=flowerSites(scene), bloom=new Float32Array(13), meadow=new Float32Array(fields.length+1)
  const draw=models(scene)
  const rand=random(981732)
  // Longer than any visible row or column; no random stream advances on a seek.
  const patterns=Array.from({length:512},()=>({dx:(rand()-0.5)*3,dz:(rand()-0.5)*3,
    phase:rand()*TAU,rate:0.8+rand()*0.4,rank:rand(),swarm:rand()}))
  let revision=-1
  return (state:WorldState,hours:number,seconds:number,eye:T.Vector3,manualNight=false)=>{
    draw.reset()
    const {day,environment:env,weather}=state
    // Model B: lowland Polish activity windows and relative abundance, not counts.
    if (day<60 || day>=305) return
    if (state.revision!==revision) {
      revision=state.revision
      for (let i=0;i<13;i++) bloom[i]=state.plants.growth('flower',state,i-6).bloom
      for (let i=0;i<fields.length;i++) {
        const field=fields[i]
        if (field.crop==='meadow') meadow[i+1]=state.plants.growth('meadow',state,field.offsetDays).bloom
      }
    }
    const sun=manualNight ? -0.2 : solarElevation(hours,state.location), light=clamp(sun*5)
    const dusk=1-Math.abs(2*light-1)
    const evening=day>=151 && day<181 && (manualNight || hours%24>=16) ? clamp((0.13-sun)*10) : 0
    const summer=clamp((day-95)/30)*clamp((285-day)/35)
    const east=Math.round((eye.x+RANGE)/STEP), south=Math.round((eye.z+RANGE)/STEP)
    for (let j=south-SIDE+1;j<=south;j++) for (let i=east-SIDE+1;i<=east;i++) {
      const {dx,dz,phase,rate,rank,swarm}=patterns[(i+j*17)&511]
      const flower=flowers.get(i*65536+j)
      const x=flower?.x ?? i*STEP+dx, z=flower?.z ?? j*STEP+dz
      if (Math.abs(x)>grid.halfWidth-2 || Math.abs(z)>grid.halfDepth-2) continue
      const p=Math.round((z+grid.halfDepth)/spacing)*cols+Math.round((x+grid.halfWidth)/spacing)
      if ((zones[p]&BLOCKED) || (eye.x-x)**2+(eye.z-z)**2+(eye.y-surface[p])**2>RANGE**2) continue
      const k=cell(env,x,z)
      if (env.snow[k]>0 || env.ice[k]>0) continue
      const local=state.detail?.sample(x,z)
      const temp=local?.temperature ?? env.temperature[k]
      if (temp<=6) continue
      const damp=clamp(Math.max(local?.wetness ?? env.wetness[k],((local?.soil ?? env.soil[k])-0.1)*5))
      const humid=damp*(0.35+0.65*weather.humidity)
      const calm=clamp((10-(local?.wind ?? env.wind[k]))/6)*clamp(1-env.rain[k]/4)
      const flight=summer*light*calm*clamp((temp-12)/9)*(1-env.cloud[k]*0.4)*(1-env.shade[k]*0.5)
      const depth=-sample(clearance,x,z), distance=sample(shore,x,z)
      const bank=!!(zones[p]&Zone.Marsh) || (Math.abs(distance)<5 && Math.abs(depth)<0.8)
      const t=seconds*rate+phase
      if (depth>0) {
        if (landing[p]!==2) continue // pier or bridge
        if (depth>0.08 && rank<flight*(0.6+0.4*humid)*clamp(1+distance/18)) {
          // Slow at the ends of each patrol, then dart across open water.
          const a=t*1.7, reach=Math.min(1.7,depth*2)
          const u=x+reach*Math.sin(a), v=z+reach*0.36*Math.sin(2*a+phase)
          if (sample(clearance,u,v)<0) draw.dragonfly(u,sample(surface,u,v)+0.48+0.16*Math.sin(t*3),v,
            Math.atan2(Math.cos(a),0.72*Math.cos(2*a+phase)),t)
        }
      } else {
        const nectar=flower ? bloom[flower.offset] : env.succession[k]<GRASS_COVER ? meadow[fieldIds[p]] : 0
        if (rank<flight*nectar*(1-env.drought[k])*(0.75+0.25*humid)) {
          const u=x+0.75*Math.sin(t*1.5), v=z+0.52*Math.sin(2*t+phase)
          draw.butterfly(u,sample(surface,u,v)+0.79+0.3*Math.sin(t*2.7)+0.06*Math.sin(t*12),v,
            Math.atan2(1.125*Math.cos(t*1.5),1.04*Math.cos(2*t+phase)),t,phase)
        }
        if (bank && depth< -0.08 && rank<humid*clamp((temp-6)/9)*(0.9-light*0.4)) {
          // Rest between short ballistic hops in opposite directions.
          const cycle=t/3, jump=clamp((cycle%1)*8), arc=4*jump*(1-jump)
          const direction=Math.floor(cycle)%2 ? -1 : 1
          const stride=direction*(2*jump-1)*Math.min(0.37,-depth)
          const u=x+stride*Math.sin(phase), v=z+stride*Math.cos(phase)
          const turn=clamp((cycle%1-0.9)*10)
          draw.frog(u,sample(ground.heights,u,v)+0.24*arc,v,phase+Math.PI*(Math.floor(cycle)+turn),arc)
        }
        if ((bank || flower || meadow[fieldIds[p]]) && rank<evening*calm*humid*clamp((temp-9)/7)) {
          draw.fireflies(x,sample(surface,x,z),z,t,phase)
        }
      }
      if (swarm<summer*calm*humid*clamp((temp-8)/9)*(0.18+0.27*dusk)*(bank ? 1 : 0.4)) {
        draw.midges(x,sample(surface,x,z),z,t,phase)
      }
    }
    draw.upload()
  }
}

function models(scene:T.Scene) {
  const geometry=new T.IcosahedronGeometry(), matte=new T.MeshLambertMaterial({flatShading:true})
  const batches:T.InstancedMesh[]=[]
  function batch(name:string,parts:number,material:T.Material=matte) {
    const mesh=new T.InstancedMesh(geometry,material,SIDE*SIDE*parts)
    mesh.name=name
    mesh.count=0
    mesh.frustumCulled=false // already restricted to the camera neighbourhood
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    mesh.setColorAt(0,new T.Color())
    mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
    batches.push(mesh)
    scene.add(mesh)
    return mesh
  }
  const butterflies=batch('Butterflies',7), dragonflies=batch('Dragonflies',6), frogs=batch('Frogs',8)
  const midges=batch('Midges',6), lights=batch('Fireflies',4,new T.MeshBasicMaterial())
  const halos=batch('Firefly glow',4,new T.MeshBasicMaterial({transparent:true,opacity:0.19,
    depthWrite:false,blending:T.AdditiveBlending}))
  const root=new T.Matrix4(), matrix=new T.Matrix4(), size=new T.Vector3(), palette=new Map<number,T.Color>()
  function part(mesh:T.InstancedMesh,rgb:number,x:number,y:number,z:number,w:number,h:number,d:number,roll=0) {
    matrix.makeRotationZ(roll).scale(size.set(w,h,d)).setPosition(x,y,z).premultiply(root)
    let color=palette.get(rgb)
    if (!color) { color=new T.Color(rgb); palette.set(rgb,color) }
    mesh.setColorAt(mesh.count,color)
    mesh.setMatrixAt(mesh.count++,matrix)
  }
  function upload(attribute:T.InstancedBufferAttribute,count:number) {
    attribute.clearUpdateRanges()
    attribute.addUpdateRange(0,count*attribute.itemSize)
    attribute.needsUpdate=true
  }
  return {
    reset() {
      for (const mesh of batches) { mesh.count=0; mesh.visible=false }
    },
    upload() {
      for (const mesh of batches) {
        if (!mesh.count) continue
        mesh.visible=true
        upload(mesh.instanceMatrix,mesh.count)
        upload(mesh.instanceColor!,mesh.count)
      }
    },
    butterfly(x:number,y:number,z:number,yaw:number,t:number,phase:number) {
      root.makeRotationY(yaw).setPosition(x,y,z)
      part(butterflies,0x211522,0,0,0,0.011,0.011,0.052)
      const flap=0.56+0.78*Math.sin(t*27), rise=Math.sin(flap), span=Math.cos(flap)
      for (const side of SIDES) {
        const wing=side*span
        part(butterflies,0x332037,wing*0.058,rise*0.058,0.021,0.064,0.006,0.049,side*flap)
        part(butterflies,phase<3 ? 0xff8419 : 0xfff8b6,wing*0.045,rise*0.045,0.02,0.049,0.009,0.042,side*flap)
        part(butterflies,phase<3 ? 0xffc235 : 0xffeadf,wing*0.04,rise*0.04,-0.028,0.044,0.006,0.037,side*flap)
      }
    },
    dragonfly(x:number,y:number,z:number,yaw:number,t:number) {
      root.makeRotationY(yaw).setPosition(x,y,z)
      part(dragonflies,0x037fa1,0,0,-0.036,0.013,0.013,0.108)
      part(dragonflies,0x19f7d8,0,0,0.046,0.025,0.021,0.027)
      for (const side of SIDES) for (const pair of SIDES) {
        const flap=0.22*Math.sin(t*54+pair)
        part(dragonflies,0xb1faff,side*0.064,0.01+flap*0.064,pair*0.024,0.076,0.005,0.018,side*flap)
      }
    },
    frog(x:number,y:number,z:number,yaw:number,arc:number) {
      root.makeRotationY(yaw).setPosition(x,y,z)
      part(frogs,0x71922f,0,0.046,0,0.064,0.05,0.096)
      part(frogs,0x94bb3b,0,0.063,0.061,0.073,0.046,0.06)
      for (const side of SIDES) {
        part(frogs,0x446820,side*0.058,0.034,-0.044-arc*0.059,0.034,0.035,0.062+arc*0.046)
        part(frogs,0xffcf56,side*0.038,0.098,0.081,0.019,0.021,0.021)
        part(frogs,0x141604,side*0.039,0.101,0.096,0.015,0.008,0.01)
      }
    },
    fireflies(x:number,y:number,z:number,t:number,phase:number) {
      for (let n=0;n<4;n++) {
        const a=t+n*2.4, pulse=0.12+0.88*(0.5+0.5*Math.sin(a*3+phase*n))**3
        root.makeTranslation(x+1.1*Math.sin(a),y+0.94+0.52*Math.sin(a*1.2),z+0.85*Math.cos(a*0.7))
        const r=0.028*pulse
        part(lights,0xf5ff80,0,0,0,r,r,r)
        part(halos,0xc0ff37,0,0,0,4*r,4*r,4*r)
      }
    },
    midges(x:number,y:number,z:number,t:number,phase:number) {
      for (let n=0;n<6;n++) {
        const a=t*(3+n*0.3)+n*2.4
        root.makeTranslation(x+0.33*Math.sin(a),y+1.28+0.36*Math.sin(1.6*a+phase),z+0.29*Math.cos(a*1.2))
        part(midges,n%3 ? 0x412d20 : 0xfce6ae,0,0,0,0.011,0.012,0.019)
      }
    },
  }
}
