import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createServer } from 'vite'

const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null } })
after(() => vite.close())
const { Batch } = await vite.ssrLoadModule('/src/batch.ts')
const { buildTerrain, Zone } = await vite.ssrLoadModule('/src/terrain.ts')
const { buildBuildings } = await vite.ssrLoadModule('/src/buildings.ts')
const { buildSettlement } = await vite.ssrLoadModule('/src/settlement.ts')
const { buildStreets } = await vite.ssrLoadModule('/src/streets.ts')

const main = { highway: 'tertiary', name: null, surface: 'asphalt', width: 7, path: [[-8000, 0], [8000, 0]] }
const lane = { highway: 'residential', name: null, surface: 'asphalt', width: 5, path: [[40, 0], [40, 60], [110, 60]] }
const village = {
  name: 'Village', sizeMeters: 300, terrain: { cols: 151, rows: 151, resolution: 2, heights: Array(151 ** 2).fill(0) },
  forests: [], forestLeaf: [], trees: [], water: [], wetlands: [], waterways: [], rails: [], platforms: [],
  stations: [], plots: [], lamps: [], grass: [], farmland: [], barriers: [], roads: [main, lane],
  buildings: [{ kind: 'house', footprint: [[-35, 18], [-25, 18], [-25, 27], [-35, 27]] }],
}

function scene(world = village, style = 'European', fixtures) {
  const b = new Batch(style)
  const land = buildTerrain(world, b)
  const { entrances } = buildBuildings(world, land, b)
  const settlement = buildSettlement(world, land, b)
  const before = b.finish().trunks.length
  buildStreets(world, land, b, entrances, fixtures ?? settlement)
  const { tiles, trunks } = b.finish()
  function poses(color, shape = 'box') {
    const result = []
    const stride = shape === 'face' ? 10 : 13
    for (const tile of tiles) {
      const parts = tile.parts[shape]
      if (!parts) continue
      for (let i = 0; i < parts.length; i += stride) {
        if (parts[i + stride - 1] === color) result.push(parts.subarray(i, i + stride))
      }
    }
    return result
  }
  return { land, poses, entrances, trunks: trunks.slice(before) }
}

test('a raised driveway crosses the ditch at the actual front path, with mail and refuse off the path', () => {
  const { land, poses, entrances, trunks } = scene()
  const [x, z] = entrances[0].origin
  const heads = poses(0x302d22)
  assert.equal(heads.length, 2)
  assert.ok(heads.every(p => Math.abs(Math.abs(p[9] - x) - 1.75) < 0.01 && Math.abs(p[11] - 6.3) < 0.01))
  assert.ok(poses(0xb7aa96).some(p => Math.abs(p[9] - x) < 0.01 && p[10] > heads[0][10]))
  for (const color of [0x913a32, 0x305445]) {
    const [post] = poses(color)
    assert.ok(Math.abs(post[9] - x) > 2 && post[11] < z)
    assert.ok(land.zone(post[9], post[11]) & Zone.Building)
    assert.ok(trunks.some((u, i) => i % 3 === 0 && u === post[9] && trunks[i + 1] === post[11]))
  }
  for (let d = 4; d < z - 1; d += 0.5) {
    assert.ok(land.zone(x, d) & Zone.Road)
    for (const offset of [-1, 0, 1]) assert.ok(!(land.zone(x + offset, d) & Zone.Building))
  }
  for (let i = 0; i < trunks.length; i += 3) {
    assert.ok(Math.abs(trunks[i + 1]) > 3.5 + trunks[i + 2])
    assert.ok(Math.abs(trunks[i] - x) > 1.2 + trunks[i + 2])
  }
})

