import { clamp, Zone } from '../land/grid'
import { beaverDams, damProgress, impound } from './beaverDams'
import { cell, type Environment, type Geography, type Memory, type Weather } from './contracts'

const LAND = 0, STREAM = 1, LAKE = 2
const INLET_AREA = 12 // Model B: cells represented by one upstream crossing

// Build the drainage graph once. A publication routes the recent runoff pulse,
// not an additional time step: seeking and sampling the same storm commute.
export function drainage(source:Geography, grid:Environment) {
  const {bed,cols,rows} = grid
  const n = bed.length
  const kind = new Uint8Array(n), spill = new Float32Array(n)
  const core = new Int32Array(n).fill(-1)
  // Preserve narrow tributaries that fall between weather sample centres.
  bed.fill(Infinity)
  for (let row=0,i=0; row<source.rows; row++) {
    const z = (row-(source.rows-1)/2)*source.spacing
    for (let col=0; col<source.cols; col++,i++) {
      const k = cell(grid,(col-(source.cols-1)/2)*source.spacing,z)
      bed[k] = Math.min(bed[k],source.heights[i])
      if (source.shore ? source.shore[i]>=0 : !(source.zones[i]&Zone.Water)) continue
      const survey = source.level?.[i] ?? source.heights[i]
      if (source.shore && (core[k]<0 || source.shore[i]<source.shore[core[k]])) core[k] = i
      if (!kind[k] || survey<spill[k]) spill[k] = survey
      kind[k] = source.lake?.[i] ? LAKE : kind[k] || STREAM
    }
  }
  for (let k=0; k<n; k++) {
    // Coarser source DEMs can leave empty bins between adjacent samples.
    if (bed[k]===Infinity) {
      const x = (k%cols-(cols-1)/2)*grid.spacing/source.spacing
      const z = (Math.floor(k/cols)-(rows-1)/2)*grid.spacing/source.spacing
      bed[k] = source.heights[Math.round(z+(source.rows-1)/2)*source.cols+Math.round(x+(source.cols-1)/2)]
    }
    if (!kind[k]) spill[k] = bed[k]
    if (kind[k]!==STREAM) core[k] = -1
  }

  function edge(k:number) { return k<cols || k>=n-cols || k%cols===0 || k%cols===cols-1 }
  function neighbours(k:number, visit:(i:number)=>void) {
    const col = k%cols
    for (let row=k-cols; row<=k+cols; row+=cols) {
      if (row<0 || row>=n) continue
      if (col) visit(row-1)
      if (row!==k) visit(row)
      if (col<cols-1) visit(row+1)
    }
  }

  // Trace each mapped network inland from its lowest boundary crossing. An
  // enclosed lake has no outside outlet. Only upstream crossings admit flow.
  const order = new Uint32Array(n), downstream = new Int32Array(n).fill(-1)
  const inlet = new Uint8Array(n), visited = new Uint8Array(n)
  let count = 0
  for (let start=0; start<n; start++) {
    if (!kind[start] || visited[start]) continue
    let end = count, outlet = start
    order[end++] = start
    visited[start] = 1
    for (let p=count; p<end; p++) {
      const k = order[p]
      const preferBoundary = edge(k) && !edge(outlet)
      if (preferBoundary || (edge(k)===edge(outlet) && spill[k]<spill[outlet])) outlet = k
      neighbours(k,i=>{
        if (kind[i] && !visited[i]) {
          visited[i] = 1
          order[end++] = i
        }
      })
    }
    const first = count
    order[count++] = outlet
    visited[outlet] = 2
    for (let p=first; p<count; p++) {
      const k = order[p]
      neighbours(k,i=>{
        if (visited[i]!==1) return
        visited[i] = 2
        downstream[i] = k
        if (edge(i) && !edge(k) && kind[i]===STREAM) inlet[i] = 1
        order[count++] = i
      })
    }
  }

  // Priority-Flood (Barnes et al., 2014), seeded by channels and open map
  // edges. Each dry cell is queued once at its lowest escape elevation. Ties
  // drain to the earlier cell, so flats never introduce cycles.
  const heap = new Uint32Array(n)
  let size = 0
  function push(k:number) {
    let p = size++
    while (p && spill[heap[(p-1)>>1]]>spill[k]) {
      heap[p] = heap[(p-1)>>1]
      p = (p-1)>>1
    }
    heap[p] = k
  }
  function pop() {
    const k = heap[0], last = heap[--size]
    let p = 0
    while (p*2+1<size) {
      let child = p*2+1
      if (child+1<size && spill[heap[child+1]]<spill[heap[child]]) child++
      if (spill[heap[child]]>=spill[last]) break
      heap[p] = heap[child]
      p = child
    }
    heap[p] = last
    return k
  }
  for (let k=0; k<n; k++) if (kind[k] || edge(k)) {
    visited[k] = 1
    push(k)
  }
  while (size) {
    const k = pop()
    if (!kind[k]) order[count++] = k
    neighbours(k,i=>{
      if (!visited[i]) {
        downstream[i] = k
        spill[i] = Math.max(spill[i],spill[k])
        visited[i] = 1
        push(i)
      } else if (!kind[k] && spill[i]<spill[k] && (downstream[k]<0 || spill[i]<spill[downstream[k]])) {
        downstream[k] = i
      }
    })
  }

  // Connected hollows share one storage volume and spillway, rather than
  // filling individual pixels in traversal order. Lakes share a stage too.
  const owner = new Int32Array(n).fill(-1), pools = new Map<number,number[]>()
  for (const k of order) {
    if (owner[k]>=0) continue
    owner[k] = k
    if (kind[k]===STREAM || (!kind[k] && bed[k]>=spill[k])) continue
    const cells = [k]
    for (const p of cells) neighbours(p,i=>{
      if (owner[i]>=0 || kind[i]!==kind[k] || spill[i]!==spill[k]) return
      if (kind[i]===LAND && bed[i]>=spill[i]) return
      owner[i] = k
      downstream[i] = k
      cells.push(i)
    })
    if (!kind[k]) pools.set(k,cells.sort((a,b)=>bed[a]-bed[b]))
  }
  const area = new Uint32Array(n).fill(1), reach = new Int32Array(n).fill(-1)
  for (let p=n-1; p>=0; p--) {
    const k = order[p], to = downstream[k]
    if (inlet[k]) area[k] += INLET_AREA
    if (to>=0) area[to] += area[k]
  }
  for (const k of order) {
    if (kind[k]) reach[k] = owner[k]
    else if (downstream[k]>=0) reach[k] = reach[downstream[k]]
  }

  const dams = beaverDams(source,grid,core,downstream,spill,reach)
  grid.beaverDams = dams
  const byCell = new Map(dams.map(dam=>[dam.cell,dam]))
  return (grid:Environment, weather:Weather, memory:Memory, hours=0) => {
    const {flow,ponding,waterLevel,flood} = grid
    ponding.fill(0)
    for (let k=0; k<n; k++) {
      // Model B: unsaturated soils intercept up to 55% of the excess.
      const deficit = clamp((0.42-grid.soil[k])/0.25)
      flow[k] = grid.runoff[k]*(kind[k] ? 1 : 1-0.55*deficit*grid.retention[k])
      if (inlet[k]) {
        const baseflow = grid.groundwater[k]*(1-memory.drought)
        const rain = grid.rain[k]*clamp((weather.temperature+1)/2)
        flow[k] += INLET_AREA*(grid.runoff[k]+baseflow+rain)
      }
    }
    for (let p=n-1; p>=0; p--) {
      const k = order[p], to = downstream[k]
      let out = flow[k]
      const pool = pools.get(k)
      if (pool && out>0) {
        // Equal-area cells: mm times cell count is proportional to volume.
        // Raise a horizontal surface to the next contour or the spillway.
        let level = bed[pool[0]], wet = 0
        while (wet<pool.length && out>0) {
          const next = ++wet<pool.length ? bed[pool[wet]] : spill[k]
          const fill = Math.min(out,(next-level)*1000*wet)
          level += fill/(1000*wet)
          out -= fill
        }
        for (let j=0; j<wet; j++) ponding[pool[j]] = level-bed[pool[j]]
      }
      if (byCell.size && kind[k]===STREAM && out>0) {
        const dam = byCell.get(k)
        // Only a fraction of this two-day pulse is delayed. High flows
        // overtop the crest; the mature pond is not an unlimited sink.
        if (dam) out -= damProgress(dam,hours)*Math.min(out*0.35,120)
      }
      if (to>=0) flow[to] += out
    }
    // Illustrative rating curve: channel capacity grows with contributing
    // area. The regional slow head remains; replace most of its storm rise
    // with local discharge. Small streams expose their beds before lakes.
    const head = memory.waterLevel-0.48*memory.flood
    for (const k of order) {
      const river = reach[k]
      if (river===k) {
        const pulse = flow[k]/(flow[k]+38*Math.sqrt(area[k]))
        const drawdown = kind[k]===STREAM ? 0.68*memory.drought*(1-pulse) : 0
        waterLevel[k] = head+0.78*pulse-drawdown
      } else if (river>=0 && (kind[k] || spill[river]+waterLevel[river]>spill[k])) {
        waterLevel[k] = waterLevel[river]
        if (!kind[k]) ponding[k] = Math.max(ponding[k],spill[river]+waterLevel[k]-bed[k])
      } else waterLevel[k] = 0
      const rise = kind[k] ? waterLevel[k] : ponding[k]
      const film = Math.min(flood[k],grid.wetness[k]*0.1)
      flood[k] = clamp(Math.max(rise/(kind[k] ? 0.65 : 0.25),film))
    }
    for (const dam of dams) impound(grid,dam,hours,memory.drought)
  }
}
