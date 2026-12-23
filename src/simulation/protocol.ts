import type { Environment, Geography, Scenario, WorldState } from './contracts'
import { Simulation, type Episode } from './engine'

export interface InitialClock {
  hours:number
  timeline:readonly Episode[]
  fog:number|null
  rewildSince:number|null
  scenario?:Scenario
  speed:number
}

export type Action = {kind:'seek';hours:number} | {kind:'weather';scenario:Scenario} |
  {kind:'reset'} | {kind:'fog';fog:number|null} | {kind:'rewild';hours:number|null}

export interface ComputeRequest {
  init?:{source:Geography;clock:InitialClock}
  actions:Action[]
}

export function createSimulation(source:Geography,clock:InitialClock) {
  const sim=new Simulation(source,clock.hours,undefined,{},clock.timeline)
  if (clock.scenario) sim.setScenario(clock.scenario)
  if (clock.rewildSince!==null) sim.setRewildSince(clock.rewildSince)
  if (clock.fog!==null) sim.setFog(clock.fog)
  sim.speed=clock.speed
  return sim
}

// Coalesce scrubbing, but never move a seek across a weather edit. The
// timestamp of the edit is part of the resulting weather history.
export function enqueue(actions:Action[],action:Action) {
  const last=actions.at(-1)
  if (last?.kind===action.kind && (action.kind==='seek' || action.kind==='fog')) actions[actions.length-1]=action
  else actions.push(action)
}

export function applyActions(engine:Simulation,actions:Action[]) {
  for (const action of actions) {
    switch (action.kind) {
      case 'seek': engine.seek(action.hours); break
      case 'weather': engine.setScenario(action.scenario); break
      case 'fog': engine.setFog(action.fog); break
      case 'rewild': engine.setRewildSince(action.hours); break
      case 'reset': engine.resetWeather(); break
    }
  }
}

// Only the first publication contains the survey and drainage graph. Sunshine
// and shade are dynamic: leaf density can change even within the same day.
type Terrain='cols'|'rows'|'spacing'|'retention'|'exposure'|'shelter'|'bed'|'beaverDams'
type DynamicGrid=Omit<Environment,Terrain>
export type Publication = {
  hours:number
  state:Omit<WorldState,'detail'|'plants'|'environment'>
  grid:Environment|Partial<DynamicGrid>
  timeline:readonly Episode[]
  generation:number
  fog:number|null
  costs:Simulation['costs']
} | {hours:number; air?:Pick<Environment,'rain'|'cloud'|'wind'|'windX'|'windZ'>}

export function publish(engine:Simulation,previous?:WorldState,actions?:Action[],previousHours?:number):Publication {
  const {hours}=engine
  if (engine.state===previous) {
    if (previousHours!==undefined && Math.floor(previousHours*60)===Math.floor(hours*60)) return {hours}
    const {rain,cloud,wind,windX,windZ}=previous.environment
    return {hours,air:{rain,cloud,wind,windX,windZ}}
  }
  const {detail,plants,environment,...state}=engine.state
  const grid=previous ? changedLayers(engine.state,previous,actions) : environment
  return {hours,state,grid,timeline:engine.timeline,generation:engine.historyRevision,fog:engine.fog,costs:engine.costs}
}

function changedLayers(state:WorldState,previous:WorldState,actions?:Action[]):Partial<DynamicGrid> {
  const {environment}=state
  if (actions?.every(action=>action.kind==='fog' || action.kind==='rewild')) {
    return state.rewildSince===previous.rewildSince ? {} : {succession:environment.succession}
  }
  const {cols,rows,spacing,retention,exposure,shelter,bed,beaverDams,succession,...grid}=environment
  // With no abandonment the layer stays zero. Send it once when returning to cultivation.
  if (state.rewildSince===null && previous.rewildSince===null) return grid
  return {...grid,succession}
}
