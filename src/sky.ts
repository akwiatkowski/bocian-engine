import * as T from 'three/webgpu'
import { mix, positionLocal, texture, uniform, varying, vec2, vec3 } from 'three/tsl'
import { resources } from './resources'
import type { Environment } from './simulation/contracts'
import { random } from './world'

// Inverse of astronomy's equatorial -> local east/up/south projection.
export function equatorialFrame(frame:T.Matrix3, latitude:number, sidereal:number) {
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude)
  const sinTime = Math.sin(sidereal), cosTime = Math.cos(sidereal)
  frame.set(-sinTime,cosTime*cosLat,cosTime*sinLat,
             cosTime,sinTime*cosLat,sinTime*sinLat,
             0,sinLat,-cosLat)
}

// RGB vertical optical depths: sea-level Rayleigh coefficients at 680/550/450 nm
// times an 8 km scale height, plus a small nearly neutral aerosol component.
const rayleigh = new T.Vector3(0.046,0.108,0.265)
const aerosol = 0.035
export function sunlightThroughAir(light:T.Vector3, height:number) {
  // Spherical air mass approximation, capped at ~36 paths at the horizon.
  const path = 1/Math.hypot(Math.max(0,height),0.028)
  return light.set(Math.exp(-(rayleigh.x+aerosol)*path),Math.exp(-(rayleigh.y+aerosol)*path),
    Math.exp(-(rayleigh.z+aerosol)*path))
}

