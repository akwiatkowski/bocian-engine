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
  damage: number
  waterLevel: number // m relative to survey
  flood: number
  mud: number
  puddles: number
}
export interface Environment {
  cols: number
  rows: number
  spacing: number
  // Static site descriptors, sampled at the simulation resolution.
  retention: Float32Array
  exposure: Float32Array
  shelter: Float32Array
  // Reused local state arrays in the same units as Weather and Memory.
  temperature: Float32Array
  soil: Float32Array
  groundwater: Float32Array
  drought: Float32Array
  snow: Float32Array
  ice: Float32Array
  flood: Float32Array
  wind: Float32Array // m/s
}
export interface WorldState {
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
export interface TreeSite { x:number; z:number; species: Species; offsetDays:number; height?:number; radius?:number }
export interface FieldSite { crop: Crop; offsetDays:number; ring:[number,number][] }
export interface Geography {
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
