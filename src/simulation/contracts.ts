import type { World } from '../world'
import type { BeaverDam } from './beaverDams'
import type { Horizons } from './shade'

// Simulation boundary. Distances are metres, time is in simulated hours since
// 1 January of year zero (a repeating 365-day calendar), fractions are 0..1.
export type Scenario = 'natural' | 'rain' | 'drought' | 'gale' | 'flood' | 'blizzard' | 'thaw'
export interface Weather {
  temperature: number // degrees C
  rain: number // mm/h, liquid equivalent including snow
  humidity: number // fraction
  cloud: number
  solar: number // W/m²
  windX: number // m/s east
  windZ: number // m/s south
  fog: number
}
export interface Memory {
  wetness: number
  soil: number // volumetric water content (m³/m³)
  groundwater: number // storage fraction
  drought: number
  heat: number // degree days above the growing base this year
  snow: number // m
  frost: number // m
  ice: number // m on still water
  iceDebris: number // m equivalent of recently broken lake ice
  damage: number
  waterLevel: number // m relative to survey
  flood: number
  mud: number
  puddles: number
}
export interface Location {
  latitude:number // degrees north
  longitude:number // degrees east
  utcOffset:number // hours east of UTC, fixed standard time
}
export interface Microclimate {
  soil:number
  temperature:number
  wind:number
  wetness:number
}
export interface LocalDetail {
  sample(x:number,z:number):Microclimate | undefined
}
export interface Environment {
  cols: number
  rows: number
  spacing: number
  // Static site descriptors, sampled at the simulation resolution.
  beaverDams?: readonly BeaverDam[]
  retention: Float32Array
  exposure: Float32Array
  shelter: Float32Array
  sunHours: Float32Array // potential direct sunshine, hours/day
  shade: Float32Array // fraction blocked by relief, buildings and trees
  // Reused local state arrays in the same units as Weather and Memory.
  temperature: Float32Array
  soil: Float32Array
  groundwater: Float32Array
  drought: Float32Array
  snow: Float32Array
  ice: Float32Array
  flood: Float32Array
  wind: Float32Array // m/s
  windX: Float32Array // east, m/s
  windZ: Float32Array // south, m/s
  rain: Float32Array // mm/h, liquid equivalent
  cloud: Float32Array
  wetness: Float32Array
  runoff: Float32Array // mm of recent excess
  flow: Float32Array // mm-equivalent routed water per site
  waterLevel: Float32Array // m relative to survey
  bed: Float32Array // lowest surveyed terrain in cell, m
  ponding: Float32Array // m above dry ground
  succession: Float32Array
}
export interface WorldState {
  readonly location: Location
  readonly rewildSince: number | null
  readonly detail?: LocalDetail
  readonly hours: number
  readonly day: number // 0..365, fractional day of year
  readonly daylight: number // hours
  readonly revision: number
  readonly scenario: Scenario
  readonly weather: Readonly<Weather>
  readonly memory: Readonly<Memory>
  readonly environment: Environment
  readonly plants: PlantModel
}
export type Species = 'birch' | 'oak' | 'alder' | 'fruit' | 'pine' | 'spruce' | 'grass' | 'sedge' | 'flower'
export type Crop = 'wheat' | 'maize' | 'rapeseed' | 'potato' | 'meadow'
export interface Growth {
  stage: string
  density: number
  height: number // fraction of mature height
  bloom: number
  autumn: number
  fruit: number
}
export interface PlantModel {
  growth(kind: Species | Crop, state: WorldState, offsetDays: number): Growth
}
export interface TreeSite {
  x:number; z:number; species: Species; offsetDays:number; height?:number; radius?:number
  source?: 'tree' | 'treeRow' | 'orchard'
  taggedSpecies?: boolean
  taggedHeight?: boolean
}
export interface FieldSite { crop: Crop; offsetDays:number; ring:[number,number][] }
// render3d bundles carry climatological normals, not dated observations.
type Normals = (number | null)[]
export interface Climate {
  source?: string
  reference_period?: string
  daily?: Partial<Record<'temperatureMean'|'temperatureMin'|'temperatureMax'|'precipitation',Normals>>
  weekly?: Partial<Record<'solarRadiation'|'sunshine'|'windSpeed'|'snowDepth'|'soilMoisture',Normals>>
}
export interface Geography {
  barriers?: World['barriers']
  horizons?: Horizons
  climate?: Climate
  location?: Location
  derelict?: boolean
  shore?: Float32Array
  lake?: Uint8Array
  level?: Float32Array
  cols: number
  rows: number
  spacing: number
  heights: Float32Array
  zones: Uint8Array
}
export function cell(grid: Environment, x:number, z:number) {
  const col = Math.round(x/grid.spacing + (grid.cols-1)/2)
  const row = Math.round(z/grid.spacing + (grid.rows-1)/2)
  return Math.max(0,Math.min(grid.rows-1,row))*grid.cols + Math.max(0,Math.min(grid.cols-1,col))
}
