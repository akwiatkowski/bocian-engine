import { Euler, Matrix4, Vector3 } from 'three'
import type { Style } from './options'
import type { Subsurface } from './subsurface'
import type { Species, TreeSite } from './simulation/contracts'

export type Vec = [number, number, number]
// One small block per culling unit. Far scenery doesn't need individual draw calls per tree.
export const TILE = 48
// A parent covers 3x3 tiles. Shared roof planes retain the exact skyline.
export const BLOCK = TILE*3
type Layer = 'local' | 'detail' | 'proxy' | 'skyline'
export type Level = 0 | 1 | 2 | 3 | 4
export type Canopy = 'leaves' | 'needles' | 'spruce'
export type TreePart = Canopy | 'limb' | 'bud'
export type Shape = 'box' | 'blob' | 'cone' | 'window' | 'lamp' | 'pool' | 'face' | 'pavement' | TreePart
  | 'garden' | 'pumpkin' | 'track' | 'rut' | 'wire' | 'vehicle'
export interface Crown { id: number; fork: Vec }
export enum Cover { Grass, Sedge, Reed, Flower, Fern, Lily, WaterFlower, Moss, Mushroom, Litter }
export const COVER_STRIDE = 9
export interface Tile {
  layer?: Layer
  x: number
  z: number
  level: Level
  parts: Partial<Record<Shape, Float32Array>>
  sites?: Partial<Record<TreePart, Float32Array>>
  cover?: Float32Array
}
export interface Ground {
  heights: Float32Array
  colors: Uint32Array
  cols: number
  rows: number
  spacing: number
}

// A growing packed array, sent to the renderer by transferring its underlying buffer.
class Buffer {
  data = new Float32Array(128)
  length = 0

  reserve(count: number) {
    const offset = this.length
    this.length += count
    if (this.length > this.data.length) {
      const larger = new Float32Array(this.data.length * 2)
      larger.set(this.data)
      this.data = larger
    }
    return offset
  }
}

type Bucket = {
  layer: Layer
  x: number; z: number; level: Level
  parts: Partial<Record<Shape, Buffer>>
  sites?: Partial<Record<TreePart, Buffer>>
  cover?: Buffer
}
const rotation = new Euler(0, 0, 0, 'YXZ')
const matrix = new Matrix4()
const up = new Vector3(0, 1, 0)
const along = new Vector3(), across = new Vector3(), normal = new Vector3()

export class Batch {
  readonly derelict: boolean
  readonly chimneys: Vec[] = []
  readonly subsurface: Subsurface[] = []
  readonly soundSites: {bells:Vec[]; homes:Vec[]} = {bells:[],homes:[]}
  readonly trees: TreeSite[] = []
  constructor(readonly style: Style) {
    this.derelict = style === 'Abandoned' || style === 'Rewilded'
  }
  level: Level = 0
  layer:Layer='local'
  anchorX=0
  anchorZ=0
  private buckets = new Map<number, Bucket>()
  private trunks = new Buffer()
  surface!: Ground

  private bucket(x: number, z: number) {
    // Anchor the entire tree or building to one parent even across seams.
    // Fine trim already vanishes before a parent can switch.
    const layer=this.level===0 ? this.layer : 'local'
    const step=layer==='skyline' || layer==='proxy' ? BLOCK : TILE
    const i=Math.floor((layer==='local' ? x : this.anchorX)/step)
    const j=Math.floor((layer==='local' ? z : this.anchorZ)/step)
    const slot=layer==='local' ? this.level : layer==='detail' ? 5 : layer==='proxy' ? 6 : 7
    const id=(i*65536+j)*8+slot
    let bucket = this.buckets.get(id)
    if (!bucket) {
      bucket = { x:(i+0.5)*step, z:(j+0.5)*step, layer, level:this.level, parts:{} }
      this.buckets.set(id, bucket)
    }
    return bucket
  }

  tree(x: number, z: number, species: Species, height: number, radius: number, fork: Vec, offsetDays: number): Crown {
    const id = this.trees.push({ x, z, species, height, radius, offsetDays }) - 1
    return { id, fork }
  }

  // One pose per clump. The renderer reuses a single template for all its blades.
  cover(kind: Cover, x: number, y: number, z: number, w: number, h: number, d: number, yaw: number, color: number) {
    const buf = this.bucket(x, z).cover ??= new Buffer()
    const n = buf.reserve(COVER_STRIDE), dst = buf.data
    dst[n] = kind
    dst[n+1] = x; dst[n+2] = y; dst[n+3] = z
    dst[n+4] = w; dst[n+5] = h; dst[n+6] = d
    dst[n+7] = yaw; dst[n+8] = color
  }

  private instance(shape: Shape, x: number, y: number, z: number, w: number, h: number, d: number, color: number, tree?: Crown) {
    const bucket = this.bucket(x, z)
    const buf = bucket.parts[shape] ??= new Buffer()
    if (shape === 'limb' || shape === 'bud' || shape === 'spruce' || shape === 'needles' || shape === 'leaves') {
      // Keep parts of a single crown in sync across tile, shape and LOD boundaries.
      bucket.sites ??= {}
      const site = bucket.sites[shape] ??= new Buffer()
      const i = site.reserve(4)
      site.data[i] = tree?.id ?? -1 // shrubs have no inspectable trunk
      if (tree) site.data.set(tree.fork, i+1)
    }
    // Three column vectors of the scaled rotation, translation, and one exact 24-bit RGB.
    const n = buf.reserve(13), dst = buf.data, m = matrix.elements
    dst[n] = m[0] * w; dst[n+1] = m[1] * w; dst[n+2] = m[2] * w
    dst[n+3] = m[4] * h; dst[n+4] = m[5] * h; dst[n+5] = m[6] * h
    dst[n+6] = m[8] * d; dst[n+7] = m[9] * d; dst[n+8] = m[10] * d
    dst[n+9] = x; dst[n+10] = y; dst[n+11] = z; dst[n+12] = color
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0, pitch = 0, roll = 0) {
    matrix.makeRotationFromEuler(rotation.set(pitch, yaw, roll))
    this.instance('box', x, y, z, w, h, d, color)
  }

