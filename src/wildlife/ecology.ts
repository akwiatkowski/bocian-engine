import type { District } from '../generate'
import { clamp, Zone } from '../land/grid'
import { cell, type WorldState } from '../simulation/contracts'
import { GRASS_COVER } from '../simulation/succession'
import type { Kind } from './models'

// Model B: illustrative lowland Polish passage windows, zero-based days.
// A family keeps its offset across seeks and years. +Z points south.
export type Passage='north'|'south'|'settled'|'away'
export function familyDay(day:number,phase:number) {
  return day+phase*2-6
}
export function passage(kind:Kind,day:number,phase:number):Passage {
  if (kind!=='stork' && kind!=='crane') return 'settled'
  const date=familyDay(day,phase)
  if (date<(kind==='stork' ? 71 : 43)) return 'away'
  if (date<(kind==='stork' ? 95 : 76)) return 'north'
  if (date<(kind==='stork' ? 225 : 266)) return 'settled'
  if (date<(kind==='stork' ? 252 : 310)) return 'south'
  return 'away'
}

// Relative preferences, not population or caloric estimates. Evaluate food
// from the active plant model once per publication, not once per candidate.
export function habitatQuality({fields,fieldIds,zones,ground}:District) {
  const crops=new Float32Array(fields.length+1)
  // Borrowed until the next sample; thousands of candidates share this storage.
  const result={score:0,feed:0,storm:0}
  let grass=0, mast=0, sedge=0
  function update(state:WorldState) {
    const {plants}=state
    grass=plants.growth('grass',state,0).density
    mast=plants.growth('oak',state,0).fruit
    sedge=plants.growth('sedge',state,0).density
    for (let i=0;i<fields.length;i++) {
      const {crop,offsetDays}=fields[i]
      const growth=plants.growth(crop,state,offsetDays)
      crops[i+1]=growth.stage==='stubble' ? 0.6 : 0.55*growth.density+0.45*growth.fruit
    }
  }
  function at(state:WorldState,kind:Kind,x:number,z:number,twilight:number) {
    const env=state.environment, k=cell(env,x,z)
    const {cols,rows,spacing}=ground
    const i=Math.round(z/spacing+(rows-1)/2)*cols+Math.round(x/spacing+(cols-1)/2)
    const zone=zones[i], field=env.succession[k]>=GRASS_COVER ? 0 : fieldIds[i]
    const woods=zone&Zone.Forest ? 1 : clamp(env.succession[k]*3)
    const refuge=Math.max(woods,env.shelter[k])
    const bank=zone&(Zone.Marsh|Zone.Shore) ? 1 : clamp(env.soil[k]*2-0.25)
    const exposed=(1-env.drought[k])*clamp(1-env.snow[k]*4)
    const storm=clamp(env.rain[k]/12+Math.max(0,env.wind[k]-6)/12)
    const dusk=clamp(1-Math.abs(twilight)/3), dark=clamp(twilight+0.5)
    let food:number, activity:number
    if (kind==='roe') {
      food=exposed*(woods*0.28+(1-woods)*(field ? 0.35+crops[field] : grass*0.78))
      activity=0.23+0.77*dusk
    } else if (kind==='boar') {
      food=exposed*(woods*(0.5+mast)+crops[field]+bank*0.35)
      activity=0.23+0.77*dark
    } else if (kind==='fox') {
      food=0.2+exposed*(0.32*grass+0.35*bank+0.18*woods)
      activity=0.28+0.72*Math.max(dark,dusk)
    } else if (kind==='duck') {
      food=0.28+bank*sedge*0.72
      activity=0.82-0.58*dark
    } else {
      food=exposed*(1-woods)*(0.35*grass+0.6*bank+0.5*crops[field])
      activity=0.9*(1-dark)
    }
    result.feed=clamp(food)*activity*(1-storm*0.92)
    // Waders shelter on margins, not below a closed canopy.
    const cover=kind==='stork' || kind==='crane' ? refuge*(1-woods) : refuge
    result.score=result.feed+cover*(1-activity+storm)+(kind==='duck' ? 0.2*bank : 0)
    result.storm=storm
    return result
  }
  return {update,at}
}
