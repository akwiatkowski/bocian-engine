import { CatmullRomCurve3, Vector3 } from 'three'
import type { Ring, World } from '../world'
import type { Grid } from './grid'

// Metres above the track bed: the rail head sits on the existing sleeper + web.
export const RAIL_TOP = 0.291
// PKP PLK Iet-107, section 2.2.1: nominal contact height above the rail head (m).
export const CONTACT_HEIGHT = 5.6
// Standard gauge (1.435 m between inner faces) plus a 65 mm model rail head.
export const HEAD_WIDTH = 0.065
export const RAIL_OFFSET = (1.435 + HEAD_WIDTH) / 2

export interface TrainRoute {
  points: Float32Array // xyz at rail-head height, ordered along the visible track
  stop: number // metres along the track; -1 for a through service
}

// OSM splits a running line into ways, sometimes mapped in opposite directions.
// Only join unambiguous endpoints; never send a train down a turnout by array order.
export function smoothRails(rails: World['rails'], grid: Grid) {
  const ends = new Map<string, Ring[]>()
  const ways: World['rails'] = []
  for (const {path,electrified} of rails) {
    const line = path.filter(([x,z],i) => !i || x !== path[i-1][0] || z !== path[i-1][1])
    if (line.length < 2) continue
    ways.push({path:line,electrified})
    for (const point of [line[0],line.at(-1)!]) {
      const key = `${electrified}:${point}`
      const incident = ends.get(key)
      if (incident) incident.push(line)
      else ends.set(key,[line])
    }
  }
  const joined: World['rails'] = []
  const used = new Set<Ring>()
  for (const {path,electrified} of ways) {
    if (used.has(path)) continue
    used.add(path)
    for (let side=0; side<2; side++) {
      for (;;) {
        const end = path.at(-1)!
        const incident = ends.get(`${electrified}:${end}`)!
        if (incident.length !== 2) break
        const next = incident.find(line => !used.has(line))
        if (!next) break
        used.add(next)
        if (next[0][0] !== end[0] || next[0][1] !== end[1]) next.reverse()
        for (let i=1; i<next.length; i++) path.push(next[i])
      }
      path.reverse()
    }
    joined.push({path:sampleCurve(path,grid),electrified})
  }
  return joined
}

// Centripetal Catmull-Rom interpolates survey points even at uneven spacing
// (Yuksel, Schaefer & Keyser, 2011). Rasterisation and rendering share this axis.
const STEP = 2 // m, one height sample in the reference scene
function sampleCurve(path: Ring, grid: Grid) {
  if (path.length === 2) return path
  const curve = new CatmullRomCurve3(path.map(([x,z]) => new Vector3(x,0,z)),false,'centripetal')
  const smooth: Ring = [path[0]]
  const p = new Vector3()
  const last = path.length-1
  for (let i=0; i<last; i++) {
    const a=path[i], b=path[i+1]
    const length = Math.hypot(b[0]-a[0],b[1]-a[1])
    // Avoid metre-scale subdivision of kilometres of off-map approach track.
    const outside = Math.max(Math.abs(a[0])-grid.halfWidth,Math.abs(a[1])-grid.halfDepth)
    if (outside < 2*length) {
      const steps = Math.max(4,Math.ceil(length/STEP))
      for (let k=1; k<steps; k++) {
        curve.getPoint((i+k/steps)/last,p)
        smooth.push([p.x,p.z])
      }
    }
    smooth.push(b)
  }
  return smooth
}

// Only the two longest continuous electrified runs get services. Station markers
// can sit between the tracks or on the platform rather than on the centreline.
export function trainRoutes(runs: {points:number[]; length:number}[], stations: World['stations']) {
  const platformReach = 25 // m, allow an island platform and adjacent tracks
  const routes: TrainRoute[] = []
  runs.sort((a,b) => b.length-a.length)
  for (const {points} of runs.slice(0,2)) {
    let nearest = platformReach, stop = -1, distance = 0
    for (let i=0; i<points.length; i+=3) {
      const x = points[i], z = points[i+2]
      if (i) distance += Math.hypot(x-points[i-3],points[i+1]-points[i-2],z-points[i-1])
      for (const station of stations) {
        const gap = Math.hypot(x-station.x,z-station.z)
        if (gap < nearest) { nearest=gap; stop=distance }
      }
    }
    routes.push({points:Float32Array.from(points),stop})
  }
  return routes
}
