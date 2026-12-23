import { Cover, type Batch, type Crown, type Vec } from './batch'
import { Grid } from './land/grid'
import type { Species as Plant, TreeSite } from './simulation/contracts'
import { plantRows, powerPath, type TreeAttrs } from './survey'
import { Zone, type Land } from './terrain'
import { inside, random, type World } from './world'

type Random = () => number
type Foliage = [shade: number, leaf: number, sun: number]
interface Species {
  kind: Plant
  height: number
  spread: number
  crown: number
  girth: number
  bark: number
  foliage: Foliage[]
}

// Height in metres; spread, crown depth and trunk radius relative to height.
const SPRUCE: Species = {
  kind: 'spruce',
  height: 17, spread: 0.16, crown: 0.72, girth: 0.017, bark: 0x614737,
  foliage: [[0x20473a, 0x33644c, 0x578155], [0x254942, 0x376859, 0x59866a], [0x284a31, 0x436d41, 0x74964d]],
}
const PINE: Species = {
  kind: 'pine',
  height: 19, spread: 0.175, crown: 0.37, girth: 0.016, bark: 0x805740,
  foliage: [[0x2d523d, 0x49764d, 0x719650], [0x285248, 0x417560, 0x639868], [0x345935, 0x577942, 0x889f52]],
}
const BIRCH: Species = {
  kind: 'birch',
  height: 14, spread: 0.175, crown: 0.6, girth: 0.012, bark: 0xd9d3ba,
  foliage: [[0x50703b, 0x81a346, 0xb9c75a], [0x486f36, 0x739c43, 0xa6be51]],
}
const OAK: Species = {
  kind: 'oak',
  height: 13, spread: 0.315, crown: 0.64, girth: 0.028, bark: 0x604735,
  foliage: [[0x36592d, 0x577f32, 0x88aa42], [0x536434, 0x798735, 0xabb550], [0x355f3f, 0x558743, 0x84a848]],
}
const ALDER: Species = {
  kind: 'alder',
  height: 10, spread: 0.27, crown: 0.62, girth: 0.021, bark: 0x56493a,
  foliage: [[0x315b40, 0x52824c, 0x89a958], [0x426644, 0x6a9251, 0x9ab361]],
}
const FRUIT: Species = {
  kind: 'fruit',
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
const TOY_LEAVES: Foliage[] = [[0x319c60, 0x71cf49, 0xc7ef51], [0x219978, 0x34ce87, 0x94ec72]]
const TOY_NEEDLES: Foliage = [0x14625d, 0x109780, 0x3acd92]
const FIR: Foliage = [0x163b39, 0x28554f, 0x537d70]
const OLD_WOOD: Foliage = [0x393e2d, 0x62663e, 0x929253]
const WARM_LEAVES: Foliage = [0x596228, 0x91963e, 0xc4bc58]
const GRASS = [0x799439, 0x95a848, 0xb0af54, 0xcbb269]
const SEDGE = [0x647c38, 0x8c9f47, 0xa8af55, 0xc1aa62]
const BRACKEN = [0x47692d, 0x607e35, 0x87963f]
const BLOOMS = [0xffedb5, 0xffc635, 0xe7633e, 0x998ad3, 0xfaf2d6]
const STONE = [0x847f71, 0x989082, 0x6b7066, 0x827867]
const TAU = Math.PI * 2
const BLOCKED = Zone.Road | Zone.Building | Zone.Rail | Zone.Water
const WET = Zone.Marsh | Zone.Shore

// Match both OSM binomials and common names to the available crown models.
function taggedSpecies(tag: string | null | undefined) {
  switch (tag?.toLowerCase().trim().split(' ')[0]) {
    case 'abies': case 'picea': case 'spruce': case 'fir': return SPRUCE
    case 'pinus': case 'pine': return PINE
    case 'betula': case 'birch': return BIRCH
    case 'quercus': case 'oak': return OAK
    case 'alnus': case 'alder': return ALDER
    case 'malus': case 'pyrus': case 'prunus': case 'fruit': case 'apple': case 'apples':
    case 'pear': case 'pears': case 'cherry': case 'cherries': case 'plum': case 'plums': return FRUIT
  }
}

export function buildNature(world: World, land: Land, b: Batch) {
  const cultivated = plantTrees(world, land, b)
  plantGroundCover(world.sizeMeters, land, b, cultivated)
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
  const grid = new Grid(stride, stride, 1)
  const occupied = new Uint8Array(grid.length)
  for (const tree of b.trees) reserve(indexAt(tree.x, tree.z))
  world.trees.forEach(([x, z], i) => plant(x, z, 'tree', world.treeAttrs?.[i]))
  for (const line of world.powerLines ?? []) grid.stroke(powerPath(line), 4, i => { occupied[i] = 1 })
  plantRows(world, b, plant)
  // Keep the managed clearings out of wild vegetation without reclassifying
  // a pitch as a road or a vineyard as an annual crop in the terrain model.
  for (const rings of [world.pitches, world.orchards, world.vineyards, world.allotments]) {
    for (const ring of rings ?? []) {
      grid.fill(ring, i => { occupied[i] = 2 })
      grid.stroke(ring, 1.5, i => { occupied[i] = 2 }, true)
    }
  }
  for (let z = -half; z < half; z += step) {
    for (let x = -half; x < half; x += step) plant(x + step * place(), z + step * place(), undefined, undefined, place())
  }
  return (x: number, z: number) => occupied[indexAt(x, z)] === 2

  function indexAt(x: number, z: number) {
    return (Math.floor(z + half) + 2) * stride + Math.floor(x + half) + 2
  }

  function reserve(index: number) {
    for (let row = index - 2 * stride; row <= index + 2 * stride; row += stride) {
      for (let i = row - 2; i <= row + 2; i++) if (!occupied[i]) occupied[i] = 1
    }
  }

  function plant(x: number, z: number, source: TreeSite['source'], attrs?: TreeAttrs | null, roll = 0) {
    if (Math.abs(x) > half || Math.abs(z) > half) return
    const index = indexAt(x, z)
    if (source !== 'tree' && occupied[index]) return
    const mapped = !!source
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
    const tagged = attrs && (taggedSpecies(attrs.species) ?? taggedSpecies(attrs.genus))
    const leaf = attrs?.leafType ?? attrs?.leaf
    let species: Species
    if (tagged) species = tagged
    else if (source === 'orchard') species = FRUIT
    else if (leaf === 'needleleaf') species = rand() < woods.spruce ? SPRUCE : PINE
    else if (leaf === 'broadleaf' || leaf === 'broadleaved') species = wet ? ALDER : OAK
    else if (wet) species = ALDER
    else if (rand() < needles + 0.38 * (mix - 0.5)) species = rand() < woods.spruce + 0.55 * (0.5 - grove) ? SPRUCE : PINE
    else if ((!forest || grove < woods.gap + 0.18) && rand() < woods.fruit) species = FRUIT
    else species = rand() < (b.style === 'Nordic' ? 0.87 : 0.36) ? BIRCH : OAK

    let scale = 0.69 + 0.33 * grove + 0.32 * rand()
    if (!mapped && !forest) scale *= 0.76
    if (!mapped && rand() < (b.style === 'Rewilded' ? 0.24 : 0.12)) scale *= 0.5
    if (b.style === 'Diorama') scale *= 0.78
    if (b.style === 'Rewilded') scale *= 1.16
    if (b.style === 'Nordic' && species === SPRUCE) scale *= 1.15
    // OSM height is in metres; tagged measurements take priority over art direction.
    const metres = typeof attrs?.height === 'string' ? Number(attrs.height.trim().replace(/\s*m$/i, '')) : attrs?.height
    const measured = metres && metres > 0 && Number.isFinite(metres) ? metres : undefined
    const height = measured ?? (source === 'orchard' ? 4.5 : species.height) * scale
    let radius = height * species.spread * (0.86 + 0.32 * rand())
    if (b.style === 'Diorama' || (b.style === 'Heritage' && species === OAK)) radius *= 1.35
    if (nearby(land, half, x, z, radius) & (Zone.Building | Zone.Rail)) return
    const y = land.height(x, z)
    const dead = !mapped && forest && !wet && rand() < woods.dead
    if (dead && rand() < 0.56 && windfall(x, y, z, rand)) return
    reserve(index)
    const tree = growTree(b, land, x, y, z, species, height, radius, dead, rand)
    if (source && tree) {
      tree.source = source
      if (tagged) tree.taggedSpecies = true
      if (measured) tree.taggedHeight = true
    }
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
  if (b.style === 'Diorama') return evergreen ? TOY_NEEDLES : pick(TOY_LEAVES, rand)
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
  // The foot, bark markings and roots must turn over with the crown.
  const tree = dead ? undefined : b.tree(x, z, species.kind, height, radius, top, 0)
  if (tree) {
    b.anchorX=x
    b.anchorZ=z
    b.layer='detail'
  }
  b.level = 0
  b.beam([x, y - 0.2, z], knee, trunk * 1.65, trunk * 1.52, bark, tree)
  b.beam(knee, top, trunk * 1.21, trunk * 1.16, bark, tree)
  b.level = 2
  if (height > 7) {
    for (let n = 0; n < 3; n++) {
      const angle = yaw + n * 2.1 + rand() * 0.6
      const reach = Math.min(1.5, trunk * (2.9 + rand() * 2.3))
      const u = x + Math.cos(angle) * reach, v = z + Math.sin(angle) * reach
      b.beam([x, y + trunk * (0.8 + rand()), z], [u, land.height(u, v) - 0.08, v], trunk * 0.85, trunk * 0.65, bark, tree)
    }
  }
  if (!tree) {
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
      const u = x + dx * bend * t, v = z + dz * bend * t, h = y + fork * 0.64 * t
      const a = Math.cos(yaw+n)*trunk, c = Math.sin(yaw+n)*trunk
      b.beam([u-a,h,v-c], [u+a,h,v+c], trunk * 1.63, 0.085, 0x4c4940, tree)
    }
  } else if (species === PINE) {
    b.beam(knee, [knee[0] - dz * radius * 0.45, knee[1] - 0.34, knee[2] + dx * radius * 0.45], trunk * 0.41, trunk * 0.42, bark, tree)
  }
  b.trees[tree.id].offsetDays = Math.floor(rand() * 13) - 6
  const colour=species===SPRUCE ? spruce(b,tree,crown,radius,yaw,rand)
    : spreadingCrown(b,tree,species,crown,radius,yaw,trunk,rand)
  // Parent stands keep the same site IDs for wind, season and mortality.
  // One trunk and one silhouette replace the articulated limb/crown cluster.
  b.level=0
  b.layer='proxy'
  b.beam([x,y-0.2,z],top,trunk*1.6,trunk*1.6,bark,tree)
  if (species===SPRUCE) b.cone(top[0],y+height-crown/2,top[2],radius*1.2,crown,colour,yaw,'spruce',tree)
  else b.blob(top[0],y+height-crown/2,top[2],radius*1.24,crown/2,radius*1.15,colour,yaw,
    species===PINE ? 'needles' : 'leaves',tree)
  b.layer='local'
  return b.trees[tree.id]
}

function spruce(b: Batch, tree: Crown, crown: number, radius: number, yaw: number, rand: Random) {
  const [x, y, z] = tree.fork
  const [shade, leaf, sun] = foliage(b, SPRUCE, rand)
  const toy = b.style === 'Diorama'
  b.level = 0
  b.beam(tree.fork, [x, y + crown * 0.72, z], radius * 0.08, radius * 0.08, SPRUCE.bark, tree)
  b.cone(x, y + crown * 0.22, z, radius * 0.94, crown * 0.59, shade, yaw, 'spruce', tree)
  b.cone(x, y + crown * 0.47, z, radius * 0.76, crown * 0.55, leaf, yaw + 0.7, 'spruce', tree)
  b.cone(x, y + crown * 0.64, z, radius * 0.46, crown * 0.44, sun, yaw, 'spruce', tree)
  // A spiral of drooping fans interrupts the straight cone skirts.
  for (let i = 0; i < (toy ? 2 : 5); i++) {
    const angle = yaw + i * 2.4
    const size = radius * (1 - 0.085 * i)
    const reach = size * (0.73 + rand() * 0.22)
    const u = x + Math.cos(angle) * reach, v = z + Math.sin(angle) * reach
    const h = y + crown * (i * 0.08 - 0.09 + rand() * 0.07)
    b.level = i < 2 ? 0 : 1
    b.blob(u, h, v, size * 0.63, size * 0.31, size * 0.44, i < 2 ? shade : leaf, -angle, 'needles', tree)
    if (i < 2) {
      b.level = 1
      b.beam(tree.fork, [u, h, v], size * 0.05, size * 0.05, SPRUCE.bark, tree)
    }
  }
  return leaf
}

function spreadingCrown(b: Batch, tree: Crown, species: Species, crown: number, radius: number, yaw: number, trunk: number, rand: Random) {
  const top = tree.fork
  const [x, y, z] = top
  const pine = species === PINE
  const kind = pine ? 'needles' : 'leaves'
  const [shade, leaf, sun] = foliage(b, species, rand)
  const toy = b.style === 'Diorama'
  const depth = pine ? 0.23 : 0.34
  const bark = species.bark
  b.level = 0
  b.beam(top, [x, y + crown * 0.61, z], trunk * 0.54, trunk * 0.48, bark, tree)
  b.blob(x, y + crown * 0.55, z, radius * 0.81, crown * depth, radius * 0.68, sun, yaw, kind, tree)
  for (let i = 0; i < 3; i++) {
    const angle = yaw + i * 2.13 + rand() * 0.43
    const reach = radius * (0.53 + rand() * 0.25)
    const dx = Math.cos(angle) * reach, dz = Math.sin(angle) * reach
    const rise = crown * (0.13 + i * 0.13 + rand() * 0.09)
    const elbow: Vec = [x + dx * 0.62, y + rise * 0.52, z + dz * 0.62]
    const tip: Vec = [x + dx - dz * 0.27, y + rise, z + dz + dx * 0.27]
    // Keep a connected skeleton at both distances, even at zero leaf density.
    b.level = 0
    b.beam(top, elbow, trunk * 0.71, trunk * 0.65, bark, tree)
    b.beam(elbow, tip, trunk * 0.46, trunk * 0.41, bark, tree)
    const [u, h, v] = tip
    const width = radius * (toy ? 0.84 : 0.59 + rand() * 0.18)
    b.blob(u, h, v, width, crown * depth, width * 0.86, i === 0 ? shade : leaf, -angle, kind, tree)
    b.level = 1
    if (!pine) {
      b.beam(tip, [u + dx * 0.3, h + crown * 0.23, v + dz * 0.3], trunk * 0.29, trunk * 0.26, bark, tree)
      b.beam(elbow, [u + dz * 0.77, h + crown * 0.16, v - dx * 0.77], trunk * 0.31, trunk * 0.29, bark, tree)
    }
    if (species === FRUIT) {
      for (let n = 0; n < 4; n++) {
        const a = angle + n * 1.6
        b.blob(u + Math.cos(a) * width * 0.76, h - crown * depth * 0.51, v + Math.sin(a) * width * 0.76,
          0.12, 0.12, 0.12, 0xd13529, 0, 'bud', tree)
      }
    } else if (!toy && i !== 1) {
      const shoot: Vec = [u + dx * 0.57, h + crown * 0.08, v + dz * 0.57]
      if (!pine) b.beam(tip, shoot, trunk * 0.24, trunk * 0.21, bark, tree)
      b.blob(...shoot, width * 0.62, crown * depth * 0.58, width * 0.63, i ? sun : leaf, -angle, kind, tree)
    }
  }
  return leaf
}

function fallenLog(b: Batch, land: Land, x: number, y: number, z: number, endX: number, endY: number, endZ: number, yaw: number, rand: Random) {
  const dx = Math.cos(yaw), dz = Math.sin(yaw)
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
    b.cover(Cover.Moss, x, y + 1.39, z, 0.42, 0.43, 1.06, -yaw, 0x61712f)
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
    b.cover(Cover.Moss, u, h + width * 0.46, v, 0.43 + rand() * 0.59, 0.15, width * 0.54, -yaw, 0x72803e)
    if (n % 2) b.beam([u, h, v], [u + dz * 0.63, h + rand() * 0.74, v - dx * 0.63], 0.12, 0.11, 0x63442e)
  }
  const u = x + dz * 0.6 + dx * 1.5, v = z - dx * 0.6 + dz * 1.5
  if (!(land.zone(u, v) & BLOCKED)) mushrooms(b, u, land.height(u, v), v, rand)
}

