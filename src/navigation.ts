import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { District } from './generate'

const EYE = 1.68 // eye height in metres
const RADIUS = 0.32 // pedestrian clearance, including shoulders
const WALK = 2.2 // m/s, brisk exploration pace
const FOV = 46 // narrower than walking, to emphasize the model-like aerial perspective
const MIN_RANGE = 12, MAX_RANGE = 520 // metres to orbit target
export type Mode = 'orbit' | 'plan' | 'walk'
interface Pose {
  mode: Mode
  landmark: string
  x: number
  z: number
  yaw: number
  tilt: number
  distance: number
  moved: boolean
}

export class Navigation {
  readonly target = new T.Vector3()
  private perspective = new T.PerspectiveCamera(FOV,1,0.07,1700)
  private parallel = new T.OrthographicCamera(-1,1,1,-1,0.1,2200)
  private keys = new Set<string>()
  private physics = new RAPIER.World({x:0,y:0,z:0})
  private controller = this.physics.createCharacterController(0.025)
  private walker = this.physics.createCollider(RAPIER.ColliderDesc.cylinder(0.8,RADIUS))
  private yaw = 0
  private tilt = 0.56
  private aspect = 1
  private moved = false
  distance = 58
  mode: Mode = 'orbit'
  view = 0
  private district: District