// A repeating value-noise tile shared by the cloud cross sections, rain and
// galactic dust. Mips suppress shimmer at grazing angles and in reflections.
function turbulence() {
  const size = 128, seed = random(410)
  const pixels = new Uint8Array(size*size)
  for (let cells=8, weight=130; cells<=size; cells*=2, weight*=0.5) {
    const lattice = Float32Array.from({length:cells*cells},()=>seed()*weight)
    for (let z=0,k=0;z<size;z++) {
      const v = z*cells/size, row = Math.floor(v)
      const a = row*cells, b = ((row+1)%cells)*cells
      const dy = T.MathUtils.smoothstep(v-row,0,1)
      for (let x=0;x<size;x++,k++) {
        const u = x*cells/size, left = Math.floor(u), right = (left+1)%cells
        const dx = T.MathUtils.smoothstep(u-left,0,1)
        const top = T.MathUtils.lerp(lattice[a+left],lattice[a+right],dx)
        const bottom = T.MathUtils.lerp(lattice[b+left],lattice[b+right],dx)
        pixels[k] += Math.round(T.MathUtils.lerp(top,bottom,dy))
      }
    }
  }
  const map = new T.DataTexture(pixels,size,size,T.RedFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}

export function skyDome() {
  const low = uniform(new T.Color()), high = uniform(new T.Color()), clouds = uniform(new T.Color())
  const disk = uniform(new T.Vector3()), glow = uniform(new T.Color()), sunlight = uniform(new T.Vector3())
  const moon = uniform(new T.Vector3()), starFrame = uniform(new T.Matrix3()), stars = uniform(0)
  const origin = uniform(new T.Vector2()), drift = uniform(new T.Vector2()), uvScale = uniform(new T.Vector2())
  const weather = new T.DataTexture()
  weather.format = T.RGFormat
  weather.magFilter = weather.minFilter = T.LinearFilter
  const noise = turbulence()
  const ray = positionLocal.normalize()
  const height = ray.y.max(0)
  const alignment = ray.dot(disk).clamp(-1,1)

  // Single scattering. Interpolate the slow optical-depth term over the dome,
  // but keep the forward peak of Henyey-Greenstein (g=0.78) per pixel.
  const path = positionLocal.normalize().y.max(0).pow(2).add(0.028**2).sqrt().reciprocal()
  const extinction = vec3(rayleigh).add(aerosol)
  const scatter = varying(extinction.mul(path).negate().exp().oneMinus().div(extinction))
  const molecular = alignment.mul(alignment).add(1).mul(0.75)
  const g = 0.78
  const mie = alignment.mul(-2*g).add(1+g*g).pow(-1.5).mul(1-g*g)
  const radiance = vec3(rayleigh).mul(molecular).add(mie.mul(aerosol)).mul(scatter).mul(sunlight)
  const gradient = height.sqrt()
  const sky = mix(low,high,gradient).add(radiance.mul(height.smoothstep(0,0.15)).mul(0.65))
  const solar = glow.mul(alignment.smoothstep(0.9998,0.9999).mul(3))

  // Shade the visible hemisphere from the actual sun vector, including the
  // changing orientation of the crescent near the horizon.
  const offset = ray.sub(moon).div(0.018)
  const radiusSquared = offset.dot(offset)
  const lunarDisc = radiusSquared.smoothstep(0.86,1.08).oneMinus()
  const normal = offset.sub(moon.mul(radiusSquared.oneMinus().max(0).sqrt()))
  const incidence = normal.dot(disk)
  const moonlight = incidence.smoothstep(-0.06,0.06).mul(incidence.max(0).mul(0.5).add(0.6))
  const lunar = vec3(1.3,1.47,1.75).mul(lunarDisc).mul(moonlight)

  // ICRS north galactic pole and galactic centre (J2000). Use Cartesian
  // coordinates for both the dust lanes and stars so there is no RA seam.
  const equator = varying(starFrame.mul(positionLocal)).normalize()
  const latitude = equator.dot(vec3(-0.867666,-0.198076,0.455984))
  const core = equator.dot(vec3(-0.054876,-0.873437,-0.483835)).max(0)
  const dust = texture(noise,equator.xy.mul(1.7).add(equator.z)).r
  const lane = latitude.add(dust.sub(0.5).mul(0.14)).abs()
  const band = lane.smoothstep(0.02,0.26).oneMinus().mul(lane.smoothstep(0,0.055).mul(0.65).add(0.35))
  const galaxy = vec3(0.042,0.058,0.095).mul(band).mul(dust).mul(core.pow(4).add(0.6))
  const tile = equator.mul(110)
  const magnitude = tile.floor().dot(vec3(127.1,311.7,74.7)).sin().mul(43758.545).fract()
  const point = tile.fract().sub(0.5).length().smoothstep(0.02,0.16).oneMinus()
  const starlight = galaxy.add(point.mul(magnitude.smoothstep(band.mul(-0.16).add(0.9),1)))
    .mul(stars).mul(gradient).mul(lunarDisc.oneMinus())
  const celestial = solar.add(lunar).add(starlight).mul(ray.y.smoothstep(-0.002,0.002))

  // Two cross sections of a 125-160 m cloud deck, plus one tap toward
  // the sun for self-shadowing. The weather grid controls cover, not noise.
  const slope = ray.xz.div(height.max(0.125))
  const base = slope.mul(125).add(origin)
  const cover = texture(weather,base.mul(uvScale).add(0.5)).r
  const uv = base.sub(drift).div(1050)
  const lower = texture(noise,uv).r
  const upper = texture(noise,uv.add(slope.mul(35/1050)).mul(3)).r
  const sunward = texture(noise,uv.add(disk.xz.mul(0.044))).r
  const density = lower.mul(0.72).add(upper.mul(0.28)).sub(0.5).add(cover.sub(0.5).mul(0.78))
  const opacity = density.smoothstep(-0.085,0.085).mul(height.smoothstep(0.018,0.15))
  const shade = lower.sub(sunward).mul(0.85).add(upper.mul(0.37)).sub(density.mul(0.8)).add(0.79).clamp(0.42,1.23)
  const rim = density.abs().smoothstep(0,0.14).oneMinus().mul(alignment.smoothstep(0.48,1)).mul(1.45)
  const cloud = clouds.mul(shade).add(glow.mul(rim))
  const background = mix(sky.add(celestial),cloud,opacity)

  // Intersect two distant curtains below the deck, even if the viewer's
  // own cell is dry. Keep the streaks vertical instead of stretching the UV
  // of the overhead cloud projection all the way down to the horizon.
  const bearing = ray.xz.div(ray.xz.length().max(0.001))
  function curtain(metres:number) {
    const column = origin.add(bearing.mul(metres))
    const rain = texture(weather,column.mul(uvScale).add(0.5)).g
    const altitude = ray.y.mul(metres).div(ray.xz.length().max(0.001))
    const streak = texture(noise,column.div(260).add(vec2(0,altitude.mul(0.0007)))).r
    return rain.mul(streak.mul(0.95).add(0.25)).mul(altitude.smoothstep(85,150).oneMinus())
  }
  const rain = curtain(320).max(curtain(570)).mul(ray.y.smoothstep(-0.01,0.045))
  // Amber skyglow hugs the bearing of the settlement, not the viewer.
  const town=uniform(new T.Vector3())
  const halo=bearing.dot(town.xy).saturate().pow(5).mul(ray.y.abs().mul(-9).exp()).mul(town.z)
  const material = new T.MeshBasicNodeMaterial({side:T.BackSide,fog:false,depthWrite:false})
  material.colorNode = mix(background,low.mul(vec3(0.3,0.39,0.51)),rain).add(vec3(0.27,0.097,0.026).mul(halo))
  const dome = new T.Mesh(new T.SphereGeometry(1300,112,64),material)
  resources(dome).own(noise,weather)

  function updateWeather(env:Environment) {
    if (!weather.image.data) {
      weather.image = {data:new Uint8Array(2*env.cloud.length),width:env.cols,height:env.rows}
      uvScale.value.set(1/(env.cols*env.spacing),1/(env.rows*env.spacing))
    }
    const pixels = weather.image.data
    for (let k=0;k<env.cloud.length;k++) {
      pixels[2*k] = 255*env.cloud[k]
      const liquid = T.MathUtils.clamp((env.temperature[k]+1)/2,0,1)
      pixels[2*k+1] = 255*liquid*Math.sqrt(Math.min(1,env.rain[k]/6))
    }
    weather.needsUpdate = true
  }
  return {dome,low,high,clouds,origin,drift,disk,moon,glow,sunlight,starFrame,stars,updateWeather,town}
}
