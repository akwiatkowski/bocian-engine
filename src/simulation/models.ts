import type { Environment, Memory, PlantModel, Scenario, Weather } from './contracts'

// Each solver advances one simulated hour. The integrator owns time, events
// and checkpoints; no hidden solver clocks or renderer state. A replacement
// can replay the same forcing instead of inheriting another solver's history.
export interface Models {
  weather(hour:number, seed:number, scenario:Scenario): Weather
  cryosphere(memory:Memory, weather:Weather): number // mm of liquid water reaching soil
  soil(memory:Memory, weather:Weather, liquidMm:number): number // runoff in mm
  hydrology(memory:Memory, runoffMm:number): void
  vegetation: PlantModel
  local(grid:Environment, weather:Weather, memory:Memory): void
}

export const DAY = 24 // hours
export const YEAR = 365 * DAY // fixed-length year for repeatable seasonal shortcuts
export const SCENARIO_HOURS: Record<Scenario,number> = {
  // Preview windows: expose the accumulated consequences even when paused.
  natural:0, rain:1, drought:21*DAY, gale:3, flood:2*DAY, blizzard:4*DAY, thaw:2*DAY,
}

export function dayOfYear(hour:number) {
  return ((hour % YEAR + YEAR) % YEAR) / DAY
}

// Smooth stylised central-European cycle. Polish lowland art targets, not
// an astronomical ephemeris: roughly 8 h in December, 16 h in June.
export function daylight(day:number) {
  return 12 + 4*Math.cos(2*Math.PI*(day-172)/365)
}
