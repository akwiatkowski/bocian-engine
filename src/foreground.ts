import * as T from 'three/webgpu'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import type { Quality } from './quality'
import { cell, type Growth, type TreeSite, type WorldState } from './simulation/contracts'
import { random } from './world'

const STEP=0.4, RADIUS=14, SIDE=2*RADIUS+1 // jittered sites, at most 5.6 m from the walker
const BLOCKED=Zone.Road|Zone.Building|Zone.Rail|Zone.Water|Zone.Farm
const STRAW=new T.Color(0xd2a558)
const TAU=Math.PI*2

type Layer={mesh:T.InstancedMesh,instances:Site[]}

// One record per cell in the rolling square, including the corners outside
// the visible disc. Keep the unbent, unfaded pose so repeated steps never drift.
class Site {
  layer?:Layer
  index=-1
  slot=0
  x=0 // jittered coordinates in steps
  z=0
  snow=0
  fade=0
  matrix=new T.Matrix4()
  tint=new T.Color()
}

function slot(i:number,j:number,side:number) {
  return ((j%side+side)%side)*side+(i%side+side)%side
}

// One local tree per 4 m square is enough to distinguish the litter under a
// spruce from an adjacent broadleaf stand, including isolated orchard trees.
function canopyKey(x:number,z:number) {
  return Math.round(x/4)*65536+Math.round(z/4)
}

