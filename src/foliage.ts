import * as T from 'three/webgpu'
import { attribute, dot, float, max, mix, normalLocal, positionGeometry, smoothstep, step, texture, uniform, varying, vec2, vec3 } from 'three/tsl'
import { motionTime } from './motionTime'
import { Cover, TILE, type TreePart } from './batch'
import { branchGeometry } from './branches'
import { axisX, axisY, axisZ, bindAxes, localShift } from './instanceSpace'
import { groundCover, poses } from './cover'
import type { District } from './generate'
import type { Quality } from './quality'
import { attributes, regrowth, type CrownTile } from './regrowth'
import { resources } from './resources'
import { YEAR } from './simulation/models'
import { CLOSURE, DEADWOOD, type Forest, forestGrowth, REPLACEMENT, SENESCENCE, SNAG, treeSeed } from './simulation/succession'
import { forestGaps } from './forestGaps'
import { drownedRoots } from './simulation/beaverDams'
import { Grid } from './land/grid'
import { cell, type Species, type WorldState } from './simulation/contracts'

export interface Stand {
  proxy?:boolean
  shape: TreePart
  x: number
  z: number
  mesh: T.InstancedMesh
  sites: Float32Array
}

const MARGIN = TILE / Math.SQRT2 // tile centre to corner, metres
const MAX_RADIUS = 100 // maximum range offered in Graphics
const TURN = 0.035 // rebuild after two degrees of rotation, or half a metre of travel
// Temporary storm deflection around the root; shared with detail culling.
const SIN = Math.sin(82*Math.PI/180), COS = Math.cos(82*Math.PI/180)
const FALL_DIRECTION = 537
const SPECIES: Species[] = ['birch','oak','alder','fruit','pine','spruce','grass','sedge','flower']
const AUTUMN: Record<Species,number> = {
  birch:0xffc42c, oak:0xc46622, alder:0xb29939, fruit:0xe0502d,
  pine:0x68873f, spruce:0x466344, grass:0xd9ae63, sedge:0xb79759, flower:0xab813e,
}
const OFFSETS = 13 // stable individual variation of +/- six growing days
const WIDTH = OFFSETS*SPECIES.length
function growthKey(species: Species, offset: number) {
  return (SPECIES.indexOf(species)*OFFSETS+offset+OFFSETS/2)/WIDTH
}

type Layer = 'coarse' | 'broadleaf' | 'evergreen' | 'wood' | 'limb' | 'bud' | Cover

