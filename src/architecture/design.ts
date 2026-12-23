import { Color } from 'three'
import type { Building } from '../world'

// Limewash, coloured joinery, local brick and plain clay tile. Keep the
// joinery and roof paired so the street varies without becoming patchwork.
const FINISHES = [
  { wall: 0xf1dfbc, trim: 0xfff1d8, wood: 0x38594b, roof: 0xb35838 },
  { wall: 0xe0b883, trim: 0xffe6bc, wood: 0x54413a, roof: 0x7d4030 },
  { wall: 0xd5dcc6, trim: 0xf8efd9, wood: 0x355760, roof: 0x995039 },
  { wall: 0xe5ccbb, trim: 0xfff3d9, wood: 0x723f34, roof: 0x525b62 },
  { wall: 0xf2e5cc, trim: 0xd2c3a9, wood: 0x554237, roof: 0x744138 },
]
const BRICK = { wall: 0xb36a4c, trim: 0xeac498, wood: 0x493a36, roof: 0x683e36 }
const TIMBER = { wall: 0x976f50, trim: 0xdfc79e, wood: 0x4c3b32, roof: 0x555453 }
const BLOCK = { wall: 0xe0d4bc, trim: 0xf5ebd6, wood: 0x52636c, roof: 0x8d4936 }
const CHURCH = { wall: 0xa6553c, trim: 0xeac89a, wood: 0x493630, roof: 0x713b33 }
const WORKSHOP = { wall: 0xa09685, trim: 0xccc6b8, wood: 0x535f5b, roof: 0x616668 }

export const IRON = 0x383c3b
export const STONE = 0x83786c
export const GLASS = [0x47616d, 0x5b757b, 0x3c505d, 0x6b8184, 0x435963]

function paint(colour: string | null, fallback: number) {
  if (!colour) return fallback
  if (/^#?[a-f\d]{6}$/i.test(colour)) return parseInt(colour.replace('#', ''), 16)
  const names: Record<string, number> = Color.NAMES
  const named = names[colour.toLowerCase()]
  return typeof named === 'number' ? named : fallback
}

export interface Design {
  church: boolean
  shop: boolean
  block: boolean
  shed: boolean
  workshop: boolean
  house: boolean
  timber: boolean
  brick: boolean
  floors: number
  height: number
  pitch: number
  hip: number
  shutters: boolean
  gableBeams: boolean
  balcony: boolean
  dormer: boolean
  wall: number
  roof: number
  trim: number
  wood: number
}

export function design(building: Building, area: number, width: number, random: () => number): Design {
  const { kind, buildingMaterial, roofShape } = building
  const church = /^(church|cathedral|chapel)$/.test(kind)
  const shop = /^(commercial|retail|shop)$/.test(kind)
  const block = /^(apartments|block|flats)$/.test(kind)
  const workshop = /^(industrial|warehouse|hangar|factory)$/.test(kind)
  const smallHouse = !building.name && (building.levels ?? 1) === 1 && (area < 49 || width < 4.7)
  const shed = workshop || /^(shed|garage|garages|barn|farm_auxiliary)$/.test(kind)
    || (!church && !block && !shop && smallHouse)
  const house = !church && !shop && !block && !shed
  const timber = buildingMaterial === 'wood' || (!buildingMaterial && (shed ? !workshop && random() < 0.65 : house && random() < 0.09))
  const brick = buildingMaterial === 'brick' || (!timber && !buildingMaterial && random() < 0.22)
  let finish = FINISHES[Math.floor(random() * FINISHES.length)]
  if (workshop) finish = WORKSHOP
  if (block) finish = BLOCK
  if (timber) finish = TIMBER
  if (brick) finish = BRICK
  if (church) finish = CHURCH

  let floors = 1
  if (block) floors = 3 + Math.floor(random() * 2)
  if (house && area > 77 && random() < (area > 140 ? 0.56 : 0.27)) floors = 2
  if (building.height && !church && !shed) floors = Math.max(1, Math.round(building.height / 3))
  if (building.levels) floors = Math.max(1, Math.round(building.levels))
  let height = floors * (2.96 + random() * 0.32)
  if (shed) height = workshop ? 4.6 : 2.45 + random() * 0.38
  if (church) height = 6.6
  if (building.height) height = Math.max(floors * 2.6, building.height)

  let pitch = 0.63 + random() * 0.3
  if (church) pitch = 1.08
  if (shed || block || shop) pitch = 0.33 + random() * 0.22
  if (roofShape === 'flat' || (!roofShape && workshop && random() < 0.5)) pitch = 0
  let hip = !church && !shed && random() < 0.28 ? 1 : 0
  if (roofShape) hip = ['hipped', 'pyramidal', 'half-hipped'].includes(roofShape) ? 1 : 0
  if (roofShape === 'half-hipped') hip = 0.42
  return {
    church, shop, block, shed, workshop, house, timber, brick, floors, height, pitch, hip,
    shutters: house && !brick && random() < 0.48,
    gableBeams: house && !brick && (timber || random() < 0.28),
    balcony: block || (house && floors > 1 && random() < 0.48),
    dormer: house && random() < 0.47,
    wall: paint(building.buildingColour, finish.wall),
    roof: paint(building.roofColour, finish.roof),
    trim: finish.trim, wood: finish.wood,
  }
}