function plantGroundCover(size: number, land: Land, b: Batch, cultivated: (x: number, z: number) => boolean) {
  const half = size / 2
  const place = random(80192), rand = random(65431)
  const step = 2.1 // metres between candidate clumps
  const gap = WOODS[b.style].gap
  for (let row = -half; row < half; row += step) {
    for (let col = -half; col < half; col += step) {
      const x = col + step * place(), z = row + step * place()
      if (x > half || z > half) continue
      const zone = land.zone(x, z)
      if (zone & (BLOCKED | Zone.Farm) || cultivated(x, z)) continue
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
      } else if (shade && roll > 0.965) {
        mushrooms(b, x, y, z, rand)
      } else {
        b.level = 2
        const height = 0.21 + 0.49 * cover * rand()
        if (shade && cover > 0.49 && roll > 0.88) {
          b.cover(Cover.Fern, x, y - 0.04, z, 0.8, 0.46, 0.8, rand() * TAU, pick(BRACKEN, rand))
        } else {
          const colors = wet ? SEDGE : shade ? BRACKEN : GRASS
          b.cover(wet ? Cover.Sedge : Cover.Grass, x, y - 0.06, z, height, height, height, rand() * TAU, pick(colors, rand))
          if (!shade && roll > (forest ? 0.52 : 0.85)) {
            b.cover(Cover.Flower, x, y, z, 0.1, height, 0.1, rand() * TAU, pick(BLOOMS, rand))
          }
        }
        if (forest && roll > 0.64) litter(b, land, x, z, rand)
      }
    }
  }
}

