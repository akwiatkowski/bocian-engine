import { clamp } from '../land/grid'
import type { Season } from '../options'
import type { Geography, Memory, Scenario, WorldState } from './contracts'
import { environmentGrid } from './environment'
import { DAY, YEAR, SCENARIO_HOURS, type Models, dayOfYear, siteLocation } from './models'
import { LAST_HOUR } from './calendar'
import { astronomy } from './astronomy'
import { fronts, STORM_HISTORY } from './fronts'
import { SiteDetail } from './detail'
import { snowDrift } from './drifts'
import { insolation } from './shade'
import { simplified } from './simplified'

// Art direction: blossom, standing grain, leaf colour and settled snow.
export const SEASON_DAY:Record<Season,number> = {spring:117, summer:195, autumn:283, winter:15}
const START = -60*DAY // warm up from November so Jan 1 inherits a winter
const CHECKPOINT = 14*DAY // replay at most a fortnight plus the local storm window
const DEFAULT_SEED = 2026 // first year in the viewer, independent of geometry RNG
export interface Episode { start:number; scenario:Scenario }

function initialMemory(climate?:Geography['climate']):Memory {
  // Initialise the November warm-up from the corresponding weekly normals.
  // Some bundles use zero throughout for unavailable soil moisture.
  const week=Math.floor(dayOfYear(START)*52/365)
  const moisture=climate?.weekly?.soilMoisture?.[week]
  const depth=climate?.weekly?.snowDepth?.[week]
  const soil=typeof moisture==='number' && moisture>0 && moisture<=0.46 ? moisture : 0.29
  const snow=typeof depth==='number' && depth>0 && depth<=1.4 ? depth : 0
  return {wetness:0,soil,groundwater:0.5,drought:0,heat:0,snow,frost:0,
    ice:0,iceDebris:0,damage:0,waterLevel:0,flood:0,mud:0,puddles:0}
}

// Render caches may see a sequence of live and lab states. Revision numbers
// identify publications, not simulated time, and are never inputs to a solver.
let revision = 0

export class Simulation {
  // Wall time in ms for one publication, not integrated into model state.
  readonly costs = {integration:0,fronts:0,shade:0,drainage:0,succession:0}
  private models:Models
  private readonly grid
  private readonly location
  private readonly bands
  private readonly drift
  private readonly sunlight
  private readonly detail
  private drain
  private grow
  private readonly events:Episode[] = []
  private checkpoints = new Map<number,Memory>()
  private memory:Memory
  private hour = START
  private cursor = 0
  private snapshot!:WorldState
  private fogOverride:number|null = null
  private abandonment:number|null = null
  private generation = 0
  speed = 0 // simulated hours per real second; zero pauses the calendar

  constructor(private readonly geography:Geography, hours = 0, private readonly seed = DEFAULT_SEED,
              models:Partial<Models> = {}, timeline:readonly Episode[] = []) {
    this.location = geography.location ?? siteLocation()
    this.memory = initialMemory(geography.climate)
    this.grid = environmentGrid(geography)
    this.detail = new SiteDetail(geography,this.grid)
    this.bands = fronts(this.grid,seed)
    this.drift = snowDrift(geography,this.grid)
    this.sunlight = insolation(this.grid,this.location,geography.horizons)
    this.models = {...simplified,...models}
    this.drain = this.models.drainage(geography,this.grid)
    this.grow = this.models.succession(geography,this.grid)
    for (const {start,scenario} of timeline) {
      if (Number.isInteger(start) && start >= START && start <= LAST_HOUR && Object.hasOwn(SCENARIO_HOURS,scenario)
        && start > (this.events.at(-1)?.start ?? -Infinity)) this.events.push({start,scenario})
    }
    this.seek(hours)
  }

  get state() { return this.snapshot }
  get hours() { return this.cursor }
  get timeline():readonly Readonly<Episode>[] { return this.events }
  get fog() { return this.fogOverride }
  get historyRevision() { return this.generation }

  // Checkpoints are immutable reservoir values. The branch has its own
  // mutable grid, event list and cache index, and never moves the live clock.
  fork() {
    const branch = new Simulation(this.geography,0,this.seed,this.models,this.events)
    branch.checkpoints = new Map(this.checkpoints)
    branch.abandonment = this.abandonment
    branch.fogOverride = this.fogOverride
    branch.cursor = this.cursor
    branch.advanceTo(this.hour,true)
    return branch
  }

  focus(x:number,z:number,near:boolean) {
    return this.detail.focus(x,z,near)
  }

  setRewildSince(hours:number|null) {
    if (hours!==null && (!Number.isFinite(hours) || hours<0 || hours>LAST_HOUR)) throw new RangeError('Outside the simulation calendar')
    this.abandonment = hours===null ? null : Math.floor(hours)
    this.generation++
    this.publish()
  }

