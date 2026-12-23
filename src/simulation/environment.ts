import { Zone, clamp } from '../land/grid'
import type { Environment, Geography } from './contracts'
import type { Models } from './models'

// Ten metres resolves individual clearings without integrating weather at
// road-mask resolution. Keep exact shore and infrastructure masks separate.
const SPACING = 10
const NEIGHBOUR = 20 // m, sample terrain on either side of the site

export function environmentSize(source:Geography) {
  const cols = Math.ceil((source.cols-1)*source.spacing/SPACING)+1
  const rows = Math.ceil((source.rows-1)*source.spacing/SPACING)+1
  return {cols,rows,spacing:SPACING}
}

export function environmentGrid(source:Geography):Environment {
  const {spacing,heights,zones} = source
  const {cols,rows}=environmentSize(source)
  const layer = () => new Float32Array(cols*rows)
  const retention = layer(), exposure = layer(), shelter = layer()
  const radius = Math.max(1,Math.round(NEIGHBOUR/spacing))
  for (let j=0,k=0; j<rows; j++) for (let i=0; i<cols; i++,k++) {
    const col = Math.max(0,Math.min(source.cols-1,Math.round((source.cols-1)/2+(i-(cols-1)/2)*SPACING/spacing)))
    const row = Math.max(0,Math.min(source.rows-1,Math.round((source.rows-1)/2+(j-(rows-1)/2)*SPACING/spacing)))
    const p = row*source.cols+col
    const north = heights[Math.max(0,row-radius)*source.cols+col]
    const south = heights[Math.min(source.rows-1,row+radius)*source.cols+col]
    const west = heights[row*source.cols+Math.max(0,col-radius)]
    const east = heights[row*source.cols+Math.min(source.cols-1,col+radius)]
    const flags = zones[p]
    const forest = !!(flags & Zone.Forest)
    const waterside = !!(flags & (Zone.Water | Zone.Marsh | Zone.Shore))
    const paved = !!(flags & (Zone.Building | Zone.Road | Zone.Rail))
    // Model B tuning: a two metre hollow retains most of its runoff; an
    // exposed south-facing slope (falling towards +z) thaws sooner.
    const hollow = ((north+south+west+east)/4-heights[p])/2
    retention[k] = waterside ? 1 : clamp((paved ? 0.05 : forest ? 0.62 : 0.33)+hollow)
    shelter[k] = clamp((forest ? 0.72 : paved ? 0.3 : 0.08)+hollow*0.25)
    exposure[k] = clamp(0.55+(north-south)/NEIGHBOUR-shelter[k]*0.55)
  }
  return {cols,rows,spacing:SPACING,retention,exposure,shelter,temperature:layer(),soil:layer(),
    groundwater:layer(),drought:layer(),snow:layer(),ice:layer(),flood:layer(),wind:layer(),
    windX:layer(),windZ:layer(),rain:layer(),cloud:layer(),wetness:layer(),runoff:layer(),
    flow:layer(),waterLevel:layer(),bed:layer(),ponding:layer(),succession:layer(),sunHours:layer(),shade:layer()}
}

// Downscale the accumulated catchment state only at publication time. All
// coefficients are relative microclimate contrasts, not another time step.
export const localConditions:Models['local'] = (grid,w,m) => {
  for (let k=0; k<grid.soil.length; k++) {
    const wet = grid.retention[k], sun = grid.exposure[k], shade = grid.shelter[k]
    grid.temperature[k] = w.temperature + (sun-0.5)*w.solar/200 - wet*0.7
    grid.soil[k] = Math.min(0.46,Math.max(0,m.soil+(wet-0.33)*0.19+(0.5-sun)*0.05))
    grid.groundwater[k] = clamp(m.groundwater+(wet-0.33)*0.5)
    grid.drought[k] = clamp(m.drought*(1.12+sun*0.35-wet*0.96-shade*0.35))
    grid.snow[k] = m.snow*(1.22-sun*0.45-shade*0.24)
    grid.ice[k] = m.ice*(1.09-sun*0.18)
    grid.flood[k] = clamp(m.flood*(wet+0.35) + m.puddles*wet*0.16)
  }
}
