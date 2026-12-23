import type { Batch, Vec } from './batch'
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

// Height in metres; spread, crown depth and trunk radius relative to height.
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
const FRUIT: Species = {
  height: 8, spread: 0.37, crown: 0.59, girth: 0.03, bark: 0x644232,
  foliage: [[0x47632e, 0x72933b, 0xadc754], [0x3e6036, 0x618f49, 0x96b657]],
}

// Species succession in untagged woods. Mapped needleleaf and broadleaf stands take precedence.
const WOODS = {
  European:  { needles: 0.52, spruce: 0.42, fruit: 0.34, dead: 0.065, gap: 0.20 },
  Heritage:  { needles: 0.29, spruce: 0.18, fruit: 0.67, dead: 0.035, gap: 0.26 },
  Diorama:   { needles: 0.40, spruce: 0.90, fruit: 0.52, dead: 0.016, gap: 0.23 },
  Nordic:    { needles: 0.86, spruce: 0.84, fruit: 0.15, dead: 0.055, gap: 0.18 },
  Abandoned: { needles: 0.58, spruce: 0.26, fruit: 0.24, dead: 0.27,  gap: 0.23 },
  Rewilded:  { needles: 0.42, spruce: 0.55, fruit: 0.27, dead: 0.105, gap: 0.14 },
}
const AUTUMN: Foliage[] = [
  [0x904123, 0xd35926, 0xfa9844], [0x805120, 0xc98b23, 0xffcb45], [0x73312b, 0xb6392a, 0xee6342],
  [0x735427, 0xad6d2e, 0xde994b], [0x60622a, 0x989131, 0xd3b43b],
]
const BLOSSOM: Foliage[] = [[0xad6972, 0xefabbb, 0xffe6e2], [0x959b56, 0xffdfd1, 0xfff9ea]]
const BUDS: Foliage[] = [[0x628139, 0x97be4a, 0xcfdf66], [0x507e3d, 0x83b547, 0xb1d872]]
const TOY_LEAVES: Foliage[] = [[0x319c60, 0x71cf49, 0xc7ef51], [0x219978, 0x34ce87, 0x94ec72]]
const TOY_NEEDLES: Foliage = [0x14625d, 0x109780, 0x3acd92]
const FIR: Foliage = [0x163b39, 0x28554f, 0x537d70]
const OLD_WOOD: Foliage = [0x393e2d, 0x62663e, 0x929253]
const WARM_LEAVES: Foliage = [0x596228, 0x91963e, 0xc4bc58]
const GRASS = [0x799439, 0x95a848, 0xb0af54, 0xcbb269]
const SEDGE = [0x647c38, 0x8c9f47, 0xa8af55, 0xc1aa62]
const BRACKEN = [0x47692d, 0x607e35, 0x87963f]
const STRAW = [0x87623a, 0xbf8741, 0xd1a75b, 0xc4b578]
const BLOOMS = [0xffedb5, 0xffc635, 0xe7633e, 0x998ad3, 0xfaf2d6]
const STONE = [0x847f71, 0x989082, 0x6b7066, 0x827867]
const SNOW = 0xf4f8ff
const TAU = Math.PI * 2
const BLOCKED = Zone.Road | Zone.Building | Zone.Rail | Zone.Water
const WET = Zone.Marsh | Zone.Shore

export function buildNature(world: World, land: Land, b: Batch) {
  plantTrees(world, land, b)
  plantGroundCover(world.sizeMeters, land, b)
  b.level = 0
}

