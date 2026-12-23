import type { Environment, Geography, Location, Memory, PlantModel, Scenario, Weather } from './contracts'

// Each solver advances one simulated hour. The integrator owns time, events
// and checkpoints; no hidden solver clocks or renderer state. A replacement
// can replay the same forcing instead of inheriting another solver's history.
export interface Models {
  weather(hour:number, seed:number, scenario:Scenario, location:Location, climate?:Geography['climate']): Weather
  cryosphere(memory:Memory, weather:Weather): number // mm of liquid water reaching soil
  soil(memory:Memory, weather:Weather, liquidMm:number): number // runoff in mm
  hydrology(memory:Memory, runoffMm:number): void
  vegetation: PlantModel
  local(grid:Environment, weather:Weather, memory:Memory): void
  drainage(source:Geography, grid:Environment): (grid:Environment, weather:Weather, memory:Memory, hours?:number)=>void
  succession(source:Geography, grid:Environment): (grid:Environment, hours:number, rewildSince:number|null)=>void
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

// Old imports lacking coordinates use the bundled Miały survey, not browser
// geolocation. For other regions infer a standard meridian (15° per hour)
// only when the survey omitted its UTC offset. No civil DST transitions.
export function siteLocation(lat?:number,lon?:number,utcOffset?:number):Location {
  if (lat===undefined && lon===undefined) return {latitude:52.80927,longitude:16.1757,utcOffset:1}
  if (lat===undefined || lon===undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180)
    throw new RangeError('Survey coordinates require both lat (-90..90) and lon (-180..180)')
  if (utcOffset!==undefined && (!Number.isFinite(utcOffset) || utcOffset < -12 || utcOffset>14))
    throw new RangeError('Survey utcOffset must be between -12 and +14 hours')
  return {latitude:lat,longitude:lon,utcOffset:utcOffset ?? Math.round(lon/15)}
}
