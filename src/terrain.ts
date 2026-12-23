import type { Batch, Vec } from './batch'
import { random, type Height, type Point, type World } from './world'
import { Grid, Zone, clamp } from './land/grid'
import { buildTransport } from './land/transport'
import { smoothRails, type TrainRoute } from './land/rail'
import { frozenWater, iceSheet, seasonalGround } from './seasons'

export { Zone }
export interface Deck {
  start: Point
  end: Point
  halfWidth: number
  y: number
}
export interface Land {
  height: Height
  heights: Float32Array
  ice?: Uint8Array
  zone: (x: number, z: number) => number
  reservePath: (a: Point, b: Point, radius: number) => void
  reserveBuilding: (a: Point, b: Point, radius: number) => void
  decks: Deck[]
  routes: TrainRoute[]
  deck: (a: Point, c: Point, halfWidth: number, y: number) => void
}

const PALETTE = {
  meadow: [0x788e48, 0xb9bd70], grass: [0x759650, 0xa2bb66],
  forest: [0x435f3b, 0x88934f], marsh: [0x616d42, 0xa3a25b],
  farm: [0xb69b53, 0xe2c677], bank: [0x867958, 0xc3b27e],
  water: [0x316976, 0x70a798],
}
const SHORE = 5
const BANK = 18

export function buildTerrain(world: World, b: Batch): Land {
  const { cols, rows, resolution, heights: dem } = world.terrain
  const grid = new Grid(cols, rows, resolution)
  world = {...world, rails:smoothRails(world.rails,grid)}
  const grade = Float32Array.from(dem)
  const scratch = new Float32Array(grid.length)
  // The source DEM is quantised in whole metres. Filter the steps, then take a
  // wider average for railway embankments and the longitudinal stream profile.
  smooth(grid, grade, scratch, 4)
  const valley = grade.slice()
  smooth(grid, valley, scratch, 15)
  const { shore, level } = mapWater(world, grid, grade, valley)
  const ice = b.season==='winter' ? frozenWater(world,grid,shore) : undefined
  const {zone, reservePath, reserveBuilding} = mapZones(world, grid, grid.sample(shore))
  const corridor = scratch.fill(0)
  for (const { path, width } of world.roads) {
    grid.stroke(path, width / 2 + 5, (i, d) => {
      corridor[i] = Math.max(corridor[i], clamp((width / 2 + 5 - d) / 3))
    })
  }
  for (const { path } of world.rails) {
    grid.stroke(path, 13, (i, d) => {
      corridor[i] = Math.max(corridor[i], 2 * clamp((13 - d) / 9))
    })
  }
  const grass = new Uint8Array(grid.length)
  for (const ring of world.grass) grid.fill(ring, i => { grass[i] = 1 })
  const ground = new Float32Array(grid.length)
  const heights = new Float32Array(grid.length)
  const colors = new Uint32Array(grid.length)
  const jitter = random(32457)
  for (let row = 0, i = 0; row < rows; row++) {
    const z = row * resolution - grid.halfDepth
    for (let col = 0; col < cols; col++, i++) {
      const x = col * resolution - grid.halfWidth
      const flags = zone(x, z)
      const d = shore[i], water = level[i]
      const route = Math.min(1, corridor[i])
      const rolling = grade[i] + (valley[i] - grade[i]) * Math.max(0, corridor[i] - 1)
      let y = rolling
      grade[i] = rolling
      if (d < BANK) {
        // Cut the channel under the deck, not into the road's elevation profile.
        grade[i] = Math.max(rolling, water + 1.35 - Math.max(0, d) * 0.12)
        if (d < 0) {
          y = water + Math.max(-2.6, d * 0.3)
        } else {
          const blend = clamp(d / BANK)
          const bank = water + Math.min(0.55, d * 0.3)
          y = bank + (rolling - bank) * blend * blend * (3 - 2 * blend)
          if (d < 2 * resolution) y = Math.max(y, water + d * 0.08)
          y += (grade[i] - y) * route * clamp(d / 3.5)
        }
      }
      const patch = noise(x / 33, z / 33) * 0.68 + noise(x / 9, z / 9) * 0.32
      const fleck = jitter() - 0.5
      y += (1 - route) * clamp(d / SHORE) * (patch - 0.5 + fleck * 0.32) * 0.28
      ground[i] = y
      heights[i] = d < 0 ? water : y
      if (flags & (Zone.Road | Zone.Rail)) heights[i] = grade[i] + (flags & Zone.Rail ? 0.17 : 0.08)
      let palette = grass[i] ? PALETTE.grass : PALETTE.meadow
      let tone = patch + fleck * 0.24
      if (flags & Zone.Forest) palette = PALETTE.forest
      if (flags & Zone.Farm) {
        palette = PALETTE.farm
        tone += 0.13 * Math.sin(x * 1.12 + z * 0.23)
      }
      if (flags & Zone.Marsh) palette = PALETTE.marsh
      const base = mix(palette[0], palette[1], clamp(tone))
      const wear = flags & (Zone.Road | Zone.Rail | Zone.Building) ? 0.6 : 0
      const sand = clamp(1 - d / SHORE) * (flags & Zone.Marsh ? 0.35 : 1)
      const soil = Math.max(wear, sand)
      colors[i] = soil ? mix(base, mix(PALETTE.bank[0], PALETTE.bank[1], patch), soil) : base
      // Bake soft contact at foundations into the ground, independent of sun
      // direction and the limited range of the moving shadow camera.
      if (b.season!=='summer' && d>0) {
        const cover = seasonalGround(b,zone,x,z,flags,clamp(tone))
        const rise = cover.depth * clamp(d/2) * (1-route)
        colors[i] = mix(colors[i],cover.color,cover.weight)
        ground[i] += rise
        heights[i] += rise
      }
      const adjacent = zone(x-2,z) | zone(x+2,z) | zone(x,z-2) | zone(x,z+2)
      if ((flags | adjacent) & Zone.Building) {
        colors[i] = mix(colors[i],0x342e21,flags & Zone.Building ? 0.46 : 0.17)
      }
    }
  }
  b.level = 0
  b.ground(ground, colors, cols, rows, resolution)
  drawWater(b, grid, shore, level)
  if (ice) {
    iceSheet(b,grid,level,ice)
    for (let i=0; i<ice.length; i++) if (ice[i]) heights[i] = Math.max(heights[i],level[i]+0.052)
  }
  const routes = buildTransport(world, b, grid, grid.sample(grade), grid.sample(shore), zone, heights)
  const decks: Deck[] = []
  function deck(start: Point, end: Point, halfWidth: number, y: number) {
    decks.push({start,end,halfWidth,y})
    reservePath(start,end,halfWidth)
  }
  return { height:grid.sample(heights), heights, ice, zone, reservePath, reserveBuilding, decks, deck, routes }
}