// Update small lookup tables, not every tree or grass blade. The calendar
// uses species and offset. Both local textures mirror cell() with nearest
// texels and clamp-to-edge sampling on the centred environment grid.
function plantMaterials(scene:T.Scene,forest:Forest) {
  // One texel per root for this year's two endpoints, shared by every
  // trunk, bud, branch and LOD. Upload only when crossing a year boundary.
  const cols=Math.max(1,Math.min(1024,forest.age.length))
  const rows=Math.max(1,Math.ceil(forest.age.length/cols))
  const scales=new Uint16Array(cols*rows*2)
  const rings=new T.DataTexture(scales,cols,rows,T.RGFormat,T.HalfFloatType)
  const growth=new Uint8ClampedArray(WIDTH*8)
  const calendar=new T.DataTexture(new Uint8Array(growth.buffer),WIDTH,2)
  const local=new T.DataTexture(), site=new T.DataTexture()
  const floodLine=new T.DataTexture(null,1,1,T.RedFormat,T.FloatType)
  resources(scene).own(rings,calendar,local,site,floodLine)
  let rootLevels:Float32Array
  site.type=T.HalfFloatType
  const gridScale=uniform(new T.Vector2())
  const windScale=uniform(0), damage=uniform(0), years=uniform(0), abandoned=uniform(0)
  const materials=new Map<Layer,T.Material>()
  const color=new T.Color()
  let revision=-1, bare=false, moving=false, colonies=false
  function update(state:WorldState, blowing:boolean) {
    if (state.revision===revision && moving===blowing) return bare
    moving=blowing
    windScale.value=blowing ? 1/30 : 0
    if (state.revision===revision) return bare
    revision=state.revision
    years.value=Math.max(0,state.hours/YEAR)
    if (forest.seek(years.value)) {
      for (let i=0;i<forest.age.length;i++) {
        scales[2*i]=T.DataUtils.toHalfFloat(forest.scale[i])
        scales[2*i+1]=T.DataUtils.toHalfFloat(forest.next[i])
      }
      rings.needsUpdate=true
    }
    abandoned.value=Math.max(0,(state.hours-(state.rewildSince ?? state.hours))/YEAR)
    damage.value=state.memory.damage
    const grid=state.environment
    if (!local.image.data) {
      local.image={data:new Uint8Array(grid.cols*grid.rows*4),width:grid.cols,height:grid.rows}
      site.image={data:new Uint16Array(grid.cols*grid.rows*4),width:grid.cols,height:grid.rows}
      gridScale.value.set(1/(grid.cols*grid.spacing),1/(grid.rows*grid.spacing))
    }
    if (!rootLevels || grid.beaverDams?.length) {
      if (!rootLevels) {
        rootLevels=new Float32Array(grid.cols*grid.rows)
        floodLine.image={data:rootLevels,width:grid.cols,height:grid.rows}
      }
      drownedRoots(state,rootLevels)
      floodLine.needsUpdate=true
    }
    const cells=local.image.data, spatial=site.image.data
    const half=T.DataUtils.toHalfFloat
    colonies=false
    for (let i=0,p=0; i<grid.drought.length; i++,p+=4) {
      cells[p]=grid.drought[i]*255
      cells[p+1]=Math.min(1,grid.snow[i]/0.12)*255 // loaded branches at 12 cm ground cover
      cells[p+2]=grid.exposure[i]*255
      cells[p+3]=grid.wetness[i]*255
      spatial[p]=half(grid.windX[i])
      spatial[p+1]=half(grid.windZ[i])
      spatial[p+2]=half(grid.waterLevel[i])
      spatial[p+3]=half(grid.succession[i])
      if (grid.succession[i]>0.045) colonies=true
    }
    local.needsUpdate=site.needsUpdate=true
    bare=true
    let i=0
    for (const kind of SPECIES) {
      color.setHex(AUTUMN[kind])
      const herb=kind==='grass' || kind==='sedge' || kind==='flower'
      for (let offset=-6; offset<=6; offset++,i+=4) {
        const g=state.plants.growth(kind,state,offset)
        if (!herb && kind!=='pine' && kind!=='spruce' && (g.density>0 || g.bloom>0)) bare=false
        growth[i]=g.density*255
        growth[i+1]=g.autumn*255
        growth[i+2]=g.bloom*255
        growth[i+3]=g.fruit*255
        const p=WIDTH*4+i
        growth[p]=color.r*255; growth[p+1]=color.g*255; growth[p+2]=color.b*255
        growth[p+3]=g.height*255
      }
    }
    calendar.needsUpdate=true
    return bare
  }

  function material(layer:Layer) {
    const existing=materials.get(layer)
    if (existing) return existing
    const cover=typeof layer==='number'
    const detail=layer==='broadleaf' || layer==='evergreen' || layer==='wood'
    const mat=new T.MeshLambertNodeMaterial({side:cover || detail ? T.DoubleSide : T.FrontSide})
    const traits=attribute('traits','vec3')
    materials.set(layer,mat)
    const plant=attribute('plant','vec4'), pivot=attribute('fork','vec4')
    const origin=cover ? plant.xz : pivot.xz
    const uv=origin.mul(gridScale).add(0.5)
    const climate=texture(local,uv,0), terrain=texture(site,uv,0)
    const dry=climate.r, snow=climate.g, wetness=climate.a
    const wind=terrain.xy.mul(windScale)
    const phase=texture(calendar,vec2(plant.w,0.25),0)
    const palette=texture(calendar,vec2(plant.w,0.75),0)
    const base=attribute('tint','vec3')
    const blossom=vec3(1,0.63,0.71), straw=vec3(0.69,0.42,0.13)
    const woody=layer==='wood' || layer==='limb'
    // Mirror forestLife() and the detail culler. Survey trees use annual
    // rings; field cohorts use the abandonment clock and local succession.
    const curve=attribute('maturity','vec3'), cycle=attribute('cycle','vec4')
    const recruit=step(0,curve.y)
    const elapsed=mix(years,abandoned.sub(curve.y.mul(CLOSURE)).max(0),recruit).mul(step(1,cycle.y))
    const total=elapsed.add(cycle.x), death=cycle.y.max(SENESCENCE)
    const period=death.add(DEADWOOD), year=total.mod(period)
    // Root height and the persistent pond contour share the survey datum.
    // Fade over the first 18 cm of submersion; dead stems remain standing.
    const submerged=texture(floodLine,uv,0).r.sub(pivot.y)
    const foliage=death.sub(year).div(SENESCENCE).clamp().mul(float(1).sub(smoothstep(0,0.18,submerged)))
    const fertility=year.sub(5).div(5).clamp().mul(foliage)
    const sizes=texture(rings,cycle.zw,0)
    const standing=mix(sizes.r,sizes.g,years.fract()).mul(float(1).sub(step(death.add(SNAG),year)))
    const light=cycle.z.mul(0.5).add(0.5)
    const renewal=mix(1,smoothstep(0,REPLACEMENT,year.mul(light)),step(period,total))
    const remaining=float(1).sub(smoothstep(death.add(SNAG),period,year))
    const established=smoothstep(curve.y,curve.z,terrain.w).mul(mix(1,light,recruit))
    const expansion=mix(established.mul(remaining).mul(renewal),standing,step(1,curve.x))
    let size:T.Node|number=1, height:T.Node|number=1, lift:T.Node|number=0
    let tint:T.Node=base, flex:T.Node|number=0
    if (cover) {
      const aquatic=layer===Cover.Lily || layer===Cover.WaterFlower
      const flower=layer===Cover.Flower || layer===Cover.WaterFlower
      const dormant=float(1).sub(phase.r)
      const stress=max(dry,max(phase.g,dormant))
      if (aquatic) lift=terrain.z
      if (layer===Cover.Litter) {
        size=phase.g.mul(1.7).min(1)
      } else if (layer===Cover.Moss) {
        tint=mix(base,straw,stress.mul(0.62))
      } else if (layer===Cover.Mushroom) {
        size=phase.r.mul(float(1).sub(dry)).mul(wetness.mul(0.55).add(0.45))
        tint=mix(base,vec3(0.95,0.8,0.55),attribute('accent','float'))
      } else if (flower) {
        size=phase.b.mul(float(1).sub(dry))
        height=palette.a.mul(size)
        if (!aquatic) tint=mix(base,vec3(0.12,0.23,0.037),attribute('accent','float'))
      } else if (layer===Cover.Lily) {
        size=phase.r.mul(float(1).sub(dry))
        tint=mix(base,straw,stress)
      } else {
        size=phase.r.sqrt().mul(float(1).sub(dry.mul(0.27)))
        height=palette.a.mul(float(1).sub(dry.mul(0.36)))
        tint=mix(base,straw,stress)
        if (layer===Cover.Reed) {
          // A drawn-down channel must not expose floating reed roots.
          height=mix(1,height,step(0,positionGeometry.y))
          tint=mix(tint,vec3(0.15,0.05,0.02),attribute('accent','float'))
        }
      }
      if (layer===Cover.Mushroom) height=size
      if (layer===Cover.Grass || layer===Cover.Fern || layer===Cover.Sedge || layer===Cover.Reed || layer===Cover.Flower) {
        flex=positionGeometry.y.max(0).mul(height).mul(layer===Cover.Reed ? 0.46 : 0.19)
      }
    } else if (layer==='bud') {
      size=max(phase.a,phase.b.mul(2.4)).mul(float(1).sub(dry.mul(0.75))).mul(fertility)
      tint=mix(base,blossom,phase.b)
    } else if (woody) {
      if (detail) tint=vec3(0.12,0.058,0.031)
      tint=mix(tint,vec3(0.26,0.22,0.17),float(1).sub(foliage))
    } else {
      const orchard=step(growthKey('fruit',-6)-0.001,plant.w).sub(step(growthKey('pine',-6)-0.001,plant.w))
      const bloom=phase.b.mul(orchard.mul(0.72).add(0.075)).mul(fertility)
      const density=max(phase.r.mul(foliage),bloom).mul(float(1).sub(dry.mul(0.24)))
      if (layer==='broadleaf') size=step(traits.z,density).mul(step(0.001,density))
      else size=density.sqrt()
      const autumn=mix(base,palette.rgb,phase.g)
      const flowers=mix(autumn,blossom,bloom)
      const fruit=mix(flowers,vec3(0.75,0.06,0.02),phase.a.mul(orchard).mul(0.11).mul(fertility))
      tint=mix(fruit,straw,dry.mul(0.51))
    }
    if (!cover) {
      height=size
      if (detail) {
        flex=traits.y.mul(size).mul(0.52)
        tint=vec3(tint).mul(traits.x)
      }
      else if (!woody) flex=positionGeometry.y.add(1).mul(size).mul(0.09)
    }
    const white=smoothstep(-0.2,0.65,normalLocal.y).mul(snow)
    mat.colorNode=varying(mix(vec3(tint).mul(float(1).sub(wetness.mul(0.29))),vec3(0.91,0.95,1),white))
    const scaled=positionGeometry.mul(vec3(size,height,size))
    const world=plant.xyz.add(axisX.mul(scaled.x)).add(axisY.mul(scaled.y)).add(axisZ.mul(scaled.z))
    // A stable threshold and heading keep every arm attached during a gale.
    const axis=pivot.w.mul(FALL_DIRECTION)
    const direction=vec2(axis.cos(),axis.sin())
    const offset=world.sub(pivot.xyz)
    const along=dot(offset.xz,direction)
    const broken=step(pivot.w,damage.mul(climate.b.mul(0.39).add(0.14)))
    const shift=direction.mul(offset.y.mul(SIN).add(along.mul(COS-1)))
    const drop=offset.y.mul(COS-1).sub(along.mul(SIN))
    const movement=offset.mul(expansion.sub(1)).add(vec3(shift.x,drop,shift.y).mul(broken).mul(expansion))
    const pose=cover ? vec3(0,lift,0) : movement
    const wave=dot(world.xz,wind).mul(0.45).sub(motionTime(scene).mul(1.6))
    const gust=wave.sin().mul(0.52).add(wave.mul(4.7).sin().mul(0.14)).add(0.84)
    const sway=wind.mul(gust).mul(flex).mul(cover ? 1 : expansion)
    mat.positionNode=scaled.add(localShift(flex===0 ? pose : pose.add(vec3(sway.x,0,sway.y))))
    return mat
  }
  return {material,update,cols,rows,get colonies(){ return colonies }}
}

