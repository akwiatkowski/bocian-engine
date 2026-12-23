import type { Height, Ring } from '../world'

export const enum Zone {
  Forest = 1, Water = 2, Marsh = 4, Road = 8, Building = 16, Shore = 32, Farm = 64, Rail = 128,
}

export function clamp(t: number) {
  return Math.max(0, Math.min(1, t))
}

// Both the elevation and the finer occupancy raster have a sample at each corner.
export class Grid {
  readonly halfWidth: number
  readonly halfDepth: number
  readonly length: number

  constructor(readonly cols: number, readonly rows: number, readonly step: number) {
    this.halfWidth = (cols - 1) * step / 2
    this.halfDepth = (rows - 1) * step / 2
    this.length = cols * rows
  }

  sample(field: Float32Array): Height {
    const { cols, rows, step, halfWidth, halfDepth } = this
    return (x, z) => {
      const u = Math.max(0, Math.min(cols - 1, (x + halfWidth) / step))
      const v = Math.max(0, Math.min(rows - 1, (z + halfDepth) / step))
      const col = Math.min(cols - 2, Math.floor(u))
      const row = Math.min(rows - 2, Math.floor(v))
      const i = row * cols + col
      const a = field[i] + (field[i + 1] - field[i]) * (u - col)
      const b = field[i + cols] + (field[i + cols + 1] - field[i + cols]) * (u - col)
      return a + (b - a) * (v - row)
    }
  }

  fill(ring: Ring, visit: (i: number) => void) {
    const { cols, rows, step, halfWidth, halfDepth } = this
    let min = halfDepth, max = -halfDepth
    for (const [, z] of ring) {
      min = Math.min(min, z)
      max = Math.max(max, z)
    }
    const crossings: number[] = []
    const start = Math.max(0, Math.ceil((min + halfDepth) / step))
    const end = Math.min(rows, Math.ceil((max + halfDepth) / step))
    for (let row = start; row < end; row++) {
      const z = row * step - halfDepth
      crossings.length = 0
      for (let j = 0, k = ring.length - 1; j < ring.length; k = j++) {
        const [ax, az] = ring[k], [bx, bz] = ring[j]
        if ((az > z) !== (bz > z)) crossings.push(ax + (bx - ax) * (z - az) / (bz - az))
      }
      crossings.sort((a, b) => a - b)
      for (let j = 0; j < crossings.length; j += 2) {
        const left = Math.max(0, Math.ceil((crossings[j] + halfWidth) / step))
        const right = Math.min(cols, Math.ceil((crossings[j + 1] + halfWidth) / step))
        for (let i = left; i < right; i++) visit(row * cols + i)
      }
    }
  }

  // Clip each scanline to the capsule's neighbourhood, not the segment's bounding box:
  // a diagonal railway can run for kilometres in either direction outside the map.
  stroke(path: Ring, radius: number, visit: (i: number, distance: number) => void, closed = false) {
    const { cols, rows, step, halfWidth, halfDepth } = this
    for (let j = closed ? 0 : 1; j < path.length; j++) {
      const [x, z] = path[j ? j - 1 : path.length - 1], [bx, bz] = path[j]
      const dx = bx - x, dz = bz - z
      const length2 = dx * dx + dz * dz
      if (!length2 || Math.min(x, bx) > halfWidth + radius || Math.max(x, bx) < -halfWidth - radius) continue
      const first = Math.max(0, Math.ceil((Math.min(z, bz) - radius + halfDepth) / step))
      const last = Math.min(rows - 1, Math.floor((Math.max(z, bz) + radius + halfDepth) / step))
      for (let row = first; row <= last; row++) {
        const rz = row * step - halfDepth - z
        const a = dz ? dx * clamp((rz - radius) / dz) : 0
        const b = dz ? dx * clamp((rz + radius) / dz) : dx
        const left = Math.max(0, Math.ceil((x + Math.min(a, b) - radius + halfWidth) / step))
        const right = Math.min(cols - 1, Math.floor((x + Math.max(a, b) + radius + halfWidth) / step))
        for (let col = left; col <= right; col++) {
          const rx = col * step - halfWidth - x
          const t = clamp((rx * dx + rz * dz) / length2)
          const d2 = (rx - t * dx) ** 2 + (rz - t * dz) ** 2
          if (d2 <= radius * radius) visit(row * cols + col, Math.sqrt(d2))
        }
      }
    }
  }
}