function shrubs(b: Batch, x: number, y: number, z: number, shade: boolean, rand: Random) {
  const size = (0.48 + rand() * 1.08) * (b.style === 'Rewilded' ? 1.33 : 1)
  const yaw = rand() * TAU
  b.level = 1
  if (shade && rand() < WOODS[b.style].spruce) {
    b.cone(x, y + size * 0.66, z, size * 0.71, size * 1.5, 0x345b3a, yaw, 'spruce')
    b.cone(x, y + size * 1.28, z, size * 0.48, size * 1.34, 0x60884a, yaw + 1, 'spruce')
    return
  }
  const [dark, leaf, light] = foliage(b, ALDER, rand)
  b.blob(x, y + size * 0.32, z, size, size * 0.55, size * 0.76, dark, yaw, 'leaves')
  b.blob(x + size * 0.31, y + size * 0.64, z, size * 0.62, size * 0.51, size * 0.6, leaf, yaw, 'leaves')
  b.level = 2
  b.blob(x - size * 0.66, y + size * 0.3, z, size * 0.5, size * 0.34, size * 0.48, light, yaw, 'leaves')
  for (let i = 0; i < 3; i++) {
    const a = yaw + i * 2.4
    b.beam([x, y, z], [x + Math.cos(a) * size * 0.48, y + size * 0.62, z + Math.sin(a) * size * 0.48], 0.047, 0.047, 0x705543)
  }
}

