import type { Batch } from './batch'
import { Zone, type Land } from './terrain'
import { inside, random, type World } from './world'

type Random = () => number
type Foliage = [shade: number, leaf: number, sun: number]
interface Species {
  height: number
  spread: number
  crown: number
  girth: number
  bark: number
  foliage: Foliage[]
}

// Crown depth, radius and trunk radius are proportions of the tree's height.
const SPRUCE: Species = {
  height: 17, spread: 0.16, crown: 0.72, girth: 0.017, bark: 0x614737,
  foliage: [[0x20473a, 0x33644c, 0x578155], [0x254942, 0x376859, 0x59866a], [0x284a31, 0x436d41, 0x74964d]],
}
const PINE: Species = {
  height: 19, spread: 0.175, crown: 0.37, girth: 0.016, bark: 0x805740,
  foliage: [[0x2d523d, 0x49764d, 0x719650], [0x285248, 0x417560, 0x639868], [0x345935, 0x577942, 0x889f52]],
}
const BIRCH: Species = {
  height: 14, spread: 0.175, crown: 0.6, girth: 0.012, bark: 0xd9d3ba,
  foliage: [[0x50703b, 0x81a346, 0xb9c75a], [0x486f36, 0x739c43, 0xa6be51]],
}
const OAK: Species = {
  height: 13, spread: 0.315, crown: 0.64, girth: 0.028, bark: 0x604735,
  foliage: [[0x36592d, 0x577f32, 0x88aa42], [0x536434, 0x798735, 0xabb550], [0x355f3f, 0x558743, 0x84a848]],
}
const ALDER: Species = {
  height: 10, spread: 0.27, crown: 0.62, girth: 0.021, bark: 0x56493a,
  foliage: [[0x315b40, 0x52824c, 0x89a958], [0x426644, 0x6a9251, 0x9ab361]],
}
const GRASS = [0x799439, 0x95a848, 0xb0af54, 0xcbb269]
const SEDGE = [0x647c38, 0x8c9f47, 0xa8af55, 0xc1aa62]
const BRACKEN = [0x47692d, 0x607e35, 0x87963f]
const BLOOMS = [0xffedb5, 0xffc635, 0xe7633e, 0x998ad3, 0xfaf2d6]
const STONE = [0x847f71, 0x989082, 0x6b7066, 0x827867]
const TAU = Math.PI * 2
const BLOCKED = Zone.Road | Zone.Building | Zone.Rail
const WET = Zone.Marsh | Zone.Shore

export function buildNature(world: World, land: Land, b: Batch) {
  plantTrees(world, land, b)
  plantGroundCover(world.sizeMeters, land, b)
  b.level = 0
}