  constructor(canvas: HTMLCanvasElement, district: District) {
    this.district = district
    // Horizontal collision space: the rendered height field supplies the exact
    // foot elevation. A single obstacle spans all elevations, also on hillsides.
    const {walls,trunks} = district
    for (const ring of walls) {
      for (let j=1; j<ring.length; j++) {
        const [x,z]=ring[j-1], [u,v]=ring[j]
        const len = Math.hypot(u-x,v-z)
        if (len < 0.01) continue
        const angle = Math.atan2(z-v,u-x)/2
        this.physics.createCollider(RAPIER.ColliderDesc.cuboid(len/2,2,0.08)
          .setTranslation((x+u)/2,0,(z+v)/2).setRotation({x:0,y:Math.sin(angle),z:0,w:Math.cos(angle)}))
      }
    }
    for (let i=0; i<trunks.length; i+=3) {
      this.physics.createCollider(RAPIER.ColliderDesc.cylinder(2,trunks[i+2]).setTranslation(trunks[i],0,trunks[i+1]))
    }
    this.physics.step()
    this.visit(0)
    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return
      if (!e.metaKey && !e.ctrlKey && !e.altKey) this.keys.add(e.code)
    })
    window.addEventListener('keyup', e => this.keys.delete(e.code))
    window.addEventListener('blur', () => this.keys.clear())
    canvas.addEventListener('pointerdown', e => canvas.setPointerCapture(e.pointerId))
    canvas.addEventListener('pointermove', e => {
      if (!canvas.hasPointerCapture(e.pointerId) && document.pointerLockElement !== canvas) return
      if (this.mode !== 'walk' && (e.buttons === 2 || e.shiftKey)) {
        this.pan(-e.movementX, -e.movementY, this.distance / canvas.clientHeight)
      } else {
        this.yaw -= e.movementX*0.005
        const min = this.mode === 'walk' ? -1.45 : 0.13
        this.tilt = T.MathUtils.clamp(this.tilt + e.movementY*0.005,min,1.51)
      }
    })
    canvas.addEventListener('contextmenu', e => e.preventDefault())
    canvas.addEventListener('dblclick', () => {
      if (this.mode === 'walk' && canvas.requestPointerLock) canvas.requestPointerLock()
    })
    canvas.addEventListener('wheel', e => {
      e.preventDefault()
      this.zoom(Math.exp(e.deltaY*0.0015))
    },{passive:false})
  }

  // Walk the actual plank or log even when narrower than a terrain sample.
  private deckAt(x:number,z:number) {
    for (const {start:[ax,az],end:[bx,bz],halfWidth,y} of this.district.decks) {
      const dx=bx-ax, dz=bz-az
      const t=T.MathUtils.clamp(((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz),0,1)
      if ((x-ax-t*dx)**2 + (z-az-t*dz)**2 <= halfWidth**2) return y
    }
  }

  // PlaneGeometry splits each quad along the south-west to north-east diagonal.
  // Interpolate the same triangle as the rendered ground, not the opposite diagonal.
  height(x:number,z:number) {
    const deck = this.deckAt(x,z)
    if (deck !== undefined) return deck
    const {cols, rows, spacing} = this.district.ground
    const data = this.district.surface
    const u = T.MathUtils.clamp(x/spacing + (cols-1)/2,0,cols-1)
    const v = T.MathUtils.clamp(z/spacing + (rows-1)/2,0,rows-1)
    const i = Math.min(Math.floor(u),cols-2), j = Math.min(Math.floor(v),rows-2)
    const a = u-i, b = v-j, p = j*cols+i
    return a+b <= 1 ? data[p]*(1-a-b) + data[p+1]*a + data[p+cols]*b
      : data[p+cols+1]*(a+b-1) + data[p+1]*(1-b) + data[p+cols]*(1-a)
  }

  private land(x:number,z:number) {
    const {cols, rows, spacing} = this.district.ground
    const col = Math.round(x/spacing+(cols-1)/2), row = Math.round(z/spacing+(rows-1)/2)
    const point = {x,y:0,z}
    for (let r=0; r<Math.max(cols,rows); r++) {
      for (let dz=-r; dz<=r; dz++) for (let dx=-r; dx<=r; dx++) {
        if (Math.max(Math.abs(dx),Math.abs(dz)) !== r) continue
        const i = col+dx, j = row+dz
        if (i<1 || j<1 || i>=cols-1 || j>=rows-1 || this.district.landing[j*cols+i] !== 1) continue
        point.x = x+dx*spacing; point.z = z+dz*spacing
        if (this.physics.intersectionWithShape(point,this.walker.rotation(),this.walker.shape,undefined,undefined,this.walker)) continue
        this.target.set(point.x,this.height(point.x,point.z),point.z)
        this.walker.setTranslation(point)
        return
      }
    }
    throw new Error('No walkable ground found')
  }

  pose():Pose {
    return {mode:this.mode,landmark:this.district.views[this.view].name,
      x:this.target.x,z:this.target.z,yaw:this.yaw,tilt:this.tilt,distance:this.distance,moved:this.moved}
  }

  restore(pose:Pose) {
    this.mode = pose.mode
    this.view = Math.max(0,this.district.views.findIndex(v=>v.name===pose.landmark))
    this.moved = pose.moved
    this.distance = pose.distance
    this.yaw = pose.yaw
    this.tilt = pose.tilt
    const {x,z}=pose
    if (pose.mode==='walk') this.land(x,z)
    else this.target.set(x,this.height(x,z),z)
  }

  visit(index:number) {
    this.view = index
    const {target,feet,yaw,distance} = this.district.views[index]
    this.moved = false
    this.distance = distance
    this.yaw = yaw
    this.tilt = this.mode === 'walk' ? 0.07 : this.mode === 'plan' ? Math.atan(Math.SQRT1_2) : 0.56
    if (this.mode==='orbit' && this.district.views[index].moving) this.tilt = 0.24 // low three-quarter view of the cab
    if (this.mode === 'walk') {
      this.land(...feet)
      if (Math.hypot(target[0]-feet[0],target[1]-feet[1])>1) this.yaw = Math.atan2(feet[0]-target[0],feet[1]-target[1])
    } else this.target.set(target[0],this.height(...target),target[1])
  }

  switchTo(mode:Mode) {
    if (this.mode === mode) return
    if (document.pointerLockElement) document.exitPointerLock()
    this.mode = mode
    if (mode === 'walk') {
      if (this.moved) this.land(this.target.x,this.target.z)
      else this.visit(this.view)
      this.tilt = 0.07
    } else {
      this.tilt = mode === 'plan' ? Math.atan(Math.SQRT1_2) : 0.56
    }
    this.resize(this.aspect)
  }

  zoom(factor:number) {
    if (this.mode !== 'walk') this.distance = T.MathUtils.clamp(this.distance*factor,MIN_RANGE,MAX_RANGE)
  }

  resize(aspect:number) {
    this.aspect = aspect
    this.perspective.aspect = aspect
    this.perspective.fov = this.mode === 'walk' ? 71 : FOV
    this.perspective.updateProjectionMatrix()
  }

  private pan(right:number, back:number, scale:number) {
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw)
    let x = (right*cos + back*sin)*scale, z = (back*cos - right*sin)*scale
    const p = this.target
    if (this.mode === 'walk') {
      this.controller.computeColliderMovement(this.walker,{x,y:0,z})
      const move = this.controller.computedMovement()
      x = move.x; z = move.z
      // The collision mesh follows walls exactly. Only open water uses the
      // coarser navigation grid, with traversable cells across road bridges.
      const {cols, rows, spacing} = this.district.ground
      const i = Math.round((p.x+x)/spacing+(cols-1)/2)
      const j = Math.round((p.z+z)/spacing+(rows-1)/2)
      if (this.district.landing[j*cols+i] === 2 && this.deckAt(p.x+x,p.z+z) === undefined) return
    }
    const edge = this.district.size/2 - 2
    p.x = T.MathUtils.clamp(p.x+x,-edge,edge)
    p.z = T.MathUtils.clamp(p.z+z,-edge,edge)
    if (this.mode === 'walk') this.walker.setTranslation({x:p.x,y:0,z:p.z})
    p.y = this.height(p.x,p.z)
    this.moved = true
  }

  update(dt:number) {
    const keys = this.keys
    const right = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'))
    const back = Number(keys.has('KeyS') || keys.has('ArrowDown')) - Number(keys.has('KeyW') || keys.has('ArrowUp'))
    const walking = this.mode === 'walk'
    const view = this.district.views[this.view]
    if (view.moving && !walking && !this.moved) {
      const [x,z] = view.target
      this.target.set(x,this.height(x,z)+2,z) // frame the train at window height (m)
    }
    const speed = walking ? WALK : this.distance*0.55
    if (right || back) this.pan(right,back,speed*dt*(keys.has('ShiftLeft') ? 3 : 1)/Math.hypot(right,back))
    if (keys.has('KeyQ')) this.yaw += dt
    if (keys.has('KeyE')) this.yaw -= dt
    const camera = this.mode === 'plan' ? this.parallel : this.perspective
    if (camera === this.parallel) {
      const h = this.distance*Math.tan(FOV*Math.PI/360)
      camera.left = -h*this.aspect; camera.right = h*this.aspect
      camera.top = h; camera.bottom = -h
      camera.updateProjectionMatrix()
    }
    camera.rotation.set(-this.tilt,this.yaw,0,'YXZ')
    camera.position.copy(this.target)
    if (walking) camera.position.y += EYE
    else {
      camera.position.y += 3 // frame façades rather than their foundations
      camera.translateZ(camera === this.parallel ? 800 : this.distance)
    }
    return camera
  }
}
