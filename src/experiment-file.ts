import type { District } from './generate'
import type { Pose } from './navigation'
import { styles, type Style } from './options'
import { LAST_HOUR } from './simulation/calendar'
import type { Episode } from './simulation/engine'
import { DAY, SCENARIO_HOURS, siteLocation } from './simulation/models'
import { outsideSurvey, type Point, type Ring, type World } from './world'

export interface Bookmark { name:string; pose:Pose }
export interface ViewState {
  hours:number
  timeline:readonly Episode[]
  fog:number|null
  rewildSince:number|null
  style:Style
  light:number
  pose:Pose
}
export interface ExperimentState extends ViewState {
  rate:number // simulated hours per second, retained even when paused
  playing:boolean
  bookmarks:Bookmark[]
  visited:string[]
  journal:unknown
}
export interface JournalAccess {
  snapshot():unknown
  validate(value:unknown,district:District):boolean
  restore(value:unknown):boolean
}
export type LoadScene = (url:string,search:string)=>Promise<District>

const FORMAT = 'bocian-experiment'
const VERSION = 1
const MAX_BYTES = 64*1024*1024 // uncompressed JSON; imported files are parsed in memory
export const NAME_LENGTH = 64

function check(valid:boolean,field:string) {
  if (!valid) throw new Error(`Invalid ${field}.`)
}
function between(n:number,min:number,max:number) {
  return Number.isFinite(n) && n>=min && n<=max
}
function name(text:string) {
  return typeof text==='string' && !!text.trim() && text.length<=NAME_LENGTH
}
function checkPose(p:Pose) {
  check(p && ['orbit','plan','walk'].includes(p.mode) && name(p.landmark) && typeof p.moved==='boolean'
    && between(p.x,-100000,100000) && between(p.z,-100000,100000) && Number.isFinite(p.yaw)
    && between(p.tilt,-Math.PI/2,Math.PI/2) && between(p.distance,12,520),'camera pose')
}
export function checkView(s:ViewState) {
  check(s && between(s.hours,0,LAST_HOUR),'simulation clock')
  check(styles.includes(s.style) && Number.isInteger(s.light) && between(s.light,0,3),'style or lighting')
  check(s.fog===null || between(s.fog,0,1),'fog')
  check(s.rewildSince===null || Number.isInteger(s.rewildSince) && between(s.rewildSince,0,LAST_HOUR),'rewild date')
  check(Array.isArray(s.timeline),'weather history')
  // Preview lead-ins may reach the engine's November warm-up; rewinding keeps future events.
  let previous = -60*DAY-1
  for (const event of s.timeline) {
    check(event && Number.isInteger(event.start) && event.start>previous && event.start<=LAST_HOUR
      && typeof event.scenario==='string' && Object.hasOwn(SCENARIO_HOURS,event.scenario),'weather episode')
    previous = event.start
  }
  checkPose(s.pose)
}
function checkState(s:ExperimentState) {
  checkView(s)
  check([0.1,1,6,24,168,720].includes(s.rate) && typeof s.playing==='boolean','simulation clock')
  check(Array.isArray(s.bookmarks),'bookmarks')
  const names = new Set<string>()
  for (const bookmark of s.bookmarks) {
    check(bookmark && name(bookmark.name) && !names.has(bookmark.name),'bookmark name')
    names.add(bookmark.name)
    checkPose(bookmark.pose)
  }
  check(Array.isArray(s.visited) && s.visited.every(name) && new Set(s.visited).size===s.visited.length,'discovered sites')
  check(s.journal===null || typeof s.journal==='object' && !Array.isArray(s.journal),'journal')
}