function plantTrees(world: World, land: Land, b: Batch) {
  const size = world.sizeMeters
  const half = size / 2
  const place = random(268391)
  const stands = world.forests.map((ring, i) => {
    let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
    for (const [x, z] of ring) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, z)
      bottom = Math.max(bottom, z)
    }
    return { ring, left, right, top, bottom, leaf: world.forestLeaf[i] }
  })

  // Keep the canopy closed on fragmented maps without scaling the tree count
  // linearly all the way up to a completely forested square kilometre.
  let woodland = 0
  for (let z = -half + 5; z < half; z += 10) {
    for (let x = -half + 5; x < half; x += 10) {
      const zone = land.zone(x, z)
      if ((zone & Zone.Forest) && !(zone & (BLOCKED | WET | Zone.Water | Zone.Farm))) woodland += 100
    }
  }
  const step = Math.max(3.55, Math.sqrt(woodland / (0.041 * size * size)))
  // Padded metre grid: mapped trunks reserve the same space as generated ones,
  // but are never rejected just because another mapped tree is close.
  const stride = Math.ceil(size) + 5
  const occupied = new Uint8Array(stride * stride)
  for (const [x, z] of world.trees) plant(x, z, true)
  for (let z = -half; z < half; z += step) {
    for (let x = -half; x < half; x += step) plant(x + step * place(), z + step * place(), false)
  }

  function plant(x: number, z: number, mapped: boolean) {
    if (Math.abs(x) > half || Math.abs(z) > half) return
    const index = (Math.floor(z + half) + 2) * stride + Math.floor(x + half) + 2
    if (!mapped && occupied[index]) return
    const zone = land.zone(x, z)
    if (zone & (BLOCKED | Zone.Water)) return
    const forest = !!(zone & Zone.Forest)
    const wet = !!(zone & WET)
    const grove = patch(x * 0.045, z * 0.045)
    if (!mapped) {
      if (zone & Zone.Farm) return
      let chance = 0.6 + 0.46 * grove
      if (wet) chance = forest ? 0.12 : 0.035
      else if (!forest) {
        const settled = nearby(land, half, x, z, 8) & (Zone.Road | Zone.Building)
        chance = settled ? 0.092 : 0.012 + 0.018 * grove
      }
      if (place() > chance) return
    }

    const rand = random(Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(z * 100), 19349663))
    let needles = 0.12
    if (forest) {
      needles = 0.52
      for (const stand of stands) {
        if (x < stand.left || x > stand.right || z < stand.top || z > stand.bottom) continue
        if (!inside(x, z, stand.ring)) continue
        if (stand.leaf === 'needleleaf') needles = 0.85
        if (stand.leaf === 'broadleaved' || stand.leaf === 'broadleaf') needles = 0.06
        break
      }
    }
    const mix = patch(z * 0.074, -x * 0.074)
    let species: Species
    if (wet) species = ALDER
    else if (rand() < needles + 0.38 * (mix - 0.5)) species = rand() < grove ? PINE : SPRUCE
    else species = rand() < 0.36 ? BIRCH : OAK

    let scale = 0.68 + 0.33 * grove + 0.32 * rand()
    if (!mapped && !forest) scale *= 0.72
    if (!mapped && rand() < 0.13) scale *= 0.5
    const height = species.height * scale
    const radius = height * species.spread * (0.86 + 0.32 * rand())
    if (!mapped && (nearby(land, half, x, z, 1.6) & BLOCKED)) return
    if (nearby(land, half, x, z, radius) & (Zone.Building | Zone.Rail)) return
    for (let row = index - 2 * stride; row <= index + 2 * stride; row += stride) {
      occupied.fill(1, row - 2, row + 3)
    }
    growTree(b, x, land.height(x, z), z, species, height, radius, rand)
  }
}

function nearby(land: Land, half: number, x: number, z: number, radius: number) {
  const d = radius * Math.SQRT1_2
  const west = Math.max(x - d, -half), east = Math.min(x + d, half)
  const north = Math.max(z - d, -half), south = Math.min(z + d, half)
  return land.zone(Math.max(x - radius, -half), z) | land.zone(Math.min(x + radius, half), z)
    | land.zone(x, Math.max(z - radius, -half)) | land.zone(x, Math.min(z + radius, half))
    | land.zone(west, north) | land.zone(east, north) | land.zone(west, south) | land.zone(east, south)
}

// Two crossing scales break up the stands and leave glades and reed-free bays.
function patch(x: number, z: number) {
  return 0.5 + 0.27 * Math.sin(x + Math.sin(z * 1.5)) + 0.23 * Math.sin(z - x * 0.7)
}

function pick(colors: number[], rand: Random) {
  return colors[Math.floor(rand() * colors.length)]
}

