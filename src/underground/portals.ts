import type { District } from '../generate'
import type { Entrance } from '../entrance'
import { Grid } from '../land/grid'
import { InteriorMesh } from '../interior/mesh'
import { inside } from '../world'
import type { Mesh, Scene } from 'three/webgpu'

export interface Passage {
  kind:'cellar'|'well'|'bunker'|'culvert'
  x:number; z:number; yaw:number
  length:number; halfWidth:number
  home?:Entrance
}
export interface Portal {
  passage:Passage
  x:number; z:number
  far:boolean
}

// Fit a rectangular foundation inside even a concave footprint. Clip each
// boundary segment to the proposed strip and stop at its first intrusion.
function cellar(home:Entrance):Passage|undefined {
  if (/^(shed|garage|garages|barn|farm_auxiliary|industrial|warehouse|hangar|factory)$/.test(home.kind)) return
  const {origin:[x,z],yaw}=home, c=Math.cos(yaw), s=Math.sin(yaw)
  const ring=home.ring.map(([u,v])=>({x:(u-x)*c-(v-z)*s,depth:-(u-x)*s-(v-z)*c}))
  for (const halfWidth of [3.2,2.4,1.8]) {
    const w=halfWidth+0.28
    let depth=10
    for (let i=0;i<ring.length;i++) {
      let a=ring[i], b=ring[(i+1)%ring.length]
      if (a.x>b.x) [a,b]=[b,a]
      if (b.x< -w || a.x>w) continue
      const dx=b.x-a.x, dd=b.depth-a.depth
      const left=a.depth+(a.x< -w ? dd*(-w-a.x)/dx : 0)
      const right=b.depth-(b.x>w ? dd*(b.x-w)/dx : 0)
      if (Math.max(left,right)>0.01) depth=Math.min(depth,left,right)
    }
    if (depth>=5) return {kind:'cellar',home,x:x-s*0.3,z:z-c*0.3,yaw:yaw+Math.PI,halfWidth,length:depth-0.6}
  }
}

const CELL=8
export class Portals {
  private cells=new Map<number,Portal[]>()
  private hatch?:Mesh

  constructor(district:District,scene:Scene) {
    const {cols,rows,spacing,heights}=district.ground
    const ground=new Grid(cols,rows,spacing).sample(heights)
    const hatches=new InteriorMesh()
    let count=0
    for (const home of district.entrances) {
      const room=cellar(home)
      if (!room) continue
      this.add(room,false)
      // Only one furnished ground floor exists at a time. Share its trapdoor.
      if (this.hatch) continue
      const lid=new InteriorMesh()
      lid.box(0,0.006,0,0.94,0.01,1.08,0x423930)
      for (let i=-2;i<=2;i++) lid.box(i*0.17,0.015,0,0.16,0.01,0.98,0x845d3b)
      for (const z of [-0.38,0.38]) lid.box(0,0.022,z,0.85,0.008,0.055,0x514f41)
      lid.box(0,0.03,0.25,0.21,0.02,0.05,0xe6b857)
      this.hatch=lid.finish()
      this.hatch.visible=false
      scene.add(this.hatch)
    }
    for (const site of district.subsurface) {
      const {kind,x,z,yaw}=site, s=Math.sin(yaw), c=Math.cos(yaw)
      const length=kind==='culvert' ? site.run*2 : kind==='bunker' ? 14 : 4.8
      const halfWidth=kind==='culvert' ? Math.max(0.65,site.width/2) : kind==='bunker' ? 2.7 : 1.65
      const start=kind==='culvert' ? -site.run : 0
      const passage={kind,x:x+s*start,z:z+c*start,yaw,length,halfWidth}
      // A bunker's escape shaft follows its already reserved approach trail.
      const end=start+length
      if (Math.max(Math.abs(passage.x),Math.abs(passage.z),Math.abs(x+s*end),Math.abs(z+c*end))>district.size/2-2) continue
      this.add(passage,false)
      if (kind!=='well') this.add(passage,true)
      if (kind!=='bunker') continue
      for (const d of [0,length]) {
        const u=x+s*d,v=z+c*d,y=ground(u,v)+0.075
        hatches.face(u,v,c,-s)
        hatches.box(0,y-0.1,0,1.16,0.2,1.16,0x514f41)
        for (let i=-3;i<=3;i++) hatches.box(0,y+0.012,i*0.14,0.95,0.024,0.11,0x997047)
        hatches.box(0,y+0.04,0.32,0.27,0.048,0.05,0xe6b857)
        count++
      }
    }
    if (count) scene.add(hatches.finish())
  }

  private add(passage:Passage,far:boolean) {
    const d=far ? passage.length : 0
    const x=passage.x+d*Math.sin(passage.yaw), z=passage.z+d*Math.cos(passage.yaw)
    const key=Math.floor(x/CELL)*65536+Math.floor(z/CELL)
    const portal={passage,x,z,far}, cell=this.cells.get(key)
    if (cell) cell.push(portal)
    else this.cells.set(key,[portal])
  }

  showHatch(portal?:Portal) {
    if (!this.hatch) return
    const home=portal?.passage.home
    this.hatch.visible=!!home
    if (!home) return
    this.hatch.rotation.y=home.yaw
    this.hatch.position.set(home.origin[0]-Math.sin(home.yaw)*1.24,home.floor,home.origin[1]-Math.cos(home.yaw)*1.24)
  }

  nearest(x:number,z:number,indoors:boolean) {
    let best=Infinity, nearest:Portal|undefined
    const ix=Math.floor(x/CELL), iz=Math.floor(z/CELL)
    for (let i=ix-1;i<=ix+1;i++) for (let j=iz-1;j<=iz+1;j++) {
      const cell=this.cells.get(i*65536+j)
      if (!cell) continue
      for (const portal of cell) {
        const {kind,home}=portal.passage
        if (indoors!==!!home) continue
        const distance=(x-portal.x)**2+(z-portal.z)**2
        const reach=kind==='culvert' ? 3.2 : kind==='bunker' ? 1.8 : 2.35
        if (distance>=best || distance>reach*reach || (home && !inside(x,z,home.ring))) continue
        best=distance
        nearest=portal
      }
    }
    return nearest
  }
}
