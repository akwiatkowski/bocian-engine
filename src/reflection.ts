import * as T from 'three/webgpu'
import { cameraPosition, float, positionWorld, reflector, time, vec2 } from 'three/tsl'

// One mirror for the nearest reach, not one extra scene pass per pond. Coplanar
// tiles share it. A more distant reach at another level uses its own water colour.
export function reflection(scene: T.Scene, water: T.Mesh[]) {
  const mirror = reflector({resolutionScale:0.4, bounces:false})
  mirror.target.rotation.x = -Math.PI/2
  scene.add(mirror.target)
  const wave = positionWorld.z.mul(5.2).add(time.mul(0.9)).add(positionWorld.x.mul(1.7).sin()).sin()
  const cross = positionWorld.x.mul(3.1).sub(time.mul(0.65)).add(positionWorld.z.mul(2.4)).sin()
  mirror.uvNode = mirror.uvNode!.add(vec2(cross.mul(0.002),wave.mul(0.004)))
  const view = cameraPosition.sub(positionWorld).normalize()
  // Schlick's Fresnel approximation, amplified at grazing angles for stylised water.
  const weight = float(1).sub(view.y.abs()).pow(5).mul(0.53).add(0.23)
  const reflected = new T.MeshStandardNodeMaterial({side:T.DoubleSide, vertexColors:true, color:0xb8cbd2, roughness:0.23})
  reflected.emissiveNode = mirror.rgb.mul(weight)
  const reaches = water.map(mesh => {
    mesh.geometry.computeBoundingSphere()
    return {mesh, original:mesh.material, sphere:mesh.geometry.boundingSphere!}
  })
  return (eye:T.Vector3, enabled:boolean) => {
    let distance = 155, plane = 0 // metres: don't reflect across a distant valley
    if (enabled) for (const {sphere} of reaches) {
      const d = sphere.distanceToPoint(eye)
      if (d<distance && eye.y>sphere.center.y) {
        distance = d
        plane = sphere.center.y
      }
    }
    mirror.target.position.y = plane
    for (const {mesh,original,sphere} of reaches) {
      mesh.material = distance<155 && Math.abs(plane-sphere.center.y)<0.65 ? reflected : original
    }
  }
}