function bindStand({mesh,shape,sites}:Stand,district:District,forest:Forest,ground:Float32Array,cols:number,rows:number) {
  mesh.geometry=poses(mesh.geometry)
  bindAxes(mesh)
  const attrs=attributes(mesh.geometry,mesh.count,mesh.instanceColor!)
  mesh.instanceColor=null // tint is an input to seasonal mixing, not a multiplier afterwards
  const matrices=mesh.instanceMatrix.array
  let margin=1
  for (let i=0; i<mesh.count; i++) {
    const p=i*16+12, j=i*4
    const x=matrices[p], y=matrices[p+1], z=matrices[p+2]
    const tree=district.trees[sites[j]]
    const kind=tree?.species ?? (shape==='spruce' ? 'spruce' : 'alder')
    attrs.plant.setXYZW(i,x,y,z,growthKey(kind,tree?.offsetDays ?? 0))
    if (tree) {
      const root=sites[j]
      attrs.maturity.setXYZ(i,root+1,-1,0)
      attrs.cycle.setXYZW(i,forest.age[root],forest.death[root],(root%cols+0.5)/cols,(Math.floor(root/cols)+0.5)/rows)
      attrs.fork.setXYZW(i,tree.x,ground[root],tree.z,(treeSeed(tree.x,tree.z)+1)/4294967296)
      margin=Math.max(margin,2*Math.hypot(x-tree.x,y-ground[root],z-tree.z))
    } else {
      attrs.fork.setXYZW(i,x,y,z,1)
      attrs.maturity.setXYZ(i,0,-1,0)
    }
  }
  if (!mesh.boundingSphere) mesh.computeBoundingSphere()
  mesh.boundingSphere!.radius+=margin*1.5
  return {attrs,reach:margin}
}

