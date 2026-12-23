import * as T from 'three/webgpu'
import { float, mix, mrt, output, pass, normalView, positionGeometry, uniform, vec2, vec3, uv } from 'three/tsl'
import { motionTime } from './motionTime'
import { bindAxes, localShift } from './instanceSpace'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import type { District } from './generate'
import { Grid, Zone } from './land/grid'
import type { Sunlight } from './light'
import { resources } from './resources'
import { cell, type WorldState } from './simulation/contracts'
import { random } from './world'

export type Lens = (exposure:number,focusMeters:number,depthMeters:number)=>T.PostProcessing

export function lens(renderer:T.WebGPURenderer,scene:T.Scene,camera:T.Camera,effects:boolean):Lens {
  const image = pass(scene,camera)
  const film = effects ? grade(scene,image,camera) : image.getTextureNode('output')
  const gain = uniform(1), focus = uniform(1), depth = uniform(1)
  const sharp = new T.PostProcessing(renderer,film.rgb.mul(gain))
  resources(scene).own(image,sharp)
  let blurred:T.PostProcessing|undefined
  return (exposure,focusMeters,depthMeters)=>{
    gain.value = 2 ** exposure
    if (!depthMeters) return sharp
    // View-space depth and both focus controls are in metres. Only allocate
    // the half-resolution bokeh passes when a photographer actually uses them.
    focus.value = focusMeters
    depth.value = depthMeters
    if (!blurred) {
      const bokeh = dof(film,image.getViewZNode(),focus,depth,7)
      blurred = new T.PostProcessing(renderer,bokeh.rgb.mul(gain))
      resources(scene).own(blurred,bokeh)
      // Three r180 DepthOfFieldNode.dispose omits the nested Gaussian blur.
      // Graded input also uses convertToTexture's private full-screen RTT quad.
      const input = bokeh.textureNode
      if ('isRTTNode' in input) {
        const quad = input as typeof input & {renderTarget:T.RenderTarget; _quadMesh:{material:T.Material}}
        resources(scene).own(quad.renderTarget,quad._quadMesh.material)
      }
      const effect = bokeh as typeof bokeh & {_CoCBlurredMaterial:{colorNode:(T.Node & {_material?:T.Material})|null}}
      resources(scene).own({dispose() {
        const blur = effect._CoCBlurredMaterial.colorNode
        blur?._material?.dispose()
        blur?.dispose()
      }})
    }
    return blurred
  }
}

// GTAO is evaluated from scene depth at half resolution. Geometry is still
// rendered at native resolution; the final glow uses only HDR highlights.
function grade(scene:T.Scene,image:T.PassNode,camera:T.Camera) {
  const color = image.getTextureNode('output')
  image.setMRT(mrt({output, normal:normalView}))
  const shade = ao(image.getTextureNode('depth'),image.getTextureNode('normal'),camera)
  shade.resolutionScale = 0.5
  shade.radius.value = 1.1 // m: contact from eaves, walls and tree bases, not whole blocks
  shade.samples.value = 8
  const occlusion = mix(float(0.52),float(1),shade.getTextureNode().r)
  const lit = color.rgb.mul(occlusion)
  const halo = bloom(color,0.42,0.5,1.04)
  // r180 GTAONode omits its noise map, BloomNode only releases targets.
  // Its materials aren't built until the first render.
  const aoPass = shade as typeof shade & {_noiseNode:T.TextureNode}
  const glow = halo as typeof halo & {
    _compositeMaterial:T.Material|null; _highPassFilterMaterial:T.Material|null; _separableBlurMaterials:T.Material[]
  }
  resources(scene).own(shade,aoPass._noiseNode.value,halo,{dispose() {
    glow._compositeMaterial?.dispose()
    glow._highPassFilterMaterial?.dispose()
    for (const material of glow._separableBlurMaterials) material.dispose()
  }})
  const falloff = uv().sub(vec2(0.5)).length().smoothstep(0.32,0.74)
  const framed = lit.add(halo.rgb).mul(float(1).sub(falloff.mul(0.14)))
  const luminance = framed.dot(vec3(0.2126,0.7152,0.0722)) // Rec. 709 linear luminance
  return mix(vec3(luminance),framed,1.08)
}

// Axially feathered ribbons: no sprites or painted fog. Each cross-section
// goes to zero at both edges so overlapping layers add softly in linear light.
function veil(color: number, additive: boolean) {
  const geometry = new T.PlaneGeometry(2,1,8,8)
  const position = geometry.getAttribute('position')
  const rgba = new T.BufferAttribute(new Float32Array(position.count*4),4)
  for (let i=0; i<position.count; i++) {
    const x = position.getX(i), y = position.getY(i)
    const strength = (1-x*x)**3 * (1-4*y*y)**2
    rgba.setXYZW(i,1,1,1,strength)
    if (additive) position.setX(i,x*(1-y))
  }
  geometry.setAttribute('color',rgba)
  const material = new T.MeshBasicNodeMaterial({color, vertexColors:true, depthWrite:false, side:T.DoubleSide,
    transparent:true, fog:false, blending:additive ? T.AdditiveBlending : T.NormalBlending})
  material.forceSinglePass = true
  // Bound overdraw even in a forest with thousands of possible shafts.
  const mesh = new T.InstancedMesh(geometry,material,additive ? 48 : 80)
  mesh.frustumCulled = false
  mesh.count = 0
  return mesh
}