// Bound the allocations and metre-stepped loops in terrain generation before
// asking the worker to try the actual scene. OSM features can extend well past the tile.
function point(p:Point) {
  return Array.isArray(p) && p.length===2 && between(p[0],-100000,100000) && between(p[1],-100000,100000)
}
function path(points:Ring) {
  return Array.isArray(points) && points.length>=2 && points.every(point)
}
function polygon(ring:Ring) {
  return path(ring) && ring.length>=3
}
function grid(g:World['terrain']) {
  return g && Number.isInteger(g.cols) && g.cols>=2 && Number.isInteger(g.rows) && g.rows>=2
    && g.cols*g.rows<=4096*1024 && between(g.resolution,0.1,1000)
    && Array.isArray(g.heights) && g.heights.length===g.rows*g.cols && g.heights.every(y=>between(y,-12000,12000))
}
function checkScene(w:World) {
  check(w && typeof w.name==='string' && !!w.name.trim() && between(w.sizeMeters,5,8192),'embedded scene')
  siteLocation(w.lat,w.lon,w.utcOffset)
  check(grid(w.terrain),'terrain grid')
  check(w.backdrop===undefined || grid(w.backdrop) && between(w.backdrop.halfExtent,1,100000),'backdrop')
  for (const layer of [w.water,w.wetlands,w.grass,w.forests,w.farmland]) {
    check(Array.isArray(layer) && layer.every(polygon),'land cover')
  }
  check(Array.isArray(w.forestLeaf) && w.forestLeaf.every(leaf=>leaf===null || typeof leaf==='string'),'forest types')
  for (const layer of [w.lamps,w.trees]) check(Array.isArray(layer) && layer.every(point),'map point')
  check(Array.isArray(w.buildings) && w.buildings.every(b=>b && polygon(b.footprint) && typeof b.kind==='string'
    && (b.height==null || between(b.height,0,1000)) && (b.levels==null || between(b.levels,0,300))),'buildings')
  check(Array.isArray(w.plots) && w.plots.every(p=>{
    const ring=p?.footprint
    if (polygon(ring)) return true
    return Array.isArray(ring) && ring.length>=3 &&
      ring.every(q=>Array.isArray(q) && q.length===2 && q.every(Number.isFinite)) && outsideSurvey(ring,w.sizeMeters/2)
  }),'plots')
  check(Array.isArray(w.stations) && w.stations.every(s=>s && point([s.x,s.z])),'stations')
  for (const layer of [w.rails,w.platforms,w.barriers]) check(Array.isArray(layer) && layer.every(p=>p && path(p.path)),'linear features')
  for (const layer of [w.roads,w.waterways]) {
    check(Array.isArray(layer) && layer.every(p=>p && path(p.path) && between(p.width,0,10000)),'road or waterway')
  }
}

// Capture the state synchronously: on a running clock the scene may finish
// inflating several frames later. Store geographic data, never its original URL.
export async function experimentFile(scene:Blob,state:ExperimentState) {
  checkState(state)
  const snapshot = JSON.stringify(state)
  const magic = new Uint8Array(await scene.slice(0,2).arrayBuffer())
  const text = magic[0]===0x1f && magic[1]===0x8b
    ? await new Response(scene.stream().pipeThrough(new DecompressionStream('gzip'))).text() : await scene.text()
  checkScene(JSON.parse(text))
  const file = new Blob([`{"format":"${FORMAT}","version":${VERSION},"state":`,snapshot,',"scene":',text,'}'],{type:'application/json'})
  check(file.size<=MAX_BYTES,'file size (maximum 64 MiB)')
  return file
}

export async function readExperiment(file:Blob) {
  check(file.size<=MAX_BYTES,'file size (maximum 64 MiB)')
  const save = JSON.parse(await file.text())
  if (save?.format!==FORMAT || save.version!==VERSION) throw new Error('Choose a Bocian experiment file (version 1).')
  const state:ExperimentState = save.state
  checkState(state)
  checkScene(save.scene)
  const scene = new Blob([JSON.stringify(save.scene)],{type:'application/json'})
  return {state,scene}
}

// No writes or navigation until the worker has built the map and all references
// have been checked against the *incoming* district, not the one on screen.
export async function inspectExperiment(file:Blob,load:LoadScene,journal?:JournalAccess) {
  const {scene,state} = await readExperiment(file)
  const url = URL.createObjectURL(scene)
  try {
    const district = await load(url,`?style=${state.style}`)
    check(state.visited.every(name=>district.sites.some(site=>site.name===name)),'discovered site for this scene')
    check(state.journal===null || !!journal?.validate(state.journal,district),'journal for this scene')
    return {name:district.name,state}
  } finally {
    URL.revokeObjectURL(url)
  }
}
