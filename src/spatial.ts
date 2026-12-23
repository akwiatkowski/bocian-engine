interface Site<T> { x:number; z:number; value:T }

// Integer cell coordinates. Separate numeric keys avoid both string allocations
// in the render loop and coordinate aliases on wide survey bounds.
export class CellMap<T> {
  private readonly columns=new Map<number,Map<number,T>>()

  column(i:number) {
    return this.columns.get(i)
  }

  get(i:number,j:number) {
    return this.columns.get(i)?.get(j)
  }

  set(i:number,j:number,value:T) {
    let column=this.columns.get(i)
    if (!column) this.columns.set(i,column=new Map())
    column.set(j,value)
  }
}

// Immutable positions, local metres.
export class SpatialIndex<T> {
  private readonly cells=new CellMap<Site<T>[]>()
  constructor(private readonly size:number) {
    if (!(size>0 && Number.isFinite(size))) throw new RangeError('Cell size must be positive and finite')
  }

  add(x:number,z:number,value:T) {
    const i=Math.floor(x/this.size), j=Math.floor(z/this.size)
    const bucket=this.cells.get(i,j)
    if (bucket) bucket.push({x,z,value})
    else this.cells.set(i,j,[{x,z,value}])
  }

  box(minX:number,minZ:number,maxX:number,maxZ:number,visit:(value:T)=>void) {
    this.query(minX,minZ,maxX,maxZ,0,0,Infinity,visit)
  }

  within(x:number,z:number,radius:number,visit:(value:T,distanceSquared:number)=>void) {
    this.query(x-radius,z-radius,x+radius,z+radius,x,z,radius*radius,visit)
  }

  private query(left:number,top:number,right:number,bottom:number,x:number,z:number,r2:number,
                visit:(value:T,distanceSquared:number)=>void) {
    const i0=Math.floor(left/this.size), i1=Math.floor(right/this.size)
    const j0=Math.floor(top/this.size), j1=Math.floor(bottom/this.size)
    for (let i=i0;i<=i1;i++) {
      const column=this.cells.column(i)
      if (!column) continue
      for (let j=j0;j<=j1;j++) {
        const bucket=column.get(j)
        if (!bucket) continue
        for (const site of bucket) {
          if (site.x<left || site.x>right || site.z<top || site.z>bottom) continue
          const d=(site.x-x)**2+(site.z-z)**2
          if (d<=r2) visit(site.value,d)
        }
      }
    }
  }
}
