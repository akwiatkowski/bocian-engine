import * as T from 'three/webgpu'
import type { Ground } from './batch'
import { fieldColor } from './fields'
import { Change, SurfaceChanges } from './surfaceChanges'
import type { District } from './generate'
import { clamp, Zone } from './land/grid'
import { roadSurfaces } from './land/roadSurfaces'
import { deckSamples, FLOOD_BAND, iceFreeboard, POND_DEPTH, snowDepth } from './seasons'
import { cell, type WorldState } from './simulation/contracts'

const GRASS = new T.Color(0x86b54e), STRAW = new T.Color(0xd2ad63), LEAVES = new T.Color(0x9a5833)
const MUD = new T.Color(0x765234), FROST = new T.Color(0xc8d7d4), SNOW = new T.Color(0xeef4fc)
const ICE = new T.Color(0x81b3c9), FRACTURE = new T.Color(0xcce1ec), SHADE = new T.Color(0xb7c9db)
const SCRUB = new T.Color(0x91a556), WOODS = new T.Color(0x546334)
const DEEP = new T.Color(0x316976), SHALLOW = new T.Color(0x70a798)
const LINEAR = Float32Array.from({length:256},(_,i)=>new T.Color(i<<16).r)
const PROTECTED = Zone.Forest|Zone.Building|Zone.Road|Zone.Rail|Zone.Water|Zone.Shore|Zone.Marsh
const PATCH = 64 // cells; at 2 m/sample one patch covers a few streets

