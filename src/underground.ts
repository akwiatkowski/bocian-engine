import * as T from 'three/webgpu'
import type { District } from './generate'
import type { Pose } from './navigation'
import { Portals, type Portal } from './underground/portals'
import { buildRoom, type Room } from './underground/room'

interface Visit {
  portal:Portal
  surface:Pose
  room:Room
  x:number; z:number
}

const actions={cellar:'Descend to cellar',well:'Climb down well',bunker:'Explore bunker tunnel',culvert:'Enter road culvert'}

// Keep the same world coordinates as the map, but render and collide only
// with this level. The surface Rapier walker stays where the player left it.
export class Underground {
  readonly scene=new T.Scene()
  private lamp=new T.PointLight(0xffda9b,7,9)
  private shaft=new T.PointLight(0xd0e9ff,4,6)
  private farShaft=new T.PointLight(0xd0e9ff,4,6)
  private portals:Portals
  private near?:Portal
  private visit?:Visit
  private suspended=false

  constructor(district:District,scene:T.Scene,private target:T.Vector3,private radius:number,readonly use:()=>void) {
    this.portals=new Portals(district,scene)
    this.scene.background=new T.Color(0x191714)
    this.scene.fog=new T.FogExp2(0x262525,0.055)
    this.scene.add(new T.HemisphereLight(0xe4dfcd,0xb38b66,0.49),this.lamp,this.shaft,this.farShaft)
  }

  get active() { return !!this.visit && !this.suspended }
  get surface() { return this.active ? this.visit!.surface : undefined }
  get crawling() { return this.active && this.visit!.portal.passage.kind==='culvert' }
  set daylight(amount:number) {
    this.shaft.intensity=this.farShaft.intensity=amount*(this.crawling ? 2 : 8)
  }

  locate(indoors:boolean) {
    const portal=this.portals.nearest(this.target.x,this.target.z,indoors)
    if (portal!==this.near) this.portals.showHatch(portal)
    this.near=portal
  }

  get action() {
    if (!this.active) return this.near ? actions[this.near.passage.kind] : ''
    const {x,z,portal:{passage:{kind,length}}}=this.visit!
    if (Math.abs(x)>1.05) return ''
    if (z<1.6 || ((kind==='culvert' || kind==='bunker') && length-z<1.6)) return 'Climb to surface'
    return ''
  }

  enter(surface:Pose) {
    const portal=this.near!, {passage,far}=portal
    const room=buildRoom(passage,this.radius)
    const floor=this.target.y-(passage.kind==='culvert' ? 2.09 : passage.kind==='well' ? 6 : 3.3)
    room.mesh.position.set(passage.x,floor,passage.z)
    const c=Math.cos(passage.yaw), s=Math.sin(passage.yaw)
    const y=floor+(passage.kind==='culvert' ? 1.16 : 2.39)
    this.shaft.position.set(passage.x+0.54*s,y,passage.z+0.54*c)
    this.farShaft.visible=passage.kind==='bunker' || passage.kind==='culvert'
    const d=passage.length-0.54
    this.farShaft.position.set(passage.x+d*s,y,passage.z+d*c)
    this.scene.add(room.mesh)
    this.visit={portal,surface,room,x:0,z:far ? passage.length-0.8 : 0.8}
    this.portals.showHatch()
    this.near=undefined
    this.place()
    return passage.yaw+(far ? 0 : Math.PI)
  }

  private place() {
    const {x,z,room,portal:{passage}}=this.visit!
    const c=Math.cos(passage.yaw), s=Math.sin(passage.yaw)
    this.target.set(passage.x+x*c+z*s,room.mesh.position.y,passage.z-x*s+z*c)
    this.lamp.position.copy(this.target)
    this.lamp.position.y+=this.crawling ? 0.81 : 1.78
  }

  move(dx:number,dz:number) {
    const visit=this.visit!, {room,portal:{passage}}=visit
    const c=Math.cos(passage.yaw), s=Math.sin(passage.yaw)
    const limit=passage.halfWidth-this.radius
    let x=T.MathUtils.clamp(visit.x+dx*c-dz*s,-limit,limit)
    // Sweep each axis to the first face, even across a long sprint step.
    for (const block of room.blocks) {
      if (visit.z<=block.start || visit.z>=block.end) continue
      if (visit.x<=block.left) x=Math.min(x,block.left)
      if (visit.x>=block.right) x=Math.max(x,block.right)
    }
    let z=T.MathUtils.clamp(visit.z+dx*s+dz*c,this.radius,passage.length-this.radius)
    for (const block of room.blocks) {
      if (x<=block.left || x>=block.right) continue
      if (visit.z<=block.start) z=Math.min(z,block.start)
      if (visit.z>=block.end) z=Math.max(z,block.end)
    }
    visit.x=x; visit.z=z
    this.place()
  }

  // Only an actual through route can change the surface destination.
  get otherEnd() {
    const {portal:{passage,far},z}=this.visit!
    if ((passage.kind!=='bunker' && passage.kind!=='culvert') || far===(z>passage.length/2)) return
    const yaw=passage.yaw+(far ? Math.PI : 0)
    const d=far ? 0 : passage.length
    return {x:passage.x+d*Math.sin(passage.yaw),z:passage.z+d*Math.cos(passage.yaw),yaw,length:passage.length}
  }

  suspend() {
    this.suspended=!!this.visit
    this.near=undefined
  }

  resume() {
    this.suspended=false
    if (this.visit) this.place()
  }

  reset() {
    this.portals.showHatch()
    this.near=undefined
    this.suspended=false
    if (!this.visit) return
    const {mesh}=this.visit.room
    this.scene.remove(mesh)
    mesh.geometry.dispose()
    mesh.material.dispose()
    this.visit=undefined
  }
}