function mapZones(world: World, terrain: Grid, bankDistance: Height) {
  const scale = Math.min(4, Math.max(1, Math.ceil(terrain.step / 0.5)))
  const grid = new Grid((terrain.cols - 1) * scale + 1, (terrain.rows - 1) * scale + 1, terrain.step / scale)
  const flags = new Uint8Array(grid.length)
  for (const ring of world.forests) grid.fill(ring, i => { flags[i] |= Zone.Forest })
  for (const ring of world.wetlands) grid.fill(ring, i => { flags[i] |= Zone.Marsh })
  for (const ring of world.farmland) grid.fill(ring, i => { flags[i] |= Zone.Farm })
  for (const { footprint } of world.buildings) grid.fill(footprint, i => { flags[i] |= Zone.Building })
  // Use the rendered bank contour for plant exclusion and crossing placement.
  // Restrict sampling to the vicinity of mapped shorelines, not an entire city.
  function bank(i: number) {
    const d = bankDistance(i%grid.cols*grid.step-grid.halfWidth,Math.floor(i/grid.cols)*grid.step-grid.halfDepth)
    if (d<=0) flags[i] |= Zone.Water
    else flags[i] &= ~Zone.Water
    if (Math.abs(d)<=SHORE) flags[i] |= Zone.Shore
  }
  for (const ring of world.water) grid.fill(ring, i => { flags[i] |= Zone.Water })
  for (const ring of world.water) grid.stroke(ring,SHORE+3,bank,true)
  for (const {path,width} of world.waterways) grid.stroke(path,width/2+SHORE+3,bank)
  for (const { path, width } of world.roads) grid.stroke(path, width / 2 + 1, i => { flags[i] |= Zone.Road })
  for (const { path } of world.rails) grid.stroke(path, 3, i => { flags[i] |= Zone.Rail })
  for (const { path, area } of world.platforms) {
    if (area) grid.fill(path, i => { flags[i] |= Zone.Rail })
    grid.stroke(path, area ? 0.8 : 2.4, i => { flags[i] |= Zone.Rail }, area)
  }
  function reservePath(a: Point, b: Point, radius: number) {
    grid.stroke([a,b], radius, i => { flags[i] |= Zone.Road })
  }
  function reserveBuilding(a: Point, b: Point, radius: number) {
    grid.stroke([a,b], radius, i => { flags[i] |= Zone.Building })
  }
  function zone(x: number, z: number) {
    const col = Math.round((x + grid.halfWidth) / grid.step)
    const row = Math.round((z + grid.halfDepth) / grid.step)
    if (col < 0 || col >= grid.cols || row < 0 || row >= grid.rows) return 0
    return flags[row * grid.cols + col]
  }
  return {zone,reservePath,reserveBuilding}
}

