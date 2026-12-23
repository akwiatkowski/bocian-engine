import * as T from 'three/webgpu'
import { attribute, positionGeometry, time, vec3 } from 'three/tsl'
import type { District } from './generate'
import { Grid, clamp } from './land/grid'
import { cell, type Crop, type FieldSite, type Growth, type WorldState } from './simulation/contracts'
import { GRASS_COVER, PROTECTED } from './simulation/succession'
import { inside, type Ring } from './world'

// Metres at maturity. A tuft represents several plants in the denser crops.
const crops = {
  wheat:    {height:0.98, width:0.19, leaf:0x8fa944, dry:0xd9af56, flower:0xe9d883},
  maize:    {height:2.45, width:0.41, leaf:0x537734, dry:0xb69b4d, flower:0xd6ac60},
  rapeseed: {height:1.35, width:0.29, leaf:0x709539, dry:0xb69349, flower:0xffdc22},
  potato:   {height:0.55, width:0.39, leaf:0x4d873c, dry:0x906e38, flower:0xf7daff},
  meadow:   {height:0.51, width:0.24, leaf:0x82a34e, dry:0xc2aa67, flower:0xeee3b3},
}
const soil = 0x865f41
const tint = new T.Color(), other = new T.Color()

export function fieldColor(field:FieldSite,state:WorldState):number {
  const p = crops[field.crop]
  const g = state.plants.growth(field.crop,state,field.offsetDays)
  tint.setHex(p.leaf).lerp(other.setHex(p.dry),g.autumn)
  tint.lerp(other.setHex(p.flower),g.bloom*(field.crop==='rapeseed' ? 0.87 : 0.14))
  return tint.lerp(other.setHex(soil),1-g.density).getHex()
}

// Follow the longest boundary. March along the dominant axis, so even a
// diagonal row crosses a lattice cell at most once and needs no extra buffer.
function rowsFor(ring:Ring) {
  let length2=0, alongX=true, slope=0
  for (let i=0,j=ring.length-1;i<ring.length;j=i++) {
    const dx=ring[i][0]-ring[j][0], dz=ring[i][1]-ring[j][1]
    const d2=dx*dx+dz*dz
    if (d2<=length2) continue
    length2=d2
    alongX=Math.abs(dx)>=Math.abs(dz)
    slope=alongX ? dz/dx : dx/dz
  }
  return {alongX,slope}
}

const PITCH=0.52, RADIUS=32 // metres; detailed plants blend into the terrain beyond this
const HALF=Math.ceil(RADIUS/PITCH), LIMIT=(2*HALF+1)**2

function stalks() {
  // Crossed stems and alternating lance-shaped leaves, rooted at local y=0.
  const vertices:number[]=[]
  for (let i=0;i<5;i++) {
    const angle=i*2.4, x=Math.cos(angle), z=Math.sin(angle), y=i*0.1
    vertices.push(0,y,0, x*0.54-z*0.18,y+0.38,z*0.54+x*0.18, x,y+0.54,z,
      0,y,0, x,y+0.54,z, x*0.54+z*0.18,y+0.38,z*0.54-x*0.18)
  }
  vertices.push(-0.09,0,0, 0.09,0,0, 0,1,0, 0,0,-0.09, 0,0,0.09, 0,1,0)
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
  geo.computeVertexNormals()
  return geo
}

interface Layer {
  mesh:T.InstancedMesh
  reach:T.InstancedBufferAttribute
}

function layer(scene:T.Scene, material:T.Material, geo:T.BufferGeometry, head:boolean):Layer {
  const pos=geo.getAttribute('position')
  const flex=new Float32Array(pos.count)
  for (let i=0;i<pos.count;i++) flex[i]=head ? 1 : pos.getY(i)**2
  geo.setAttribute('flex',new T.BufferAttribute(flex,1))
  const reach=new T.InstancedBufferAttribute(new Float32Array(LIMIT*3),3).setUsage(T.DynamicDrawUsage)
  geo.setAttribute('reach',reach)
  const mesh=new T.InstancedMesh(geo,material,LIMIT)
  mesh.setColorAt(0,tint)
  mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
  mesh.frustumCulled=false
  mesh.receiveShadow=true
  mesh.count=0
  scene.add(mesh)
  return {mesh,reach}
}

function upload({mesh,reach}:Layer) {
  mesh.visible=mesh.count>0
  if (!mesh.visible) return
  for (const a of [mesh.instanceMatrix,mesh.instanceColor!,reach]) {
    a.clearUpdateRanges()
    a.addUpdateRange(0,mesh.count*a.itemSize)
    a.needsUpdate=true
  }
}

