import { clamp } from '../land/grid'
import type { Season } from '../options'
import type { Geography, Memory, Scenario, WorldState } from './contracts'
import { environmentGrid } from './environment'
import { DAY, YEAR, SCENARIO_HOURS, type Models, daylight, dayOfYear } from './models'
import { simplified } from './simplified'

// Art direction: blossom, standing grain, leaf colour and settled snow.
export const SEASON_DAY:Record<Season,number> = {spring:117, summer:195, autumn:283, winter:15}
const START = -60*DAY // warm up from November so Jan 1 inherits a winter
const CHECKPOINT = 14*DAY // replay at most a fortnight between visited dates
const LIMIT = 100*YEAR-1 // calendar range exposed by the viewer
const DEFAULT_SEED = 2026 // first year in the viewer, independent of geometry RNG
export interface Episode { start:number; scenario:Scenario }

function initialMemory():Memory {
  // November seed: damp loam, half-full aquifer and unfrozen water.
  return {wetness:0,soil:0.29,groundwater:0.5,drought:0,heat:0,snow:0,frost:0,
    ice:0,damage:0,waterLevel:0,flood:0,mud:0,puddles:0}
}

// Time is independent of rendering and train motion. Only the small integrated
// reservoirs are checkpointed. Local rasters are a projection, never history.
export class Simulation {
  private models:Models
  private readonly grid
  private readonly events:Episode[] = []
  private readonly checkpoints = new Map<number,Memory>()
  private memory = initialMemory()
  private hour = START
  private cursor = 0
  private snapshot!:WorldState
  private fogOverride:number|null = null
  speed = 0 // simulated hours per real second; zero pauses the calendar

  constructor(geography:Geography, hours = 0, private readonly seed = DEFAULT_SEED,
              models:Partial<Models> = {}, timeline:readonly Episode[] = []) {
    this.grid = environmentGrid(geography)
    this.models = {...simplified,...models}
    for (const {start,scenario} of timeline) {
      if (Number.isInteger(start) && start >= START && start <= LIMIT && Object.hasOwn(SCENARIO_HOURS,scenario)
        && start > (this.events.at(-1)?.start ?? -Infinity)) this.events.push({start,scenario})
    }
    this.seek(hours)
  }

  get state() { return this.snapshot }
  // Fractional hours for the sky and clock. Weather and terrain still update hourly.
  get hours() { return this.cursor }
  get timeline():readonly Readonly<Episode>[] { return this.events }
  get fog() { return this.fogOverride }

  setFog(fog:number|null) {
    this.fogOverride = fog === null ? null : clamp(fog)
    this.publish()
  }

  // Model changes replay all forcing. Never pass a simplified solver's
  // intermediate reservoir values to a replacement with different physics.
  setModels(models:Partial<Models>) {
    this.models = {...simplified,...models}
    this.replayFrom(START)
  }

  update(seconds:number) {
    if (this.speed && seconds>0) this.seek(this.cursor+seconds*this.speed)
    return this.state
  }

  seek(hours:number) {
    if (!Number.isFinite(hours)) throw new RangeError('Expected finite simulation hours')
    this.cursor = Math.max(0,Math.min(LIMIT,hours))
    this.advanceTo(Math.floor(this.cursor),false)
  }

  private advanceTo(target:number, replay:boolean) {
    if (!replay && target === this.hour) return
    // Prefer a previously visited checkpoint for large jumps in either direction.
    if (replay || target<this.hour || target-this.hour>CHECKPOINT) {
      let at = Math.floor(target/CHECKPOINT)*CHECKPOINT
      while (at >= START && !this.checkpoints.has(at)) at -= CHECKPOINT
      if (replay || at > this.hour || target < this.hour) {
        this.hour = Math.max(START,at)
        this.memory = at<START ? initialMemory() : {...this.checkpoints.get(at)!}
      }
    }
    const {weather,cryosphere,soil,hydrology} = this.models
    let index = this.events.findLastIndex(event=>event.start<=this.hour)
    while (this.hour < target) {
      if (this.events[index+1]?.start === this.hour) index++
      const forcing = weather(this.hour,this.seed,this.events[index]?.scenario ?? 'natural')
      const liquid = cryosphere(this.memory,forcing)
      hydrology(this.memory,soil(this.memory,forcing,liquid))
      this.hour++
      if (this.hour%YEAR===0) this.memory.heat = 0
      if (this.hour%CHECKPOINT===0) this.checkpoints.set(this.hour,{...this.memory})
    }
    this.publish()
  }

  setScenario(scenario:Scenario) {
    if (this.state.scenario===scenario) return
    // An edit after rewinding branches history. Give the preview its lead-in
    // but do not erase the previous episode (e.g. rain after drought).
    const previous = this.events.findLastIndex(event=>event.start<this.hour)
    this.events.length = previous+1
    const start = Math.max((this.events[previous]?.start ?? START)+1, this.hour-SCENARIO_HOURS[scenario])
    this.events.push({start,scenario})
    this.replayFrom(start)
  }

  resetWeather() {
    this.events.length = 0
    this.replayFrom(START)
  }

  private replayFrom(start:number) {
    for (const at of this.checkpoints.keys()) if (at>start) this.checkpoints.delete(at)
    // Force a fresh projection even for a change exactly at the cursor.
    this.advanceTo(Math.floor(this.cursor),true)
  }

  private publish() {
    const day = dayOfYear(this.hour)
    const scenario = this.events.findLast(event=>event.start<=this.hour)?.scenario ?? 'natural'
    const weather = this.models.weather(this.hour,this.seed,scenario)
    if (this.fogOverride!==null) weather.fog = this.fogOverride
    this.models.local(this.grid,weather,this.memory)
    this.snapshot = {hours:this.hour,day,daylight:daylight(day),revision:(this.snapshot?.revision ?? 0)+1,
      weather, memory:{...this.memory}, environment:this.grid, scenario, plants:this.models.vegetation}
  }
}