export function surfaces(scene:T.Scene, district:District, pavement:T.MeshPhongMaterial, water:T.Mesh[]) {
  const {ground,surface,clearance,landing,level,shore,lake,zones,fields,fieldIds} = district
  const {cols,heights,colors} = ground
  const patches = terrain(scene,ground,water)
  const grade = surface.slice() // retain platform and road grades across rewinds
  const roads = roadSurfaces(scene,pavement,district,grade)
  const decks = deckSamples(ground,district.decks)
  const crops = fields.map(()=>new T.Color())
  const pigments:number[]=[]
  const changes=new SurfaceChanges(ground,fieldIds,PATCH,zones)
  const costs={milliseconds:0,patches:0,total:patches.length}
  let previousDetail:WorldState['detail']
  let previousPuddles=-1,previousWetness=-1
  const tint = new T.Color()
  function update(state:WorldState) {
    const start=performance.now()
    costs.patches=0
    for (let f=0; f<fields.length; f++) {
      pigments[f]=fieldColor(fields[f],state)
      crops[f].setHex(pigments[f])
    }
    paint(state)
    previousDetail=state.detail
    if (costs.patches) for (const [i,y] of decks) if (y>=surface[i]-Math.max(0,clearance[i])) landing[i]=1
    if (costs.patches || previousWetness!==state.memory.wetness || previousPuddles!==state.memory.puddles) roads(state)
    previousWetness=state.memory.wetness
    previousPuddles=state.memory.puddles
    costs.milliseconds=performance.now()-start
    return costs
  }
  // Repaint only tiles touching either detail footprint. Camera motion can
  // never move a shoreline, change ice or rebuild the navigation raster.
  update.refresh = (state:WorldState,x:number,z:number,radius:number)=>paint(state,x,z,radius)
  function paint(state:WorldState,eyeX=0,eyeZ=0,radius=-1) {
    const {environment,memory,plants} = state
    const grass = plants.growth('grass',state,0)
    const foliage = plants.growth('oak',state,0)
    const refresh = radius>=0
    if (!refresh) changes.update(state,grass.density,foliage.autumn,pigments)
    for (const patch of patches) {
      const {position,color,start,width,center,extent} = patch
      const change=refresh ? Change.Paint : changes.changed(start)
      if (!refresh) {
        if (state.detail===previousDetail && change===Change.None) continue
        costs.patches++
      }
      const reshape=change===Change.Shape
      if (refresh && !patch.detailed && (center.x-eyeX)**2+(center.z-eyeZ)**2>(radius+extent)**2) continue
      patch.detailed = false
      let moved = false, liquid = false
      for (let p=0, row=start; p<position.count; row+=cols) {
        for (let i=row; i<row+width; i++,p++) {
          const x = (i%cols-(cols-1)/2)*ground.spacing
          const z = (Math.floor(i/cols)-(ground.rows-1)/2)*ground.spacing
          const k = cell(environment,x,z)
          const flags = zones[i], rgb = colors[i]
          const grain = (rgb&31)/31
          const snow = environment.snow[k], pond = environment.ponding[k]
          let waterY = shore[i]<FLOOD_BAND ? level[i]+environment.waterLevel[k] : level[i]
          if (pond>POND_DEPTH) waterY = Math.max(waterY,environment.bed[k]+pond)
          waterY = Math.fround(waterY)
          let y = heights[i]
          // Ice is the actual top of the height field. The submerged triangles
          // meet it along the same zero-depth contour used by the walker.
          if (y<waterY) {
            if (!reshape) continue
            const rise = iceFreeboard(pond>POND_DEPTH ? 1 : lake[i],waterY-y,environment.ice[k],snow,grain)
            if (rise) {
              y = waterY+rise
              tint.lerpColors(ICE,FRACTURE,grain**3).lerp(SNOW,clamp(snow*3)*0.84)
            } else {
              tint.copy(MUD)
              // A short lip rather than a cliff keeps the last ice margin
              // visible next to a deep open channel during break-up.
              if (environment.ice[k]>0) {
                y = Math.max(y,waterY-0.085)
                tint.copy(ICE)
              }
            }
          } else {
            const pack = snowDepth(zones,i,cols,snow,grain)
            y += pack
            tint.setRGB(LINEAR[rgb>>16],LINEAR[(rgb>>8)&255],LINEAR[rgb&255])
            const forest = flags & Zone.Forest
            if (shore[i]<0) tint.lerp(MUD,0.55)
            else if (fieldIds[i]) tint.lerp(crops[fieldIds[i]-1],0.87)
            else if (forest) tint.lerp(LEAVES,foliage.autumn*0.52)
            else if (!(flags & (Zone.Road|Zone.Building|Zone.Rail|Zone.Shore))) {
              tint.lerp(GRASS,grass.density*0.25).lerp(STRAW,(1-grass.density)*0.47)
            }
            const age = environment.succession[k]
            if (age && !(flags&PROTECTED)) {
              tint.lerp(SCRUB,clamp(age/0.035)).lerp(WOODS,clamp((age-0.16)/0.44))
              tint.lerp(LEAVES,foliage.autumn*clamp(age*2)*0.52)
            }
            const local = state.detail?.sample(x,z)
            if (local) patch.detailed = true
            const damp = clamp(((local?.soil ?? environment.soil[k])-0.18)*3.2)
            const wet = Math.max(local?.wetness ?? environment.wetness[k],clamp(pond/POND_DEPTH))
            const mud = clamp(memory.mud*damp + environment.flood[k])
            tint.lerp(STRAW,environment.drought[k]*(forest ? 0.41 : 0.73))
            tint.lerp(MUD,mud*(flags & (Zone.Road|Zone.Marsh|Zone.Shore) ? 0.75 : 0.28))
            tint.multiplyScalar(1-wet*0.19-damp*0.13)
            const frost = clamp(-environment.temperature[k]/5)*Math.max(environment.retention[k]*0.75,clamp(memory.frost*20))
            tint.lerp(FROST,frost*(0.16+grain*0.25))
            if (pack) tint.lerp(forest ? SHADE : SNOW,clamp(pack*18)*(0.86+grain*0.13))
          }
          color.setXYZ(p,tint.r,tint.g,tint.b)
          if (!reshape) continue
          y = Math.fround(y)
          if (position.getY(p)!==y) {
            position.setY(p,y)
            moved = true
          }
          const floor = shore[i]>=FLOOD_BAND ? Math.max(y,grade[i]) : y
          clearance[i] = floor-waterY
          surface[i] = Math.max(floor,waterY)
          landing[i] = floor<waterY ? 2 : flags & Zone.Building ? 0 : 1
          if (floor<waterY) liquid = true
        }
      }
      if (moved) position.needsUpdate = true
      color.needsUpdate = true
      if (reshape) patch.inundate(liquid,surface,clearance)
    }
  }
  return update
}

