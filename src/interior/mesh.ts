import * as T from 'three/webgpu'
import type { Vec } from '../batch'
import type { Point } from '../world'

// One draw for the whole storey. Bake the light into the faces, including
// darker feet and undersides, rather than lighting the street through walls.
export class InteriorMesh {
  private positions: number[] = []
  private colors: number[] = []
  private indices: number[] = []
  private color = new T.Color()
  private x = 0
  private z = 0
  private dx = 1
  private dz = 0

  // +X along the wall or piece of furniture, +Z towards its viewer.
  face(x = 0, z = 0, dx = 1, dz = 0) {
    this.x = x; this.z = z; this.dx = dx; this.dz = dz
  }

  point(x: number, z: number): Point {
    return [this.x + this.dx*x - this.dz*z, this.z + this.dz*x + this.dx*z]
  }

  private vertex(x: number, y: number, z: number, shade: number) {
    this.positions.push(this.x + this.dx*x - this.dz*z, y, this.z + this.dz*x + this.dx*z)
    this.colors.push(this.color.r*shade, this.color.g*shade, this.color.b*shade)
  }

  triangle(a: Vec, b: Vec, c: Vec, color: number) {
    const i = this.positions.length / 3
    this.indices.push(i, i+1, i+2)
    this.color.setHex(color)
    this.vertex(...a, 1); this.vertex(...b, 1); this.vertex(...c, 1)
  }

  // Rectangular face between two posts, wound towards the room.
  private side(x: number, z: number, u: number, v: number, bottom: number, top: number, shade: number) {
    const i = this.positions.length / 3
    this.indices.push(i, i+1, i+2, i, i+2, i+3)
    this.vertex(x, bottom, z, shade*0.68); this.vertex(u, bottom, v, shade*0.68)
    this.vertex(u, top, v, shade); this.vertex(x, top, z, shade)
  }

  panel(left: number, right: number, bottom: number, top: number, z: number, color: number) {
    this.color.setHex(color)
    this.side(left, z, right, z, bottom, top, 1)
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    const l = x-w/2, r = x+w/2, b = y-h/2, t = y+h/2, back = z-d/2, front = z+d/2
    this.color.setHex(color)
    this.side(l, front, r, front, b, t, 0.91)
    this.side(r, front, r, back, b, t, 0.72)
    this.side(r, back, l, back, b, t, 0.82)
    this.side(l, back, l, front, b, t, 0.63)
    const i = this.positions.length / 3
    this.indices.push(i, i+1, i+2, i, i+2, i+3, i+4, i+6, i+5, i+4, i+7, i+6)
    this.vertex(l, t, front, 1); this.vertex(r, t, front, 1)
    this.vertex(r, t, back, 1); this.vertex(l, t, back, 1)
    this.vertex(l, b, front, 0.42); this.vertex(r, b, front, 0.42)
    this.vertex(r, b, back, 0.42); this.vertex(l, b, back, 0.42)
  }

  geometry() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geometry.setIndex(this.indices)
    // The contact-shadow pass reads normals even for unlit materials.
    geometry.computeVertexNormals()
    return geometry
  }

  finish() {
    return new T.Mesh(this.geometry(), new T.MeshBasicMaterial({ vertexColors: true }))
  }
}
