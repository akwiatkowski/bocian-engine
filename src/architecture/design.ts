import { Color } from 'three'
import type { Batch } from '../batch'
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
const MODERN = [
  { wall: 0xf3ebdc, trim: 0xc3bdb3, wood: 0x343e45, roof: 0x404750 },
  { wall: 0xeee4cc, trim: 0xdfbb8b, wood: 0x765540, roof: 0x585457 },
  { wall: 0xe7e6e2, trim: 0x969da0, wood: 0x393e39, roof: 0x853c2e },
]
const NORDIC = [
  { wall: 0x9e352b, trim: 0xfff1cf, wood: 0x522d2a, roof: 0x303439 },
  { wall: 0x415960, trim: 0xebe8db, wood: 0x243b3d, roof: 0x292d34 },
  { wall: 0xbc823e, trim: 0xfff0cc, wood: 0x603e31, roof: 0x454947 },
  { wall: 0x812d27, trim: 0xf2eee3, wood: 0x402e2c, roof: 0x3c393a },
]
const MODEL = [
  { wall: 0xffcf61, trim: 0xfff2d1, wood: 0x306078, roof: 0xd84029 },
  { wall: 0x69c4bd, trim: 0xfffbdf, wood: 0x284d65, roof: 0x355998 },
  { wall: 0xff9070, trim: 0xfff5df, wood: 0x563854, roof: 0x99314c },
  { wall: 0xffe6b1, trim: 0xffffff, wood: 0x427483, roof: 0x198c90 },
]
const RUINS = [
  { wall: 0x928977, trim: 0xb9ac94, wood: 0x51453c, roof: 0x69483c },
  { wall: 0x91806a, trim: 0x82766c, wood: 0x493d34, roof: 0x584844 },
  { wall: 0xafab94, trim: 0xccc0a7, wood: 0x5c5547, roof: 0x7d503a },
]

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
  era: 'Prussian' | 'Postwar' | 'Contemporary'
  repair: 'original' | 'renovated' | 'weathered' | 'ruined'
  scar: number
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

export function design(building: Building, area: number, width: number, random: () => number, b: Batch, district: number): Design {
  const { kind, buildingMaterial, roofShape } = building
  const church = /^(church|cathedral|chapel)$/.test(kind)
  const shop = /^(commercial|retail|shop)$/.test(kind)
  const block = /^(apartments|block|flats)$/.test(kind)
  const workshop = /^(workshop|industrial|warehouse|hangar|factory)$/.test(kind)
  const barn = kind === 'barn'
  const garage = kind === 'garage' || kind === 'garages'
  const shed = workshop || barn || garage || /^(shed|outbuilding|farm_auxiliary)$/.test(kind)
  const house = !church && !shop && !block && !shed
  const heritage = b.style === 'Heritage', nordic = b.style === 'Nordic', model = b.style === 'Diorama'
  // Neighbours often date from the same building boom; infill has its own age.
  const age = random() < 0.46 ? district : random()
  let era: Design['era'] = 'Postwar'
  if (age < 0.41 && !block && !workshop) era = 'Prussian'
  if (age > 0.72) era = 'Contemporary'
  if (heritage || church) era = 'Prussian'
  const old = era === 'Prussian', modern = era === 'Contemporary'
  const upkeep = random()
  let repair: Design['repair'] = 'original'
  if (!model && !modern && !church) {
    if (upkeep < 0.29) repair = 'weathered'
    else if (!heritage && upkeep < 0.79) repair = 'renovated'
  }
  if (b.derelict) repair = 'ruined'
  const timber = !church && (nordic || buildingMaterial === 'wood'
    || (!buildingMaterial && !model && random() < (shed && !workshop ? 0.65 : 0.07)))
  const brick = !timber && !model && (buildingMaterial === 'brick' || (!buildingMaterial && random() < (old ? 0.37 : 0.13)))
  const framed = old && !brick && !model && !nordic && !church && !block
  const colour = random()
  let finish = FINISHES[Math.floor(colour * FINISHES.length)]
  if (modern) finish = MODERN[Math.floor(colour * MODERN.length)]
  if (workshop) finish = WORKSHOP
  if (block) finish = BLOCK
  if (timber) finish = TIMBER
  if (brick) finish = BRICK
  if (framed) finish = { wall: colour < 0.55 ? 0xf1dfbc : 0xe8c392, trim: 0xffebc3, wood: 0x50342a, roof: 0x9e472d }
  if (nordic) finish = NORDIC[Math.floor(colour * NORDIC.length)]
  if (model) finish = MODEL[Math.floor(colour * MODEL.length)]
  if (b.derelict) finish = RUINS[Math.floor(colour * RUINS.length)]
  if (church) finish = CHURCH

  let floors = 1
  if (block) floors = 3 + Math.floor(random() * 2)
  if (house && area > 77 && random() < (area > 140 ? 0.56 : 0.27)) floors = 2
  if (building.height && !church && !shed) floors = Math.max(1, Math.round(building.height / 3))
  if (building.levels) floors = Math.max(1, Math.round(building.levels))
  let height = floors * (2.96 + random() * 0.32)
  if (shed) height = 2.45 + random() * 0.38
  if (workshop) height = 4.6
  if (barn) height = 3.8
  if (church) height = 6.6
  if (building.height) height = Math.max(floors * 2.6, building.height)

  let pitch = 0.63 + random() * 0.3
  if (shed || block || shop) pitch = 0.33 + random() * 0.22
  if (modern && house) pitch *= 0.66
  if (heritage || nordic) pitch = (shed ? 0.6 : 0.89) + random() * (nordic ? 0.48 : 0.22)
  if (model) pitch = shed ? 0.53 : 0.84
  // Steep hay lofts and low garage roofs, unless the survey specifies the roof.
  if (barn && !roofShape) pitch = Math.min(0.9, 8 / width)
  if (garage && !roofShape && !heritage && !nordic) pitch = 0.18
  if (church) pitch = 1.08
  if (roofShape === 'flat' || (!roofShape && !church && !heritage && !nordic && !model &&
    ((workshop && random() < 0.5) || (modern && !shed && random() < 0.36)))) pitch = 0
  let hip = !church && !shed && !nordic && !old && random() < (model ? 0.75 : 0.48) ? 1 : 0
  if (roofShape) hip = ['hipped', 'pyramidal', 'half-hipped'].includes(roofShape) ? 1 : 0
  if (roofShape === 'half-hipped') hip = 0.42
  // A signed fraction of the ridge marks the bay last retiled or lost to rot.
  const scar = (random() < 0.5 ? -1 : 1) * (0.08 + random() * 0.18)
  
  return {
    era, repair, scar,
    church, shop, block, shed, workshop, house, timber, brick, floors, height, pitch, hip,
    shutters: house && !modern && !brick && !nordic && (model || random() < (old ? 0.78 : 0.38)),
    gableBeams: framed,
    balcony: block || (house && floors > 1 && random() < 0.48),
    dormer: !b.derelict && house && random() < (modern ? 0.13 : 0.6),
    wall: b.style === 'European' || church ? paint(building.buildingColour, finish.wall) : finish.wall,
    roof: b.style === 'European' || church ? paint(building.roofColour, finish.roof) : finish.roof,
    trim: finish.trim, wood: finish.wood,
  }
}
