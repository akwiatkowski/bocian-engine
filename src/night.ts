import * as T from 'three/webgpu'

// A perceptual fill, not a second exposure pass: windows, sky and lamp cores
// keep their brightness while the walker gradually sees into unlit shadows.
export function nightVision(scene:T.Scene) {
  const beam=new T.SpotLight(0xfff0ce,0,31,0.34,0.72)
  const fill=new T.HemisphereLight(0xa6caff,0x7373a4,0)
  const forward=new T.Vector3()
  let adapted=0
  scene.add(beam,beam.target,fill)
  return (camera:T.Camera,walking:boolean,torch:boolean,dark:number,lit:number,dt:number,room:T.Scene=scene)=>{
    if (beam.parent!==room) room.add(beam,beam.target)
    beam.intensity=walking && torch ? 145 : 0
    if (beam.intensity) {
      camera.getWorldDirection(forward)
      beam.position.copy(camera.position)
      beam.position.y-=0.18
      beam.target.position.copy(camera.position).addScaledVector(forward,8)
      beam.target.position.y-=0.64
    }
    if (!walking || !dark || room!==scene) adapted=0
    else {
      const target=dark*(1-Math.max(lit,torch ? 0.85 : 0))
      // Artistic time constants in seconds: recover slowly, constrict quickly.
      adapted=T.MathUtils.damp(adapted,target,target>adapted ? 0.45 : 4,dt)
    }
    fill.intensity=0.46*adapted
  }
}