// Heads are stylised ears, tassels or flowers. Potato tubers stay underground.
function headSize(crop:Crop,g:Growth) {
  if (crop==='potato' || crop==='meadow') return g.bloom*0.055
  if (crop==='rapeseed') return g.bloom*0.15
  return clamp((g.height-0.84)/0.16)*0.065
}

export function agriculture(scene:T.Scene,district:District) {
  const {ground,fields,fieldIds}=district
  const grid=new Grid(ground.cols,ground.rows,ground.spacing)
  const height=grid.sample(ground.heights)
  const rows=fields.map(f=>rowsFor(f.ring))
  const material=new T.MeshLambertNodeMaterial({side:T.DoubleSide})
  const reach=attribute('reach','vec3')
  const phase=reach.z.sub(time.mul(1.6))
  const sway=phase.sin().mul(0.005).add(0.009).mul(attribute('flex','float'))
  material.positionNode=positionGeometry.add(vec3(reach.x,0,reach.y).mul(sway))
  const leaves=layer(scene,material,stalks(),false)
  const heads=layer(scene,material,new T.OctahedronGeometry(),true)
  const previous=new T.Vector3(Infinity,0,Infinity)
  const matrix=new T.Matrix4(), scale=new T.Vector3()
  const growth=new Map<number,Growth>()
  const sites=new Float32Array(LIMIT*6)
  let used=0, revision=-1, wild=false
  // Only sites in the current camera window can affect these two GPU buffers.
  // Keep the sampled values: seeking in the lab may mutate the grid in place.
  const inputs=['drought','shade','windX','windZ','wind','snow','wetness','succession'] as const
  let samples=new Float32Array(0)
  function localChanges(state:WorldState,eye:T.Vector3) {
    const grid=state.environment
    const radius=RADIUS+PITCH // include jittered edge plants
    const first=cell(grid,eye.x-radius,eye.z-radius), last=cell(grid,eye.x+radius,eye.z+radius)
    const width=last%grid.cols-first%grid.cols+1
    const count=width*(1+Math.floor((last-first)/grid.cols))*inputs.length
    if (samples.length<count) samples=new Float32Array(count)
    let changed=false, resow=false, n=0
    for (const layer of inputs) {
      for (let row=first;row<=last;row+=grid.cols) for (let k=row;k<row+width;k++,n++) {
        const value=grid[layer][k]
        if (value===samples[n]) continue
        samples[n]=value
        changed=true
        if (layer==='succession') resow=true
      }
    }
    for (const [id,old] of growth) {
      const field=fields[id-1]
      const next=state.plants.growth(field?.crop ?? 'grass',state,field?.offsetDays ?? 0)
      if (next.height!==old.height || next.density!==old.density || next.autumn!==old.autumn || next.bloom!==old.bloom) changed=true
      growth.set(id,next)
    }
    return {changed,resow}
  }

  function groundIndex(x:number,z:number) {
    if (Math.abs(x)>grid.halfWidth || Math.abs(z)>grid.halfDepth) return -1
    const col=Math.round((x+grid.halfWidth)/grid.step)
    const row=Math.round((z+grid.halfDepth)/grid.step)
    return row*grid.cols+col
  }

  // Cache only the neighbourhood. Moving the window neither relocates individual
  // plants nor changes their vigour. The coarse mask excludes roads and water;
  // the exact polygon test clips oblique edges and indents between grid samples.
  function locate(eye:T.Vector3,state:WorldState) {
    used=0
    previous.copy(eye)
    wild=state.rewildSince!==null && state.hours>state.rewildSince
    if ((!wild && !fields.length) || eye.y-height(eye.x,eye.z)>RADIUS) return
    const env=state.environment
    const cx=Math.round(eye.x/PITCH), cz=Math.round(eye.z/PITCH)
    for (let j=cz-HALF;j<=cz+HALF;j++) for (let i=cx-HALF;i<=cx+HALF;i++) {
      let x=i*PITCH, z=j*PITCH
      const p=groundIndex(x,z)
      if (p<0) continue
      let id=fieldIds[p]
      const seed=Math.imul(i,73856093)^Math.imul(j,19349663)
      const jitter=(Math.imul(seed^(seed>>>13),1274126177)>>>0)/4294967296-0.5
      // A stable rank replaces the rows gradually; wild tufts also occupy
      // uncultivated ground and the gaps between wide maize rows.
      if (wild && !(district.zones[p]&PROTECTED) && env.succession[cell(env,x,z)]>GRASS_COVER*(jitter+0.5)) {
        id=0
        x+=jitter*PITCH
        z+=((seed&255)/255-0.5)*PITCH
        const root=groundIndex(x,z)
        if (root<0 || district.zones[root]&PROTECTED) continue
      } else {
        if (!id) continue
        const {crop,ring}=fields[id-1]
        const {alongX,slope}=rows[id-1]
        const shift=(alongX ? i : j)*slope
        const row=(alongX ? j : i)-Math.round(shift)
        if ((crop==='maize' || crop==='potato') && row%2) continue
        const offset=(shift-Math.round(shift)+jitter*(crop==='meadow' ? 0.9 : 0.16))*PITCH
        if (alongX) z+=offset
        else x+=offset
        if (fieldIds[groundIndex(x,z)]!==id || !inside(x,z,ring)) continue
      }
      const y=height(x,z)
      const distance=Math.hypot(eye.x-x,eye.y-y,eye.z-z)
      if (distance>=RADIUS) continue
      sites[used++]=id
      sites[used++]=x
      sites[used++]=y
      sites[used++]=z
      sites[used++]=jitter
      sites[used++]=clamp((RADIUS-distance)/8)
    }
  }

  return (state:WorldState,eye:T.Vector3)=>{
    const moved=previous.distanceToSquared(eye)>=9
    if (!moved && revision===state.revision) return
    revision=state.revision
    const abandoned=state.rewildSince!==null && state.hours>state.rewildSince
    const window=moved ? eye : previous
    const {changed,resow}=localChanges(state,window)
    if (moved || wild!==abandoned || (abandoned && resow)) {
      locate(window,state)
      growth.clear()
    } else if (!changed) return
    leaves.mesh.count=heads.mesh.count=0
    const env=state.environment
    for (let i=0;i<used;i+=6) {
      const id=sites[i], x=sites[i+1], y=sites[i+2], z=sites[i+3]
      const variation=sites[i+4], fade=sites[i+5]
      const crop=id ? fields[id-1].crop : 'meadow'
      let g=growth.get(id)
      if (!g) {
        g=state.plants.growth(id ? crop : 'grass',state,id ? fields[id-1].offsetDays : 0)
        growth.set(id,g)
      }
      if (!g.height || !g.density) continue
      const p=crops[crop], k=cell(env,x,z), dry=env.drought[k]
      const shade=id ? 0 : clamp((env.succession[k]-0.14)/0.42)
      // Light-limited stands reach less height even in damp soil.
      const light=1-0.35*env.shade[k]
      const h=(id ? p.height : 1.15-0.86*shade)*g.height*fade*(1+variation*0.36)*(1-dry*0.3)*light
      const w=p.width*Math.sqrt(g.density)*fade
      const windX=env.windX[k], windZ=env.windZ[k]
      const snow=clamp(env.snow[k]/0.12)
      matrix.makeRotationY(variation*6.28).scale(scale.set(w,h,w)).setPosition(x,y-0.015,z)
      tint.setHex(p.leaf).lerp(other.setHex(p.dry),Math.max(g.autumn,dry))
        .multiplyScalar((1+variation*0.45)*(1-env.wetness[k]*0.29)*(1-shade*0.38))
        .lerp(other.setHex(0xeaf0fa),snow*0.65)
      const n=leaves.mesh.count++
      leaves.mesh.setMatrixAt(n,matrix)
      leaves.mesh.setColorAt(n,tint)
      // Inverse yaw and width keep the tip and head moving together in metres.
      const mtx=matrix.elements, phase=(x*windX+z*windZ)*0.12/Math.max(1,env.wind[k])
      const factor=h/(w*w)
      leaves.reach.setXYZ(n,(mtx[0]*windX+mtx[2]*windZ)*factor,(mtx[8]*windX+mtx[10]*windZ)*factor,phase)
      const r=headSize(crop,g)*fade
      if (r<=0.005) continue
      const m=heads.mesh.count++
      const tall=crop==='wheat' || crop==='maize'
      matrix.makeScale(r,tall ? r*2.2 : r*0.78,r).setPosition(x,y+h-0.015,z)
      heads.mesh.setMatrixAt(m,matrix)
      heads.mesh.setColorAt(m,tint.setHex(p.flower).lerp(other.setHex(p.dry),dry).lerp(other.setHex(0xeaf0fa),snow))
      heads.reach.setXYZ(m,windX*h/r,windZ*h/r,phase)
    }
    upload(leaves)
    upload(heads)
  }
}