function rocks(b: Batch, x: number, y: number, z: number, rand: Random) {
  const size = 0.18 + rand() ** 2 * 0.91
  const yaw = rand() * TAU
  b.level = 1
  b.blob(x, y + size * 0.11, z, size, size * 0.62, size * 0.78, pick(STONE, rand), yaw)
  b.level = 2
  b.blob(x - size * 0.81, y, z, size * 0.45, size * 0.36, size * 0.5, pick(STONE, rand), yaw)
  b.cover(Cover.Moss, x, y + size * 0.54, z, size * 0.73, size * 0.22, size * 0.54, yaw, 0x707b3d)
}

function mushrooms(b: Batch, x: number, y: number, z: number, rand: Random) {
  b.level = 2
  const cap = rand() < 0.54 ? 0xd85126 : 0xc48341
  const yaw = rand() * TAU
  for (let i = 0; i < 3; i++) {
    const angle = yaw + i * 2.4
    const u = x + Math.cos(angle) * 0.21, v = z + Math.sin(angle) * 0.21
    const h = 0.11 + rand() * 0.16
    b.cover(Cover.Mushroom, u, y, v, h * 0.73, h, h * 0.73, angle, cap)
  }
}

function litter(b: Batch, land: Land, x: number, z: number, rand: Random) {
  b.level = 2
  const colors = pick(AUTUMN, rand)
  for (let i = 0; i < 6; i++) {
    const u = x + rand() * 1.5 - 0.75, v = z + rand() * 1.5 - 0.75
    const h = land.height(u, v) + 0.036
    const angle = rand() * TAU
    b.cover(Cover.Litter, u, h, v, 0.14, 0.02, 0.14, angle, pick(colors, rand))
  }
}
