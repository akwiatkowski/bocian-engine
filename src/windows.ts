import * as T from 'three/webgpu'
import type { Entrance } from './entrance'
import { roomLight } from './interior/lighting'
import type { WorldState } from './simulation/contracts'

const REACH = 8 // m, measured from the nearest point of the glass, not the door
const LAMP = new T.Color(0xffb05a)

// One shaded card per opening at street distance. Its vertical scale collapses
// while the furnished floor replaces it. No changes to the static town tiles.
export class Windows {
  private cards: T.InstancedMesh
  private offsets: Uint32Array
  private cells = new Map<number, number[]>()
  private tint = new T.Color()
  private night = 0
  private minute = -1
  private revision = -1

  private homes: Entrance[]

  constructor(scene:T.Scene, homes:Entrance[]) {
    this.homes = homes
    this.offsets = new Uint32Array(homes.length+1)
    let count = 0
    for (let i=0; i<homes.length; i++) {
      const windows = homes[i].windows
      if (windows) for (const row of windows) count += row.length
      this.offsets[i+1] = count
    }
    // A shadow under the lintel and pale edges suggest drawn-back curtains.
    const plane = new T.PlaneGeometry(1,1,4,2)
    const shades = [0.55,0.31,0.36,0.31,0.55, 1.4,0.76,1,0.76,1.4, 0.86,0.39,0.46,0.39,0.86]
    plane.setAttribute('color',new T.Float32BufferAttribute(shades.flatMap(s=>[s,s,s]),3))
    const cards = this.cards = new T.InstancedMesh(plane,new T.MeshBasicMaterial({vertexColors:true}),count)
    cards.name = 'Distant windows'
    if (!count) return
    scene.add(cards)
    const matrix = new T.Matrix4()
    let n = 0
    for (let i=0; i<homes.length; i++) {
      const {ring,windows} = homes[i]
      if (!windows) continue
      for (let j=0; j<windows.length; j++) {
        const [x,z] = ring[j], [u,v] = ring[(j+1)%ring.length]
        const length = Math.hypot(u-x,v-z)
        const dx = (u-x)/length, dz = (v-z)/length
        for (const pane of windows[j]) {
          const {width,sill,head} = pane
          const cx = x+dx*pane.u, cz = z+dz*pane.u
          matrix.set(dx*width,0,-dz,cx, 0,head-sill,0,(sill+head)/2, dz*width,0,dx,cz, 0,0,0,1)
          cards.setMatrixAt(n,matrix)
          cards.setColorAt(n++,this.tint.setHex(pane.colour))
          // Index long storefronts in every cell they span.
          const mx = Math.abs(dx*width/2), mz = Math.abs(dz*width/2)
          for (let a=Math.floor((cx-mx)/REACH); a<=Math.floor((cx+mx)/REACH); a++) {
            for (let b=Math.floor((cz-mz)/REACH); b<=Math.floor((cz+mz)/REACH); b++) {
              const key = a*65536+b, cell = this.cells.get(key)
              if (!cell) this.cells.set(key,[i])
              else if (cell[cell.length-1]!==i) cell.push(i)
            }
          }
        }
      }
    }
    cards.computeBoundingSphere()
  }

  nearest({x,y,z}:T.Vector3, yaw:number, current:number) {
    const ix = Math.floor(x/REACH), iz = Math.floor(z/REACH)
    const m = this.cards.instanceMatrix.array, s = Math.sin(yaw), c = Math.cos(yaw)
    let nearest = -1, best = REACH
    for (let i=ix-1; i<=ix+1; i++) for (let j=iz-1; j<=iz+1; j++) {
      const cell = this.cells.get(i*65536+j)
      if (!cell) continue
      for (const index of cell) {
        if (Math.abs(y-this.homes[index].floor)>2.5) continue
        for (let n=this.offsets[index]; n<this.offsets[index+1]; n++) {
          const p = n*16, dx = x-m[p+12], dz = z-m[p+14]
          const nx = m[p+8], nz = m[p+10]
          const depth = dx*nx+dz*nz
          if (depth<=0 || depth>REACH) continue
          const half = (m[p]*nz-m[p+2]*nx)/2
          const side = Math.max(0,Math.abs(dx*nz-dz*nx)-half)
          const distance = Math.sqrt(depth*depth+side*side)
          if (distance>REACH) continue
          // Prefer the side of the street in view. A small bias prevents
          // rebuilding both rooms alternately when walking down the middle.
          const score = distance + (dx*s+dz*c<0 ? 3 : 0) - (index===current ? 0.6 : 0)
          if (score<best) { best = score; nearest = index }
        }
      }
    }
    return nearest
  }

  showCards(index:number, visible:boolean) {
    const windows = this.homes[index].windows
    if (!windows) return
    const matrix = this.cards.instanceMatrix, start = this.offsets[index]
    let n = start
    for (const row of windows) for (const pane of row) {
      matrix.array[16*n+5] = visible ? pane.head-pane.sill : 0
      n++
    }
    if (n===start) return
    matrix.addUpdateRange(start*16,(n-start)*16)
    matrix.needsUpdate = true
  }

  illuminate(night:number, state:WorldState) {
    if (!this.cards.count) return
    // Do not upload every card on every interpolated twilight frame.
    night = Math.round(night*64)/64
    const minute = Math.floor(state.hours*60)
    if (night===this.night && (!night || (minute===this.minute && state.revision===this.revision))) return
    this.night = night
    this.minute = minute
    this.revision = state.revision
    let n = 0
    for (const home of this.homes) {
      if (!home.windows) continue
      const light = roomLight(home,night,state)
      for (const row of home.windows) for (const pane of row) {
        this.tint.setHex(pane.colour).multiplyScalar(1-0.91*night)
        if (pane.lit) this.tint.lerp(LAMP,light)
        this.cards.setColorAt(n++,this.tint)
      }
    }
    this.cards.instanceColor!.needsUpdate = true
  }
}
