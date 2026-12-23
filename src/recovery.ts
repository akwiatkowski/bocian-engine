import type { ExperimentState } from './experiment-file'
import type { Optics } from './postcard'

// One handoff for this tab, never a permanent downgrade or a reload loop.
const KEY='bocian-device-recovery'
export interface Recovery extends ExperimentState { motionSeconds:number; optics:Optics }

export function takeRecovery(storage:Storage,url:string):Recovery | undefined {
  const saved=storage.getItem(KEY)
  if (!saved) return
  storage.removeItem(KEY)
  const record=JSON.parse(saved)
  if (record.url===url) return record.state
}

export function recoveryHandler(storage:Storage,url:string,recovering:boolean,
  capture:()=>Recovery,reload:()=>void,failed:(message:string)=>void) {
  let handled=false
  return (reason:string)=>{
    if (handled) return
    handled=true
    try {
      storage.setItem(KEY,JSON.stringify({url,state:capture()}))
    } catch (error) {
      failed(`Graphics stopped. Could not save this view: ${error}`)
      return
    }
    if (recovering) failed(`WebGL2 stopped: ${reason}. Your view is saved in this tab.`)
    else reload()
  }
}
