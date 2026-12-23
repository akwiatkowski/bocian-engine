import { cell, type Environment, type WorldState } from './simulation/contracts'
import type { Ground } from './batch'

// A lab fork reuses its arrays; retaining a WorldState reference would miss
// changes. Compare the actual inputs, not a hash or a camera-dependent LOD.
const layers=['soil','wetness','drought','flood','snow','ice','waterLevel','ponding','succession'] as const

export class SurfaceChanges {
  private prior?:Float32Array
  private dirty?:Uint8Array
  private shape?:Environment
  private global:number[]=[]
  private patchColumns=0
  private changedFields=new Set<number>()
  private previousCrops:number[]=[]
  private all=true
  private regions: {first:number;last:number;fields:Set<number>}[]=[]

  constructor(private ground:Ground,private fieldIds:Uint16Array,private patchSize:number) {}

  private index(grid:Environment) {
    const {cols,rows,spacing}=this.ground
    this.patchColumns=Math.ceil((cols-1)/this.patchSize)
    for (let z=0;z<rows-1;z+=this.patchSize) for (let x=0;x<cols-1;x+=this.patchSize) {
      const right=Math.min(cols-1,x+this.patchSize), bottom=Math.min(rows-1,z+this.patchSize)
      const fields=new Set<number>()
      for (let j=z;j<=bottom;j++) for (let i=x;i<=right;i++) {
        const field=this.fieldIds[j*cols+i]
        if (field) fields.add(field-1)
      }
      const first=cell(grid,(x-(cols-1)/2)*spacing,(z-(rows-1)/2)*spacing)
      const last=cell(grid,(right-(cols-1)/2)*spacing,(bottom-(rows-1)/2)*spacing)
      this.regions.push({first,last,fields})
    }
    this.dirty=new Uint8Array(grid.soil.length)
    this.prior=new Float32Array(grid.soil.length*(layers.length+1))
  }

  update(state:WorldState,grass:number,autumn:number,crops:number[]) {
    const {environment:grid,memory}=state
    if (!this.prior) this.index(grid)
    this.shape=grid
    const values=[grass,autumn,memory.mud,Math.min(1,memory.frost*20)]
    this.all=values.some((v,i)=>v!==this.global[i])
    this.global=values
    this.changedFields.clear()
    for (let i=0;i<crops.length;i++) if (crops[i]!==this.previousCrops[i]) {
      this.changedFields.add(i)
      this.previousCrops[i]=crops[i]
    }
    const dirty=this.dirty!, prior=this.prior!
    dirty.fill(0)
    let p=0
    for (const layer of layers) {
      const samples=grid[layer]
      for (let i=0;i<samples.length;i++,p++) if (prior[p]!==samples[i]) {
        dirty[i]=1
        prior[p]=samples[i]
      }
    }
    // Above freezing, temperature alone changes neither frost nor colour.
    for (let i=0;i<dirty.length;i++,p++) {
      const cold=Math.min(0,grid.temperature[i])
      if (prior[p]!==cold) { dirty[i]=1; prior[p]=cold }
    }
  }

  changed(start:number) {
    if (this.all) return true
    const {cols}=this.ground
    const id=Math.floor(start/cols/this.patchSize)*this.patchColumns+Math.floor((start%cols)/this.patchSize)
    const {first,last,fields}=this.regions[id]
    for (const field of fields) if (this.changedFields.has(field)) return true
    const stride=this.shape!.cols, width=last%stride-first%stride
    for (let i=first;i<=last;i+=stride) for (let k=i;k<=i+width;k++) if (this.dirty![k]) return true
    return false
  }
}
