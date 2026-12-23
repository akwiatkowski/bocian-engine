import { Cover, type Batch, type Vec } from './batch'
import { buildDecks, drawLog } from './banks/decks'
import { Zone, type Land } from './terrain'
import { random, type World } from './world'

const BLOCKED = Zone.Road | Zone.Rail | Zone.Building
const TAU = Math.PI * 2
const STONE = [0x80766b, 0x746e64, 0x999084, 0x777971, 0x97846b]
type Random = () => number

export function buildBanks(world: World, land: Land, b: Batch): void {
  b.level = 0
  if (!world.water.length && !world.waterways.length && !world.wetlands.length) return
  buildDecks(world, land, b)
  const half = world.sizeMeters / 2 - 3
  const place = random(83279)
  const step = 3.6 // metres between candidate patches, not individual plants
  for (let row = -half; row < half; row += step) {
    for (let col = -half; col < half; col += step) {
      const x = col + place() * step, z = row + place() * step
      const flags = land.zone(x, z)
      if (!(flags & (Zone.Shore | Zone.Marsh)) || flags & BLOCKED || x > half || z > half) continue
      const rand = random(Math.imul(Math.round(x * 100), 83492791) ^ Math.imul(Math.round(z * 100), 19349663))
      const marsh = !!(flags & Zone.Marsh)
      // Broad stony points alternate with dense green coves and bare beaches.
      const patch = Math.sin(x * 0.093 + Math.cos(z * 0.079)) + Math.cos(z * 0.129 + x * 0.037)
      const roll = rand()
      if (flags & Zone.Water || marsh) {
        if (marsh && roll < 0.63 || patch > 0.22 && roll < 0.41) {
          reeds(b, land, x, z, marsh, rand)
        } else if (flags & Zone.Water && patch > -0.5 && roll > 0.8) {
          lilies(b, land, x, z, rand)
        }
        if (flags & Zone.Water || !(flags & Zone.Shore)) continue
      }
      if (flags & Zone.Farm || blocked(land, x, z, 1.6)) continue
      // Seed the landward fringe too. The live waterline decides which
      // roots are in the moist band, including when a flood climbs the bank.
      if (!marsh && patch > 0.3 && roll > 0.42 && roll < 0.75) {
        reeds(b, land, x, z, false, rand)
      }
      // Average wet neighbours instead of following the stair-steps of the mask.
      let dx = 0, dz = 0
      for (let i = 0; i < 8; i++) {
        const u = Math.cos(i * TAU / 8), v = Math.sin(i * TAU / 8)
        if (land.zone(x + u * 2.7, z + v * 2.7) & Zone.Water) { dx += u; dz += v }
      }
      if (dx * dx + dz * dz < 0.5) continue
      const angle = Math.atan2(dz, dx) + (rand() - 0.5) * 0.65
      dx = Math.cos(angle); dz = Math.sin(angle)
      const y = land.height(x, z)
      if (roll < 0.105 && !blocked(land, x + dx, z + dz, 3.8)) {
        willow(b, land, x, y, z, dx, dz, rand)
      } else if (roll < 0.165) {
        const length = 2.3 + rand() * 1.6
        const u = x + dx * length, v = z + dz * length
        if ((land.zone(u, v) | land.zone(x + 2 * dx, z + 2 * dz)) & BLOCKED || blocked(land, u, v, 0.8)) continue
        const rise = land.height(u, v) - y
        drawLog(b, { x, z, y: y + 0.13, dx, dz, length, rise }, false)
      } else if (patch < -0.1 || roll < 0.38) {
        rocks(b, land, x, z, dx, dz, patch < -0.75 && roll < 0.72, rand)
      }
    }
  }
  b.level = 0
}

function blocked(land: Land, x: number, z: number, radius: number) {
  for (let i = 0; i < 8; i++) {
    if (land.zone(x + Math.cos(i * TAU / 8) * radius, z + Math.sin(i * TAU / 8) * radius) & BLOCKED) return true
  }
  return false
}

