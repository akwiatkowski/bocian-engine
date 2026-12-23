import type { Point, Ring } from './world'

// Metres along a clockwise footprint edge, heights in world coordinates.
export interface WindowOpening {
  u: number
  width: number
  sill: number
  head: number
  colour: number
  lit: boolean
}

// Local metres: the origin is the centre of the sill; +X follows the facade
// to the right as seen from outside, +Z points out towards the street.
export interface Entrance {
  ring: Ring
  windows?: WindowOpening[][] // one row per edge, ordered from its start
  origin: Point
  yaw: number
  floor: number
  height: number
  width: number
  kind: string
  era: string
  wood: number
  trim: number
  derelict: boolean
  seed: number
}