function growTree(b: Batch, x: number, y: number, z: number, species: Species, height: number, radius: number, rand: Random) {
  const [shade, leaf, sun] = species.foliage[Math.floor(rand() * species.foliage.length)]
  const trunk = height * species.girth
  const crown = height * species.crown * (0.91 + 0.18 * rand())
  const skirt = y + height - crown
  const yaw = rand() * TAU
  const dx = radius * Math.cos(yaw), dz = radius * Math.sin(yaw)
  b.trunk(x, z, trunk)
  // Put the darkest soil at the trunk and let vertex interpolation soften
  // the edge under the crown. Unlike a decal this follows the actual slope.
  const ground = b.surface
  const i = Math.round(x/ground.spacing + (ground.cols-1)/2)
  const j = Math.round(z/ground.spacing + (ground.rows-1)/2)
  const p = i + j*ground.cols
  const rgb = ground.colors[p]
  ground.colors[p] = (rgb - ((rgb >>> 2) & 0x3f3f3f))
  b.level = 0
  b.cone(x, y + height * 0.45 - 0.2, z, trunk, height * 0.9 + 0.4, species.bark, yaw)
  if (species === SPRUCE) {
    b.cone(x, skirt + 0.28 * crown, z, radius, 0.56 * crown, shade, yaw)
    b.cone(x + dx * 0.06, skirt + 0.52 * crown, z + dz * 0.06, radius * 0.82, crown * 0.56, leaf, yaw + 0.4)
    b.cone(x, skirt + 0.74 * crown, z, radius * 0.55, crown * 0.52, sun, yaw)
  } else {
    b.blob(x, skirt + crown * 0.41, z, radius * 0.94, crown * 0.43, radius * 0.84, shade, yaw)
    b.blob(x + dx * 0.52, skirt + crown * 0.48, z + dz * 0.52, radius * 0.64, crown * 0.34, radius * 0.63, leaf, yaw)
    b.blob(x - dx * 0.15, skirt + crown * 0.72, z - dz * 0.15, radius * 0.74, crown * 0.34, radius * 0.69, sun, yaw + 1)
  }

  // Forks turn around the bole. Their off-centre crowns persist past the
  // distance where the individual limbs and secondary tips disappear.
  for (let i = 0; i < 2; i++) {
    const angle = yaw + 2.15 * (i + 1) + rand() * 0.5
    const reach = radius * (0.57 + 0.18 * rand())
    const ax = Math.cos(angle) * reach, az = Math.sin(angle) * reach
    const fork = skirt + (i * 0.19 + rand() * 0.08) * crown
    b.level = 1
    if (species === SPRUCE) {
      b.cone(x + ax, fork + crown * 0.055, z + az, radius * 0.39, crown * 0.22, leaf, angle)
    } else {
      b.blob(x + ax, fork + crown * 0.28, z + az, radius * 0.57, crown * 0.28, radius * 0.5, leaf, angle)
    }
    b.level = 2
    const limb = trunk * 0.49
    if (species === SPRUCE) {
      b.beam([x, fork + crown * 0.08, z], [x + ax, fork, z + az], limb, limb, species.bark)
      b.cone(x + ax * 1.23, fork + crown * 0.01, z + az * 1.23, radius * 0.28, crown * 0.15, shade, angle)
    } else {
      b.beam([x, fork - crown * 0.13, z], [x + ax, fork + crown * 0.24, z + az], limb, limb, species.bark)
      b.blob(x + ax * 1.17, fork + crown * 0.41, z + az * 1.17, radius * 0.39, crown * 0.18, radius * 0.36, sun, angle)
    }
  }
  if (species === BIRCH) {
    for (let i = 0; i < 3; i++) {
      b.box(x, y + 0.5 + i * 0.73 + rand() * 0.4, z, trunk * (2 - i * 0.14), 0.085, trunk, 0x4c4940, yaw + i)
    }
  } else {
    const angle = yaw + Math.PI
    b.beam([x, skirt - 0.18, z], [x + Math.cos(angle) * trunk * 4, skirt - 0.52, z + Math.sin(angle) * trunk * 4],
      trunk * 0.34, trunk * 0.35, 0x594538)
  }
}