// Duplicate only patch borders. Facet normals follow the changing snowpack
// and ice margins on the GPU; no full geometry or normal rebuild per tick.
function terrain(scene:T.Scene, {cols,rows,spacing}:Ground, water:T.Mesh[]) {
  const material = new T.MeshLambertMaterial({vertexColors:true,flatShading:true})
  const lake = new T.MeshPhongNodeMaterial({side:T.DoubleSide, vertexColors:true,shininess:54,specular:0x82b7c8})
  const patch = PATCH
  const patches = []
  for (let z=0; z<rows-1; z+=patch) {
    for (let x=0; x<cols-1; x+=patch) {
      const w = Math.min(cols-1-x,patch), h = Math.min(rows-1-z,patch)
      const geo = new T.PlaneGeometry(w*spacing,h*spacing,w,h).rotateX(-Math.PI/2)
      const position = geo.getAttribute('position')
      const color = new T.BufferAttribute(new Float32Array(position.count*3),3)
      geo.setAttribute('color',color)
      const mesh = new T.Mesh(geo,material)
      mesh.position.set((x+(w-cols+1)/2)*spacing,0,(z+(h-rows+1)/2)*spacing)
      mesh.receiveShadow = true
      scene.add(mesh)
      const start = z*cols+x, width = w+1, extent = Math.hypot(w,h)*spacing/2
      let sheet:T.Mesh | undefined
      // Allocate only where liquid appears. Reuse the terrain diagonal and
      // signed clearances, emitting only triangles with an open-water corner.
      function inundate(liquid:boolean,surface:Float32Array,clearance:Float32Array) {
        if (!liquid) {
          if (sheet) sheet.visible = false
          return
        }
        if (!sheet) {
          const geometry = new T.BufferGeometry()
          geometry.setAttribute('position',position.clone())
          geometry.setAttribute('normal',geo.getAttribute('normal'))
          // Signed metres interpolate to zero precisely where terrain meets water.
          geometry.setAttribute('waterDepth',new T.BufferAttribute(new Float32Array(position.count),1))
          // WebGPU requires a four-byte vertex stride. Keep opaque alpha in
          // the fourth channel even when the reflection material is disabled.
          geometry.setAttribute('color',new T.BufferAttribute(new Uint8Array(position.count*4).fill(255),4,true))
          geometry.setIndex(new T.BufferAttribute(new Uint16Array(geo.index!.count),1))
          geometry.boundingSphere = new T.Sphere()
          sheet = new T.Mesh(geometry,lake)
          sheet.position.copy(mesh.position)
          sheet.receiveShadow = true
          water.push(sheet)
          scene.add(sheet)
        }
        sheet.visible = true
        const geometry = sheet.geometry, index = geometry.index!
        const heights = geometry.getAttribute('position'), colors = geometry.getAttribute('color')
        const depths = geometry.getAttribute('waterDepth')
        let count = 0, low = Infinity, high = -Infinity
        for (let row=start,p=0; p<position.count; row+=cols) {
          for (let i=row; i<row+width; i++,p++) {
            const depth = -clearance[i], y = surface[i]+Math.min(0,depth)
            heights.setY(p,y)
            depths.setX(p,depth)
            const t = clamp(1-depth/2.5)
            colors.setXYZ(p,DEEP.r+(SHALLOW.r-DEEP.r)*t,DEEP.g+(SHALLOW.g-DEEP.g)*t,DEEP.b+(SHALLOW.b-DEEP.b)*t)
            if (depth>0) {
              low = Math.min(low,y)
              high = Math.max(high,y)
            }
            if (i===row || row===start) continue
            const diagonal = clearance[i-1]<0 || clearance[i-cols]<0
            if (diagonal || clearance[i-cols-1]<0) {
              index.array[count++] = p-width-1
              index.array[count++] = p-1
              index.array[count++] = p-width
            }
            if (diagonal || depth>0) {
              index.array[count++] = p-1
              index.array[count++] = p
              index.array[count++] = p-width
            }
          }
        }
        geometry.setDrawRange(0,count)
        const sphere = geometry.boundingSphere!
        sphere.center.y = (low+high)/2
        sphere.radius = Math.hypot(extent,(high-low)/2)
        depths.needsUpdate = heights.needsUpdate = colors.needsUpdate = index.needsUpdate = true
      }
      patches.push({position,color,start,width,center:mesh.position,extent,inundate,detailed:false})
    }
  }
  return patches
}
