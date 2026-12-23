import type { Batch } from './batch'
import { clamp, type Grid, Zone } from './land/grid'
import type { Land } from './terrain'
import type { Ring, World } from './world'

const PROTECTED = Zone.Building | Zone.Road | Zone.Rail | Zone.Water | Zone.Marsh | Zone.Farm

// Reuse the spent corridor raster. Protect a full cell diagonal so interpolation
// under a narrow footprint or a diagonal track cannot pick up a raised corner.
function clearance(world: World, grid: Grid, weight: Float32Array, bank: number) {
  weight.fill(1)
  const margin = Math.SQRT2 * grid.step
  function protect(path: Ring, radius: number, closed = false) {
    const start = radius + margin
    grid.stroke(path, start + 8, (i, d) => {
      weight[i] = Math.min(weight[i], clamp((d - start) / 8))
    }, closed)
  }
  for (const {path, width} of world.roads) protect(path, width / 2 + 1)
  for (const {path} of world.rails) protect(path, 13)
  for (const {path, area} of world.platforms) protect(path, area ? 0.8 : 2.4, area)
  for (const {footprint} of world.buildings) protect(footprint, 2, true)
  for (const ring of world.water) protect(ring, bank, true)
  for (const {path, width} of world.waterways) protect(path, bank + Math.max(width / 2, grid.step * 0.8))
  for (const ring of world.pitches ?? []) {
    grid.fill(ring, i => { weight[i] = 0 })
    protect(ring, 0, true)
  }
}

// Model B, in metres. Infer landforms from the filtered DEM, never from road
// cuts, lake beds or the ground's centimetre-scale colour and height jitter.
export function addRelief(world: World, grid: Grid, b: Batch, grade: Float32Array,
  land: Pick<Land, 'heights' | 'level' | 'shore' | 'zone'>, weight: Float32Array, bank: number) {
  const {cols, rows, step} = grid
  const {heights: ground, colors} = b.surface
  const radius = Math.max(1, Math.round(8 / step))
  const span = 2 * radius * step
  clearance(world, grid, weight, bank)
  for (let row = radius; row < rows - radius; row++) {
    const z = row * step - grid.halfDepth
    for (let col = radius; col < cols - radius; col++) {
      const i = row * cols + col
      if (!weight[i] || land.shore[i] < bank) continue
      const x = col * step - grid.halfWidth
      const flags = land.zone(x, z)
      if (flags & PROTECTED) continue
      const west = grade[i-radius], east = grade[i+radius]
      const north = grade[i-radius*cols], south = grade[i+radius*cols]
      const dx = (east - west) / span, dz = (south - north) / span
      const slope = Math.sqrt(dx * dx + dz * dz)
      const hollow = (west + east + north + south) / 4 - grade[i]
      if (slope < 0.018 && Math.abs(hollow) < 0.09) continue
      const edge = Math.min(col, row, cols-1-col, rows-1-row) - radius + 1
      const strength = weight[i] * clamp(edge * step / 10)
      const grain = noise(x / 6, z / 6)
      const drift = noise(x / 52, z / 52)
      const rock = clamp((slope - 0.13) / 0.24)
      const basin = clamp((hollow - 0.09) / 0.45)
      let shift = -basin * (0.25 + 0.38 * drift)
      let color = mix(colors[i], 0x645439, basin * 0.48)

      // Wind-packed ridges prefer gently rising, well-drained patches. Bend
      // the crests together and leave a shorter slip face to leeward.
      const sand = clamp((drift - 0.47) * 4) * clamp((slope - 0.018) / 0.04)
        * clamp((0.18 - slope) / 0.08) * (1 - basin)
      if (sand) {
        const phase = x * 0.27 + z * 0.09 + 3 * noise(x / 29, z / 21)
        const crest = Math.sin(phase) - 0.24 * Math.sin(2 * phase)
        shift += sand * crest * 0.49
        color = mix(color, mix(0x9c774b, 0xe7cd90, clamp(0.52 + crest * 0.35 + (grain - 0.5) * 0.4)),
          sand * (flags & Zone.Forest ? 0.34 : 0.73))
      }

      // Cut rills along the fall line; converging slopes incise more deeply.
      const erosion = clamp((slope - 0.045) / 0.17)
      if (erosion) {
        // Smooth a narrow noise band along the local slope. Projecting the
        // world position onto a changing slope would shear distant rills.
        const u = x / 6, v = z / 6, du = dx / slope, dv = dz / slope
        const channel = (noise(u-du, v-dv) + 2 * grain + noise(u+du, v+dv)) / 4
        const rill = clamp(1 - Math.abs(channel - 0.5) * 9)
        const cut = erosion * rill * (0.28 + 0.36 * basin)
        shift -= cut
        color = mix(color, 0x765034, cut)
      }

      // Resistant beds make benches separated by a short scarp. Colour follows
      // the same gently warped bedding planes, not raster rows or render tiles.
      if (rock) {
        const bed = grade[i] / 4.8 + drift * 0.65 + grain * 0.06
        const depth = bed - Math.floor(bed)
        const ledge = clamp((depth - 0.38) / 0.24) - depth
        shift += rock * (3.3 * ledge + (grain - 0.5) * 0.35)
        const stone = mix(0x615953, 0xb5aa92, grain)
        const seam = clamp(1 - Math.abs(depth - 0.48) * 9)
        const earth = mix(mix(0x825239, 0xd3a46f, depth), stone, seam)
        color = mix(color, earth, rock * (0.58 + 0.4 * grain))
        // Low, embedded slabs along strike. Thin by area on finer DEMs.
        if (strength * rock > 0.46 && lattice(col, row) < Math.min(0.16, step * step / 36) * rock) {
          const yaw = Math.atan2(dx, dz)
          const y = ground[i] + shift * strength
          b.blob(x, y - 0.08, z, 0.58 + grain, 0.28, 0.46, stone, yaw)
          b.blob(x, y + 0.04, z, 0.47 + grain * 0.8, 0.2, 0.34, mix(stone, 0xe2c499, 0.42), yaw)
        }
      }
      ground[i] += strength * shift
      colors[i] = mix(colors[i], color, strength)
      land.heights[i] = ground[i]
      land.level[i] = ground[i] - 1
    }
  }
}

export function mix(a: number, b: number, t: number) {
  const r = (a >> 16) + ((b >> 16) - (a >> 16)) * t
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t
  const blue = (a & 255) + ((b & 255) - (a & 255)) * t
  return (r << 16) | (g << 8) | blue
}

function lattice(x: number, z: number) {
  const n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  return (Math.imul(n ^ (n >>> 13), 1274126177) >>> 0) / 4294967296
}

export function noise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const u = x - i, v = z - j
  const a = lattice(i, j) * (1 - u) + lattice(i + 1, j) * u
  const b = lattice(i, j + 1) * (1 - u) + lattice(i + 1, j + 1) * u
  return a + (b - a) * v
}
