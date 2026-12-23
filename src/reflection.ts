import * as T from 'three/webgpu'
import { attribute, cameraPosition, cameraViewMatrix, float, mix, positionWorld, reflector, texture, uniform, vec2, vec3, vec4, vertexColor } from 'three/tsl'
import { clamp } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'

// The mirror is selected only when the camera or landscape changes. Waves
// still advance every draw, on the same postcard clock as wakes and foam.
const clocks = new WeakMap<T.Scene,{value:number}>()
export function setWaterTime(scene:T.Scene,seconds:number) {
  const clock = clocks.get(scene)
  if (clock) clock.value = seconds
}

// One mirror for the nearest reach, not one extra scene pass per pond. Coplanar
// tiles share it. A more distant reach at another level uses its own water colour.
export function reflection(scene: T.Scene, water: T.Mesh[], moonlight=new T.Vector4(0,0,0,0)) {
  const mirror = reflector({resolutionScale:0.4, bounces:false})
  mirror.target.rotation.x = -Math.PI/2
  scene.add(mirror.target)
  const direction = uniform(new T.Vector2()), strength = uniform(0)
  const time = uniform(0)
  clocks.set(scene,time)
  const depth = attribute('waterDepth','float').max(0)
  const across = vec2(direction.y.negate(),direction.x)
  const along = positionWorld.xz.dot(direction)
  const side = positionWorld.xz.dot(across)
  const phase = time.mul(strength.mul(2.8).add(0.65))
  const gust = along.mul(0.12).sub(time.mul(1.6)).sin().mul(0.25).add(1)
  const wave = along.mul(5.2).sub(phase).add(side.mul(1.7).sin()).sin()
  const cross = along.mul(2.4).add(side.mul(3.1)).sub(phase.mul(0.7)).sin()
  const chop = side.mul(8.7).add(along.mul(11)).sub(phase.mul(1.9)).sin()
  const amplitude = strength.mul(gust).mul(depth.smoothstep(0,0.28))
  const slope = direction.mul(wave).add(across.mul(cross.mul(0.53).add(chop.mul(0.21)))).mul(amplitude)
  const surfaceNormal = vec3(slope.x.mul(0.12),1,slope.y.mul(0.12)).normalize()
  const normal = surfaceNormal.transformDirection(cameraViewMatrix)
  const ripple = cameraViewMatrix.mul(vec4(slope.x,0,slope.y,0)).xy
  mirror.uvNode = mirror.uvNode!.add(ripple.mul(0.009))
  const view = cameraPosition.sub(positionWorld).normalize()
  // Schlick's Fresnel approximation, amplified at grazing angles for stylised water.
  const grazing = view.dot(surfaceNormal).abs().saturate().oneMinus().pow(5)
  const weight = grazing.mul(0.53).add(0.23)
  // Ground and water share a depth palette. Mix in suspended matter at
  // the water fragment, not at the viewer's location on the bank.
  const pigments = new T.DataTexture()
  pigments.format = T.RGFormat
  pigments.magFilter = pigments.minFilter = T.LinearFilter
  const scale = uniform(new T.Vector2())
  const site = texture(pigments,positionWorld.xz.mul(scale).add(0.5))
  const x = positionWorld.x, z = positionWorld.z
  const streak = x.mul(0.53).add(z.mul(0.24).sin().mul(3)).sin().add(z.mul(1.63).add(x).sin().mul(0.44))
  const algae = site.r.mul(streak.smoothstep(-0.2,1.3).mul(0.76).add(0.24))
  const green = mix(vertexColor().rgb,vec3(0.25,0.42,0.047),algae)
  const suspended = mix(green,vec3(0.38,0.22,0.084),site.g)

  // Trace the air-to-water ray to the local bed plane. World-space sand
  // and gravel avoid a second scene render and screen-edge sampling holes.
  const ray = view.negate().refract(surfaceNormal,1/1.333)
  const path = depth.div(ray.y.negate().max(0.3))
  const bed = positionWorld.xz.add(ray.xz.mul(path))
  const sand = bed.x.mul(2.3).add(bed.y.mul(3.1).sin()).sin().mul(0.5).add(0.5)
  const gravel = bed.mul(vec2(5,7)).add(sand).fract().sub(0.5).length().smoothstep(0.21,0.34).oneMinus()
  const detail = bed.fwidth().length().smoothstep(0.025,0.12).oneMinus()
  const bottom = mix(vec3(0.16,0.106,0.059),vec3(0.48,0.39,0.22),sand).add(gravel.mul(detail).mul(0.14))
  // Beer-Lambert attenuation: silt and algae shorten visibility in metres.
  const transmission = path.mul(site.g.mul(3).add(algae.mul(2)).add(1.22)).negate().exp()
  const waterColor = mix(suspended,bottom,transmission.mul(grazing.oneMinus()).mul(0.87))
  const reflected = new T.MeshStandardNodeMaterial({side:T.DoubleSide, roughness:0.23})
  reflected.colorNode = waterColor.mul(vec3(0.48,0.6,0.64))
  reflected.normalNode = normal
  const gloss = algae.mul(0.68).add(site.g.mul(0.26)).oneMinus()
  const moon=uniform(moonlight)
  const glint=view.negate().reflect(surfaceNormal).dot(moon.xyz).smoothstep(0.994,0.99995)
  const silver=vec3(0.56,0.76,1).mul(glint).mul(moon.w).mul(gloss)
  reflected.emissiveNode = mirror.rgb.mul(weight).mul(float(1).sub(strength.mul(0.32))).mul(gloss).add(silver)
  const plain=waterColor.add(silver)
  const reaches:{mesh:T.Mesh; original:T.Mesh['material']; sphere:T.Sphere}[] = []
  const localEye = new T.Vector3()
  let revision = -1, previous = -1
  return (eye:T.Vector3, enabled:boolean, state:WorldState) => {
    // Inland hollows may first acquire a surface years into a replay.
    while (reaches.length<water.length) {
      const mesh = water[reaches.length]
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere()
      if (mesh.material instanceof T.MeshPhongNodeMaterial && mesh.material.colorNode!==plain) {
        mesh.material.normalNode = normal
        mesh.material.vertexColors = false
        mesh.material.colorNode = plain
      }
      reaches.push({mesh, original:mesh.material, sphere:mesh.geometry.boundingSphere!})
    }
    const grid = state.environment
    const k = cell(grid,eye.x,eye.z)
    if (revision!==state.revision && reaches.length) {
      if (!pigments.image.data) {
        pigments.image = {data:new Uint8Array(grid.cols*grid.rows*2),width:grid.cols,height:grid.rows}
        scale.value.set(1/(grid.cols*grid.spacing),1/(grid.rows*grid.spacing))
      }
      const bytes = pigments.image.data
      // Model B visual response, not a water-quality measurement. The
      // growing season needs 250..950 degree days (base 5 C). Nutrients
      // arrive with runoff; a large flood instead flushes the scum away.
      const season = clamp((state.memory.heat-250)/700)*clamp((state.daylight-10)/3)
      for (let i=0,p=0; i<grid.runoff.length; i++,p+=2) {
        const heat = season*clamp((grid.temperature[i]-10)/14)
        // Half saturation at 12 mm of recent excess or 180 mm-equivalent
        // routed through a site; local rising water re-suspends bed silt.
        const load = grid.runoff[i]/12+grid.flow[i]/180
        const runoff = load/(1+load)
        bytes[p] = 255*heat*(0.56+0.44*runoff)*(1-0.8*grid.flood[i])
        bytes[p+1] = 255*clamp(0.62*runoff+0.35*grid.flood[i]+0.12*state.memory.mud)
      }
      pigments.needsUpdate = true
    }
    if (revision!==state.revision || previous!==k) {
      revision = state.revision
      previous = k
      direction.value.set(grid.windX[k],grid.windZ[k])
      const speed = direction.value.length()
      if (speed) direction.value.normalize()
      else direction.value.set(1,0)
      strength.value = Math.min(1,speed/14+grid.rain[k]*0.055)
      reflected.roughness = 0.18+0.38*strength.value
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
