import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { Entrance } from './entrance'
import { furnish, type Interior } from './interior'
import type { Sunlight } from './light'
import type { WorldState } from './simulation/contracts'
import { inside, type Ring } from './world'
import { Windows } from './windows'

const REACH = 2.6 // m: a few steps from the front door
const CELL = 12 // m: one house frontage per spatial bucket
const OPEN_TIME = 0.32 // seconds for the leaf to swing a quarter turn
const LEAF_HEIGHT = 2.16 // m above the finished floor
const PARTS = 8 // slab, upper inset, two rails, lower panel, two handles and lock plate

export function obstacles(physics:RAPIER.World, walls:Ring[], temporary?:RAPIER.Collider[]) {
  for (const ring of walls) for (let j=1; j<ring.length; j++) {
    const [x,z]=ring[j-1], [u,v]=ring[j]
    const len=Math.hypot(u-x,v-z)
    if (len<0.01) continue
    const angle=Math.atan2(z-v,u-x)/2
    const collider=physics.createCollider(RAPIER.ColliderDesc.cuboid(len/2,2,0.08)
      .setTranslation((x+u)/2,0,(z+v)/2).setRotation({x:0,y:Math.sin(angle),z:0,w:Math.cos(angle)}))
    temporary?.push(collider)
  }
}

// Closed leaves share one draw call. Preview one ground floor through its
// windows; only add furniture colliders once the door is actually opened.
export class Doors {
  private cells=new Map<number,number[]>()
  private leaves:T.InstancedMesh
  private panels:RAPIER.Collider[]=[]
  private temporary:RAPIER.Collider[]=[]
  private active=-1
  private near=-1
  private steps=-1
  private room?:Interior
  private windows:Windows
  private preview=false
  private open=false
  private swing=0
  private homeAxes=new T.Matrix4()
  private part=new T.Matrix4()
  private tint=new T.Color()
  private homes:Entrance[]
  private scene:T.Scene
  private physics:RAPIER.World
  indoors=false

