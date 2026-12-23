import type { Climate } from './simulation/contracts'
import type { SurveyLayers } from './survey'

// Miasteczko render3d: metres relative to the cell centre, x east, z south.
export type Point = [number, number]
export type Ring = Point[]
export interface Building {
  footprint: Ring
  height: number | null
  levels: number | null
  kind: string
  inferredUse?: true
  building?: string | null
  housenumber?: string | null
  shop?: string | null
  amenity?: string | null
  tags?: Record<string, string>
  name: string | null
  roofShape: string | null
  buildingColour: string | null
  roofColour: string | null
  buildingMaterial: string | null
}
export interface World extends SurveyLayers {
  name: string
  lat?: number
  lon?: number
  utcOffset?: number
  climate?: Climate
  sizeMeters: number
  backdrop?: { cols: number; rows: number; heights: number[]; resolution: number; halfExtent: number }
  terrain: { cols: number; rows: number; resolution: number; heights: number[] }
  buildings: Building[]
  plots: { footprint: Ring; id: string }[]
  roads: { path: Ring; highway: string; width: number; surface: string; name: string | null }[]
  rails: { path: Ring; electrified: boolean }[]
  platforms: { path: Ring; area: boolean }[]
  stations: { x: number; z: number; name: string }[]
  waterways: { path: Ring; width: number }[]
  water: Ring[]
  wetlands: Ring[]
  forests: Ring[]
  forestLeaf: (string | null)[]
  trees: Ring
  grass: Ring[]
  farmland: Ring[]
  crops?: (string | null)[]
  lamps: Ring
  barriers: { path: Ring; height: number; kind: string }[]
}
export type Height = (x: number, z: number) => number

// A survey may include parcels in a different coordinate frame. Do not feed
// disjoint rings to the strip index, but preserve their bytes in saved scenes.
export function outsideSurvey(ring:Ring,half:number) {
  return ring.every(([x])=>x>half) || ring.every(([x])=>x< -half)
    || ring.every(([,z])=>z>half) || ring.every(([,z])=>z< -half)
}

// A separate sequence for each property/tree keeps detail stable across chunk changes.
export function random(seed: number) {
  // Numerical Recipes, §7.1: 32-bit linear congruential generator.
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
}

export function inside(x: number, z: number, ring: Ring) {
  // Even–odd crossing rule (Franklin, PNPOLY), boundary assigned to one side.
  let hit = false
  let [ax, az] = ring[ring.length - 1]
  for (const [bx, bz] of ring) {
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) hit = !hit
    ax = bx
    az = bz
  }
  return hit
}