// Use the same hinge for the distance and frustum tests as on the GPU. Only
// inspect nearby tiles, and only while a storm is in the simulation memory.
function bendCentre(center:T.Vector3, fork:T.InterleavedBufferAttribute, i:number, state:WorldState) {
  const x=fork.getX(i), y=fork.getY(i), z=fork.getZ(i), chance=fork.getW(i)
  const grid=state.environment
  const exposure=Math.floor(grid.exposure[cell(grid,x,z)]*255)/255
  if (chance>state.memory.damage*(0.14+0.39*exposure)) return
  const dx=Math.cos(chance*FALL_DIRECTION), dz=Math.sin(chance*FALL_DIRECTION)
  const along=(center.x-x)*dx+(center.z-z)*dz
  const shift=(center.y-y)*SIN+along*(COS-1)
  center.x+=dx*shift
  center.z+=dz*shift
  center.y+=(center.y-y)*(COS-1)-along*SIN
}

// Upper bound on simultaneous detail instances, not a cut-off. Combine all
// detail layers per tile in the range square.
function capacity(tiles:CrownTile[]) {
  const counts=new Map<number,number>()
  let margin=0
  for (const {x,z,mesh,reach} of tiles) {
    const key=x*65536+z
    counts.set(key,(counts.get(key) ?? 0)+mesh.count)
    margin=Math.max(margin,reach)
  }
  const n=1+Math.ceil(2*(MAX_RADIUS+margin)/TILE)
  const densest=[...counts.values()].sort((a,b)=>b-a).slice(0,n*n)
  return Math.max(1,densest.reduce((a,b)=>a+b,0))
}

