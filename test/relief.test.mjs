import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } })
after(() => vite.close())
const { Batch } = await vite.ssrLoadModule('/src/batch.ts')
const { buildTerrain } = await vite.ssrLoadModule('/src/terrain.ts')
const { environmentGrid } = await vite.ssrLoadModule('/src/simulation/environment.ts')

const half = 100, step = 2, cols = 101
const square = [[-100,-100], [100,-100], [100,100], [-100,100]]
function scene(elevation, features = {}) {
  const heights = []
  for (let z = -half; z <= half; z += step) {
    for (let x = -half; x <= half; x += step) heights.push(elevation(x, z))
  }
  const world = {
    sizeMeters: 200, terrain: { cols, rows: cols, resolution: step, heights },
    forests: [], farmland: [], wetlands: [], grass: [], water: [], waterways: [],
    roads: [], rails: [], stations: [], platforms: [], buildings: [], ...features,
  }
  const batch = new Batch('European')
  const land = buildTerrain(world, batch)
  const { ground, tiles } = batch.finish()
  return { land, ground, tiles }
}

function slabs(tiles) {
  return tiles.reduce((count, tile) => count + (tile.parts.blob?.length ?? 0) / 13, 0)
}

test('flat settlements keep only fine ground jitter; gentle slopes carry wind ridges, not rock faces', () => {
  const flat = scene(() => 0)
  assert.ok(flat.ground.heights.every(y => Math.abs(y) < 0.2))
  assert.equal(slabs(flat.tiles), 0)
  const rolling = scene(x => x * 0.08)
  assert.equal(slabs(rolling.tiles), 0)
  let raised = 0, lowered = 0
  for (let z = -70; z <= 70; z += step) for (let x = -70; x <= 70; x += step) {
    const offset = rolling.land.height(x,z) - flat.land.height(x,z) - x * 0.08
    if (offset > 0.3) raised++
    if (offset < -0.3) lowered++
    assert.ok(Math.abs(offset) < 0.7)
  }
  assert.ok(raised > 50 && lowered > 50)
})

test('steep beds form repeatable benches, eroded cuts and bounded rock batches on the shared terrain', () => {
  const slope = x => 0.42 * x
  const { ground, land, tiles } = scene(slope)
  const replay = scene(slope)
  assert.deepEqual(replay.ground, ground)
  assert.deepEqual(replay.tiles, tiles)
  assert.deepEqual(land.heights, ground.heights)
  assert.ok(slabs(tiles) > 0 && slabs(tiles) < cols * cols / 3)
  assert.ok(tiles.length <= 6 * 6)
  const flat = scene(() => 0)
  let scarps = 0, benches = 0, cuts = 0, exposed = 0
  for (let z = -70; z <= 70; z += step) for (let x = -70; x <= 70; x += step) {
    const y = land.height(x,z)
    const rise = land.height(x + step,z) - y
    if (rise > 1.65) scarps++
    if (Math.abs(rise) < 0.4) benches++
    if (y - slope(x) - flat.land.height(x,z) < -1.26) cuts++
    const i = (z + half) / step * cols + (x + half) / step
    const color = ground.colors[i]
    if ((color >> 16) > ((color >> 8) & 255) + 10) exposed++
    assert.ok(Math.abs(land.level[i] - (y - 1)) < 1e-5)
  }
  assert.ok(scarps > 100 && benches > 100 && cuts > 10 && exposed > 100)
})

test('a shallow concavity deepens in both navigation and simulation retention', () => {
  const bowl = (x,z) => Math.min(0.95, (x*x + z*z) / 180)
  const natural = scene(bowl), managed = scene(bowl, { pitches: [square] })
  assert.ok(natural.land.height(0,0) < managed.land.height(0,0) - 0.1)
  function retention({ ground }) {
    const grid = environmentGrid({ ...ground, zones: new Uint8Array(cols * cols) })
    return grid.retention[Math.floor(grid.retention.length / 2)]
  }
  assert.ok(retention(natural) > retention(managed) + 0.05)
})

test('surveyed grades, narrow foundations, banks and bridge spans do not pick up neighbouring rock', () => {
  const features = {
    roads: [{ path: [[-100,-25], [100,-25]], width: 6, surface: 'asphalt', highway: 'primary' }],
    rails: [{ path: [[-100,29], [100,29]], electrified: false }],
    waterways: [{ path: [[0,-100], [0,100]], width: 8 }],
    buildings: [{ footprint: [[59,59], [63,59], [63,65], [59,65]] }],
    water: [[[-80,50],[-56,50],[-56,72],[-80,72]]],
  }
  const slope = (x,z) => x * 0.35 + z * 0.13
  const natural = scene(slope, features)
  const managed = scene(slope, { ...features, pitches: [square] })
  assert.ok(natural.land.bridges.length > 0)
  assert.deepEqual(natural.land.bridges, managed.land.bridges)
  assert.deepEqual(natural.land.routes, managed.land.routes)
  assert.deepEqual(natural.land.shore, managed.land.shore)
  assert.notDeepEqual(natural.ground.heights, managed.ground.heights)
  for (let i = 0; i < cols * cols; i++) {
    const x = i % cols * step - half, z = Math.floor(i / cols) * step - half
    if (natural.land.shore[i] < 18 || Math.abs(z + 25) <= 5 || Math.abs(z - 29) <= 4 ||
        (x >= 58 && x <= 64 && z >= 58 && z <= 66) || Math.max(Math.abs(x), Math.abs(z)) === half) {
      assert.equal(natural.ground.heights[i], managed.ground.heights[i])
      assert.equal(natural.land.heights[i], managed.land.heights[i])
      assert.equal(natural.land.level[i], managed.land.level[i])
    }
  }
})
