import * as T from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import type { District } from './generate'
import { deckHeight } from './seasons'
import { Doors, obstacles } from './doors'
import { LocalColliders } from './localColliders'
import { Underground } from './underground'
import { releaseResources } from './resources'

const EYE = 1.68 // eye height in metres
const RADIUS = 0.32 // pedestrian clearance, including shoulders
const WALK = 2.2 // m/s, brisk exploration pace
const FOV = 46 // narrower than walking, to emphasize the model-like aerial perspective
const MIN_RANGE = 12, MAX_RANGE = 520 // metres to orbit target
export type Mode = 'orbit' | 'plan' | 'walk'
export interface Pose {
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
  private readonly obstacles:LocalColliders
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

  readonly doors:Doors
  private readonly liveLevel:Underground
  private benchmarkLevel?:Underground
  get underground() { return this.benchmarkLevel ?? this.liveLevel }
  private previewLook?:{yaw:number; tilt:number}
  sprinting=false

  constructor(canvas: HTMLCanvasElement, district: District, scene:T.Scene) {
    this.district = district
    // Horizontal collision space: the rendered height field supplies the exact
    // foot elevation. A single obstacle spans all elevations, also on hillsides.
    const {walls,trunks} = district
    obstacles(this.physics,walls)
    this.doors=new Doors(scene,this.physics,district.entrances)
    this.liveLevel=new Underground(district,scene,this.target,RADIUS,()=>this.usePortal())
    this.obstacles=new LocalColliders(this.physics,trunks)
    this.physics.step()
    this.visit(0)
    const view=canvas.ownerDocument?.defaultView
    view?.addEventListener('keydown', e => {
      if (e.target instanceof HTMLSelectElement || document.querySelector('dialog[open]')) return
      if (!e.metaKey && !e.ctrlKey && !e.altKey) this.keys.add(e.code)
    })
    view?.addEventListener('keyup', e => this.keys.delete(e.code))
    view?.addEventListener('blur', () => this.keys.clear())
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

  height(x:number,z:number) {
    return this.elevation(x,z,false)
  }

  // Interpolate the same triangle as PlaneGeometry. At a mixed shoreline,
  // interpolate the two planes before choosing the upper one: interpolating
  // max(ground, water) would let the walker float beyond the visible ice.
  private elevation(x:number,z:number,walking:boolean) {
    const base=this.outdoorHeight(x,z,walking)
    return this.mode==='walk' ? this.doors.footing(x,z,base) : base
  }

  private outdoorHeight(x:number,z:number,walking:boolean) {
    const {ground,surface,clearance,decks} = this.district
    const {cols,rows,spacing} = ground
    const u = T.MathUtils.clamp(x/spacing + (cols-1)/2,0,cols-1)
    const v = T.MathUtils.clamp(z/spacing + (rows-1)/2,0,rows-1)
    const i = Math.min(Math.floor(u),cols-2), j = Math.min(Math.floor(v),rows-2)
    const a = u-i, b = v-j, p = j*cols+i
    const first = a+b<=1 ? p : p+cols+1, east = p+1, south = p+cols
    const w = Math.abs(1-a-b), we = a+b<=1 ? a : 1-b, ws = a+b<=1 ? b : 1-a
    const dry = clearance[first]*w + clearance[east]*we + clearance[south]*ws
    const y = (surface[first]+Math.min(0,clearance[first]))*w
      + (surface[east]+Math.min(0,clearance[east]))*we
      + (surface[south]+Math.min(0,clearance[south]))*ws
    const water = y-dry
    let floor = dry>=0 ? y : walking ? -Infinity : water
    for (const deck of decks) {
      const top = deckHeight(deck,x,z)
      if (top!==undefined && top>=water) floor = Math.max(floor,top)
    }
    return floor
  }

  private land(x:number,z:number) {
    const {cols,rows,spacing} = this.district.ground
    const col = Math.round(x/spacing+(cols-1)/2), row = Math.round(z/spacing+(rows-1)/2)
    const point = {x,y:0,z}
    const rotation = this.walker.rotation()
    // Try the exact saved position first, including narrow logs. If a thaw
    // removed it, search just each ring's perimeter for a collision-free cell.
    for (let r=-1; r<Math.max(cols,rows); r++) {
      const radius = Math.max(0,r)
      for (let dz=-radius; dz<=radius; dz++) {
        const stride = Math.abs(dz)===radius ? 1 : radius*2
        for (let dx=-radius; dx<=radius; dx+=stride) {
          const i = col+dx, j = row+dz
          if (i<1 || j<1 || i>=cols-1 || j>=rows-1) continue
          const landing = this.district.landing[j*cols+i]
          if (!landing || (r>=0 && landing===2)) continue
          if (r>=0) {
            point.x = (i-(cols-1)/2)*spacing
            point.z = (j-(rows-1)/2)*spacing
          }
          const height = this.elevation(point.x,point.z,true)
          if (height===-Infinity) continue
          this.obstacles.focus(point.x,point.z)
          if (this.physics.intersectionWithShape(point,rotation,this.walker.shape,undefined,undefined,this.walker)) continue
          this.target.set(point.x,height,point.z)
          this.walker.setTranslation(point)
          return
        }
      }
    }
    // A failed preview landing must not close the live player's room.
    if (this.benchmarkLevel) this.mode='orbit'
    else this.switchTo('orbit')
    this.target.set(x,this.height(x,z),z)
  }

  private crossesWater(x:number,z:number) {
    if (this.elevation(x,z,true)===-Infinity) return true
    const {cols,rows,spacing} = this.district.ground
    const {x:fromX,z:fromZ} = this.target
    const dx = x-fromX, dz = z-fromZ
    const u = fromX/spacing+(cols-1)/2, v = fromZ/spacing+(rows-1)/2
    // Signed depth is linear between triangle edges. Check each crossed
    // vertical, horizontal and diagonal edge, even for long sprint steps.
    for (let axis=0; axis<3; axis++) {
      const start = axis===0 ? u : axis===1 ? v : u+v
      const delta = (axis===0 ? dx : axis===1 ? dz : dx+dz)/spacing
      const end = start+delta
      for (let edge=Math.floor(Math.min(start,end))+1; edge<Math.max(start,end); edge++) {
        const t = (edge-start)/delta
        if (this.elevation(fromX+t*dx,fromZ+t*dz,true)===-Infinity) return true
      }
    }
    return false
  }

  private usePortal() {
    const level=this.underground
    if (this.mode!=='walk' || !level.action) return
    if (!level.active) {
      this.yaw=level.enter(this.pose())
      this.tilt=0.07
      return
    }
    this.surface(true)
    this.doors.update(0,this.target,this.yaw)
    level.locate(this.doors.indoors)
  }

  private surface(through:boolean) {
    const level=this.underground, pose=level.surface!
    const exit=through && level.otherEnd
    level.reset()
    this.yaw=pose.yaw
    this.tilt=pose.tilt
    this.moved=pose.moved
    if (exit) {
      // The mouth can be in open water. Walk back along the bore to the
      // dry shoulder or bridge above it, never beyond the crossing centre.
      const point={x:0,y:0,z:0}, rotation=this.walker.rotation()
      for (let d=0;d<Math.min(exit.length/2,3.2);d+=0.2) {
        point.x=exit.x-Math.sin(exit.yaw)*d
        point.z=exit.z-Math.cos(exit.yaw)*d
        const y=this.elevation(point.x,point.z,true)
        this.obstacles.focus(point.x,point.z)
        if (y===-Infinity || this.physics.intersectionWithShape(point,rotation,this.walker.shape,undefined,undefined,this.walker)) continue
        this.walker.setTranslation(point)
        this.target.set(point.x,y,point.z)
        this.yaw=exit.yaw+Math.PI
        this.moved=true
        return
      }
    }
    // Keep an open ground-floor room intact: ordinary aerial landings
    // exclude building cells and would forcibly eject the resident.
    const y=this.elevation(pose.x,pose.z,true)
    if (y===-Infinity) this.land(pose.x,pose.z)
    else this.target.set(pose.x,y,pose.z)
  }

  // A saved surface pose cannot describe a turn or a step inside a room.
  // Keep the occupied room intact while the benchmark enters its own passage.
  beginBenchmark() {
    const look=this.liveLevel.active ? {yaw:this.yaw,tilt:this.tilt} : undefined
    const temporary=look ? new T.Scene() : undefined
    this.benchmarkLevel=temporary
      ? new Underground(this.district,temporary,this.target,RADIUS,()=>this.usePortal())
      : this.liveLevel
    return ()=>{
      this.benchmarkLevel!.reset()
      if (temporary) {
        releaseResources(this.benchmarkLevel!.scene)
        releaseResources(temporary)
      }
      this.benchmarkLevel=undefined
      this.previewLook=look
    }
  }

  walkForward(metres:number) {
    this.pan(0,-1,metres)
  }

  private suspendLevel() {
    if (this.benchmarkLevel || !this.underground.active) return
    this.previewLook={yaw:this.yaw,tilt:this.tilt}
    this.underground.suspend()
  }
  pose():Pose {
    // Serialized poses remain portable across maps/styles without this level.
    if (this.underground.surface) return {...this.underground.surface}
    return {mode:this.mode,landmark:this.district.views[this.view].name,
      x:this.target.x,z:this.target.z,yaw:this.yaw,tilt:this.tilt,distance:this.distance,moved:this.moved}
  }

  restore(pose:Pose,fromPreview=false) {
    this.mode = pose.mode
    this.view = Math.max(0,this.district.views.findIndex(v=>v.name===pose.landmark))
    this.moved = pose.moved
    this.distance = pose.distance
    this.yaw = pose.yaw
    this.tilt = pose.tilt
    const {x,z}=pose
    if (fromPreview && (this.previewLook || this.underground.active)) {
      if (this.previewLook) {
        this.yaw=this.previewLook.yaw
        this.tilt=this.previewLook.tilt
        this.previewLook=undefined
      }
      this.walker.setTranslation({x,y:0,z})
      this.underground.resume()
      return
    }
    this.previewLook=undefined
    this.underground.reset()
    // A lab preview may still have its flood mask installed. Return to the
    // known live position; update() validates it against the live mask.
    if (pose.mode==='walk' && !fromPreview) this.land(x,z)
    else {
      this.target.set(x,this.height(x,z),z)
      if (pose.mode==='walk') this.walker.setTranslation({x,y:0,z})
    }
  }

  visit(index:number,preview=false) {
    if (preview) this.suspendLevel()
    else {
      this.previewLook=undefined
      this.underground.reset()
      this.doors.reset()
    }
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
    if (this.underground.active) this.surface(false)
    else if (!this.previewLook) this.underground.reset()
    this.doors.reset()
    if (typeof document!=='undefined' && document.pointerLockElement) document.exitPointerLock()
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
    if (this.underground.active) {
      this.underground.move(x,z)
      return
    }
    if (this.mode === 'walk') {
      this.obstacles.focus(p.x,p.z)
      this.controller.computeColliderMovement(this.walker,{x,y:0,z})
      const move = this.controller.computedMovement()
      x = move.x; z = move.z
    }
    const edge = this.district.size/2 - 2
    const nextX = T.MathUtils.clamp(p.x+x,-edge,edge)
    const nextZ = T.MathUtils.clamp(p.z+z,-edge,edge)
    if (this.mode==='walk' && this.crossesWater(nextX,nextZ)) return
    p.x = nextX
    p.z = nextZ
    if (this.mode === 'walk') this.walker.setTranslation({x:p.x,y:0,z:p.z})
    p.y = this.height(p.x,p.z)
    this.moved = true
  }

  update(dt:number,preview=false) {
    if (preview) this.suspendLevel()
    if (!this.underground.active) {
      const {x,z} = this.target
      const floor = this.elevation(x,z,this.mode==='walk')
      if (floor===-Infinity) this.land(x,z)
      else this.target.y = floor
    }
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
    this.sprinting=!preview && walking && (right!==0 || back!==0) && this.keys.has('ShiftLeft')
    if (!preview) {
      if (right || back) this.pan(right,back,speed*dt*(keys.has('ShiftLeft') ? 3 : 1)/Math.hypot(right,back))
      if (keys.has('KeyQ')) this.yaw += dt
      if (keys.has('KeyE')) this.yaw -= dt
    }
    if (walking && !preview && !this.underground.active) {
      this.doors.update(dt,this.target,this.yaw)
      this.underground.locate(this.doors.indoors)
    }
    const camera = this.mode === 'plan' ? this.parallel : this.perspective
    if (camera === this.parallel) {
      const h = this.distance*Math.tan(FOV*Math.PI/360)
      camera.left = -h*this.aspect; camera.right = h*this.aspect
      camera.top = h; camera.bottom = -h
      camera.updateProjectionMatrix()
    }
    camera.rotation.set(-this.tilt,this.yaw,0,'YXZ')
    camera.position.copy(this.target)
    if (walking) camera.position.y += this.underground.crawling ? 0.84 : EYE
    else {
      camera.position.y += 3 // frame façades rather than their foundations
      camera.translateZ(camera === this.parallel ? 800 : this.distance)
    }
    return camera
  }
}