function rocks(b: Batch, land: Land, x: number, z: number, dx: number, dz: number, outcrop: boolean, rand: Random) {
  const size = outcrop ? 1.12 + rand() * 0.97 : 0.29 + rand() * 0.45
  const angle = Math.atan2(dx, dz) + rand() * 0.68
  for (let i = 0; i < 10; i++) {
    const d = i ? (rand() * 2.4 - 0.25) * size : 0
    const side = i ? (rand() - 0.5) * 3.4 * size : 0
    const u = x + d * dx + side * dz, v = z + d * dz - side * dx
    const flags = land.zone(u, v)
    if (!(flags & Zone.Shore) || flags & BLOCKED) continue
    const r = size * (0.77 + rand() * 0.3) / (1 + i * 0.74)
    if (r > 0.6 && blocked(land, u, v, r)) continue
    const h = r * (0.38 + rand() * 0.57)
    const y = land.height(u, v)
    const stone = STONE[Math.floor(rand() * STONE.length)]
    const yaw = angle + rand() * 0.39
    b.level = r > 0.6 ? 0 : r > 0.24 ? 1 : 2
    b.blob(u, y - h * 0.12, v, r * 0.82, h, r * 1.32, stone, yaw)
    if (h > 0.56) b.trunk(u, v, r * 0.64)
    if (r < 0.36) continue
    b.blob(u, y - h * 0.23, v, r * 0.96, h * 0.48, r * 1.46, 0x565044, yaw)
    if (!(flags & Zone.Water) && rand() < 0.45) {
      b.cover(Cover.Moss, u, y + h * 0.54, v, r * 0.65, h * 0.27, r * 0.88, yaw, 0x7d813d)
    }
  }
}

function willow(b: Batch, land: Land, x: number, y: number, z: number, dx: number, dz: number, rand: Random) {
  const size = 0.76 + rand() * 0.68
  const dead = b.derelict && rand() < 0.24
  const bark = b.style === 'Nordic' ? 0x403b36 : 0x554435
  const [shade, leaf, sun] = b.style === 'Diorama' ? [0x359550, 0x79c842, 0xc3e654] : [0x537333, 0x79933f, 0xa6b553]
  const pollard = b.style === 'Heritage'
  const fork: Vec = [x + dx * size, y + size * (pollard ? 1.85 : 2.5), z + dz * size]
  const knee: Vec = [x + dx * 0.17, y + size * 1.14, z + dz * 0.17]
  b.level = 0
  b.trunk(knee[0], knee[2], 0.43 * size)
  // Pendulous bank trees share the alder's wetland phenology.
  const tree = dead ? undefined : b.tree(x, z, 'alder', size * 7, size * 4.5, fork, Math.floor(rand() * 13) - 6)
  b.beam([x, y - 0.32, z], knee, size * 0.86, size * 0.77, bark, tree)
  b.beam(knee, fork, size * 0.69, size * 0.6, bark, tree)
  b.beam([knee[0],knee[1]-size*0.5,knee[2]], [knee[0],knee[1]+size*0.5,knee[2]], size, size, 0x604e3c, tree)
  if (pollard) b.beam([fork[0],fork[1]-size*0.5,fork[2]], [fork[0],fork[1]+size*0.5,fork[2]], size*1.35, size*1.35, bark, tree)
  if (tree) {
    b.beam(fork, [fork[0], fork[1] + size * 2.42, fork[2]], size * 0.24, size * 0.24, bark, tree)
    b.blob(fork[0], fork[1] + size * 2.42, fork[2], size * 2.9, size * 2.1, size * 2.64, leaf, 0, 'leaves', tree)
  }
  for (let i = 0; i < 7; i++) {
    const a = i * TAU / 7 + rand() * 0.42
    const u = Math.cos(a), v = Math.sin(a)
    const reach = (1.85 + rand() * 1.43) * size
    const tip: Vec = [fork[0] + u * reach, fork[1] + (1.23 + rand() * 1.54) * size, fork[2] + v * reach]
    const elbow: Vec = [fork[0] + u * size * 0.92, tip[1] - size * 0.42, fork[2] + v * size * 0.92]
    b.level = 0
    b.beam(fork, elbow, 0.28 * size, 0.29 * size, bark, tree)
    b.beam(elbow, tip, 0.17 * size, 0.17 * size, bark, tree)
    if (tree) {
      b.blob(...tip, size * 1.72, size * 1.81, size * 1.44, i % 2 ? shade : leaf, a, 'leaves', tree)
      const spray: Vec = [tip[0] + u * size, tip[1] - size, tip[2] + v * size]
      b.blob(...spray, size, size * 2.04, size, leaf, a, 'leaves', tree)
      b.level = 1
      const shoot: Vec = [tip[0], tip[1] + size, tip[2]]
      b.beam(tip, spray, 0.068, 0.068, bark, tree)
      b.beam(tip, shoot, 0.081, 0.077, bark, tree)
      b.blob(...shoot, size * 1.33, size * 1.13, size * 1.26, sun, a, 'leaves', tree)
    }
    // Pendulous sprays hang below the crown, nearly touching the water.
    b.level = 1
    for (let j = -1; j <= 1; j++) {
      const fringe: Vec = [tip[0] + (u - v * j * 0.67) * size, tip[1] + rand() * size,
        tip[2] + (v + u * j * 0.67) * size]
      const low: Vec = [fringe[0] + u * 0.27, y + (0.52 + rand() * 2.2) * size, fringe[2] + v * 0.27]
      b.beam(tip, fringe, 0.046, 0.048, bark, tree)
      b.beam(fringe, low, 0.023, 0.02, 0x896a48, tree)
    }
    const rootX = x + u * reach * 0.83, rootZ = z + v * reach * 0.83
    const root: Vec = [rootX, land.height(rootX, rootZ) - 0.1, rootZ]
    const arch: Vec = [x + u * size, y + 0.29 * size, z + v * size]
    b.beam([x, y + 0.72 * size, z], arch, size * 0.24, size * 0.29, bark, tree)
    b.beam(arch, root, size * 0.15, size * 0.13, 0x69503a, tree)
    b.level = 2
    const tx = rootX + v * 0.61, tz = rootZ - u * 0.61
    b.beam(arch, [tx, land.height(tx, tz) - 0.06, tz], 0.084, 0.068, bark, tree)
  }
}

