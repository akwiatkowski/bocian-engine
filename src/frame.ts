import { Quaternion, Vector3, type Camera } from 'three'

const IDLE_MS=1000/15 // rain, smoke and ripples run at 15 Hz while the view is still
const MAX_NAV_STEP=0.06 // seconds: bound movement after a delayed frame, as in Navigation

// One reusable record per viewer. The simulation owns calendar time; animation
// seconds continue while it is paused, but a lab shot must not age a live train.
export class Frame {
  private readonly position=new Vector3()
  private readonly rotation=new Quaternion()
  private lastRange=0
  private previousDraw=0
  private enteringOrLeaving=false
  hours=-1
  seconds=0
  elapsed=0
  navigationStep=0
  animationStep=0
  preview=false
  moving=false
  skyChanged=false
  changed=false

  constructor(private previous:number,public motionSeconds:number) {}

  begin(now:number,paused:boolean,preview:boolean,routeSeconds?:number) {
    this.elapsed=(now-this.previous)/1000
    this.previous=now
    this.enteringOrLeaving=this.preview!==preview
    this.preview=preview
    if (!preview) this.motionSeconds+=this.elapsed
    this.seconds=routeSeconds ?? this.motionSeconds
    this.navigationStep=paused || preview ? 0 : Math.min(this.elapsed,MAX_NAV_STEP)
    this.animationStep=paused || preview || !this.previousDraw ? 0 : (now-this.previousDraw)/1000
  }

  inspect(camera:Camera,range:number,hours:number) {
    this.moving=!camera.position.equals(this.position) || !camera.quaternion.equals(this.rotation) || range!==this.lastRange
    this.skyChanged=this.hours!==hours
    this.hours=hours
    if (this.moving) {
      this.position.copy(camera.position)
      this.rotation.copy(camera.quaternion)
      this.lastRange=range
    }
  }

  shouldDraw(dirty:boolean,stats:boolean) {
    this.changed=dirty || this.moving || this.enteringOrLeaving
    if (!this.preview && !this.changed && !this.skyChanged && !stats && this.previous-this.previousDraw<IDLE_MS) return false
    this.previousDraw=this.previous
    return true
  }
}