function plantGroundCover(size: number, land: Land, b: Batch) {
  const half = size / 2
  const place = random(80192), rand = random(65431)
  const step = 1.65 // metres between candidate clumps; the patch mask leaves clearings
  for (let row = -half; row < half; row += step) {
    for (let col = -half; col < half; col += step) {
      const x = col + step * place(), z = row + step * place()
      if (x > half || z > half) continue
      const zone = land.zone(x, z)
      if (zone & (BLOCKED | Zone.Farm)) continue
      const wet = !!(zone & WET)
      const forest = !!(zone & Zone.Forest)
      if ((zone & Zone.Water) && !wet) continue
      const cover = patch(x * 0.29, z * 0.29)
      let density = forest ? 0.65 : 0.84
      if (wet) density = 1.2
      if (place() > cover * density) continue
      const y = land.height(x, z)
      const roll = rand()
      if (zone & Zone.Water) {
        if (roll < 0.22) {
          b.level = 2
          b.blob(x, y + 0.028, z, 0.21, 0.024, 0.18, 0x61864a)
          b.blob(x + 0.27, y + 0.03, z + 0.14, 0.13, 0.02, 0.12, 0x87a54f)
        } else reeds(b, x, y, z, rand)
      } else if (roll < (wet ? 0.14 : 0.05)) {
        rocks(b, x, y, z, rand)
      } else if (wet) {
        reeds(b, x, y, z, rand)
      } else if (roll < (forest ? 0.29 : 0.09)) {
        shrubs(b, x, y, z, forest, rand)
      } else {
        const height = 0.2 + 0.45 * cover * rand()
        b.level = 2
        tuft(b, x, y - 0.06, z, height, forest ? BRACKEN : GRASS, 3, rand)
        if (!forest && roll > 0.85) {
          b.box(x, y + height * 0.5, z, 0.024, height, 0.024, 0x66833c)
          b.blob(x, y + height, z, 0.087, 0.062, 0.09, pick(BLOOMS, rand))
        }
      }
    }
  }
}

function shrubs(b: Batch, x: number, y: number, z: number, forest: boolean, rand: Random) {
  const size = 0.45 + rand() * 1.05
  const yaw = rand() * TAU
  b.level = 1
  if (forest && rand() < 0.24) {
    b.cone(x, y + size * 0.66, z, size * 0.71, size * 1.5, 0x345b3a, yaw)
    b.cone(x, y + size * 1.28, z, size * 0.48, size * 1.34, 0x60884a, yaw + 1)
    return
  }
  b.blob(x, y + size * 0.32, z, size, size * 0.55, size * 0.76, 0x426630, yaw)
  b.blob(x + size * 0.31, y + size * 0.64, z, size * 0.62, size * 0.51, size * 0.6, pick(BRACKEN, rand), yaw)
  b.level = 2
  b.blob(x - size * 0.66, y + size * 0.3, z, size * 0.5, size * 0.34, size * 0.48, 0x829e42, yaw)
}

function rocks(b: Batch, x: number, y: number, z: number, rand: Random) {
  const size = 0.18 + rand() ** 2 * 0.91
  const yaw = rand() * TAU
  b.level = 1
  b.blob(x, y + size * 0.11, z, size, size * 0.62, size * 0.78, pick(STONE, rand), yaw)
  b.level = 2
  b.blob(x - size * 0.81, y, z, size * 0.45, size * 0.36, size * 0.5, pick(STONE, rand), yaw)
  b.blob(x + size * 0.62, y, z + size * 0.52, size * 0.36, size * 0.28, size * 0.32, pick(STONE, rand), yaw)
}

function reeds(b: Batch, x: number, y: number, z: number, rand: Random) {
  const height = 0.8 + rand() * 0.93
  b.level = 1
  tuft(b, x, y - 0.21, z, height, SEDGE, 4, rand)
  if (rand() < 0.43) {
    b.level = 2
    b.box(x, y + height * 0.5 - 0.2, z, 0.034, height, 0.034, 0x8b8d44)
    b.blob(x, y + height - 0.12, z, 0.058, 0.21, 0.058, 0x71442a)
  }
}

function tuft(b: Batch, x: number, y: number, z: number, height: number, colors: number[], blades: number, rand: Random) {
  const yaw = rand() * TAU
  for (let i = 0; i < blades; i++) {
    const angle = yaw + i * 2.4
    const dx = Math.cos(angle) * height, dz = Math.sin(angle) * height
    b.tri([x + dx * 0.1 - dz * 0.13, y, z + dz * 0.1 + dx * 0.13],
      [x + dx * 0.1 + dz * 0.13, y, z + dz * 0.1 - dx * 0.13],
      [x + dx * 0.42, y + height * (0.64 + rand() * 0.36), z + dz * 0.42], pick(colors, rand))
  }
}
