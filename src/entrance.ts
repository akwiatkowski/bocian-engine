import type { Point, Ring } from './world'

// Local metres: the origin is the centre of the sill; +X follows the facade
// to the right as seen from outside, +Z points out towards the street.
export interface Entrance {
  ring: Ring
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