export function vegetation(scene:T.Scene, stands:Stand[], district:District) {
  const forest=forestGrowth(district.trees)
  const plants=plantMaterials(scene,forest)
  const {material,update}=plants
  const cover=groundCover(scene,district.tiles,material,growthKey)
  const crowns:CrownTile[]=[]
  const {cols,rows,spacing,heights}=district.ground
  const height=new Grid(cols,rows,spacing).sample(heights)
  const ground=Float32Array.from(district.trees,tree=>height(tree.x,tree.z))
  const gaps=forestGaps(scene,district,forest,height)
  for (const stand of stands) {
    const {mesh,shape,x,z}=stand
    const {attrs,reach}=bindStand(stand,district,forest,ground,plants.cols,plants.rows)
    mesh.material=material(shape==='limb' || shape==='bud' ? shape : 'coarse')
    if (!stand.proxy && shape!=='limb' && shape!=='bud') crowns.push({shape,x,z,mesh,attrs,reach})
  }
  const detail=crownDetail(scene,crowns,material,forest)
  const grove=new T.Group()
  let recruits:typeof detail|undefined
  return (camera:T.Camera, eye:T.Vector3, altitude:number, quality:Quality, state:WorldState)=>{
    const bare=update(state,quality.wind)
    cover(eye,altitude)
    const radius=altitude>quality.foliage+20 ? 0 : quality.foliage
    detail(camera,eye,radius,state,bare)
    gaps(eye,altitude,state.hours/YEAR)
    grove.visible=plants.colonies
    if (!grove.visible) return
    if (!recruits) {
      const tiles=regrowth(grove,district,state.environment,(x,z,h,w)=>forest.lightAt(x,z,h,w,true),material,growthKey)
      recruits=crownDetail(grove,tiles,material)
      scene.add(grove)
    }
    recruits(camera,eye,radius,state,bare)
  }
}

// A hidden batch (including winter leaf tint) can miss multiple draws. Merge
// its pending changes into one upload until Three consumes the range.
function changed(buffer:T.BufferAttribute|T.InterleavedBuffer,first:number,last:number) {
  const stride='stride' in buffer ? buffer.stride : buffer.itemSize
  const start=first*stride, end=(last+1)*stride
  const pending=buffer.updateRanges[0]
  if (pending) {
    const stop=Math.max(end,pending.start+pending.count)
    pending.start=Math.min(start,pending.start)
    pending.count=stop-pending.start
  } else buffer.addUpdateRange(start,end-start)
  buffer.needsUpdate=true
}