function smooth(grid: Grid, field: Float32Array, scratch: Float32Array, metres: number) {
  const radius = Math.round(metres / grid.step)
  if (!radius) return
  const { cols, rows } = grid
  function blur(source: Float32Array, target: Float32Array, count: number, stride: number, lines: number, offset: number) {
    for (let line = 0; line < lines; line++) {
      const start = line * offset
      let sum = 0, left = 0, right = 0
      for (let i = 0; i < count; i++) {
        while (right < count && right <= i + radius) sum += source[start + stride * right++]
        if (left < i - radius) sum -= source[start + stride * left++]
        target[start + stride * i] = sum / (right - left)
      }
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    blur(field, scratch, cols, 1, rows, cols)
    blur(scratch, field, rows, cols, cols, 1)
  }
}

function mapWater(world: World, grid: Grid, grade: Float32Array, valley: Float32Array) {
  // Signed metres to the union of lakes and rivers. A single surface avoids
  // overlapping blue strips where channels meet, bend or pass through a lake.
  const shore = new Float32Array(grid.length).fill(BANK)
  const level = new Float32Array(grid.length)
  for (const ring of world.water) {
    let sum = 0, count = 0
    grid.fill(ring, i => { sum += grade[i]; count++ })
    if (!count) continue
    const lake = sum / count - 0.48
    grid.fill(ring, i => { shore[i] = -BANK; level[i] = lake })
    grid.stroke(ring, BANK, (i, distance) => {
      if (distance < Math.abs(shore[i])) {
        shore[i] = shore[i] < 0 ? -distance : distance
        level[i] = lake
      }
    }, true)
  }
  const stream = new Float32Array(grid.length).fill(BANK)
  for (const { path, width } of world.waterways) {
    // Preserve a continuous wetted strip even across the grid's long diagonal.
    const radius = Math.max(grid.step * 0.8, width / 2)
    grid.stroke(path, radius + BANK, (i, d) => { stream[i] = Math.min(stream[i], d - radius) })
  }
  for (let i = 0; i < grid.length; i++) {
    // Keep mapped centrelines intact. Two noisefields move the lake margin by
    // at most 2 m (one source sample) to form small inlets and gravel spits.
    if (Math.abs(shore[i]) < SHORE) {
      const x = (i%grid.cols)*grid.step, z = Math.floor(i/grid.cols)*grid.step
      shore[i] += (noise(x/7,z/7)*3 + noise(x/3,z/3)-2)*(1-Math.abs(shore[i])/SHORE)
    }
    if (stream[i] >= BANK) continue
    level[i] += (valley[i] - 0.68 - level[i]) * clamp(shore[i] / BANK)
    shore[i] = Math.min(shore[i], stream[i])
  }
  return { shore, level }
}

function drawWater(b: Batch, grid: Grid, shore: Float32Array, level: Float32Array) {
  const { step, cols, rows } = grid
  const jitter = random(5217)
  for (let row = 0; row < rows - 1; row++) {
    const z = row * step - grid.halfDepth
    for (let col = 0; col < cols - 1; col++) {
      const i = row * cols + col
      const edge = Math.min(shore[i], shore[i + 1], shore[i + cols], shore[i + cols + 1])
      if (edge >= 0) continue
      const x = col * step - grid.halfWidth
      const a: Vec = [x, level[i], z], c: Vec = [x + step, level[i + cols + 1], z + step]
      const shallows = 0.8 * clamp(1 + edge / 14) + 0.16 * noise(x / 19, z / 7)
      b.water(a, [x, level[i + cols], z + step], c, mix(PALETTE.water[0], PALETTE.water[1], shallows + jitter() * 0.04))
      b.water(a, c, [x + step, level[i + 1], z], mix(PALETTE.water[0], PALETTE.water[1], shallows + jitter() * 0.04))
      // Broken wind streaks only in open water, short enough to follow the local slope.
      if (edge < -3 && jitter() < 0.14) {
        const y = level[i]+0.035
        const reach = step*(0.14 + jitter()*0.43)
        b.tri([x,y,z],[x+reach,y,z+0.12],[x+reach*0.68,y,z+0.16],0x97c7bc)
      }
    }
  }
}

function mix(a: number, b: number, t: number) {
  const r = (a >> 16) + ((b >> 16) - (a >> 16)) * t
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t
  const blue = (a & 255) + ((b & 255) - (a & 255)) * t
  return (r << 16) | (g << 8) | blue
}

function lattice(x: number, z: number) {
  const n = Math.imul(x, 374761393) + Math.imul(z, 668265263)
  return (Math.imul(n ^ (n >>> 13), 1274126177) >>> 0) / 4294967296
}

function noise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const u = x - i, v = z - j
  const a = lattice(i, j) * (1 - u) + lattice(i + 1, j) * u
  const b = lattice(i, j + 1) * (1 - u) + lattice(i + 1, j + 1) * u
  return a + (b - a) * v
}