function plantTrees(world: World, land: Land, b: Batch) {
  const size = world.sizeMeters
  const half = size / 2
  const woods = WOODS[b.style]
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
      if ((zone & Zone.Forest) && !(zone & (BLOCKED | WET | Zone.Farm))) woodland += 100
    }
  }
  const step = Math.max(3.65, Math.sqrt(woodland / (0.04 * size * size)))
  // Padded metre grid: mapped trunks reserve the same space as generated ones,
  // but are never rejected just because another mapped tree is close.
  const stride = Math.ceil(size) + 5
  const occupied = new Uint8Array(stride * stride)
  for (const [x, z] of world.trees) plant(x, z, true, 0)
  for (let z = -half; z < half; z += step) {
    for (let x = -half; x < half; x += step) plant(x + step * place(), z + step * place(), false, place())
  }

  function indexAt(x: number, z: number) {
    return (Math.floor(z + half) + 2) * stride + Math.floor(x + half) + 2
  }

  function reserve(index: number) {
    for (let row = index - 2 * stride; row <= index + 2 * stride; row += stride) {
      occupied.fill(1, row - 2, row + 3)
    }
  }

  function plant(x: number, z: number, mapped: boolean, roll: number) {
    if (Math.abs(x) > half || Math.abs(z) > half) return
    const index = indexAt(x, z)
    if (!mapped && occupied[index]) return
    const zone = land.zone(x, z)
    if (zone & BLOCKED) return
    const forest = !!(zone & Zone.Forest)
    const wet = !!(zone & WET)
    const grove = canopy(x, z)
    if (!mapped) {
      if (zone & Zone.Farm) return
      let chance = Math.min(0.75 + 0.36 * grove, (grove - woods.gap) * 6)
      if (wet) chance = forest ? 0.12 : 0.035
      else if (!forest) {
        const settled = nearby(land, half, x, z, 8) & (Zone.Road | Zone.Building)
        chance = settled ? 0.092 : 0.012 + 0.018 * grove
        if (b.style === 'Rewilded') chance += 0.19 * grove
      }
      if (roll > chance || (nearby(land, half, x, z, 1.6) & BLOCKED)) return
    }

    const rand = random(Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(z * 100), 19349663))
    let needles = 0.12
    if (forest) {
      needles = woods.needles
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
    else if (rand() < needles + 0.38 * (mix - 0.5)) species = rand() < woods.spruce + 0.55 * (0.5 - grove) ? SPRUCE : PINE
    else if ((!forest || grove < woods.gap + 0.18) && rand() < woods.fruit) species = FRUIT
    else species = rand() < (b.style === 'Nordic' ? 0.87 : 0.36) ? BIRCH : OAK

    let scale = 0.69 + 0.33 * grove + 0.32 * rand()
    if (!mapped && !forest) scale *= 0.76
    if (!mapped && rand() < (b.style === 'Rewilded' ? 0.24 : 0.12)) scale *= 0.5
    if (b.style === 'Diorama') scale *= 0.78
    if (b.style === 'Rewilded') scale *= 1.16
    if (b.style === 'Nordic' && species === SPRUCE) scale *= 1.15
    const height = species.height * scale
    let radius = height * species.spread * (0.86 + 0.32 * rand())
    if (b.style === 'Diorama' || (b.style === 'Heritage' && species === OAK)) radius *= 1.35
    if (nearby(land, half, x, z, radius) & (Zone.Building | Zone.Rail)) return
    const y = land.height(x, z)
    const dead = !mapped && forest && !wet && rand() < woods.dead
    if (dead && rand() < 0.56 && windfall(x, y, z, rand)) return
    reserve(index)
    growTree(b, land, x, y, z, species, height, radius, dead, rand)
  }

  function windfall(x: number, y: number, z: number, rand: Random) {
    const yaw = rand() * TAU
    const dx = Math.cos(yaw), dz = Math.sin(yaw)
    const length = 4 + Math.floor(rand() * 5) // metres
    const endX = x + dx * length, endZ = z + dz * length
    if (Math.abs(endX) > half || Math.abs(endZ) > half) return false
    const endY = land.height(endX, endZ)
    // Keep the entire bole off paths and reject logs that bridge a hollow.
    for (let d = 0; d <= length; d += 0.5) {
      const u = x + dx * d, v = z + dz * d
      const flags = land.zone(u, v)
      if (!(flags & Zone.Forest) || (flags & (BLOCKED | WET | Zone.Farm)) || occupied[indexAt(u, v)]) return false
      if (Math.abs(land.height(u, v) - y - (endY - y) * d / length) > 0.18) return false
    }
    for (let d = 0; d <= length; d++) reserve(indexAt(x + dx * d, z + dz * d))
    fallenLog(b, land, x, y, z, endX, endY, endZ, yaw, rand)
    return true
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

function patch(x: number, z: number) {
  return 0.5 + 0.27 * Math.sin(x + Math.sin(z * 1.5)) + 0.23 * Math.sin(z - x * 0.7)
}

// Share a ragged glade boundary between the tallest trees and the lowest flowers.
function canopy(x: number, z: number) {
  return 0.8 * patch(x * 0.058, z * 0.058) + 0.2 * patch(z * 0.17, x * 0.17)
}

function pick<T>(colors: T[], rand: Random) {
  return colors[Math.floor(rand() * colors.length)]
}

function foliage(b: Batch, species: Species, rand: Random) {
  const evergreen = species === SPRUCE || species === PINE
  if (!evergreen) {
    if (b.season === 'autumn') return species === BIRCH ? AUTUMN[1] : pick(AUTUMN, rand)
    if (b.season === 'spring' && species === FRUIT) return pick(BLOSSOM, rand)
    if (b.style === 'Diorama') return pick(TOY_LEAVES, rand)
    if (b.season === 'spring') return pick(BUDS, rand)
  }
  if (b.style === 'Diorama') return TOY_NEEDLES
  if (b.style === 'Nordic' && species === SPRUCE && rand() < 0.75) return FIR
  if (b.style === 'Abandoned' && rand() < 0.72) return OLD_WOOD
  if (b.style === 'Heritage' && !evergreen && rand() < 0.63) return WARM_LEAVES
  return pick(species.foliage, rand)
}

function growTree(b: Batch, land: Land, x: number, y: number, z: number, species: Species, height: number, radius: number, dead: boolean, rand: Random) {
  const trunk = height * species.girth
  const crown = height * species.crown * (0.91 + 0.18 * rand())
  const yaw = rand() * TAU
  const dx = Math.cos(yaw), dz = Math.sin(yaw)
  const bark = dead ? 0x76604d : species.bark
  const bend = trunk * (0.45 + rand())
  const fork = height - crown
  const knee: Vec = [x + dx * bend, y + fork * 0.64, z + dz * bend]
  const drift = radius * (rand() - 0.5) * (b.derelict ? 0.94 : 0.55)
  const top: Vec = [x - dz * drift, y + fork + crown * 0.16, z + dx * drift]
  b.trunk(x, z, trunk)
  // Baked contact follows the ground mesh, including slopes outside the shadow camera.
  const ground = b.surface
  const i = Math.round(x / ground.spacing + (ground.cols - 1) / 2)
  const j = Math.round(z / ground.spacing + (ground.rows - 1) / 2)
  const p = i + j * ground.cols
  const rgb = ground.colors[p]
  ground.colors[p] = rgb - ((rgb >>> 2) & 0x3f3f3f)
  b.level = 0
  b.beam([x, y - 0.2, z], knee, trunk * 1.65, trunk * 1.52, bark)
  b.beam(knee, top, trunk * 1.21, trunk * 1.16, bark)
  b.level = 2
  if (height > 7) {
    for (let n = 0; n < 3; n++) {
      const angle = yaw + n * 2.1 + rand() * 0.6
      const reach = Math.min(1.5, trunk * (2.9 + rand() * 2.3))
      const u = x + Math.cos(angle) * reach, v = z + Math.sin(angle) * reach
      b.beam([x, y + trunk * (0.8 + rand()), z], [u, land.height(u, v) - 0.08, v], trunk * 0.85, trunk * 0.65, bark)
    }
  }
  if (dead) {
    b.level = 1
    for (let n = 0; n < 4; n++) {
      const angle = yaw + n * 2.4
      const reach = n < 2 ? trunk * 0.65 : radius * 0.53
      const start = n === 3 ? knee : top
      b.beam(start, [start[0] + Math.cos(angle) * reach, start[1] + 0.24 + rand() * 1.55, start[2] + Math.sin(angle) * reach],
        trunk * 0.4, trunk * 0.36, n < 2 ? 0xc89b64 : bark)
    }
    return
  }
  if (species === BIRCH) {
    for (let n = 1; n <= 3; n++) {
      const t = (n - rand() * 0.5) / 3
      b.box(x + dx * bend * t, y + fork * 0.64 * t, z + dz * bend * t, trunk * 2.2, 0.085, trunk * 1.63, 0x4c4940, yaw + n)
    }
  } else if (species === PINE) {
    b.beam(knee, [knee[0] - dz * radius * 0.45, knee[1] - 0.34, knee[2] + dx * radius * 0.45], trunk * 0.41, trunk * 0.42, bark)
  }
  if (species === SPRUCE) spruce(b, top, crown, radius, yaw, rand)
  else spreadingCrown(b, top, species, crown, radius, yaw, trunk, rand)
}

function spruce(b: Batch, top: Vec, crown: number, radius: number, yaw: number, rand: Random) {
  const [x, y, z] = top
  const [shade, leaf, sun] = foliage(b, SPRUCE, rand)
  const snow = b.season === 'winter'
  const toy = b.style === 'Diorama'
  b.level = 0
  b.cone(x, y + crown * 0.22, z, radius * 0.94, crown * 0.59, shade, yaw, 'spruce')
  b.cone(x, y + crown * 0.47, z, radius * 0.76, crown * 0.55, leaf, yaw + 0.7, 'spruce')
  b.cone(x, y + crown * 0.64, z, radius * 0.46, crown * 0.44, snow ? SNOW : sun, yaw, 'spruce')
  if (snow) b.cone(x, y + crown * 0.52, z, radius * 0.72, crown * 0.47, 0xcbdde7, yaw + 0.7)
  // A spiral of drooping fans interrupts the straight cone skirts.
  for (let i = 0; i < (toy ? 2 : 5); i++) {
    const angle = yaw + i * 2.4
    const size = radius * (1 - 0.085 * i)
    const reach = size * (0.73 + rand() * 0.22)
    const u = x + Math.cos(angle) * reach, v = z + Math.sin(angle) * reach
    const h = y + crown * (i * 0.08 - 0.09 + rand() * 0.07)
    b.level = i < 2 ? 0 : 1
    b.blob(u, h, v, size * 0.63, size * 0.31, size * 0.44, i < 2 ? shade : leaf, -angle, 'needles')
    if (snow) b.blob(u, h + size * 0.2, v, size * 0.59, size * 0.23, size * 0.4, SNOW, -angle)
    if (i < 2) {
      b.level = 1
      b.beam(top, [u, h, v], size * 0.05, size * 0.05, SPRUCE.bark)
    }
  }
}

function spreadingCrown(b: Batch, top: Vec, species: Species, crown: number, radius: number, yaw: number, trunk: number, rand: Random) {
  const [x, y, z] = top
  const pine = species === PINE
  const kind = pine ? 'needles' : 'leaves'
  const bare = !pine && b.season === 'winter'
  const [shade, leaf, sun] = foliage(b, species, rand)
  const toy = b.style === 'Diorama'
  const depth = pine ? 0.23 : 0.34
  const bark = species.bark
  b.level = 0
  if (!bare) {
    b.blob(x, y + crown * 0.55, z, radius * 0.81, crown * depth, radius * 0.68, sun, yaw, kind)
    if (b.season === 'winter') b.blob(x, y + crown * 0.69, z, radius * 0.79, crown * 0.15, radius * 0.66, SNOW, yaw)
  }
  for (let i = 0; i < 3; i++) {
    const angle = yaw + i * 2.13 + rand() * 0.43
    const reach = radius * (0.53 + rand() * 0.25)
    const dx = Math.cos(angle) * reach, dz = Math.sin(angle) * reach
    const rise = crown * (0.13 + i * 0.13 + rand() * 0.09)
    const elbow: Vec = [x + dx * 0.62, y + rise * 0.52, z + dz * 0.62]
    const tip: Vec = [x + dx - dz * 0.27, y + rise, z + dz + dx * 0.27]
    b.level = bare || i === 0 ? 0 : 1
    if (bare || i === 0) {
      b.beam(top, elbow, trunk * 0.71, trunk * 0.65, bark)
      b.beam(elbow, tip, trunk * 0.46, trunk * 0.41, bark)
    } else {
      b.beam(top, tip, trunk * 0.54, trunk * 0.51, bark)
    }
    const [u, h, v] = tip
    if (bare) {
      const bud: Vec = [u + dx * 0.3, h + crown * 0.23, v + dz * 0.3]
      b.level = 1
      b.beam(tip, bud, trunk * 0.29, trunk * 0.26, bark)
      b.beam(elbow, [u + dz * 0.77, h + crown * 0.16, v - dx * 0.77], trunk * 0.31, trunk * 0.29, bark)
      b.level = 2
      b.beam(bud, [u + dx * 0.48 - dz * 0.32, h + crown * 0.34, v + dz * 0.48 + dx * 0.32], trunk * 0.16, trunk * 0.15, bark)
      continue
    }
    const width = radius * (toy ? 0.84 : 0.59 + rand() * 0.18)
    b.level = 0
    b.blob(u, h, v, width, crown * depth, width * 0.86, i === 0 ? shade : leaf, -angle, kind)
    if (b.season === 'winter') b.blob(u, h + crown * 0.14, v, width * 0.94, crown * 0.14, width * 0.74, SNOW, -angle)
    else if (species === FRUIT) {
      b.level = 2
      const blooming = b.season === 'spring'
      const size = blooming ? 0.29 : 0.11
      for (let n = 0; n < 4; n++) {
        const a = angle + n * 1.6
        b.blob(u + Math.cos(a) * width * 0.71, h - crown * depth * 0.51, v + Math.sin(a) * width * 0.71,
          size, size, size, blooming ? sun : 0xd13529)
      }
    } else if (!toy && i !== 1) {
      b.level = 1
      b.blob(u + dx * 0.57, h + crown * 0.08, v + dz * 0.57, width * 0.62, crown * depth * 0.58, width * 0.63, i ? sun : leaf, -angle, kind)
    }
  }
}

function fallenLog(b: Batch, land: Land, x: number, y: number, z: number, endX: number, endY: number, endZ: number, yaw: number, rand: Random) {
  const dx = Math.cos(yaw), dz = Math.sin(yaw)
  const snow = b.season === 'winter'
  const width = 0.34 + rand() * 0.36
  const base = y + width * 0.44, end = endY + width * 0.36
  b.level = 0
  b.beam([x, base, z], [endX, end, endZ], width, width, 0x584133)
  b.level = 1
  b.beam([endX, end, endZ], [endX + dx * 0.08, end, endZ + dz * 0.08], width * 0.83, width * 0.83, 0xc49563)
  if (rand() < 0.64) {
    // Upended turf and torn roots, with the broad face perpendicular to the fall.
    b.trunk(x, z, 0.73)
    b.blob(x, y + 0.61, z, 0.52, 1.25, 1.46, 0x49372b, -yaw)
    b.blob(x, y + 1.39, z, 0.42, 0.43, 1.06, snow ? SNOW : 0x61712f, -yaw)
    b.level = 2
    for (let n = 0; n < 7; n++) {
      const angle = n * 0.55 - 0.16
      const span = Math.cos(angle) * (1.45 + rand() * 0.58)
      b.beam([x, base, z], [x - dz * span - dx * 0.63, base + Math.sin(angle) * 1.88, z + dx * span - dz * 0.63], 0.11, 0.13, 0x725441)
    }
  }
  b.level = 2
  for (let n = 0; n < 4; n++) {
    const t = 0.13 + n * 0.23 + rand() * 0.09
    const u = x + (endX - x) * t, h = base + (end - base) * t, v = z + (endZ - z) * t
    b.blob(u, h + width * 0.46, v, 0.43 + rand() * 0.59, 0.15, width * 0.54, snow ? SNOW : 0x72803e, -yaw)
    if (n % 2) b.beam([u, h, v], [u + dz * 0.63, h + rand() * 0.74, v - dx * 0.63], 0.12, 0.11, 0x63442e)
  }
  if (!snow) {
    const u = x + dz * 0.6 + dx * 1.5, v = z - dx * 0.6 + dz * 1.5
    if (!(land.zone(u, v) & BLOCKED)) mushrooms(b, u, land.height(u, v), v, rand)
  }
}

function plantGroundCover(size: number, land: Land, b: Batch) {
  const half = size / 2
  const place = random(80192), rand = random(65431)
  const step = 2.1 // metres between candidate clumps
  const snow = b.season === 'winter'
  const autumn = b.season === 'autumn'
  const gap = WOODS[b.style].gap
  for (let row = -half; row < half; row += step) {
    for (let col = -half; col < half; col += step) {
      const x = col + step * place(), z = row + step * place()
      if (x > half || z > half) continue
      const zone = land.zone(x, z)
      if (zone & (BLOCKED | Zone.Farm)) continue
      const wet = !!(zone & WET)
      const forest = !!(zone & Zone.Forest)
      const cover = patch(x * 0.29, z * 0.29)
      if (place() > cover * (wet ? 0.56 : 0.81)) continue
      const shade = forest && canopy(x, z) > gap + 0.06
      const y = land.height(x, z)
      const roll = place()
      const thicket = cover > 0.58 && (shade || b.style === 'Rewilded')
      if (roll < 0.054) {
        rocks(b, x, y, z, rand)
      } else if (roll < (thicket ? 0.57 : 0.1)) {
        if (!(nearby(land, half, x, z, 1.1) & BLOCKED)) shrubs(b, x, y, z, shade, rand)
      } else if (!snow && shade && roll > 0.965) {
        mushrooms(b, x, y, z, rand)
      } else if (autumn && forest && roll > 0.64) {
        litter(b, land, x, z, rand)
      } else if (!snow && shade && cover > 0.49 && roll > 0.88) {
        fern(b, x, y, z, rand)
      } else if (!snow || roll > 0.91) {
        const height = 0.21 + 0.49 * cover * rand()
        let colors = shade ? BRACKEN : GRASS
        if (wet) colors = SEDGE
        if (autumn || snow) colors = STRAW
        b.level = 2
        tuft(b, x, y - 0.06, z, height, colors, rand)
        if (!snow && !autumn && !shade && roll > (forest ? 0.52 : 0.85)) {
          b.box(x, y + height * 0.5, z, 0.024, height, 0.024, 0x66833c)
          b.blob(x, y + height, z, 0.097, 0.065, 0.1, pick(BLOOMS, rand))
        }
      }
    }
  }
}

function shrubs(b: Batch, x: number, y: number, z: number, shade: boolean, rand: Random) {
  const size = (0.48 + rand() * 1.08) * (b.style === 'Rewilded' ? 1.33 : 1)
  const yaw = rand() * TAU
  const snow = b.season === 'winter'
  b.level = 1
  if (shade && rand() < WOODS[b.style].spruce) {
    b.cone(x, y + size * 0.66, z, size * 0.71, size * 1.5, 0x345b3a, yaw, 'spruce')
    b.cone(x, y + size * 1.28, z, size * 0.48, size * 1.34, snow ? SNOW : 0x60884a, yaw + 1, 'spruce')
    return
  }
  if (snow) {
    b.blob(x, y + size * 0.17, z, size, size * 0.43, size * 0.76, SNOW, yaw)
    b.level = 2
    for (let i = 0; i < 4; i++) {
      const a = yaw + i * 2.4
      b.beam([x, y, z], [x + Math.cos(a) * size * 0.48, y + size * (0.62 + rand() * 0.5), z + Math.sin(a) * size * 0.48], 0.047, 0.047, 0x705543)
    }
    return
  }
  const [dark, leaf, light] = foliage(b, ALDER, rand)
  b.blob(x, y + size * 0.32, z, size, size * 0.55, size * 0.76, dark, yaw, 'leaves')
  b.blob(x + size * 0.31, y + size * 0.64, z, size * 0.62, size * 0.51, size * 0.6, leaf, yaw, 'leaves')
  b.level = 2
  b.blob(x - size * 0.66, y + size * 0.3, z, size * 0.5, size * 0.34, size * 0.48, light, yaw, 'leaves')
}

function rocks(b: Batch, x: number, y: number, z: number, rand: Random) {
  const size = 0.18 + rand() ** 2 * 0.91
  const yaw = rand() * TAU
  b.level = 1
  b.blob(x, y + size * 0.11, z, size, size * 0.62, size * 0.78, pick(STONE, rand), yaw)
  b.level = 2
  b.blob(x - size * 0.81, y, z, size * 0.45, size * 0.36, size * 0.5, pick(STONE, rand), yaw)
  b.blob(x, y + size * 0.54, z, size * 0.73, size * 0.22, size * 0.54, b.season === 'winter' ? SNOW : 0x707b3d, yaw)
}

function mushrooms(b: Batch, x: number, y: number, z: number, rand: Random) {
  b.level = 2
  const cap = rand() < 0.54 ? 0xd85126 : 0xc48341
  const yaw = rand() * TAU
  for (let i = 0; i < 3; i++) {
    const angle = yaw + i * 2.4
    const u = x + Math.cos(angle) * 0.21, v = z + Math.sin(angle) * 0.21
    const h = 0.11 + rand() * 0.16
    b.box(u, y + h * 0.37, v, 0.054, h * 1.27, 0.054, 0xffedca, angle)
    b.blob(u, y + h, v, h * 0.73, h * 0.36, h * 0.73, cap, angle)
  }
}

function litter(b: Batch, land: Land, x: number, z: number, rand: Random) {
  b.level = 2
  const colors = pick(AUTUMN, rand)
  for (let i = 0; i < 6; i++) {
    const u = x + rand() * 1.5 - 0.75, v = z + rand() * 1.5 - 0.75
    const h = land.height(u, v) + 0.036
    const angle = rand() * TAU
    const dx = Math.cos(angle) * 0.14, dz = Math.sin(angle) * 0.14
    b.tri([u - dx, h, v - dz], [u + dx + dz * 0.66, h + 0.02, v + dz - dx * 0.66], [u + dx - dz * 0.66, h, v + dz + dx * 0.66], pick(colors, rand))
  }
}

function fern(b: Batch, x: number, y: number, z: number, rand: Random) {
  b.level = 2
  const yaw = rand() * TAU
  for (let i = 0; i < 4; i++) {
    const angle = yaw + i * 2.4
    const length = 0.46 + rand() * 0.43
    const dx = Math.cos(angle) * length, dz = Math.sin(angle) * length
    const color = pick(BRACKEN, rand)
    const tip: Vec = [x + dx, y + length * 0.54, z + dz]
    b.tri([x - dz * 0.05, y - 0.04, z + dx * 0.05], [x + dz * 0.05, y - 0.04, z - dx * 0.05], tip, color)
    for (let n = 1; n <= 3; n++) {
      const t = n * 0.22
      const u = x + dx * t, v = z + dz * t, h = y - 0.04 + (length * 0.54 + 0.04) * t
      const width = 0.31 - t * 0.24
      const a: Vec = [u, h, v], c: Vec = [u + dx * 0.18, h + length * 0.1, v + dz * 0.18]
      b.tri(a, c, [u + dx * 0.24 - dz * width, h + 0.13, v + dz * 0.24 + dx * width], color)
      b.tri(a, c, [u + dx * 0.24 + dz * width, h + 0.13, v + dz * 0.24 - dx * width], color)
    }
  }
}

function tuft(b: Batch, x: number, y: number, z: number, height: number, colors: number[], rand: Random) {
  const yaw = rand() * TAU
  for (let i = 0; i < 3; i++) {
    const angle = yaw + i * 2.4
    const dx = Math.cos(angle) * height, dz = Math.sin(angle) * height
    b.tri([x + dx * 0.1 - dz * 0.13, y, z + dz * 0.1 + dx * 0.13],
      [x + dx * 0.1 + dz * 0.13, y, z + dz * 0.1 - dx * 0.13],
      [x + dx * 0.42, y + height * (0.64 + rand() * 0.36), z + dz * 0.42], pick(colors, rand))
  }
}
