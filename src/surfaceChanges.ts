import { cell, type Environment, type WorldState } from './simulation/contracts'
import { Zone } from './land/grid'
import type { Ground } from './batch'

// Colour changes do not imply a new shoreline or navigation surface. A lab
// fork reuses its arrays, so compare values, not the identity of WorldState.
export const enum Change { None=0, Paint=1, Shape=2 }
const layers=['soil','wetness','drought','flood','succession','snow','ice','waterLevel','ponding'] as const
const shapeLayers:Partial<Record<typeof layers[number],true>>={snow:true,ice:true,waterLevel:true,ponding:true}

export class SurfaceChanges {
  private prior?:Float32Array
  private dirty!:Uint8Array
  private stride=0
  private columns=0
  private changedFields=new Set<number>()
  private previousCrops:number[]=[]
  private grass=NaN
  private autumn=NaN
  private mud=NaN
  private frost=NaN
  private grassChanged=false
  private leavesChanged=false
  private repaint=false
  private regions:{first:number;last:number;fields:Set<number>;grass:boolean;trees:boolean}[]=[]

  constructor(private ground:Ground,private fieldIds:Uint16Array,private patchSize:number,private zones:Uint8Array) {}

  private index(grid:Environment) {
    const {cols,rows,spacing}=this.ground
    this.stride=grid.cols
    this.columns=Math.ceil((cols-1)/this.patchSize)
    for (let z=0;z<rows-1;z+=this.patchSize) for (let x=0;x<cols-1;x+=this.patchSize) {
      const right=Math.min(cols-1,x+this.patchSize), bottom=Math.min(rows-1,z+this.patchSize)
      const fields=new Set<number>()
      let grass=false, trees=false
      // Include shared border samples in both patches, including partial edge tiles.
      for (let j=z;j<=bottom;j++) for (let i=x;i<=right;i++) {
        const p=j*cols+i, flags=this.zones[p], field=this.fieldIds[p]
        if (field) fields.add(field-1)
        if (flags&Zone.Forest) trees=true
        else if (!(flags&(Zone.Road|Zone.Building|Zone.Rail|Zone.Shore))) {
          if (!field) grass=true
          // Any unprotected plot can gain a new tree cohort after abandonment.
          if (!(flags&(Zone.Water|Zone.Marsh))) trees=true
        }
      }
      const first=cell(grid,(x-(cols-1)/2)*spacing,(z-(rows-1)/2)*spacing)
      const last=cell(grid,(right-(cols-1)/2)*spacing,(bottom-(rows-1)/2)*spacing)
      this.regions.push({first,last,fields,grass,trees})
    }
    this.dirty=new Uint8Array(grid.soil.length)
    this.prior=new Float32Array(grid.soil.length*(layers.length+1)).fill(NaN)
  }

  update(state:WorldState,grass:number,autumn:number,crops:number[]) {
    const {environment:grid,memory}=state
    if (!this.prior) this.index(grid)
    const frost=Math.min(1,memory.frost*20)
    this.repaint=this.mud!==memory.mud || this.frost!==frost
    this.grassChanged=this.grass!==grass
    this.leavesChanged=this.autumn!==autumn
    this.grass=grass; this.autumn=autumn; this.mud=memory.mud; this.frost=frost
    this.changedFields.clear()
    for (let i=0;i<crops.length;i++) if (crops[i]!==this.previousCrops[i]) {
      this.changedFields.add(i)
      this.previousCrops[i]=crops[i]
    }
    const dirty=this.dirty, prior=this.prior!
    dirty.fill(0)
    let p=0
    for (const layer of layers) {
      const samples=grid[layer]
      const bit=shapeLayers[layer] ? Change.Shape : Change.Paint
      for (let i=0;i<samples.length;i++,p++) if (prior[p]!==samples[i]) {
        dirty[i]|=bit
        prior[p]=samples[i]
      }
    }
    for (let i=0;i<dirty.length;i++,p++) {
      const cold=Math.min(0,grid.temperature[i])
      if (prior[p]!==cold) { dirty[i]|=Change.Paint; prior[p]=cold }
    }
  }

  changed(start:number) {
    const {cols}=this.ground
    const id=Math.floor(start/cols/this.patchSize)*this.columns+Math.floor((start%cols)/this.patchSize)
    const region=this.regions[id]
    const {first,last,fields}=region
    const width=last%this.stride-first%this.stride
    let change=Change.None
    for (let i=first;i<=last;i+=this.stride) for (let k=i;k<=i+width;k++) {
      change|=this.dirty[k]
      if (change&Change.Shape) return Change.Shape
    }
    if (change || this.repaint || this.grassChanged && region.grass || this.leavesChanged && region.trees) return Change.Paint
    for (const field of fields) if (this.changedFields.has(field)) return Change.Paint
    return Change.None
  }
}