  constructor(scene:T.Scene,physics:RAPIER.World,homes:Entrance[]) {
    this.scene=scene
    this.physics=physics
    this.homes=homes
    this.windows=new Windows(scene,homes)
    this.leaves=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshLambertMaterial(),homes.length*PARTS)
    this.leaves.name='Entrance doors'
    this.leaves.castShadow=this.leaves.receiveShadow=true
    for (let i=0;i<homes.length;i++) {
      const {origin:[x,z],yaw,width}=homes[i]
      const key=Math.floor(x/CELL)*65536+Math.floor(z/CELL)
      const cell=this.cells.get(key)
      if (cell) cell.push(i)
      else this.cells.set(key,[i])
      this.panels.push(physics.createCollider(RAPIER.ColliderDesc.cuboid(width/2,2,0.045)
        .setTranslation(x,0,z).setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)})))
      this.pose(i,0,true)
    }
    if (homes.length) scene.add(this.leaves)
  }

  private pose(index:number,angle:number,initial=false) {
    const {origin:[x,z],yaw,width:w,floor,wood,trim,kind,derelict}=this.homes[index]
    const orientation=yaw+angle
    // Pivot about the left jamb. The visual panel and Rapier share the same centre.
    const cx=x+(Math.cos(orientation)-Math.cos(yaw))*w/2
    const cz=z-(Math.sin(orientation)-Math.sin(yaw))*w/2
    this.homeAxes.makeRotationY(orientation).setPosition(cx,floor,cz)
    const mesh=this.leaves
    let n=index*PARTS
    const box=(u:number,y:number,d:number,width:number,h:number,depth:number,color:number)=>{
      this.part.makeScale(width,h,depth).setPosition(u,y,d).premultiply(this.homeAxes)
      mesh.setMatrixAt(n,this.part)
      if (initial) mesh.setColorAt(n,this.tint.setHex(color))
      n++
    }
    const dark=derelict ? 0x29221e : 0x362b25
    const brass=derelict ? 0x885735 : 0xe7b657
    box(0,LEAF_HEIGHT/2,0,w,LEAF_HEIGHT,0.092,wood)
    box(0,1.52,0,w*0.73,0.84,0.108,kind==='church'||derelict ? dark : 0x557683)
    box(0,1.52,0,0.055,0.84,0.13,wood)
    box(0,1.52,0,w*0.73,0.06,0.13,wood)
    box(0,0.49,0,w*0.73,0.71,0.107,dark)
    box(w*0.37,0.99,0,0.074,0.24,0.125,trim)
    for (const side of [-1,1]) box(w*0.31,1.04,side*0.091,0.19,0.05,0.065,brass)
    if (initial) return
    mesh.instanceMatrix.addUpdateRange(index*PARTS*16,PARTS*16)
    mesh.instanceMatrix.needsUpdate=true
    const panel=this.panels[index]
    panel.setTranslation({x:cx,y:0,z:cz})
    panel.setRotation({x:0,y:Math.sin(orientation/2),z:0,w:Math.cos(orientation/2)})
  }

  private furnish(index:number) {
    this.active=index
    this.room=furnish(this.homes[index])
    this.scene.add(this.room.group)
    this.windows.showCards(index,false)
    this.preview=true
  }

  private removeFurnitureColliders() {
    for (const shape of this.temporary) this.physics.removeCollider(shape,false)
    this.temporary.length=0
  }

  private release() {
    if (!this.room) return
    this.windows.showCards(this.active,true)
    this.preview=false
    this.scene.remove(this.room.group)
    const materials=new Set<T.Material>()
    this.room.group.traverse(obj=>{
      if (obj instanceof T.SpotLight) obj.dispose()
      if (!(obj instanceof T.Mesh)) return
      obj.geometry.dispose()
      if (obj instanceof T.InstancedMesh) obj.dispose()
      if (Array.isArray(obj.material)) for (const material of obj.material) materials.add(material)
      else materials.add(obj.material)
    })
    for (const material of materials) material.dispose()
    this.removeFurnitureColliders()
    this.room=undefined
    this.active=-1
  }

  reset() {
    if (this.preview) this.release()
    else if (this.active!==-1) {
      this.pose(this.active,0)
      this.swing=0
      this.open=false
      this.indoors=false
      this.release()
      this.physics.step()
    }
    this.near=this.steps=-1
  }

  get action() {
    if (this.near<0 || (this.swing>0 && this.swing<1)) return ''
    return this.active===this.near && this.open ? 'Close door' : 'Open door'
  }

  toggle() {
    if (!this.action) return
    const i=this.near
    if (i!==this.active) {
      this.reset()
      this.near=i
      this.furnish(i)
    }
    if (this.preview) {
      this.preview=false
      obstacles(this.physics,this.room!.walls,this.temporary)
      this.physics.step()
    }
    this.open=!this.open
  }

  private get angle() {
    return T.MathUtils.smoothstep(this.swing,0,1)*Math.PI/2
  }

  illuminate(sky:Sunlight,state:WorldState) {
    this.windows.illuminate(sky.night,state)
    this.room?.illuminate(sky,state,this.angle)
  }

  // Ramp up the entry steps only along the approach. Inside, do not follow the
  // survey slope or reset the camera when snow melts or floodwater moves.
  footing(x:number,z:number,ground:number) {
    if (this.active>=0 && !this.preview) {
      const home=this.homes[this.active]
      if (inside(x,z,home.ring)) return home.floor
    }
    if (this.steps<0 || ground===-Infinity) return ground
    const {origin,yaw,width,floor}=this.homes[this.steps]
    const dx=x-origin[0], dz=z-origin[1]
    const ahead=dx*Math.sin(yaw)+dz*Math.cos(yaw)
    if (ahead<0 || ahead>1.8 || Math.abs(dx*Math.cos(yaw)-dz*Math.sin(yaw))>width/2+0.35) return ground
    return T.MathUtils.lerp(floor,ground,T.MathUtils.smoothstep(ahead,0.28,1.8))
  }

  update(dt:number,eye:T.Vector3,yaw:number) {
    const {x,z}=eye
    if (this.active>=0 && !this.preview) {
      const home=this.homes[this.active]
      this.indoors=inside(x,z,home.ring)
      if (!this.indoors && (x-home.origin[0])**2+(z-home.origin[1])**2>6**2) this.reset()
      else if (this.swing!==Number(this.open)) {
        this.swing=T.MathUtils.clamp(this.swing+(this.open ? dt : -dt)/OPEN_TIME,0,1)
        this.pose(this.active,this.angle)
        if (!this.open && !this.swing && !this.indoors) {
          this.removeFurnitureColliders()
          this.preview=true
        }
        this.physics.step()
      }
    }
    if (!this.room || this.preview) {
      const index=this.windows.nearest(eye,yaw,this.active)
      if (index!==this.active) {
        this.release()
        if (index>=0) this.furnish(index)
      }
    }
    this.near=this.steps=-1
    let best=REACH**2, closest=best
    const ix=Math.floor(x/CELL), iz=Math.floor(z/CELL)
    for (let i=ix-1;i<=ix+1;i++) for (let j=iz-1;j<=iz+1;j++) {
      const cell=this.cells.get(i*65536+j)
      if (!cell) continue
      for (const index of cell) {
        if (this.indoors && this.active!==index) continue
        const door=this.homes[index], dx=x-door.origin[0], dz=z-door.origin[1]
        const distance=dx*dx+dz*dz
        if (distance<closest) { this.steps=index; closest=distance }
        if (distance>best) continue
        const side=dx*Math.sin(door.yaw)+dz*Math.cos(door.yaw)
        // Never swing the door through a player straddling its threshold.
        if (this.indoors ? side>-0.48 : side<0.32) continue
        if (dx*Math.sin(yaw)+dz*Math.cos(yaw)<0.42*Math.sqrt(distance)) continue
        this.near=index
        best=distance
      }
    }
  }
}
