import * as T from 'three/webgpu'
import type { Ground } from './batch'
import { fieldColor } from './fields'
import type { District } from './generate'
import { clamp, Zone } from './land/grid'
import { roadSurfaces } from './land/roadSurfaces'
import { deckSamples, FLOOD_BAND, iceFreeboard, snowDepth } from './seasons'
import { cell, type WorldState } from './simulation/contracts'

const GRASS = new T.Color(0x86b54e), STRAW = new T.Color(0xd2ad63), LEAVES = new T.Color(0x9a5833)
const MUD = new T.Color(0x765234), FROST = new T.Color(0xc8d7d4), SNOW = new T.Color(0xeef4fc)
const ICE = new T.Color(0x81b3c9), FRACTURE = new T.Color(0xcce1ec), SHADE = new T.Color(0xb7c9db)
const LINEAR = Float32Array.from({length:256},(_,i)=>new T.Color(i<<16).r)

export function surfaces(scene:T.Scene, district:District, pavement:T.MeshPhongMaterial, water:T.Mesh[]) {
  const {ground,surface,clearance,landing,level,shore,lake,zones,fields,fieldIds} = district
  const {cols,heights,colors} = ground
  const patches = terrain(scene,ground)
  const grade = surface.slice() // retain platform and road grades across rewinds
  const roads = roadSurfaces(scene,pavement,district,grade)
  const decks = deckSamples(ground,district.decks)
  const crops = fields.map(()=>new T.Color())
  const tint = new T.Color()
  return (state:WorldState)=>{
    const {environment,memory,plants} = state
    const grass = plants.growth('grass',state,0)
    const foliage = plants.growth('oak',state,0)
    for (let f=0; f<fields.length; f++) crops[f].setHex(fieldColor(fields[f],state))
    for (const mesh of water) mesh.position.y = memory.waterLevel
    for (const {position,color,start,width} of patches) {
      let moved = false
      for (let p=0, row=start; p<position.count; row+=cols) {
        for (let i=row; i<row+width; i++,p++) {
          const x = (i%cols-(cols-1)/2)*ground.spacing
          const z = (Math.floor(i/cols)-(ground.rows-1)/2)*ground.spacing
          const k = cell(environment,x,z)
          const flags = zones[i], rgb = colors[i]
          const grain = (rgb&31)/31
          const snow = environment.snow[k]
          const waterY = level[i]+memory.waterLevel
          let y = heights[i]
          // Ice is the actual top of the height field. The submerged triangles
          // meet it along the same zero-depth contour used by the walker.
          if (y<waterY) {
            const rise = iceFreeboard(lake[i],waterY-y,environment.ice[k],snow,grain)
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
            const exposed = shore[i]<0
            if (exposed) tint.lerp(MUD,0.55)
            else if (fieldIds[i]) tint.lerp(crops[fieldIds[i]-1],0.87)
            else if (forest) tint.lerp(LEAVES,foliage.autumn*0.52)
            else if (!(flags & (Zone.Road|Zone.Building|Zone.Rail|Zone.Shore))) {
              tint.lerp(GRASS,grass.density*0.25).lerp(STRAW,(1-grass.density)*0.47)
            }
            const damp = clamp((environment.soil[k]-0.18)*3.2)
            const mud = clamp(memory.mud*damp + environment.flood[k])
            tint.lerp(STRAW,environment.drought[k]*(forest ? 0.41 : 0.73))
            tint.lerp(MUD,mud*(flags & (Zone.Road|Zone.Marsh|Zone.Shore) ? 0.75 : 0.28))
            tint.multiplyScalar(1-memory.wetness*0.19-damp*0.13)
            const frost = clamp(-environment.temperature[k]/5)*clamp(memory.frost*20)
            tint.lerp(FROST,frost*(0.16+grain*0.25))
            if (pack) tint.lerp(forest ? SHADE : SNOW,clamp(pack*18)*(0.86+grain*0.13))
          }
          y = Math.fround(y)
          if (position.getY(p)!==y) {
            position.setY(p,y)
            moved = true
          }
          color.setXYZ(p,tint.r,tint.g,tint.b)
          clearance[i] = y-waterY
          surface[i] = shore[i]>=FLOOD_BAND ? Math.max(y,grade[i]) : Math.max(y,waterY)
          landing[i] = y<waterY ? 2 : flags & Zone.Building ? 0 : 1
        }
      }
      if (moved) position.needsUpdate = true
      color.needsUpdate = true
    }
    for (const [i,y] of decks) if (y>=level[i]+memory.waterLevel) landing[i]=1
    roads(state)
  }
}

// Duplicate only patch borders. Facet normals follow the changing snowpack
// and ice margins on the GPU; no full geometry or normal rebuild per tick.
function terrain(scene:T.Scene, {cols,rows,spacing}:Ground) {
  const material = new T.MeshLambertMaterial({vertexColors:true,flatShading:true})
  const patch = 64 // cells; at 2 m/sample one patch covers a few streets
  const patches = []
  for (let z=0; z<rows-1; z+=patch) {
    for (let x=0; x<cols-1; x+=patch) {
      const w = Math.min(cols-1-x,patch), h = Math.min(rows-1-z,patch)
      const geo = new T.PlaneGeometry(w*spacing,h*spacing,w,h).rotateX(-Math.PI/2)
      const position = geo.getAttribute('position')
      const color = new T.BufferAttribute(new Float32Array(position.count*3),3)
      geo.setAttribute('color',color)
      patches.push({position,color,start:z*cols+x,width:w+1})
      const mesh = new T.Mesh(geo,material)
      mesh.position.set((x+(w-cols+1)/2)*spacing,0,(z+(h-rows+1)/2)*spacing)
      mesh.receiveShadow = true
      scene.add(mesh)
    }
  }
  return patches
}