  setFog(fog:number|null) {
    this.fogOverride = fog === null ? null : clamp(fog)
    this.publish()
  }

  // Never transfer a simplified solver's intermediate reservoir values to a
  // replacement with different physics. Only the inputs and timeline survive.
  setModels(models:Partial<Models>) {
    this.models = {...simplified,...models}
    this.drain = this.models.drainage(this.geography,this.grid)
    this.grow = this.models.succession(this.geography,this.grid)
    this.replayFrom(START)
  }

  update(seconds:number) {
    if (this.speed && seconds>0) this.seek(this.cursor+seconds*this.speed)
    return this.state
  }

  seek(hours:number) {
    if (!Number.isFinite(hours)) throw new RangeError('Expected finite simulation hours')
    const previous = Math.floor(this.cursor*60)
    this.cursor = Math.max(0,Math.min(LAST_HOUR,hours))
    const target = Math.floor(this.cursor)
    if (target!==this.hour) this.advanceTo(target,false)
    else if (previous!==Math.floor(this.cursor*60)) {
      // Moving air does not trigger a terrain, ice or navigation rebuild.
      this.bands.current(Math.floor(this.cursor*60)/60,this.state.weather,this.state.scenario)
      this.detail.refresh()
    }
  }

  private advanceTo(target:number, replay:boolean) {
    const start=performance.now()
    // Leave enough history to refill the short-lived spatial forcing ring.
    if (replay || target<this.hour || target-this.hour>CHECKPOINT) {
      let at = Math.floor((target-STORM_HISTORY)/CHECKPOINT)*CHECKPOINT
      while (at >= START && !this.checkpoints.has(at)) at -= CHECKPOINT
      if (replay || at > this.hour || target < this.hour) {
        this.hour = Math.max(START,at)
        this.memory = at<START ? initialMemory(this.geography.climate) : {...this.checkpoints.get(at)!}
      }
    }
    const {weather,cryosphere,soil,hydrology} = this.models
    let index = this.events.findLastIndex(event=>event.start<=this.hour)
    while (this.hour < target) {
      if (this.events[index+1]?.start === this.hour) index++
      const scenario = this.events[index]?.scenario ?? 'natural'
      const forcing = weather(this.hour,this.seed,scenario,this.location,this.geography.climate)
      const liquid = cryosphere(this.memory,forcing)
      const runoff = soil(this.memory,forcing,liquid)
      if (this.hour>=target-STORM_HISTORY) this.bands.record(this.hour,scenario,forcing,liquid,runoff)
      hydrology(this.memory,runoff)
      this.hour++
      if (this.hour%YEAR===0) this.memory.heat = 0
      if (this.hour%CHECKPOINT===0) this.checkpoints.set(this.hour,{...this.memory})
    }
    this.publish(performance.now()-start)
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
    this.generation++
    this.advanceTo(Math.floor(this.cursor),true)
  }

  private publish(integration=0) {
    this.costs.integration=integration
    const start=performance.now()
    const day = dayOfYear(this.hour)
    const scenario = this.events.findLast(event=>event.start<=this.hour)?.scenario ?? 'natural'
    const weather = this.models.weather(this.hour,this.seed,scenario,this.location,this.geography.climate)
    if (this.fogOverride!==null) weather.fog = this.fogOverride
    this.models.local(this.grid,weather,this.memory)
    this.bands.history(this.hour,this.memory)
    this.snapshot = {hours:this.hour,day,daylight:astronomy(this.hour,this.location).daylight,revision:++revision,
      location:this.location, rewildSince:this.abandonment, detail:this.detail,
      weather, memory:{...this.memory}, environment:this.grid, scenario, plants:this.models.vegetation}
    const lightStart=performance.now()
    this.sunlight(this.hour,this.snapshot.plants.growth('birch',this.snapshot,0).density)
    const lightEnd=performance.now()
    this.costs.shade=lightEnd-lightStart
    // Route the hourly pulse at its boundary on playback AND direct seek.
    // Fractional cloud motion must not change a frozen hydrology tick.
    this.bands.current(this.hour,weather,scenario)
    if (this.memory.snow>0) this.drift()
    const drainageStart=performance.now()
    this.costs.fronts=lightStart-start+drainageStart-lightEnd
    this.drain(this.grid,weather,this.memory,this.hour)
    const growthStart=performance.now()
    this.costs.drainage=growthStart-drainageStart
    this.grow(this.grid,this.hour,this.abandonment)
    this.costs.succession=performance.now()-growthStart
    const minute = Math.floor(this.cursor*60)/60
    if (minute!==this.hour) this.bands.current(minute,weather,scenario)
    this.detail.refresh()
  }
}
