import type { District } from './generate'
import type { Geography } from './simulation/contracts'

// Snapshot the survey inputs, not the current flood, snow or walking surface.
export function geography(district:District):Geography {
  const {ground,zones,shore,lake,level,derelict,location,climate} = district
  const {cols,rows,spacing,heights} = ground
  return {cols,rows,spacing,heights,zones,shore,lake,level,derelict,location,climate,
    barriers:district.barriers,horizons:district.horizons}
}
