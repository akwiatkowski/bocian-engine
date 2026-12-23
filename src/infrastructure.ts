import { Color, type InstancedMesh } from 'three'
import { TILE } from './batch'
import { clamp } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'

// Model B: one local lighting circuit per 48 m block. Try reclosing each
// simulated hour. The moving storm can leave a circuit sooner than that.
export function powerOut(state:WorldState,x:number,z:number) {
  const i = Math.floor(x/TILE), j = Math.floor(z/TILE)
  const grid = state.environment
  const k = cell(grid,(i+0.5)*TILE,(j+0.5)*TILE)
  // Gusts (m/s) or a downpour (mm/h) in the same core as lightning in fronts.ts.
  const wind = clamp((grid.wind[k]-16)/16)
  const storm = grid.cloud[k]>0.77 && grid.temperature[k]>0 ? clamp((grid.rain[k]-2.8)/3) : 0
  if (!wind && !storm) return false
  const seed = Math.imul(i,73856093)^Math.imul(j,19349663)^Math.imul(state.hours+1,83492791)
  const trip = (Math.imul(seed^(seed>>>13),1274126177)>>>0)/2**32
  return trip < Math.max(wind*0.48,storm*0.32)
}

const ICE = new Color(0x9acadd), SNOW = new Color(0xf1f6fc), tint = new Color()

// Model B visual loads, not a structural rating. Grow ice around the cable
// and put the snow cap above it. Preserve length, stagger and the contact
// surface under the snow. Always start from the bare, packed beam on a seek.
export function coatWires(mesh:InstancedMesh, beams:Float32Array, state:WorldState) {
  const grid = state.environment, matrices = mesh.instanceMatrix.array
  let changed = false
  for (let n=0,i=0,p=0; n<mesh.count; n++,i+=13,p+=16) {
    const k = cell(grid,beams[i+9],beams[i+11])
    const cold = clamp((1-grid.temperature[k])/3)
    const glaze = cold*clamp(grid.wetness[k]+grid.snow[k]*5)
    const snow = cold*clamp(grid.snow[k]/0.12) // 12 cm closes the roof cover too
    if (!glaze && !snow && matrices[p]===beams[i] && matrices[p+2]===beams[i+2]) continue
    const depth = Math.hypot(beams[i+3],beams[i+4],beams[i+5])
    const cap = snow*Math.abs(beams[i+4])/depth // vertical droppers shed snow
    const ice = glaze*0.035 // m added to diameter, exaggerated for thin conductors
    const width = 1+(ice+0.055*cap)/Math.hypot(beams[i],beams[i+1],beams[i+2])
    const height = 1+(ice+0.085*cap)/depth
    for (let j=0;j<3;j++) {
      matrices[p+j] = beams[i+j]*width
      matrices[p+4+j] = beams[i+3+j]*height
      matrices[p+12+j] = beams[i+9+j]+beams[i+3+j]/depth*0.0425*cap
    }
    tint.setHex(beams[i+12]).lerp(ICE,glaze).lerp(SNOW,cap)
    mesh.setColorAt(n,tint)
    changed = true
  }
  if (changed) mesh.instanceColor!.needsUpdate = mesh.instanceMatrix.needsUpdate = true
}
