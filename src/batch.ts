import { Euler, Matrix4, Vector3 } from 'three'
import type { Season, Style } from './options'

export type Vec = [number, number, number]
// One small block per culling unit. Far scenery doesn't need individual draw calls per tree.
export const TILE = 48
export type Level = 0 | 1 | 2 | 3 | 4
export type Canopy = 'leaves' | 'needles' | 'spruce'
export type Shape = 'box' | 'blob' | 'cone' | 'window' | 'lamp' | 'pool' | 'face' | 'water' | 'pavement' | Canopy
export interface Tile {
  x: number
  z: number
  level: Level
  parts: Partial<Record<Shape, Float32Array>>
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

type Bucket = { x: number; z: number; level: Level; parts: Partial<Record<Shape, Buffer>> }
const rotation = new Euler(0, 0, 0, 'YXZ')
const matrix = new Matrix4()
const up = new Vector3(0, 1, 0)
const along = new Vector3(), across = new Vector3(), normal = new Vector3()

export class Batch {
  readonly derelict: boolean
  readonly chimneys: Vec[] = []
  constructor(readonly season: Season, readonly style: Style) {
    this.derelict = style === 'Abandoned' || style === 'Rewilded'
  }
  level: Level = 0
  private buckets = new Map<number, Bucket>()
  private trunks = new Buffer()
  surface!: Ground

  private part(x: number, z: number, shape: Shape) {
    const i = Math.floor(x / TILE), j = Math.floor(z / TILE)
    // Pack signed tile indices and LOD into one integer; tiles are local to the cell.
    const id = (i * 65536 + j) * 5 + this.level
    let bucket = this.buckets.get(id)
    if (!bucket) {
      bucket = { x: (i + 0.5) * TILE, z: (j + 0.5) * TILE, level: this.level, parts: {} }
      this.buckets.set(id, bucket)
    }
    return bucket.parts[shape] ??= new Buffer()
  }

  private instance(shape: Shape, x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    const buf = this.part(x, z, shape)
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

  beam(a: Vec, b: Vec, width: number, depth: number, color: number) {
    along.set(b[0]-a[0], b[1]-a[1], b[2]-a[2])
    const length = along.length()
    if (!length) return
    along.divideScalar(length)
    if (Math.abs(along.y) === 1) across.set(1, 0, 0)
    else across.crossVectors(up, along).normalize()
    normal.crossVectors(along, across)
    matrix.makeBasis(across, normal, along)
    this.instance('box', (a[0]+b[0])/2, (a[1]+b[1])/2, (a[2]+b[2])/2, width, depth, length, color)
  }

  blob(x: number, y: number, z: number, rx: number, ry: number, rz: number, color: number, yaw = 0, shape: 'blob'|'leaves'|'needles' = 'blob') {
    matrix.makeRotationY(yaw)
    this.instance(shape, x, y, z, rx, ry, rz, color)
  }

  cone(x: number, y: number, z: number, radius: number, height: number, color: number, yaw = 0, shape: 'cone'|'spruce' = 'cone') {
    matrix.makeRotationY(yaw)
    this.instance(shape, x, y, z, radius, height, radius, color)
  }

  window(x: number, y: number, z: number, w: number, h: number, d: number, color: number, yaw = 0) {
    matrix.makeRotationY(yaw)
    this.instance(this.derelict ? 'box' : 'window', x, y, z, w, h, d, this.derelict ? 0x233134 : color)
  }

  lamp(x:number, y:number, z:number) {
    matrix.identity()
    this.instance(this.derelict ? 'box' : 'lamp',x,y,z,0.35,0.54,0.35,this.derelict ? 0x54605c : 0xffebb2)
  }

  pool(x: number, y: number, z: number, radius: number) {
    if (this.derelict) return
    matrix.identity()
    this.instance('pool', x, y + 0.11, z, radius, 1, radius, 0xffb358)
  }

  private triangle(shape: 'face' | 'water' | 'pavement', a: Vec, b: Vec, c: Vec, color: number) {
    const buf = this.part((a[0]+b[0]+c[0])/3, (a[2]+b[2]+c[2])/3, shape)
    const n = buf.reserve(10)
    buf.data.set(a, n); buf.data.set(b, n+3); buf.data.set(c, n+6)
    buf.data[n+9] = color
  }

  tri(a: Vec, b: Vec, c: Vec, color: number) { this.triangle('face', a, b, c, color) }
  quad(a: Vec, b: Vec, c: Vec, d: Vec, color: number) {
    this.tri(a, b, c, color)
    this.tri(a, c, d, color)
  }
  water(a: Vec, b: Vec, c: Vec, color: number) { this.triangle('water', a, b, c, color) }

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
    for (const {x, z, level, parts} of this.buckets.values()) {
      const tile: Tile = { x, z, level, parts: {} }
      for (const key of Object.keys(parts) as Shape[]) {
        const buf = parts[key]!
        tile.parts[key] = buf.data.subarray(0, buf.length)
      }
      tiles.push(tile)
    }
    return { tiles, ground: this.surface, trunks: this.trunks.data.subarray(0, this.trunks.length) }
  }
}
