import * as T from 'three/webgpu'
import { attribute, vec3 } from 'three/tsl'
import { Cover } from './batch'
import type { District } from './generate'
import { clamp, Grid, Zone } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'
import { random } from './world'

// A flat raft must fit on the liquid triangles, not just have a wet centre.
// A positive clearance includes solid ice; landing also excludes pier decks.
function afloat({ground,clearance,landing,surface}:District, left:number, top:number, right:number, bottom:number) {
  if (left<0 || top<0 || right>=ground.cols || bottom>=ground.rows) return false
  const y = surface[top*ground.cols+left]
  for (let row=top; row<=bottom; row++) {
    for (let i=row*ground.cols+left; i<=row*ground.cols+right; i++) {
      if (clearance[i]>=0 || landing[i]!==2 || Math.abs(surface[i]-y)>0.015) return false
    }
  }
  return true
}

// Keep the cover templates, calendar, wind and LOD. One extra pair per root
// scales the plant and corrects its local Y after the usual seasonal lift.
function waterPlants(scene:T.Scene, district:District) {
  const {ground,surface,clearance,zones} = district
  const {cols,rows,spacing} = ground
  const grid = new Grid(cols,rows,spacing)
  const bed = grid.sample(ground.heights), top = grid.sample(surface), gap = grid.sample(clearance)
  const patches:{mesh:T.InstancedMesh; reeds:boolean; line:T.InstancedBufferAttribute}[] = []
  const bound = new Set<T.MeshLambertNodeMaterial>()
  scene.traverse(mesh=>{
    const kind = mesh.userData.cover
    if (kind!==Cover.Reed && kind!==Cover.Lily && kind!==Cover.WaterFlower) return
    if (!(mesh instanceof T.InstancedMesh)) return
    const material = mesh.material as T.MeshLambertNodeMaterial
    if (!bound.has(material)) {
      const line = attribute('waterline','vec2')
      material.positionNode = vec3(material.positionNode!).mul(line.x).add(vec3(0,line.y,0))
      bound.add(material)
    }
    const line = new T.InstancedBufferAttribute(new Float32Array(mesh.count*2),2)
    mesh.geometry.setAttribute('waterline',line)
    patches.push({mesh,reeds:kind===Cover.Reed,line})
  })
  return (state:WorldState)=>{
    for (const {mesh,reeds,line} of patches) {
      const roots = mesh.geometry.getAttribute('plant')
      const matrices = mesh.instanceMatrix.array
      let visible = false
      for (let i=0; i<mesh.count; i++) {
        const x = roots.getX(i), z = roots.getZ(i), y = roots.getY(i)
        const u = (x+grid.halfWidth)/spacing, v = (z+grid.halfDepth)/spacing
        const height = matrices[i*16+5] // metres per template unit, yaw only
        let size = 0, lift = 0
        if (reeds) {
          const floor = bed(x,z)
          const depth = top(x,z)-Math.max(0,gap(x,z))-floor
          const marsh = zones[Math.round(v)*cols+Math.round(u)] & Zone.Marsh
          // Model B reed belt (m): marshes retain roots through drawdown;
          // elsewhere fade across the last 30 cm of damp soil. Short reeds
          // drown first. The template's roots extend 0.72 heights down.
          const damp = marsh ? 1 : clamp((depth+0.3)/0.3)
          size = damp*clamp((height*0.8-depth)/0.32)
          lift = floor+0.48*height*size-y
        } else {
          const r = 0.34/spacing // maximum pad radius, including its flower
          const left = Math.floor(u-r), north = Math.floor(v-r)
          if (afloat(district,left,north,Math.ceil(u+r),Math.ceil(v+r))) {
            const k = cell(state.environment,x,z)
            // Model B: pads survive a cold spell, flowers close at 5 C
            // and fully open at 15 C within the calendar's bloom window.
            size = mesh.userData.cover===Cover.WaterFlower ? clamp((state.environment.temperature[k]-5)/10) : 1
            lift = surface[north*cols+left]+0.03-y-state.environment.waterLevel[k]
          }
        }
        line.setXY(i,size,lift/height)
        if (size>0) visible = true
      }
      mesh.visible = visible
      if (visible) line.needsUpdate = true
    }
  }
}