function crownDetail(scene:T.Scene|T.Group,crowns:CrownTile[],material:(layer:Layer)=>T.Material,forest?:Forest) {
  const matrix=new T.Matrix4(), scale=new T.Vector3()
  const frustum=new T.Frustum(), bounds=new T.Sphere()
  const layers = (['leaves','needles','spruce'] as const).map(shape=>{
    const tiles=crowns.filter(s=>s.shape===shape).map(tile=>({
      ...tile,active:new Uint8Array(tile.mesh.count),first:tile.mesh.count,last:-1,
    }))
    const geo=branchGeometry(shape)
    const limit=capacity(tiles)
    const leaves=new T.InstancedMesh(geo.leaves,material(shape==='leaves' ? 'broadleaf' : 'evergreen'),limit)
    const wood=new T.InstancedMesh(geo.branches,material('wood'),limit)
    const attrs=attributes(geo.leaves,limit)
    geo.branches.setAttribute('plant',attrs.plant)
    geo.branches.setAttribute('fork',attrs.fork)
    geo.branches.setAttribute('maturity',attrs.maturity)
    geo.branches.setAttribute('cycle',attrs.cycle)
    // DynamicDrawUsage forces uploads even when the version is unchanged in r180.
    wood.instanceMatrix=leaves.instanceMatrix
    const axes=bindAxes(leaves)
    for (const name of ['axisX','axisY','axisZ']) geo.branches.setAttribute(name,geo.leaves.getAttribute(name))
    leaves.count=wood.count=0
    leaves.frustumCulled=wood.frustumCulled=false
    leaves.receiveShadow=wood.receiveShadow=true
    scene.add(leaves,wood)
    const sources:typeof tiles=[]
    const indices=new Uint32Array(limit), inner=new Float64Array(limit)
    return {shape,leaves,wood,attrs,axes,sources,indices,inner,tiles}
  })
  const previous=new T.Vector3(Infinity,0,Infinity), rotation=new T.Quaternion(), projection=new T.Matrix4()
  let lastRadius=-1, lastDamage=0, lastMonth=-1, lastSystem:T.Camera['coordinateSystem']
  return (camera:T.Camera, eye:T.Vector3, radius:number, state:WorldState,bare:boolean)=>{
    const broadleaf=layers[0].leaves
    broadleaf.visible=!bare && broadleaf.count>0
    const damage=state.memory.damage
    const years=Math.max(0,state.hours/YEAR)
    const abandoned=Math.max(0,(state.hours-(state.rewildSince ?? state.hours))/YEAR)
    const month=Math.floor((scene instanceof T.Scene ? years : abandoned)*12)
    if (lastRadius===radius && (!radius || (damage===lastDamage && month===lastMonth && previous.distanceToSquared(eye)<0.25 &&
      rotation.angleTo(camera.quaternion)<TURN && lastSystem===camera.coordinateSystem && projection.equals(camera.projectionMatrix)))) return
    lastMonth=month
    lastDamage=damage
    previous.copy(eye)
    rotation.copy(camera.quaternion)
    projection.copy(camera.projectionMatrix)
    lastSystem=camera.coordinateSystem
    lastRadius=radius
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem)
    for (const {shape,leaves,wood,attrs,axes,sources,indices,inner,tiles} of layers) {
      let count=wood.count, free=count, first=count, last=-1
      // Detail slots keep the full-size pose. Never cull or rescale a crown
      // from its already shrunken coarse matrix.
      for (let slot=0;slot<count;slot++) {
        const tile=sources[slot], i=indices[slot]
        const size=inRange(tile) ? crownSize(tile,i,leaves,slot) : 0
        if (inner[slot]===size) continue
        setCoarse(slot,size)
        if (!size) {
          tile.active[i]=0
          free=Math.min(free,slot)
        }
      }
      for (const tile of tiles) {
        const {mesh,active}=tile
        if (inRange(tile)) for (let i=0;i<mesh.count;i++) {
          if (active[i]) continue
          const size=crownSize(tile,i,mesh,i)
          if (!size) continue
          while (free<count && inner[free]) free++
          if (free===count) count++
          setDetail(free,tile,i,mesh,i)
          setCoarse(free,size)
          active[i]=1
          free++
        }
        if (tile.last<0) continue
        changed(mesh.instanceMatrix,tile.first,tile.last)
        changed((mesh.geometry.getAttribute('axisX') as T.InterleavedBufferAttribute).data,tile.first,tile.last)
        tile.first=mesh.count
        tile.last=-1
      }
      // Entrants reuse holes first. Fill any remaining gaps from the live tail.
      for (;free<count;free++) {
        if (inner[free]) continue
        do count--; while (count>free && !inner[count])
        if (count>free) {
          setDetail(free,sources[count],indices[count],leaves,count)
          inner[free]=inner[count]
        }
      }
      leaves.count=wood.count=count
      wood.visible=count>0
      leaves.visible=count>0 && (shape!=='leaves' || !bare)
      if (last>=0) {
        changed(leaves.instanceMatrix,first,last)
        changed(axes,first,last)
        changed(attrs.stems,first,last)
        changed(attrs.plant,first,last)
        changed(attrs.tint,first,last)
      }

      function setDetail(slot:number,tile:typeof tiles[number],i:number,poses:T.InstancedMesh,from:number) {
        sources[slot]=tile
        indices[slot]=i
        leaves.instanceMatrix.copyAt(slot,poses.instanceMatrix,from)
        const {plant,fork,maturity,cycle,tint}=tile.attrs
        attrs.plant.copyAt(slot,plant,i)
        attrs.fork.setXYZW(slot,fork.getX(i),fork.getY(i),fork.getZ(i),fork.getW(i))
        attrs.maturity.setXYZ(slot,maturity.getX(i),maturity.getY(i),maturity.getZ(i))
        attrs.cycle.setXYZW(slot,cycle.getX(i),cycle.getY(i),cycle.getZ(i),cycle.getW(i))
        attrs.tint.copyAt(slot,tint,i)
        first=Math.min(first,slot)
        last=Math.max(last,slot)
      }

      function setCoarse(slot:number,size:number) {
        const tile=sources[slot], i=indices[slot]
        inner[slot]=size
        leaves.getMatrixAt(slot,matrix)
        if (size) matrix.scale(scale.set(size,shape==='spruce' ? 0.94 : size,size))
        tile.mesh.setMatrixAt(i,matrix)
        tile.first=Math.min(tile.first,i)
        tile.last=Math.max(tile.last,i)
      }
    }

    function inRange({x,z,reach}:CrownTile) {
      return radius>0 && (x-eye.x)**2+(z-eye.z)**2<=(radius+MARGIN+(damage ? reach : 0))**2
    }

    function crownSize(tile:CrownTile,i:number,poses:T.InstancedMesh,slot:number) {
      const {fork,maturity,cycle,plant}=tile.attrs
      const start=maturity.getY(i), death=cycle.getY(i)
      let expansion=1
      if (forest && death) {
        const root=maturity.getX(i)-1
        if ((cycle.getX(i)+years)%(death+DEADWOOD)>=death+SNAG) return 0
        expansion=T.MathUtils.lerp(forest.scale[root],forest.next[root],years%1)
      } else if (start>0) {
        const k=cell(state.environment,fork.getX(i),fork.getZ(i))
        const light=0.5+0.5*cycle.getZ(i)
        expansion=T.MathUtils.smoothstep(state.environment.succession[k],start,maturity.getZ(i))*light
        if (death) {
          const total=Math.max(0,abandoned-start*CLOSURE), period=death+DEADWOOD, year=total%period
          if (total>=period) expansion*=T.MathUtils.smoothstep(year*light,0,REPLACEMENT)
          expansion*=1-T.MathUtils.smoothstep(year,death+SNAG,period)
        }
      }
      if (expansion<0.08) return 0
      bounds.center.fromBufferAttribute(plant,i).lerp(scale.fromBufferAttribute(fork,i),1-expansion)
      if (damage) bendCentre(bounds.center,fork,i,state)
      const distance=bounds.center.distanceToSquared(eye)
      if (distance>radius*radius) return 0
      poses.getMatrixAt(slot,matrix)
      const metres=Math.sqrt(distance)
      bounds.radius=matrix.getMaxScaleOnAxis()*1.5*expansion+0.5+metres*TURN
      if (!frustum.intersectsSphere(bounds)) return 0
      const blend=T.MathUtils.smoothstep(metres/radius,0.65,1)
      return T.MathUtils.lerp(tile.shape==='spruce' ? 0.26 : 0.52,0.95,blend)
    }
  }
}