export function foreground(scene:T.Scene,district:District) {
  const {ground,zones,fieldIds,landing,clearance,surface}=district
  const {spacing,cols,rows,heights}=ground
  const grid=new Grid(cols,rows,spacing)
  const canopy=new Map<number,TreeSite>()
  for (const tree of district.trees) canopy.set(canopyKey(tree.x,tree.z),tree)
  const group=new T.Group()
  group.name='Foreground'
  group.visible=false
  scene.add(group)
  const material=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide,flatShading:true})
  function layer(name:string,geometry:T.BufferGeometry):Layer {
    const mesh=new T.InstancedMesh(geometry,material,SIDE*SIDE)
    mesh.name=name
    mesh.frustumCulled=false // the entire batch follows the walker
    mesh.receiveShadow=true
    mesh.count=0
    group.add(mesh)
    return {mesh,instances:[]}
  }
  const bladesLayer=layer('Grass blades',blades()), flowers=layer('Wildflowers',wildflower())
  const leaves=layer('Fallen leaves',leaf()), needles=layer('Pine needles',pineNeedles())
  const twigs=layer('Twigs',twig()), moss=layer('Moss',new T.IcosahedronGeometry(1,1))
  const stones=layer('Pebbles',new T.IcosahedronGeometry())
  const layers=[bladesLayer,flowers,leaves,needles,twigs,moss,stones]
  const grass=bladesLayer.mesh
  grass.instanceMatrix.setUsage(T.DynamicDrawUsage)
  const matrix=new T.Matrix4(), scale=new T.Vector3()
  const sites:Site[]=[]
  const rand=random(45673)
  const patterns=Array.from({length:1024},()=>({x:rand()-0.5,z:rand()-0.5,yaw:rand()*TAU,
    size:0.68+rand()*0.64,rank:rand(),kind:rand(),shade:rand()}))
  // Reuse pressure slots as the window rolls. A blade keeps its own recovery
  // time even when nearby sites are removed by snow or a season change.
  const pressure=new Float32Array(SIDE*SIDE), slots=new Uint16Array(SIDE*SIDE)
  const lengths=new Float32Array(SIDE*SIDE)
  let east=Infinity,south=Infinity,revision=-1,radius=0,last=0
  let growth:Growth,flower:Growth,litter:number

  // Keep each draw dense: move the last instance into the departing site's hole.
  function remove(site:Site) {
    if (site.index<0) return
    const {mesh,instances}=site.layer!
    const index=site.index,last=--mesh.count
    if (index!==last) {
      instances[index]=instances[last]
      instances[index].index=index
      mesh.instanceMatrix.copyAt(index,mesh.instanceMatrix,last)
      mesh.instanceColor!.copyAt(index,mesh.instanceColor!,last)
      if (mesh===grass) {
        slots[index]=slots[last]
        lengths[index]=lengths[last]
      }
    }
    site.index=-1
  }

  function scatter(state:WorldState,nextEast:number,nextSouth:number,range:number) {
    const rebuild=revision!==state.revision || radius!==range ||
      Math.abs(east-nextEast)>radius || Math.abs(south-nextSouth)>radius
    if (rebuild) {
      for (const {mesh} of layers) mesh.count=0
      growth=state.plants.growth('grass',state,0)
      flower=state.plants.growth('flower',state,0)
      const fall=state.plants.growth('birch',state,0)
      litter=Math.max(fall.autumn,1-fall.density)
    }
    const side=2*range+1
    // Skip the unfaded centre in both windows, allowing half a cell of jitter on each axis.
    const inner=range-3-Math.SQRT1_2-Math.hypot(nextEast-east,nextSouth-south)
    const stable2=rebuild || inner<=0 ? -1 : inner*inner
    for (let j=nextSouth-range;j<=nextSouth+range;j++) for (let i=nextEast-range;i<=nextEast+range;i++) {
      if ((i-nextEast)**2+(j-nextSouth)**2<=stable2) continue
      // Modulo the current diameter, each incoming strip overwrites exactly
      // the outgoing strip, including diagonal steps and negative coordinates.
      const site=sites[slot(i,j,side)]??=new Site()
      const incoming=Math.abs(i-east)>radius || Math.abs(j-south)>radius
      if (incoming || rebuild) {
        if (!rebuild) remove(site)
        site.index=-1
        site.layer=undefined
        site.fade=0
        site.slot=slot(i,j,SIDE) // Pressure must keep its address across LOD changes.
        if (incoming) pressure[site.slot]=0
        sample(site,i,j)
      }
      if (!site.layer) continue
      const dx=site.x-nextEast,dz=site.z-nextSouth
      const distance2=dx*dx+dz*dz
      const fade=distance2<=(range-3)**2 ? 1 : clamp((range-Math.sqrt(distance2))/3)
      if (fade===site.fade) continue
      site.fade=fade
      const {mesh,instances}=site.layer
      const height=site.matrix.elements[5]*fade
      if (!fade || (mesh===grass && site.snow>=height*0.17)) {
        remove(site)
        continue
      }
      if (site.index<0) {
        site.index=mesh.count++
        instances[site.index]=site
        mesh.setColorAt(site.index,site.tint)
        if (mesh===grass) slots[site.index]=site.slot
      }
      if (mesh===grass) lengths[site.index]=height
      mesh.setMatrixAt(site.index,fade===1 ? site.matrix : matrix.copy(site.matrix).scale(scale.setScalar(fade)))
    }
    for (const {mesh} of layers) {
      mesh.visible=mesh.count>0
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate=true
      mesh.instanceColor!.needsUpdate=true
    }

    function sample(site:Site,i:number,j:number) {
      const p=patterns[(Math.imul(i,73939)^Math.imul(j,19391))&1023]
      site.x=i+p.x; site.z=j+p.z
      const x=site.x*STEP,z=site.z*STEP
      if (Math.abs(x)>=grid.halfWidth || Math.abs(z)>=grid.halfDepth) return
      const col=(x+grid.halfWidth)/spacing,row=(z+grid.halfDepth)/spacing
      const a=Math.floor(row)*cols+Math.floor(col),b=a+1,c=a+cols,d=c+1
      // Road reservations include door approaches, platforms and footpaths.
      if ((zones[a]|zones[b]|zones[c]|zones[d])&BLOCKED || fieldIds[a] || fieldIds[b] || fieldIds[c] || fieldIds[d]) return
      if (landing[a]!==1 || landing[b]!==1 || landing[c]!==1 || landing[d]!==1 ||
          Math.min(clearance[a],clearance[b],clearance[c],clearance[d])<=0) return
      // Match the exact terrain triangle. Shear the foot of every model into
      // its plane so even millimetre-thick needles sit on sloping banks.
      const u=col%1,v=row%1,first=u+v<=1,corner=first ? a : d
      const dx=(first ? heights[b]-heights[a] : heights[d]-heights[c])/spacing
      const dz=(first ? heights[c]-heights[a] : heights[d]-heights[b])/spacing
      if (dx*dx+dz*dz>0.65**2) return
      const y=heights[corner]+spacing*(dx*(first ? u : u-1)+dz*(first ? v : v-1))
      const snow=(surface[corner]-heights[corner])*Math.abs(1-u-v)+
        (surface[b]-heights[b])*(first ? u : 1-v)+(surface[c]-heights[c])*(first ? v : 1-u)
      const index=Math.round(row)*cols+Math.round(col)
      const k=cell(state.environment,x,z)
      const tree=canopy.get(canopyKey(x,z))
      const wooded=tree || (zones[index]&Zone.Forest) || state.environment.succession[k]>0.4
      const conifer=tree ? tree.species==='pine' || tree.species==='spruce' : p.shade<0.5
      const damp=!!(zones[index]&(Zone.Shore|Zone.Marsh))
      const {tint}=site
      let width=p.size,height=p.size,depth=p.size
      if (p.kind<(wooded ? 0.34 : damp ? 0.48 : 0.83)) {
        if (p.rank>growth.density) return
        site.layer=bladesLayer
        site.snow=snow
        height*=growth.height*(wooded ? 0.75 : 1)
        tint.set(wooded ? 0x739344 : damp ? 0x93aa48 : 0x9dbc52)
          .lerp(STRAW,Math.max(growth.autumn,state.environment.drought[k]))
      } else if (snow>0.006) return
      else if (!wooded && p.kind<0.91 && !damp && p.rank<flower.bloom) {
        site.layer=flowers
        height*=flower.height
        tint.set(p.shade<0.35 ? 0xb19aff : p.shade<0.65 ? 0xffc33f : 0xfff8de)
      } else if (wooded && p.kind<0.74) {
        if (!conifer && p.rank>0.3+0.7*litter) return
        site.layer=conifer ? needles : leaves
        tint.set(conifer ? 0xa57944 : p.rank<0.3 ? 0x8b542f : 0xe59a33)
      } else if (wooded && p.kind<0.82) {
        site.layer=twigs
        tint.set(0x825332)
      } else if ((wooded || damp) && p.kind<0.95) {
        site.layer=moss
        width*=0.105; height*=0.037; depth*=0.071
        tint.set(0x83a135)
      } else {
        if (!damp && p.rank>0.48) return
        site.layer=stones
        width*=0.046; height*=0.029; depth*=0.035
        tint.set(p.shade<0.5 ? 0xb1a389 : 0x817c71)
      }
      const cos=Math.cos(p.yaw),sin=Math.sin(p.yaw)
      site.matrix.set(width*cos,0,-depth*sin,x,
        width*(dx*cos+dz*sin),height,depth*(dz*cos-dx*sin),y,
        width*sin,0,depth*cos,z, 0,0,0,1)
      tint.multiplyScalar(0.7+p.shade*0.48)
    }
  }

  return (camera:T.Camera,walking:boolean,seconds:number,state:WorldState,quality:Quality)=>{
    group.visible=walking && quality.foliage>0
    if (!group.visible) { east=Infinity; return }
    const {x,z}=camera.position
    const i=Math.round(x/STEP),j=Math.round(z/STEP),range=quality.foliage<24 ? 9 : RADIUS
    if (Math.abs(east-i)>radius || Math.abs(south-j)>radius || seconds<last) pressure.fill(0)
    if (east!==i || south!==j || revision!==state.revision || radius!==range) {
      scatter(state,i,j,range)
      east=i; south=j; revision=state.revision; radius=range
    }
    const recovery=Math.exp(-Math.max(0,seconds-last)*2.8)
    last=seconds
    const env=state.environment,k=cell(env,x,z)
    const wind=quality.wind ? 0.52/Math.max(11,Math.hypot(env.windX[k],env.windZ[k])) : 0
    const m=grass.instanceMatrix.array
    for (let n=0;n<grass.count;n++) {
      const base=n*16,px=m[base+12],pz=m[base+14]
      const dx=px-x,dz=pz-z,slot=slots[n]
      const bend=pressure[slot]=Math.max(pressure[slot]*recovery,1-(dx*dx+dz*dz)/0.55**2)
      const gust=wind && wind*(0.68+0.32*Math.sin(px*1.7+pz*0.9-seconds*3))*(1-bend)
      const length=lengths[n]
      m[base+4]=length*(gust*env.windX[k]+bend*m[base])
      m[base+5]=length*(1-bend*0.83)
      m[base+6]=length*(gust*env.windZ[k]+bend*m[base+2])
    }
    if (grass.count) grass.instanceMatrix.needsUpdate=true
  }
}

