import * as T from 'three/webgpu'
import { Grid } from './land/grid'
import type { District } from './generate'

// Join the playable DEM to Miasteczko's coarse SRTM backdrop without a vertical
// cliff. The first ring reuses every border vertex. Outer rings spread apart as
// they approach the resolution of the regional survey. No colliders out here.
export function horizon({ground, backdrop}: District) {
  const {cols, rows, spacing, heights, colors} = ground
  const half = (cols-1)*spacing/2, depth = (rows-1)*spacing/2
  const sample = backdrop && new Grid(backdrop.cols,backdrop.rows,backdrop.resolution).sample(Float32Array.from(backdrop.heights))
  const survey = backdrop?.resolution ?? 80 // metres per sample for render3d's outer grid
  const border: number[] = []
  for (let x=0; x<cols-1; x++) border.push(x)
  for (let z=0; z<rows-1; z++) border.push(z*cols+cols-1)
  for (let x=cols-1; x>0; x--) border.push((rows-1)*cols+x)
  for (let z=rows-1; z>0; z--) border.push(z*cols)
  const offsets = [0, survey/4, survey, 2*survey, 4*survey, 8*survey, 16*survey]
  const count = border.length
  const pos = new Float32Array(offsets.length*count*3)
  const rgb = new Float32Array(pos.length)
  const index = new Uint32Array((offsets.length-1)*count*6)
  const color = new T.Color(), distant = new T.Color(0x687d55)
  for (let r=0; r<offsets.length; r++) {
    const d = offsets[r], weight = Math.min(1,d/survey)
    for (let i=0; i<count; i++) {
      const idx = border[i], v = r*count+i
      const x = ((idx%cols)*spacing-half)*(1+d/half)
      const z = (Math.floor(idx/cols)*spacing-depth)*(1+d/depth)
      pos[3*v] = x
      pos[3*v+1] = T.MathUtils.lerp(heights[idx],sample ? sample(x,z) : 0,weight)
      pos[3*v+2] = z
      color.setHex(colors[idx]).lerp(distant,weight).toArray(rgb,3*v)
      if (!r) continue
      const next = r*count+(i+1)%count
      const p = (v-count)*6
      index[p]=v-count; index[p+1]=next-count; index[p+2]=v
      index[p+3]=v; index[p+4]=next-count; index[p+5]=next
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(pos,3))
  geo.setAttribute('color',new T.BufferAttribute(rgb,3))
  geo.setIndex(new T.BufferAttribute(index,1))
  geo.computeVertexNormals()
  return new T.Mesh(geo,new T.MeshLambertMaterial({vertexColors:true}))
}
