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
const { buildSurvey } = await vite.ssrLoadModule('/src/survey.ts')
const { buildYards } = await vite.ssrLoadModule('/src/yards.ts')

const village = {
  name: 'Village', sizeMeters: 400, terrain: { cols: 201, rows: 201, resolution: 2, heights: Array(201 ** 2).fill(0) },
  forests: [], forestLeaf: [], trees: [], water: [], wetlands: [], waterways: [], rails: [], platforms: [],
  stations: [], plots: [], lamps: [], grass: [], farmland: [], barriers: [],
  buildings: [-120, -60, 35, 115].map(x => ({ kind: 'house', footprint: [[x, 21], [x + 9, 21], [x + 9, 30], [x, 30]] })),
  roads: [{ highway: 'tertiary', name: 'Main', surface: 'asphalt', width: 7, path: [[-6000, 0], [6000, 0]] }],
}

function scene(world, reserve) {
  const b = new Batch('European')
  const land = buildTerrain(world, b)
  buildBuildings(world, land, b)
  reserve?.(land)
  const before = b.finish().trunks.length
  buildSettlement(world, land, b)
  const roadside = b.finish().trunks.slice(before)
  buildYards(world, land, b)
  buildSurvey(world, land, b)
  const { tiles, trunks } = b.finish()
  function instances(shape, color) {
    const poses = []
    for (const tile of tiles) {
      const packed = tile.parts[shape]
      if (!packed) continue
      for (let i = 0; i < packed.length; i += 13) {
        if (packed[i + 12] === color) poses.push(packed.subarray(i, i + 13))
      }
    }
    return poses
  }
  return { roadside, trunks, instances, land }
}

const near = (a, b) => Math.abs(a - b) < 0.001

test('Miały: chapel survives other passes; church street has a stop, a cross and distribution wires', () => {
  const world = JSON.parse(gunzipSync(readFileSync('public/mialy.json.gz')))
  const { instances, trunks } = scene(world)
  const shrine = world.landmarks.find(p => p.kind === 'wayside_shrine')
  assert.ok(trunks.some((x, i) => i % 3 === 0 && near(x, shrine.x) && near(trunks[i + 1], shrine.z)), 'mapped chapel')
  const church = world.buildings.find(b => b.kind === 'church').footprint[0]
  const close = p => Math.hypot(p[9] - church[0], p[11] - church[1]) < 140
  assert.ok(instances('box', 0x28578a).some(p => close(p) && Math.hypot(p[0], p[2]) > 3), 'shelter roof')
  assert.ok(instances('box', 0x603a29).some(p => close(p) && p[4] > 3), 'roadside cross')
  assert.ok(instances('box', 0x75847d).some(p => p[4] > 1), 'pole transformer')
  assert.ok(instances('wire', 0x3c3936).some(close), 'local distribution')
  assert.ok(instances('box', 0xc83526).some(p => p[4] > 1), 'hydrants')
  const drains = instances('box', 0x4a4530)
  assert.ok(drains.length >= 10 && drains.length <= 40, 'bounded ditch beds')
  for (const slab of instances('box', 0xa58c69)) {
    const mouths = drains.filter(p => Math.hypot(p[9] - slab[9], p[11] - slab[11]) < 3)
    assert.equal(mouths.length, 2, 'two exposed ends of the culvert')
    assert.ok(mouths.every(p => p[10] < slab[10] - 0.2))
  }
})

test('survey points take precedence, stop moves off the road, and a mapped line gets no parallel copy', () => {
  const world = { ...village, busStops: [{ x: 0, z: 0, shelter: true }],
    landmarks: [{ kind: 'wayside_shrine', x: -67, z: -7 }, { kind: 'wayside_cross', x: 41, z: -7 },
      { kind: 'fire_hydrant', x: 75, z: 7 }, { kind: 'bus_stop', x: 0, z: 0 }, { kind: 'transformer', x: -190, z: 18 }],
    powerLines: [{ path: [[-190, 18], [190, 18]], voltage: 15000 }] }
  const { instances } = scene(world)
  const stops = instances('box', 0x28578a).filter(p => Math.hypot(p[0], p[2]) > 3)
  assert.equal(stops.length, 1)
  assert.ok(near(stops[0][9], 0) && Math.abs(stops[0][11]) > 5)
  const crosses = instances('box', 0x603a29).filter(p => p[4] > 3)
  assert.deepEqual(crosses.map(p => [p[9], p[11]]), [[41, -7]])
  const shrines = instances('box', 0x374c60)
  assert.deepEqual(shrines.map(p => [p[9], p[11]]), [[-67, -7]])
  const hydrants = instances('box', 0xc83526).filter(p => p[4] > 1)
  assert.ok(hydrants.some(p => near(p[9], 75) && near(p[11], 7)))
  assert.ok(!hydrants.some(p => Math.abs(p[9] - 75) > 0.1 && Math.abs(p[9] - 75) < 110))
  const wires = instances('wire', 0x3c3936)
  assert.ok(wires.length && wires.every(p => Math.abs(p[11] - 18) < 1.3))
  const tanks = instances('box', 0x75847d)
  assert.equal(tanks.length, 1)
  assert.ok(Math.hypot(tanks[0][9] + 190, tanks[0][11] - 18) < 1, 'transformer on the mapped support')
})

test('repeat generation preserves sag, attachments and clearances at rail, water and reserved door paths', () => {
  const world = { ...village,
    rails: [{ path: [[80, -110], [80, 110]], electrified: false }],
    waterways: [{ path: [[-80, -150], [-80, 150]], width: 5 }] }
  const reserve = land => land.reservePath([0, -16], [0, 16], 1.2)
  const first = scene(world, reserve), next = scene(world, reserve)
  assert.deepEqual(first.roadside, next.roadside)
  const wires = first.instances('wire', 0x3c3936)
  assert.deepEqual(wires, next.instances('wire', 0x3c3936))
  assert.ok(wires.some(p => p[7] > 0.15) && wires.some(p => p[7] < -0.15), 'wires sag between poles')
  const { roadside, land } = first
  for (let i = 0; i < roadside.length; i += 3) {
    const x = roadside[i], z = roadside[i + 1], radius = roadside[i + 2]
    assert.ok(Math.abs(x) + radius < 200 && Math.abs(z) + radius < 200)
    assert.ok(!(land.zone(x, z) & (Zone.Road | Zone.Rail | Zone.Water)))
    assert.ok(Math.abs(x) > radius + 1.2 && Math.abs(z) > radius + 3.5)
  }
})

test('no invented rural hardware in an urban block or outside Poland', () => {
  const blocks = village.buildings.map(h => ({ ...h, kind: 'block', levels: 5 }))
  for (const world of [{ ...village, buildings: blocks }, { ...village, lat: 60, lon: 24 }]) {
    assert.equal(scene(world).roadside.length, 0)
  }
})
