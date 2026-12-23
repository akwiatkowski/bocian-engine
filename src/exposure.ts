import * as T from 'three/webgpu'
import { mix, normalWorld, positionWorld, texture, uniform, vec2, vec3, vertexColor } from 'three/tsl'
import type { Environment, WorldState } from './simulation/contracts'

// One linear RGBA raster for the whole district. Texel centres match the
// environmental samples, with the northern row first (+z points south).
export function exposure(grid:Environment) {
  const {cols,rows,spacing} = grid
  const bytes = new Uint8Array(cols*rows*4)
  const raster = new T.DataTexture(bytes,cols,rows)
  raster.magFilter = raster.minFilter = T.LinearFilter
  const uv = positionWorld.xz.div(vec2(cols*spacing,rows*spacing)).add(0.5)
  const site = texture(raster,uv)
  const light = uniform(1), damage = uniform(0)
  const snow = vec3(0.88,0.93,1)
  // Sills and flat roofs collect more snow than steep pitches. South-facing
  // slopes shed their cap first. Sheltered vertical walls retain their paint.
  const pitch = normalWorld.y.smoothstep(0.25,0.86)
  const blanket = site.r.mul(pitch).mul(normalWorld.z.max(0).mul(-0.2).add(1))
  const film = site.a.mul(0.27).add(site.b.mul(0.17))
  const finish = new T.MeshLambertNodeMaterial({side:T.DoubleSide})
  const base = vertexColor().rgb
  // Scattered missing tile colour on exposed pitched faces during a gale.
  // No collision or material data is mutated by the damage mask.
  const tile = positionWorld.x.mul(4).floor().mul(13).add(positionWorld.z.mul(5).floor()).sin()
  const chipped = tile.smoothstep(0.91,1).mul(damage).mul(pitch).mul(normalWorld.y.oneMinus())
  finish.colorNode = mix(base.mul(film.oneMinus()).mul(chipped.oneMinus()),snow,blanket)
  const solid = new T.MeshStandardNodeMaterial({roughness:0.87})
  // Instanced colours multiply the diffuse channel in Three. Add the diffuse
  // sky component separately so a black roof does not also have black snow.
  solid.colorNode = vec3(film.oneMinus().mul(blanket.mul(0.8).oneMinus()))
  solid.emissiveNode = snow.mul(blanket).mul(light)
  const garden = new T.MeshLambertNodeMaterial()
  const autumn = uniform(0)
  garden.colorNode = mix(vec3(1),vec3(1.8,0.6,0.4),site.g.max(autumn)).mul(film.oneMinus())
  const pumpkin = new T.MeshLambertMaterial()
  const track = new T.MeshLambertMaterial(), rut = new T.MeshLambertMaterial()
  function update(state:WorldState) {
    const {memory:m,environment:g,day} = state
    const leaves = state.plants.growth('oak',state,0)
    garden.visible = leaves.density>0.1 && m.snow<0.08
    autumn.value = leaves.autumn
    pumpkin.visible = day>=235 && day<305 && m.snow<0.04 // late summer until harvest
    damage.value = m.damage
    // Rain washes out tracks before the next dry spell. Wheel ruts take water.
    track.visible = m.puddles<0.72 && m.snow<0.35
    track.color.setScalar(1+m.snow*7)
    rut.color.setScalar(1-0.58*m.mud)
    rut.visible = m.snow<0.16
    let changed = raster.version===0
    for (let i=0,p=0; i<g.snow.length; i++,p+=4) {
      // 12 cm closes the roof cover. Other channels are normalized fractions.
      const snow=Math.trunc(255*Math.min(1,g.snow[i]/0.12)), dry=Math.trunc(255*g.drought[i])
      const flooded=Math.trunc(255*g.flood[i]), wet=Math.trunc(255*g.wetness[i])
      if (snow===bytes[p] && dry===bytes[p+1] && flooded===bytes[p+2] && wet===bytes[p+3]) continue
      changed=true
      bytes[p]=snow; bytes[p+1]=dry; bytes[p+2]=flooded; bytes[p+3]=wet
    }
    if (changed) raster.needsUpdate = true
  }
  return {finish,solid,garden,pumpkin,track,rut,light,update,raster}
}
