import * as T from 'three/webgpu'
import { attribute, cameraPosition, cameraViewMatrix, float, mix, positionWorld, reflector, texture, uniform, vec2, vec3, vec4, vertexColor } from 'three/tsl'
import type { District } from './generate'
import { resources } from './resources'
import { clamp, Grid } from './land/grid'
import { cell, type WorldState } from './simulation/contracts'

// The mirror is selected only when the camera or landscape changes. Waves
// still advance every draw, on the same postcard clock as wakes and foam.
const clocks = new WeakMap<T.Scene,{value:number}>()
export function setWaterTime(scene:T.Scene,seconds:number) {
  const clock = clocks.get(scene)
  if (clock) clock.value = seconds
}

const FULL = 0.4, SMALL = 0.28 // fractions of drawing-buffer width and height
const LEVEL_TOLERANCE = 0.65 // metres between coplanar reaches
type WaterView = {district:District; clock:{value:number}; twilight:{value:number}}

// A sheet spans a whole terrain patch even for a single puddle. Sample the
// projected water plane against the actual shoreline, not the patch sphere.
function waterCoverage({ground,clearance,surface}:District) {
  const grid = new Grid(ground.cols,ground.rows,ground.spacing)
  const gap = grid.sample(clearance), height = grid.sample(surface)
  const inverse = new T.Matrix4(), near = new T.Vector3(), far = new T.Vector3()
  return (camera:T.Camera, level:number, threshold:number) => {
    inverse.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse)
    let wet = 0
    // Equal-area 16 x 16 screen samples, including portrait and orthographic views.
    for (let y=-15; y<=15; y+=2) for (let x=-15; x<=15; x+=2) {
      near.set(x/16,y/16,0).applyMatrix4(inverse)
      far.set(x/16,y/16,1).applyMatrix4(inverse)
      if (near.y<=level || far.y>level) continue
      near.lerp(far,(near.y-level)/(near.y-far.y))
      if (Math.abs(near.x)>grid.halfWidth || Math.abs(near.z)>grid.halfDepth) continue
      if (gap(near.x,near.z)>=0 || Math.abs(height(near.x,near.z)-level)>=LEVEL_TOLERANCE) continue
      if (++wet>=threshold) return true
    }
    return false
  }
}

// Three r180 schedules the base node once per frame with bounces disabled.
// Gate only its extra scene pass: the material still samples the last texture
// with this draw's ripple offsets, refraction, Fresnel weight and moon glint.
function adaptiveMirror(mirror:T.ReflectorNode, seconds:{value:number}, moon:T.Vector4, {district,clock,twilight}:WaterView) {
  const base = mirror.reflector, render = base.updateBefore.bind(base)
  const coversScreen = waterCoverage(district)
  const pose = new T.Matrix4(), projection = new T.Matrix4()
  const lastMoon = new T.Vector4(), moonDelta = new T.Vector4()
  const size = new T.Vector2(), lastSize = new T.Vector2()
  let lastCamera:T.Camera | undefined
  let dirty = true, lastTime = 0, hours = 0, light = 0
  base.updateBefore = frame => {
    const camera = frame.camera!
    frame.renderer!.getDrawingBufferSize(size)
    const changed = dirty || camera!==lastCamera || !projection.equals(camera.projectionMatrix) || !size.equals(lastSize)
    const age = seconds.value-lastTime
    if (changed || !pose.equals(camera.matrixWorld)) {
      // Switch near 4% coverage. A dead band on continuous moves avoids
      // reallocating the target when a bank oscillates across a sample.
      let threshold = 10
      if (!changed && age>0) threshold = base.resolutionScale===FULL ? 6 : 14
      base.resolutionScale = coversScreen(camera,mirror.target.position.y,threshold) ? FULL : SMALL
    } else {
      const interval = base.resolutionScale===FULL ? 1/12 : 1/4 // seconds for moving scenery
      const elapsed = clock.value-hours
      if (base.hasOutput && age>=0 && age<interval && elapsed>=0 && elapsed<1/60 &&
          Math.abs(twilight.value-light)<0.01 && moonDelta.subVectors(moon,lastMoon).lengthSq()<0.01**2) return
    }
    // Three keeps a strong map of targets keyed by virtual camera. The cached
    // image is view-specific; release its target when replacing the camera.
    if (lastCamera && lastCamera!==camera) {
      for (const target of base.renderTargets.values()) target.dispose()
      base.renderTargets.clear()
    }
    lastCamera = camera
    pose.copy(camera.matrixWorld)
    projection.copy(camera.projectionMatrix)
    lastSize.copy(size)
    lastMoon.copy(moon)
    lastTime = seconds.value
    hours = clock.value
    light = twilight.value
    dirty = false
    return render(frame)
  }
  return () => { dirty = true }
}

// One mirror for the nearest reach, not one extra scene pass per pond. Coplanar
// tiles share it. A more distant reach at another level uses its own water colour.
export function reflection(scene: T.Scene, water: T.Mesh[], moonlight=new T.Vector4(0,0,0,0), viewSettings?:WaterView) {
  const mirror = reflector({resolutionScale:FULL, bounces:false})
  mirror.target.rotation.x = -Math.PI/2
  scene.add(mirror.target)
  const direction = uniform(new T.Vector2()), strength = uniform(0)
  const time = uniform(0)
  const invalidate = viewSettings && adaptiveMirror(mirror,time,moonlight,viewSettings)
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
  const owner=resources(scene)
  owner.own(mirror,pigments,reflected)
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
      owner.own(mesh.material)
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
    if (revision!==state.revision) invalidate?.()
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
    if (distance===155 || mirror.target.position.y!==plane) invalidate?.()
    mirror.target.position.y = plane
    for (const {mesh,original,sphere} of reaches) {
      const level = sphere.center.y+mesh.position.y
      mesh.material = mesh.visible && distance<155 && eye.y>level && Math.abs(plane-level)<LEVEL_TOLERANCE ? reflected : original
    }
  }
}
