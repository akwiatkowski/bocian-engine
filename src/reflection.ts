import * as T from 'three/webgpu'
import { cameraPosition, cameraViewMatrix, float, positionWorld, reflector, time, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { cell, type WorldState } from './simulation/contracts'

// One mirror for the nearest reach, not one extra scene pass per pond. Coplanar
// tiles share it. A more distant reach at another level uses its own water colour.
export function reflection(scene: T.Scene, water: T.Mesh[]) {
  const mirror = reflector({resolutionScale:0.4, bounces:false})
  mirror.target.rotation.x = -Math.PI/2
  scene.add(mirror.target)
  const direction = uniform(new T.Vector2()), strength = uniform(0)
  const across = vec2(direction.y.negate(),direction.x)
  const along = positionWorld.xz.dot(direction)
  const side = positionWorld.xz.dot(across)
  const phase = time.mul(strength.mul(2.8).add(0.65))
  const gust = along.mul(0.12).sub(time.mul(1.6)).sin().mul(0.25).add(1)
  const wave = along.mul(5.2).sub(phase).add(side.mul(1.7).sin()).sin()
  const cross = along.mul(2.4).add(side.mul(3.1)).sub(phase.mul(0.7)).sin()
  const slope = direction.mul(wave).add(across.mul(cross.mul(0.53))).mul(strength).mul(gust)
  const normal = vec3(slope.x.mul(0.12),1,slope.y.mul(0.12)).transformDirection(cameraViewMatrix)
  const ripple = cameraViewMatrix.mul(vec4(slope.x,0,slope.y,0)).xy
  mirror.uvNode = mirror.uvNode!.add(ripple.mul(0.009))
  const view = cameraPosition.sub(positionWorld).normalize()
  // Schlick's Fresnel approximation, amplified at grazing angles for stylised water.
  const weight = float(1).sub(view.y.abs()).pow(5).mul(0.53).add(0.23)
  const reflected = new T.MeshStandardNodeMaterial({side:T.DoubleSide, vertexColors:true, color:0xb8cbd2, roughness:0.23})
  reflected.normalNode = normal
  reflected.emissiveNode = mirror.rgb.mul(weight).mul(float(1).sub(strength.mul(0.32)))
  const materials = new Set<T.MeshPhongNodeMaterial>()
  const reaches:{mesh:T.Mesh; original:T.Mesh['material']; sphere:T.Sphere}[] = []
  const localEye = new T.Vector3(), silt = new T.Color(0xf1b075)
  let revision = -1, previous = -1
  return (eye:T.Vector3, enabled:boolean, state:WorldState) => {
    // Inland hollows may first acquire a surface years into a replay.
    while (reaches.length<water.length) {
      const mesh = water[reaches.length]
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
      if (mesh.material instanceof T.MeshPhongNodeMaterial && !materials.has(mesh.material)) {
        mesh.material.normalNode = normal
        materials.add(mesh.material)
      }
      reaches.push({mesh, original:mesh.material, sphere:mesh.geometry.boundingSphere!})
    }
    const grid = state.environment
    const k = cell(grid,eye.x,eye.z)
    if (revision!==state.revision || previous!==k) {
      revision = state.revision
      previous = k
      direction.value.set(grid.windX[k],grid.windZ[k])
      const speed = direction.value.length()
      direction.value.normalize()
      strength.value = Math.min(1,speed/14+grid.rain[k]*0.055)
      const turbidity = 0.8*grid.flood[k]+0.2*state.memory.mud
      reflected.color.setHex(0xb8cbd2).lerp(silt,turbidity)
      reflected.roughness = 0.18+0.38*strength.value
      for (const material of materials) material.color.setHex(0xffffff).lerp(silt,turbidity)
    }
    let distance = 155, plane = 0 // metres: don't reflect across a distant valley
    if (enabled) for (const {mesh,sphere} of reaches) {
      if (!mesh.visible || !mesh.geometry.drawRange.count) continue
      const d = sphere.distanceToPoint(localEye.subVectors(eye,mesh.position))
      const level = sphere.center.y+mesh.position.y
      if (d<distance && eye.y>level) {
        distance = d
        plane = level
      }
    }
    mirror.target.position.y = plane
    for (const {mesh,original,sphere} of reaches) {
      const level = sphere.center.y+mesh.position.y
      mesh.material = mesh.visible && distance<155 && eye.y>level && Math.abs(plane-level)<0.65 ? reflected : original
    }
  }
}
