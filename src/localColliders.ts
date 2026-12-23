import RAPIER from '@dimforge/rapier3d-compat'
import { SpatialIndex } from './spatial'

// A pedestrian moves at most 0.396 m per frame (6.6 m/s, 60 ms clamp).
// Keep multiple steps of overlap when rebuilding the neighbourhood, plus
// the radius of the widest obstacle and the walker's shoulder clearance.
const STEP=8, MARGIN=2
export class LocalColliders {
  private readonly sites=new SpatialIndex<number>(STEP*2)
  private readonly active=new Map<number,RAPIER.Collider>()
  private x=Infinity
  private z=Infinity
  private reach=STEP+MARGIN
  constructor(private readonly physics:RAPIER.World,private readonly trunks:Float32Array) {
    for (let i=0;i<trunks.length;i+=3) {
      this.sites.add(trunks[i],trunks[i+1],i)
      this.reach=Math.max(this.reach,STEP+MARGIN+trunks[i+2])
    }
  }

  focus(x:number,z:number) {
    if ((x-this.x)**2+(z-this.z)**2<STEP*STEP) return
    this.x=x
    this.z=z
    const points=this.trunks
    let changed=false
    for (const [i,shape] of this.active) {
      if ((points[i]-x)**2+(points[i+1]-z)**2<=this.reach**2) continue
      this.physics.removeCollider(shape,false)
      this.active.delete(i)
      changed=true
    }
    this.sites.within(x,z,this.reach,i=>{
      if (this.active.has(i)) return
      const descriptor=RAPIER.ColliderDesc.cylinder(2,points[i+2]).setTranslation(points[i],0,points[i+1])
      this.active.set(i,this.physics.createCollider(descriptor))
      changed=true
    })
    if (changed) this.physics.step()
  }
}