function rafts(scene:T.Scene, geometry:T.BufferGeometry, name:string, limit:number) {
  const mesh = new T.InstancedMesh(geometry,new T.MeshLambertMaterial({side:T.DoubleSide}),limit)
  mesh.name = name
  mesh.frustumCulled = false // bounded by the camera search below
  mesh.receiveShadow = true
  mesh.count = 0
  scene.add(mesh)
  return mesh
}

export function lakeLife(scene:T.Scene,district:District) {
  const plants = waterPlants(scene,district)
  const {cols,rows,spacing} = district.ground
  // A folded blade with a raised midrib, and broken, bevel-edged ice.
  const blade = new T.BufferGeometry()
  blade.setAttribute('position',new T.Float32BufferAttribute([-1,0,0, -0.22,0,-0.5, 1,0,0, -0.22,0,0.5, -0.1,0.14,0],3))
  blade.setIndex([0,4,1, 1,4,2, 2,4,3, 3,4,0])
  blade.computeVertexNormals()
  const leaves = rafts(scene,blade,'Floating leaves',1400)
  const floes = rafts(scene,new T.CylinderGeometry(0.86,1,1,6),'Ice floes',420)
  const matrix = new T.Matrix4(), scale = new T.Vector3(), tint = new T.Color()
  const previous = new T.Vector3(Infinity,0,0)
  let revision = -1
  return (state:WorldState,eye:T.Vector3)=>{
    if (state.revision!==revision) plants(state)
    else if (eye.distanceToSquared(previous)<4) return // two metres of travel
    revision = state.revision
    previous.copy(eye)
    leaves.count = floes.count = 0
    const fall = Math.max(state.plants.growth('birch',state,0).autumn,state.plants.growth('alder',state,0).autumn,
      state.plants.growth('oak',state,0).autumn)
    // Model B: 8 cm of recently broken-up sheet ice gives peak coverage.
    const thaw = clamp(state.memory.iceDebris/0.08)
    const range = thaw>0.01 ? 80 : fall>0 ? 44 : 0 // metres
    const col = eye.x/spacing+(cols-1)/2, row = eye.z/spacing+(rows-1)/2
    const radius = range/spacing
    for (let j=Math.max(0,Math.floor(row-radius)); j<Math.min(rows-1,row+radius); j++) {
      for (let i=Math.max(0,Math.floor(col-radius)); i<Math.min(cols-1,col+radius); i++) {
        const p = j*cols+i
        if (district.shore[p]>=0 || !afloat(district,i,j,i+1,j+1)) continue
        const x = (i+1-cols/2)*spacing, z = (j+1-rows/2)*spacing, y = district.surface[p]
        const distance = (x-eye.x)**2+(y-eye.y)**2+(z-eye.z)**2
        if (distance>range*range) continue
        const ice = thaw>0.01 && district.lake[p] && state.environment.temperature[cell(state.environment,x,z)]>0
        if (!ice && (!fall || distance>44**2)) continue
        const mesh = ice ? floes : leaves
        const chance = ice ? thaw*0.072 : fall*0.68*clamp(1+district.shore[p]/16)
        // Stable cell seed: no dependence on viewing direction or replay order.
        const rand = random(Math.imul(p,19349663))
        if (rand()>=chance) continue
        const count = ice ? 1 : 2+Math.floor(rand()*4)
        for (let n=0; n<count && mesh.count<mesh.instanceMatrix.count; n++) {
          const angle = rand()*Math.PI*2
          const size = Math.min(spacing*0.42,ice ? 0.24+rand()*0.61 : 0.065+rand()*0.085)
          const reach = spacing*0.48-size
          const phase = angle+state.hours*(ice ? 0.09 : 0.32)
          const dx = (rand()*1.5-0.75+0.25*Math.sin(phase))*reach
          const dz = (rand()*1.5-0.75+0.25*Math.cos(phase))*reach
          scale.set(size,ice ? 0.09 : size,ice ? size*(0.46+rand()*0.54) : size)
          matrix.makeRotationY(angle+0.24*Math.sin(phase)).scale(scale).setPosition(x+dx,y+0.02,z+dz)
          mesh.setMatrixAt(mesh.count,matrix)
          tint.setHex(ice ? 0xc3e6ee : rand()<0.5 ? 0xedb541 : 0xc95b23).multiplyScalar(0.65+rand()*0.35)
          mesh.setColorAt(mesh.count++,tint)
        }
      }
    }
    for (const mesh of [leaves,floes]) {
      mesh.visible = mesh.count>0
      if (!mesh.visible) continue
      mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true
    }
  }
}