export function atmosphere(scene: T.Scene, district: District) {
  const {cols, rows, spacing} = district.ground
  const height = new Grid(cols,rows,spacing).sample(district.surface)
  const shafts = veil(0xffe6ac,true), mist = veil(0xc5d7de,false)
  scene.add(shafts,mist)
  const wind = uniform(new T.Vector2())
  const axes = bindAxes(mist)
  const gust = positionGeometry.x.mul(0.35).sub(motionTime(scene).mul(0.62)).sin()
  mist.material.positionNode = positionGeometry.add(localShift(vec3(wind.x,0,wind.y).mul(gust)))
  const woods: T.Vector3[] = []
  const rng = random(3743)
  const trunks = district.trunks
  for (let i=0; i<trunks.length; i+=3) {
    if (trunks[i+2]<0.16 || rng()>0.052) continue
    const x=trunks[i]+1.6, z=trunks[i+1]+2.4
    woods.push(new T.Vector3(x,height(x,z),z))
  }
  // Pools of cold air sit in low ground and over open water, not on rooftops.
  const stride = Math.max(1,Math.round(19/spacing))
  const bank = new T.Vector3()
  const right=new T.Vector3(), axis=new T.Vector3(), toward=new T.Vector3(), third=new T.Vector3()
  const matrix=new T.Matrix4()
  const mistDusk = new T.Color(0xf3d9b8), mistNight = new T.Color(0x6885aa)
  return (eye:T.Vector3, center:T.Vector3, light:Sunlight, state:WorldState) => {
    const {fog,humidity} = state.weather
    const grid=state.environment, site=cell(grid,center.x,center.z)
    const cloud=grid.cloud[site], windX=grid.windX[site], windZ=grid.windZ[site]
    const {dusk,dark} = light
    shafts.material.opacity = (0.067*(1-dusk-dark)+0.15*dusk)*(1-cloud*cloud)*(1-fog)
    shafts.count = 0
    if (shafts.material.opacity>0.009) {
      axis.copy(light.direction)
      for (const p of woods) {
        if (p.distanceToSquared(center)>85**2) continue
        toward.subVectors(eye,p).normalize()
        right.crossVectors(axis,toward).normalize()
        third.crossVectors(right,axis)
        matrix.makeBasis(right.multiplyScalar(1.7),axis,third)
        matrix.scale(toward.set(1,24,1))
        matrix.setPosition(toward.copy(p).addScaledVector(axis,9))
        shafts.setMatrixAt(shafts.count++,matrix)
        if (shafts.count===shafts.instanceMatrix.count) break
      }
    }
    if (shafts.count) shafts.instanceMatrix.needsUpdate = true

    // Ground mist can linger above saturated banks even when distant air is clear.
    const calm = 1-T.MathUtils.smoothstep(Math.hypot(windX,windZ),1,8)
    const damp = T.MathUtils.smoothstep(humidity,0.6,0.95)
    // The visibility control also governs bank mist, independently of rain.
    const bankMist = 0.065*(1-dusk-dark)+0.19*dusk+0.12*dark
    mist.material.opacity = fog*(0.14+calm*damp*(bankMist+0.1*state.memory.groundwater))
    mist.material.color.setHex(0xc5d7de).lerp(mistNight,dark).lerp(mistDusk,dusk)
    mist.count = 0
    if (mist.material.opacity<0.008) return
    wind.value.set(windX,windZ)
    const range = 165 // m; sample only the visible stretch, including newly flooded land
    const col = center.x/spacing+(cols-1)/2, row = center.z/spacing+(rows-1)/2
    const radius = range/spacing
    const left = Math.max(0,Math.ceil((col-radius)/stride)*stride)
    const top = Math.max(0,Math.ceil((row-radius)/stride)*stride)
    for (let j=top; j<Math.min(rows,row+radius); j+=stride) {
      for (let i=left; i<Math.min(cols,col+radius); i+=stride) {
        const k = j*cols+i
        if (district.zones[k]&Zone.Building) continue
        if (district.landing[k]!==2 && !(district.zones[k]&(Zone.Marsh|Zone.Shore)) &&
          (district.surface[k]>-1 || (i+3*j)%7)) continue
        bank.set((i-(cols-1)/2)*spacing,district.surface[k],(j-(rows-1)/2)*spacing)
        if (bank.distanceToSquared(center)>range**2 || bank.distanceToSquared(eye)<8**2) continue
        toward.subVectors(eye,bank).normalize()
        right.set(toward.z,0,-toward.x).normalize()
        axis.crossVectors(toward,right).normalize()
        matrix.makeBasis(right.multiplyScalar(27),axis.multiplyScalar(5+11*Math.abs(toward.y)),toward)
        matrix.setPosition(bank.x,bank.y+1.4,bank.z)
        mist.setMatrixAt(mist.count++,matrix)
        if (mist.count===mist.instanceMatrix.count) break
      }
      if (mist.count===mist.instanceMatrix.count) break
    }
    if (mist.count) axes.needsUpdate = mist.instanceMatrix.needsUpdate = true
  }
}