  beam(a: Vec, b: Vec, width: number, depth: number, color: number, tree?: Crown, shape:'box'|'rut'|'wire'='box') {
    along.set(b[0]-a[0], b[1]-a[1], b[2]-a[2])
    const length = along.length()
    if (!length) return
    along.divideScalar(length)
    if (Math.abs(along.y) === 1) across.set(1, 0, 0)
    else across.crossVectors(up, along).normalize()
    normal.crossVectors(along, across)
    matrix.makeBasis(across, normal, along)
    this.instance(tree ? 'limb' : shape, (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2, width, depth, length, color, tree)
  }

  garden(x:number,y:number,z:number,rx:number,ry:number,rz:number,color:number,yaw=0) {
    matrix.makeRotationY(yaw)
    this.instance('garden',x,y,z,rx,ry,rz,color)
  }

  blob(x: number, y: number, z: number, rx: number, ry: number, rz: number, color: number, yaw = 0, shape: 'blob'|'leaves'|'needles'|'bud'|'pumpkin'|'track' = 'blob', tree?: Crown) {
    matrix.makeRotationY(yaw)
    this.instance(shape, x, y, z, rx, ry, rz, color, tree)
  }

  cone(x: number, y: number, z: number, radius: number, height: number, color: number, yaw = 0, shape: 'cone'|'spruce' = 'cone', tree?: Crown) {
    matrix.makeRotationY(yaw)
    this.instance(shape, x, y, z, radius, height, radius, color, tree)
  }

  window(x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0) {
    matrix.makeRotationY(yaw)
    this.instance(this.derelict ? 'box' : 'window', x, y, z, w, h, d, this.derelict ? 0x233134 : color)
  }

  lamp(x:number, ground:number, z:number) {
    // Model B: about one fixture in sixteen has a failed bulb. Use the same
    // centimetre site key as buildings, independent of placement order.
    const key = Math.imul(Math.round(x*100),73856093) ^ Math.imul(Math.round(z*100),19349663)
    const working = !this.derelict && (key>>>28)!==15
    matrix.identity()
    this.instance(working ? 'lamp' : 'box',x,ground+4.1,z,0.35,0.54,0.35,working ? 0xffebb2 : 0x54605c)
    if (working) this.pool(x,ground,z,6)
    return working
  }

  vehicleLight(point:Vec,yaw:number,front:boolean) {
    matrix.makeRotationY(yaw)
    this.instance('vehicle',...point,0.37,0.17,0.065,front ? 0xffefbf : 0xee3011)
  }

  lowBeam(point:Vec,yaw:number) {
    matrix.makeRotationY(yaw)
    this.instance('pool',...point,1.35,1,3.8,0xffe6ae)
  }

  pool(x: number, y: number, z: number, radius: number) {
    if (this.derelict) return
    matrix.identity()
    this.instance('pool', x, y + 0.11, z, radius, 1, radius, 0xffb358)
  }

  private triangle(shape: 'face' | 'pavement', a: Vec, b: Vec, c: Vec, color: number) {
    const bucket = this.bucket((a[0]+b[0]+c[0])/3, (a[2]+b[2]+c[2])/3)
    const buf = bucket.parts[shape] ??= new Buffer()
    const n = buf.reserve(10)
    buf.data.set(a, n); buf.data.set(b, n+3); buf.data.set(c, n+6)
    buf.data[n+9] = color
  }

  tri(a: Vec, b: Vec, c: Vec, color: number) { this.triangle('face', a, b, c, color) }
  quad(a: Vec, b: Vec, c: Vec, d: Vec, color: number) {
    this.tri(a, b, c, color)
    this.tri(a, c, d, color)
  }

  pavement(a: Vec, b: Vec, c: Vec, d: Vec, color: number) {
    this.triangle('pavement',a,b,c,color)
    this.triangle('pavement',a,c,d,color)
  }

  trunk(x: number, z: number, radius: number) {
    const n = this.trunks.reserve(3)
    this.trunks.data[n] = x; this.trunks.data[n+1] = z; this.trunks.data[n+2] = radius
  }

  ground(heights: Float32Array, colors: Uint32Array, cols: number, rows: number, spacing: number) {
    this.surface = { heights, colors, cols, rows, spacing }
  }

  finish() {
    const tiles: Tile[] = []
    for (const {x, z, level, layer, parts, sites, cover} of this.buckets.values()) {
      const tile: Tile = { x, z, level, layer, parts: {} }
      if (cover) tile.cover = cover.data.subarray(0, cover.length)
      if (sites) {
        tile.sites = {}
        for (const key of Object.keys(sites) as TreePart[]) {
          const buf = sites[key]!
          tile.sites[key] = buf.data.subarray(0, buf.length)
        }
      }
      for (const key of Object.keys(parts) as Shape[]) {
        const buf = parts[key]!
        tile.parts[key] = buf.data.subarray(0, buf.length)
      }
      tiles.push(tile)
    }
    return { tiles, ground: this.surface, subsurface:this.subsurface, trunks: this.trunks.data.subarray(0, this.trunks.length) }
  }
}