// Model dimensions in metres. All ground details share one opaque material;
// vertex colours supply the folds, dark roots and contrasting pollen discs.
type Point=[number,number,number]
function facets() {
  const points:number[]=[],colors:number[]=[]
  function triangle(a:Point,b:Point,c:Point,shade=1,green=shade,blue=shade) {
    points.push(...a,...b,...c)
    for (let i=0;i<3;i++) colors.push(shade,green,blue)
  }
  function geometry() {
    const model=new T.BufferGeometry()
    model.setAttribute('position',new T.Float32BufferAttribute(points,3))
    model.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    model.computeVertexNormals()
    return model
  }
  return {triangle,geometry}
}

function blades() {
  const {triangle,geometry}=facets()
  for (let i=0;i<11;i++) {
    const x=Math.cos(i*2.4),z=Math.sin(i*2.4),h=0.1+(i*7%11)*0.009
    const r=0.012+0.013*(i%4)
    const a:Point=[x*r-z*0.007,0,z*r+x*0.007],b:Point=[x*r+z*0.007,0,z*r-x*0.007]
    const c:Point=[x*r*1.4-z*0.005,h*0.57,z*r*1.4+x*0.005],d:Point=[x*r*1.4+z*0.005,h*0.57,z*r*1.4-x*0.005]
    triangle(a,b,c,0.5); triangle(b,d,c,0.64)
    triangle(c,d,[x*r*2.3,h,z*r*2.3],0.77+i*0.04)
  }
  return geometry()
}

