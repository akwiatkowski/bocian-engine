import type { Scenario, WorldState } from './simulation/contracts'
import { SEASON_DAY, type Simulation } from './simulation/engine'
import { DAY, YEAR } from './simulation/models'

export type Route = 'year' | 'years' | 'extremes' | 'views'

// Give the overrides their normal preview windows. Thaw follows settled snow,
// and the first shower after the drought precedes the sustained flood.
const extremes: [number,Scenario][] = [
  // Leave the previous comparison strictly before each 48 h lead-in.
  [15,'blizzard'], [18,'thaw'], [195,'drought'], [196,'rain'], [199,'flood'], [200,'gale'],
]

export function trial(live:Pick<Simulation,'fork'>, route:Route) {
  const playback = live.fork()
  playback.seek(0)
  const stops:number[] = []
  if (route==='extremes') {
    playback.resetWeather()
    playback.setFog(null)
    for (const [day,scenario] of extremes) {
      const hours = day*DAY+12
      playback.seek(hours)
      playback.setScenario(scenario)
      stops.push(hours)
      if (scenario==='thaw') {
        playback.seek(hours+DAY)
        playback.setScenario('natural')
      }
    }
    playback.seek(0)
  } else if (route==='year') {
    for (const day of Object.values(SEASON_DAY).sort((a,b)=>a-b)) stops.push(day*DAY+12)
    stops.push(YEAR)
  } else if (route==='years') {
    for (let year=0;year<5;year++) stops.push(year*YEAR+SEASON_DAY.summer*DAY+12,(year+1)*YEAR)
  } else stops.push(SEASON_DAY.summer*DAY+12)
  const seek = playback.fork()
  playback.speed = DAY
  return {playback,seek,stops}
}

// Exercise the playback integrator, not a series of direct jumps. Both clocks
// integrate every hour; project the grid weekly and at each exact stop.
export async function compareAt(playback:Simulation, seek:Simulation, hours:number, draw?:()=>Promise<void>) {
  let lastDraw = performance.now()
  for (let remaining=hours-playback.hours; remaining>0; remaining-=7*DAY) {
    playback.update(Math.min(remaining/DAY,7))
    if (draw && performance.now()-lastDraw>32) {
      await draw()
      lastDraw = performance.now()
    }
  }
  seek.seek(0)
  seek.seek(hours)
  if (playback.hours!==hours || seek.hours!==hours) return `Clock did not reach hour ${hours}`
  return difference(playback.state,seek.state)
}

// Revisions and mutable arrays have different identities by design. Check all
// cells now, before the next projection overwrites either set of rasters.
export function difference(a:WorldState,b:WorldState):string|null {
  if (a.hours!==b.hours || a.day!==b.day || a.daylight!==b.daylight) return 'Calendar or daylight changed'
  if (a.scenario!==b.scenario) return `Weather: ${a.scenario} vs ${b.scenario}`
  for (const group of ['weather','memory','environment'] as const) {
    for (const [key,x] of Object.entries(a[group])) {
      const y = Reflect.get(b[group],key)
      if (typeof x==='number') {
        if (!Number.isFinite(x) || x!==y) return `${group}.${key}: ${x} vs ${y}`
      } else if (x instanceof Float32Array) {
        if (!(y instanceof Float32Array) || x.length!==y.length) return `${group}.${key}: grid size changed`
        for (let i=0;i<x.length;i++) {
          if (!Number.isFinite(x[i]) || x[i]!==y[i]) return `${group}.${key}[${i}]: ${x[i]} vs ${y[i]}`
        }
      }
    }
  }
  return null
}

// A water ripple can change a few pixels even with animation paused. Count
// pixels with a visible change (>16 of 255 in any RGB channel), not PNG bytes.
export function changedPercent(a:Uint8ClampedArray,b:Uint8ClampedArray) {
  if (a.length!==b.length || !a.length) throw new Error('Capture dimensions changed')
  let changed = 0
  for (let i=0;i<a.length;i+=4) {
    if (Math.abs(a[i]-b[i])>16 || Math.abs(a[i+1]-b[i+1])>16 || Math.abs(a[i+2]-b[i+2])>16) changed++
  }
  return changed*400/a.length
}
