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

// These are the only layers updated between hourly publications.
export const airLayers=['rain','cloud','wind','windX','windZ'] as const
export type Publication = {
  hours:number
  state:Omit<WorldState,'detail'|'plants'|'environment'>
  grid:Environment
  timeline:readonly Episode[]
  generation:number
  fog:number|null
  costs:Simulation['costs']
} | {hours:number; air:Pick<Environment,typeof airLayers[number]>}

export function publish(engine:Simulation,previous?:WorldState):Publication {
  const {hours}=engine
  if (engine.state===previous) {
    const {rain,cloud,wind,windX,windZ}=previous.environment
    return {hours,air:{rain,cloud,wind,windX,windZ}}
  }
  const {detail,plants,environment,...state}=engine.state
  return {hours,state,grid:environment,timeline:engine.timeline,generation:engine.historyRevision,fog:engine.fog,costs:engine.costs}
}