function reeds(b: Batch, land: Land, x: number, z: number, marsh: boolean, rand: Random) {
  const count = marsh ? 4 + Math.floor(rand() * 5) : 2 + Math.floor(rand() * 3)
  for (let i = 0; i < count; i++) {
    const u = x + (rand() - 0.5) * 4.3, v = z + (rand() - 0.5) * 3.4
    const flags = land.zone(u, v)
    if (!(flags & (Zone.Water | Zone.Marsh | Zone.Shore)) || flags & (BLOCKED | Zone.Farm) || blocked(land, u, v, 0.74)) continue
    const y = land.height(u, v)
    const h = 0.89 + rand() * 1.03
    const angle = rand() * TAU
    b.level = 0
    if (marsh) b.cover(Cover.Moss, u, y - 0.05, v, 0.89, 0.28, 0.58, angle, 0x636436)
    b.cover(Cover.Reed, u, y, v, 0.89, h, 0.89, angle, rand() < 0.4 ? 0xb7bd54 : 0x7a903a)
  }
}

function lilies(b: Batch, land: Land, x: number, z: number, rand: Random) {
  for (let i = 0; i < 12; i++) {
    const u = x + (rand() - 0.5) * 3.9, v = z + (rand() - 0.5) * 3.1
    const flags = land.zone(u, v)
    if (!(flags & Zone.Water) || flags & BLOCKED) continue
    const water = land.height(u, v)
    // Only the flat part of the navigation surface matches the lake here;
    // near the bank it interpolates into the ground above the waterline.
    if (Math.abs(land.height(u - 0.65, v) - water) + Math.abs(land.height(u + 0.65, v) - water) +
        Math.abs(land.height(u, v - 0.65) - water) + Math.abs(land.height(u, v + 0.65) - water) > 0.035) continue
    const y = water + 0.048 + rand() * 0.014
    const r = 0.14 + rand() * 0.19, angle = rand() * TAU
    b.level = 1
    b.cover(Cover.Lily, u, y, v, r, 1, r, angle, i % 2 ? 0x84a647 : 0x548342)
    if (rand() > 0.34) continue
    b.level = 2
    b.cover(Cover.WaterFlower, u, y, v, r * 0.65, 0.13, r * 0.65, angle, i % 3 ? 0xffcbd4 : 0xfff1bd)
  }
}
