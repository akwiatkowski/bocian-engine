import { LAST_HOUR } from './calendar'
import type { Environment, Geography, Scenario, WorldState } from './contracts'
import { SiteDetail } from './detail'
import type { Episode, Simulation } from './engine'
import type { HistorySample, HistorySite } from './history'
import { plants } from './plants'
import { createSimulation, enqueue, type Action, type InitialClock, type Publication } from './protocol'

// A single request in flight bounds queued browser messages on slow devices.
// A user edit supersedes an older response; playback, in contrast, must show
// intermediate frames even when the solver is slower than the display.
export class LiveClock {
  private readonly actions:Action[]=[]
  private readonly worker=new Worker(new URL('./worker.ts',import.meta.url),{type:'module'})
  private readonly ready=Promise.withResolvers<void>()
  private pending=true
  private elapsed=0
  private cursor=0
  private detail!:SiteDetail
  private snapshot!:WorldState
  private generation=0
  private events:readonly Episode[]=[]
  private fogOverride:number|null=null
  private historyId=0
  private receiveHistory?: (samples:HistorySample[])=>void
  private lastState?:Extract<Publication,{grid:unknown}>
  private layers?:Environment|Partial<Environment>
  private failure?:Error
  private settled?:PromiseWithResolvers<void>
  costs!:Simulation['costs']
  speed:number

  private constructor(private readonly source:Geography,clock:InitialClock) {
    this.speed=clock.speed
    this.worker.onmessage=({data}:MessageEvent<Publication | {history:number;points:HistorySample[]}>)=>{
      if ('history' in data) {
        if (data.history===this.historyId) this.receiveHistory?.(data.points)
        return
      }
      // An edit can supersede an hour with a minute or just a fog change.
      // Accumulate the deltas without touching the displayed frame until settled.
      if ('grid' in data) this.lastState=data
      const layers='grid' in data ? data.grid : data.air
      if (this.layers) Object.assign(this.layers,layers)
      else this.layers=layers
      if (this.actions.length) {
        this.send()
        return
      }
      this.pending=false
      if (this.lastState) {
        const {state,timeline,generation,fog,costs}=this.lastState
        this.lastState=undefined
        this.events=timeline
        this.generation=generation
        this.fogOverride=fog
        this.costs=costs
        const grid={...this.snapshot?.environment,...this.layers}
        if (!this.detail) this.detail=new SiteDetail(source,grid)
        else this.detail.replace(grid)
        // Lab forks count up from 1. Render caches reserve -1 for unseen.
        this.snapshot={...state,revision:-state.revision-1,environment:grid,detail:this.detail,plants}
      } else if (this.layers) {
        Object.assign(this.snapshot.environment,this.layers)
        this.detail.refresh()
      }
      this.layers=undefined
      this.cursor=data.hours
      this.ready.resolve()
      this.settled?.resolve()
      this.settled=undefined
    }
    this.worker.onerror=event=>{
      this.speed=0
      this.pending=false
      this.failure=new Error(event.message || 'Environmental simulation failed')
      this.ready.reject(this.failure)
      this.settled?.reject(this.failure)
      if (this.snapshot) {
        const status=document.createElement('p')
        status.setAttribute('role','alert')
        status.textContent='Simulation stopped. Reload the page to restart.'
        document.querySelector('#clock')!.replaceChildren(status)
      }
      this.worker.terminate()
    }
    this.worker.postMessage({init:{source,clock},actions:[]})
    window.addEventListener('pagehide',event=>{ if (!event.persisted) this.worker.terminate() })
  }

  static async start(source:Geography,clock:InitialClock) {
    const live=new LiveClock(source,clock)
    await live.ready.promise
    return live
  }
  get state() { return this.snapshot }
  get hours() { return this.cursor }
  get fog() { return this.fogOverride }
  get timeline() { return this.events }
  get historyRevision() { return this.generation }

  private send() {
    this.pending=true
    this.worker.postMessage({actions:this.actions})
    this.actions.length=0
  }
  private edit(action:Action) {
    if (this.failure) throw this.failure
    enqueue(this.actions,action)
    if (!this.pending) this.send()
  }
  seek(hours:number) {
    this.elapsed=0
    this.edit({kind:'seek',hours})
  }
  setFog(fog:number|null) { this.edit({kind:'fog',fog}) }
  setScenario(scenario:Scenario) { this.edit({kind:'weather',scenario}) }
  setRewildSince(hours:number|null) { this.edit({kind:'rewild',hours}) }
  resetWeather() { this.edit({kind:'reset'}) }
  focus(x:number,z:number,near:boolean) { return this.detail.focus(x,z,near) }
  update(seconds:number) {
    if (this.speed && seconds>0 && !this.failure) {
      this.elapsed+=seconds*this.speed
      if (!this.pending) {
        const target=Math.min(LAST_HOUR,this.cursor+this.elapsed)
        // Fractional light movement needs no simulation or worker traffic.
        if (Math.floor(target*60)===Math.floor(this.cursor*60)) this.cursor=target
        else this.edit({kind:'seek',hours:target})
        this.elapsed=0
      }
    } else if (!this.speed) this.elapsed=0
    return this.state
  }
  whenSettled() {
    if (this.failure) return Promise.reject(this.failure)
    if (!this.pending) return Promise.resolve()
    this.settled ??= Promise.withResolvers<void>()
    return this.settled.promise
  }
  history(site:HistorySite,duration:number,receive:(samples:HistorySample[])=>void) {
    this.receiveHistory=receive
    this.worker.postMessage({history:++this.historyId,site,duration})
  }
  // Only the explicit scenario lab needs an independently driven local solver.
  fork() {
    return createSimulation(this.source,{hours:this.hours,timeline:this.timeline,fog:this.fog,
      rewildSince:this.state.rewildSince,speed:0})
  }
}
