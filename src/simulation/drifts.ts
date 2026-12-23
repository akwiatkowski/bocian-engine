import { Grid, Zone, clamp } from '../land/grid'
import { cell, type Environment, type Geography } from './contracts'

// Model B: entrain powder above a 5 m/s breeze. Transport it up to 40 m,
// dropping it behind a barrier rather than accumulating it on top. These
// art-directed distances describe a local wind fetch, not avalanche physics.
const BREEZE=5, FETCH=40
export function snowDrift(source:Geography, grid:Environment) {
  const {cols,rows,spacing,snow}=grid
  const cells=new Grid(cols,rows,spacing)
  const barrier=new Float32Array(snow.length), transfer=new Float32Array(snow.length)
  for (let row=0,p=0; row<source.rows; row++) for (let col=0; col<source.cols; col++,p++) {
    const zone=source.zones[p]
    if (!(zone & (Zone.Rail|Zone.Forest|Zone.Building))) continue
    const k=cell(grid,(col-(source.cols-1)/2)*source.spacing,(row-(source.rows-1)/2)*source.spacing)
    barrier[k]=Math.max(barrier[k],zone&Zone.Building ? 1 : zone&Zone.Forest ? 0.8 : 0.6)
  }
  for (const {path,kind} of source.barriers ?? []) {
    const opacity=kind==='fence' ? 0.35 : 0.7 // denser hedges and walls
    cells.stroke(path,spacing*Math.SQRT1_2,i=>{barrier[i]=Math.max(barrier[i],opacity)})
  }
  const steps=Math.max(1,Math.round(FETCH/spacing))
  return ()=>{
    transfer.fill(0)
    for (let k=0;k<snow.length;k++) {
      const speed=grid.wind[k]
      if (!snow[k] || speed<=BREEZE || grid.temperature[k]>0 || barrier[k]>=0.8) continue
      const share=0.36*clamp((speed-BREEZE)/12)*(1-barrier[k])
      const dx=grid.windX[k]/speed, dz=grid.windZ[k]/speed
      const x=k%cols,z=Math.floor(k/cols)
      const upwindX=x-Math.round(dx), upwindZ=z-Math.round(dz)
      if (upwindX>=0 && upwindX<cols && upwindZ>=0 && upwindZ<rows && barrier[upwindZ*cols+upwindX]) continue
      let amount=snow[k]*share
      for (let d=1;d<=steps;d++) {
        const u=x+Math.round(dx*d), v=z+Math.round(dz*d)
        if (u<0 || u>=cols || v<0 || v>=rows) break // closed survey boundary
        let target=v*cols+u
        if (barrier[target]>0) {
          const leeX=u+Math.round(dx), leeZ=v+Math.round(dz)
          // Dense forest edges trap snow at the windward margin too.
          amount*=barrier[target]
          if (leeX>=0 && leeX<cols && leeZ>=0 && leeZ<rows && barrier[leeZ*cols+leeX]<0.8) target=leeZ*cols+leeX
          else if (barrier[target]===1) break
        } else if (d<steps) continue
        transfer[k]-=amount
        transfer[target]+=amount
        break
      }
    }
    // Equal-area cells: subtract exactly what was deposited. Do not advect
    // incoming snow again just because it happened to have a larger index.
    for (let i=0;i<snow.length;i++) snow[i]+=transfer[i]
  }
}
