import { cell, type FieldSite, type TreeSite, type WorldState } from './contracts'
import type { Simulation } from './engine'
import { siteGrowth, successionStage, treeAge } from './succession'

export interface HistorySite {
  x:number
  z:number
  water:boolean
  lake:boolean
  specimen?:TreeSite | FieldSite
}

export type Scalar = 'temperature'|'rain'|'wind'|'wetness'|'soil'|'groundwater'|'drought'|'snow'|'ice'|
  'waterLevel'|'flow'|'ponding'|'flood'|'succession'|'sunHours'
const hazards = ['Drought','Storm','Flood','Freeze'] as const
export interface HistorySample {
  hours:number
  values:Record<Scalar,number> & {
    heat:number
    humidity:number
    density?:number
    bloom?:number
    fruit?:number
    height?:number
    age?:number
  }
  stage?:string
  baseline?:string
  conditions:Record<typeof hazards[number],boolean>
  succession:string
  events:string[]
}

// Model B display thresholds, not hazard warnings. Keep an episode visible
// even at a sheltered site or before the local reservoirs have responded.
function conditions(state:WorldState,i:number) {
  const {environment:grid,scenario} = state
  return {
    Drought: scenario==='drought' || grid.drought[i]>=0.5,
    Storm: scenario==='gale' || scenario==='blizzard' || grid.wind[i]>=17.2,
    Flood: scenario==='flood' || grid.flood[i]>=0.5,
    Freeze: grid.temperature[i]<=0,
  }
}

function sample(state:WorldState,site:HistorySite):HistorySample {
  const {hours,environment:grid,plants} = state
  const {specimen} = site
  const i = cell(grid,site.x,site.z)
  const kind = specimen && ('species' in specimen ? specimen.species : specimen.crop)
  const growth = specimen ? siteGrowth(specimen,state,i) : undefined
  const baseline = kind && specimen?.offsetDays ? plants.growth(kind,state,0).stage : growth?.stage
  // Project immediately: the next seek overwrites every local array.
  const values = {
    temperature:grid.temperature[i], rain:grid.rain[i], wind:grid.wind[i], wetness:grid.wetness[i],
    soil:grid.soil[i], groundwater:grid.groundwater[i], drought:grid.drought[i], snow:grid.snow[i],
    ice:grid.ice[i], waterLevel:grid.waterLevel[i], flow:grid.flow[i],
    ponding:grid.ponding[i], flood:grid.flood[i], succession:grid.succession[i],
    heat:state.memory.heat, humidity:state.weather.humidity, sunHours:grid.sunHours[i],
    density:growth?.density, bloom:growth?.bloom, fruit:growth?.fruit,
    height:specimen && 'crop' in specimen ? growth?.height : undefined,
    age:specimen && 'species' in specimen ? treeAge(specimen,hours) : undefined,
  }
  return {hours,values,stage:growth?.stage,baseline,conditions:conditions(state,i),
    succession:successionStage(values.succession),events:[]}
}

// Bound both grid projections and retained observations. Include the two
// sides of recent edits so even a short gale survives a multi-year stride.
function sampleHours(engine:Simulation,duration:number) {
  const end = engine.state.hours
  const start = Math.max(0,end-duration)
  const stride = Math.max(1,Math.ceil((end-start)/96))
  const hours = new Set([start,end])
  for (let h=end-stride;h>start;h-=stride) hours.add(h)
  let edits = 0
  for (let i=engine.timeline.length-1;i>=0 && edits<12;i--) {
    const {start:at} = engine.timeline[i]
    if (at<=start) break
    if (at>end) continue
    hours.add(at-1)
    hours.add(at)
    edits++
  }
  return [...hours].sort((a,b)=>a-b)
}

// One projection per step lets the inspector yield to the renderer or discard
// an unfinished replay when the selection, clock or weather branch changes.
export function* historySamples(engine:Simulation,site:HistorySite,duration:number) {
  const hours = sampleHours(engine,duration)
  const replay = hours.length>1 ? engine.fork() : undefined
  let previous:HistorySample | undefined
  for (const hour of hours) {
    replay?.seek(hour)
    const point = sample((replay ?? engine).state,site)
    for (const event of hazards) {
      if (point.conditions[event] && !previous?.conditions[event]) point.events.push(event)
    }
    if (previous && point.stage && point.stage!==point.succession && previous.stage!==point.stage) point.events.push(point.stage)
    if (previous && previous.succession!==point.succession) point.events.push(point.succession)
    yield point
    previous = point
  }
}