function wildflower() {
  const {triangle,geometry}=facets()
  const center:Point=[0,0.26,0]
  triangle([-0.005,0,0],[0.005,0,0],center,0.19,0.6,0.08)
  triangle([0,0,-0.005],[0,0,0.005],center,0.19,0.6,0.08)
  for (let i=0;i<7;i++) {
    const x=Math.cos(i*TAU/7),z=Math.sin(i*TAU/7)
    const a:Point=[0.022*x-z*0.012,0.264,0.022*z+x*0.012]
    const b:Point=[0.022*x+z*0.012,0.264,0.022*z-x*0.012]
    triangle(center,a,b,0.85); triangle(a,b,[x*0.038,0.275,z*0.038])
    triangle([0,0.271,0],[x*0.011,0.263,z*0.011],[z*0.011,0.263,-x*0.011],1,0.52,0.04)
  }
  return geometry()
}

function leaf() {
  const {triangle,geometry}=facets()
  const a:Point=[-0.058,0.004,0],b:Point=[0,0.014,0],c:Point=[0.062,0.007,0]
  for (const side of [-1,1]) {
    const edge:Point=[-0.012,0.003,side*0.034]
    triangle(a,b,edge,0.75+side*0.16); triangle(b,c,edge,0.91+side*0.15)
  }
  triangle(a,[-0.08,0.006,0.003],[-0.049,0.006,0.005],0.45)
  return geometry()
}

function pineNeedles() {
  const {triangle,geometry}=facets()
  for (let i=0;i<9;i++) {
    const x=0.047*Math.cos(i*2.4),z=0.047*Math.sin(i*2.4),r=(i%3)*0.5
    triangle([-x*r,0.004,-z*r],[z*0.1,0.007,-x*0.1],[x,0.005,z],0.57+i*0.08)
  }
  return geometry()
}

function twig() {
  const {triangle,geometry}=facets()
  const a:Point=[-0.13,0.006,0],b:Point=[0,0.021,0],c:Point=[0.11,0.006,-0.024]
  for (const side of [-1,1]) {
    const edge:Point=[0,0.004,side*0.012]
    triangle(a,b,edge,0.74); triangle(b,c,edge)
  }
  triangle([0,0.014,0],[0.055,0.005,0.073],[0.019,0.009,0],0.82)
  return geometry()
}
