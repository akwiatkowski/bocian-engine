import type { District } from './generate'
import { discoveryColor, provenanceColor, provenanceLegend } from './provenance'

export function drawProvenance(context:CanvasRenderingContext2D,image:ImageData,legend:Element,
  district:District,west:number,north:number,span:number) {
  const {provenance,ground,trees,sites} = district
  const {cols,rows,spacing} = ground
  const {width,data} = image
  const metres = span/width
  function pixel(p:number,color:number) {
    data[p] = color>>16
    data[p+1] = color>>8 & 255
    data[p+2] = color & 255
    data[p+3] = 255
  }
  // Use the same nearest terrain sample as the inspector's point readout.
  for (let v=0,p=0;v<width;v++) {
    const z = north+(v+0.5)*metres
    const row = Math.max(0,Math.min(rows-1,Math.round(z/spacing+(rows-1)/2)))
    for (let u=0;u<width;u++,p+=4) {
      const x = west+(u+0.5)*metres
      const col = Math.max(0,Math.min(cols-1,Math.round(x/spacing+(cols-1)/2)))
      pixel(p,provenanceColor(provenance.cells[row*cols+col]))
    }
  }
  // Plot trunks, not crowns: a broad generated canopy would hide the mapped
  // forest and parcel underneath. Limit the symbol to one metre at high zoom.
  const radius = Math.min(2,Math.floor(1/metres))
  for (let i=0;i<trees.length;i++) {
    const u = Math.floor((trees[i].x-west)/metres)
    const v = Math.floor((trees[i].z-north)/metres)
    if (u<0 || v<0 || u>=width || v>=width) continue
    const color = provenanceColor(provenance.trees[i])
    for (let y=Math.max(0,v-radius);y<=Math.min(width-1,v+radius);y++) {
      for (let x=Math.max(0,u-radius);x<=Math.min(width-1,u+radius);x++) pixel(4*(y*width+x),color)
    }
  }
  context.putImageData(image,0,0)
  for (const {x,z} of sites) {
    const u = Math.floor((x-west)/metres), v = Math.floor((z-north)/metres)
    context.fillStyle = '#172825'
    context.fillRect(u-3,v-3,7,7)
    context.fillStyle = discoveryColor
    context.fillRect(u-2,v-2,5,5)
  }
  for (const {label,color} of provenanceLegend) {
    const entry = document.createElement('span')
    const swatch = document.createElement('i')
    swatch.style.background = `#${color.toString(16)}`
    entry.append(swatch,label)
    legend.append(entry)
  }
}