test('hectometre spacing survives clipping and short survey segments; yield sign, mirror and pavement follow the lane', () => {
  const roads = [{ ...main, path: [[-8000, 0], [-32, 0], [-32, 0], [16, 0], [8000, 0]] }, lane]
  const { poses, land } = scene({ ...village, roads })
  const markers = poses(0xff6945).map(p => Math.round(p[9]) + 0).sort((a, b) => a - b)
  assert.deepEqual(markers, [-100, -100, 0, 0, 100, 100])
  const [sign] = poses(0xf7cb36, 'face')
  assert.ok(sign[0] > 40 && sign[1] > sign[7] && sign[2] > 4, 'inverted triangle on the right approaching the junction')
  const [mirror] = poses(0xabc8d0, 'blob')
  assert.ok(mirror[9] < 40 && mirror[11] > 60, 'outside the bend')
  const slabs = poses(0x9e5947)
  assert.ok(slabs.some(p => p[9] > 42.5 && p[11] > 15 && p[11] < 50))
  assert.ok(land.zone(44.2, 30) & Zone.Road)
  assert.ok(poses(0x524c32).length < 210, 'no subdivision outside the map')
})

test('barriers, power, survey sites, fences, lamps, rail, water and reserved paths beat invented hardware', () => {
  const world = { ...village, barriers: [{ path: [[-45, 10], [-20, 10]], kind: 'fence', height: 1 }],
    rails: [{ path: [[100, -30], [100, 30]], electrified: false }],
    waterways: [{ path: [[-100, -35], [-100, 35]], width: 4 }],
    powerLines: [[[43, 8], [51, 8]]], landmarks: [{ x: 36.5, z: 63.5, kind: 'mast' }],
    trees: [[0, 5.35]] }
  const { poses, trunks } = scene(world, 'European', { poles: [[0, 4, -5.35]], walls: [[[43, 21], [43, 38]]] })
  assert.equal(trunks.length, 0)
  assert.equal(poses(0x302d22).length, 0)
  assert.ok(!poses(0x9e5947).some(p => p[9] > 42 && p[9] < 44 && p[11] > 21 && p[11] < 38))
  assert.ok(poses(0x524c32).every(p => Math.abs(Math.abs(p[9]) - 100) > 3))
})

test('historic and depopulated streets retain access without modern fixtures; Polish props stay local', () => {
  for (const style of ['Heritage', 'Abandoned', 'Rewilded']) {
    const { poses } = scene(village, style)
    assert.equal(poses(0x302d22).length, 2)
    for (const color of [0xff6945, 0x913a32, 0x305445, 0x9e5947]) assert.equal(poses(color).length, 0)
    assert.equal(poses(0xabc8d0, 'blob').length, 0)
  }
  for (const {poses,trunks} of [scene({...village,lat:60}),scene(village,'Nordic')]) {
    assert.equal(poses(0xff6945).length,0,'no Polish distance posts')
    assert.equal(poses(0xf7cb36,'face').length,0,'no Polish priority signs')
    assert.ok(poses(0x9e5947).length>0,'unmarked pavement is not region-specific')
    for (let i=2;i<trunks.length;i+=3) assert.ok(Math.abs(trunks[i]-0.16)<1e-6,'only the culvert heads are solid')
  }
})

test('Miały: repeatable street furniture clears all surveyed carriageways and door thresholds', () => {
  const world = JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
  const { trunks, entrances, poses } = scene(world)
  assert.deepEqual(trunks, scene(world).trunks)
  assert.ok(poses(0x913a32).length && poses(0x305445).length && poses(0x302d22).length)
  for (let i = 0; i < trunks.length; i += 3) {
    const x = trunks[i], z = trunks[i + 1], radius = trunks[i + 2]
    for (const { origin } of entrances) assert.ok(Math.hypot(x - origin[0], z - origin[1]) > radius + 1)
    for (const { path, width } of world.roads) for (let j = 1; j < path.length; j++) {
      const [u, v] = path[j - 1], dx = path[j][0] - u, dz = path[j][1] - v
      const t = Math.max(0, Math.min(1, ((x - u) * dx + (z - v) * dz) / (dx * dx + dz * dz || 1)))
      assert.ok(Math.hypot(x - u - dx * t, z - v - dz * t) > width / 2 + radius)
    }
  }
})
