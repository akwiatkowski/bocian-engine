import type { Simulation } from './engine'
import { applyActions, createSimulation, publish, type ComputeRequest } from './protocol'
import { historySamples, type HistorySite, type HistorySample } from './history'

let engine:Simulation
self.onmessage = ({data}:MessageEvent<ComputeRequest | {history:number;site:HistorySite;duration:number}>)=>{
  if ('history' in data) {
    // The generator snapshots the timeline on its first step. Yield between
    // batches to avoid blocking live weather commands on a long history.
    current=data.history
    const replay=historySamples(engine,data.site,data.duration)
    const points:HistorySample[]=[]
    const batch=()=>{
      if (current!==data.history) return
      const end=performance.now()+8
      do {
        const next=replay.next()
        if (next.done) {
          self.postMessage({history:current,points})
          return
        }
        points.push(next.value)
      } while (performance.now()<end)
      setTimeout(batch,0)
    }
    batch()
    return
  }
  const previous=data.init ? undefined : engine.state
  const previousHours=engine?.hours
  if (data.init) engine=createSimulation(data.init.source,data.init.clock)
  applyActions(engine,data.actions)
  // Clone only changed layers. Their backing buffers still belong to the solver.
  self.postMessage(publish(engine,previous,data.actions,previousHours))
}
let current=0
