import type { District } from './generate'
import type { Navigation } from './navigation'
import type { InitialClock } from './simulation/protocol'
import type { LiveClock } from './simulation/live'
import { experimentFile, inspectExperiment, NAME_LENGTH, readExperiment,
  type Bookmark, type ExperimentState, type JournalAccess, type LoadScene } from './experiment-file'
import './experiment.css'

const CACHE = 'bocian-experiments'
const HANDOFF = 'bocian-exploration'
export let restored:ExperimentState|undefined

// Keep the bytes that actually built the landscape. Saving neither requires a
// network connection nor risks picking up a newer survey at the same address.
export async function experimentScene(query:URLSearchParams,recovery?:ExperimentState) {
  restored = recovery
  const id = query.get('experiment')
  if (id!==null) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid experiment identifier.')
    const cached = await (await caches.open(CACHE)).match(`./experiment-${id}`)
    if (!cached) throw new Error('Experiment no longer in this browser. Reopen the saved file.')
    const {scene,state} = await readExperiment(await cached.blob())
    // A style change has its own, more recent timeline, pose and playback handoff.
    if (!recovery && !query.has('hours')) restored = state
    return scene
  }
  if (query.has('local')) {
    const local = await (await caches.open('bocian-scenes')).match('./local-scene')
    if (!local) throw new Error('Local map is no longer available. Open the default map to import it again.')
    return local.blob()
  }
  const response = await fetch(query.get('scene') || './mialy.json.gz')
  if (!response.ok) throw new Error(`Map request failed (${response.status})`)
  return response.blob()
}

export function experimentClock(state:ExperimentState):InitialClock {
  const {hours,timeline,fog,rewildSince,playing,rate}=state
  return {hours,timeline,fog,rewildSince,speed:playing ? rate : 0}
}

interface Panel {
  scene:Blob
  engine:LiveClock
  nav:Navigation
  explore:{visited:Set<string>}
  style:ExperimentState['style']
  lighting():number
  load:LoadScene
  journal?:JournalAccess
}

export function experimentPanel({scene,engine,nav,explore,style,lighting,load,journal}:Panel) {
  const panel = document.createElement('details')
  panel.id = 'experiment'
  panel.innerHTML = `
    <summary>Bookmarks &amp; experiment file</summary>
    <div class="line">
      <input type="text" placeholder="Name this view" aria-label="Bookmark name" maxlength="${NAME_LENGTH}">
      <button id="bookmark">Pin view</button>
    </div>
    <div id="bookmarks"></div>
    <p id="discoveries"></p>
    <div class="line">
      <button id="save-experiment">Save experiment</button>
      <button id="open-experiment">Open file…</button>
      <input type="file" hidden accept=".json,application/json">
    </div>
    <p>One file includes this map, weather history, settings, views, discoveries and journal.</p>
    <p role="status"></p>`
  document.querySelector('#observer-values')!.before(panel)
  const speed = document.querySelector<HTMLSelectElement>('#speed')!
  const name = panel.querySelector<HTMLInputElement>('input[type=text]')!
  const pin = panel.querySelector<HTMLButtonElement>('#bookmark')!
  const list = panel.querySelector<HTMLElement>('#bookmarks')!
  const status = panel.querySelector<HTMLElement>('[role=status]')!
  const save = panel.querySelector<HTMLButtonElement>('#save-experiment')!
  const open = panel.querySelector<HTMLButtonElement>('#open-experiment')!
  const picker = panel.querySelector<HTMLInputElement>('input[type=file]')!
  const {visited} = explore
  const handoff = sessionStorage.getItem(HANDOFF)
  sessionStorage.removeItem(HANDOFF)
  const views = restored ?? (handoff ? JSON.parse(handoff) : undefined)
  const bookmarks:Bookmark[] = views?.bookmarks ?? []
  for (const site of views?.visited ?? []) visited.add(site)
  if (restored) {
    speed.value = String(restored.rate)
    nav.restore(restored.pose)
    if (restored.journal!==null && !journal?.restore(restored.journal)) {
      alert('Experiment opened, but the journal could not be merged. Keep the original file and check browser storage.')
    }
  }
  const styles = document.querySelector<HTMLSelectElement>('#style')!
  styles.addEventListener('change',event=>{
    try {
      sessionStorage.setItem(HANDOFF,JSON.stringify({bookmarks,visited:[...visited]}))
    } catch (error) {
      event.stopImmediatePropagation()
      styles.value = style
      alert(`Could not keep your views while changing style: ${error}`)
    }
  },true)

  function renderBookmarks() {
    list.replaceChildren()
    for (const bookmark of bookmarks) {
      const {pose} = bookmark
      const row = document.createElement('div')
      row.className = 'line'
      const visit = document.createElement('button')
      const bearing = document.createElement('span')
      // Three.js looks north at zero yaw; compass bearings increase clockwise.
      const degrees = (360-Math.round(pose.yaw*180/Math.PI)%360)%360
      bearing.textContent = `${String(degrees).padStart(3,'0')}°`
      visit.append(bearing,bookmark.name)
      visit.title = `${pose.mode} · ${pose.landmark}`
      visit.onclick = ()=>{
        nav.doors.reset()
        nav.restore(pose)
        nav.resize(innerWidth/innerHeight)
        document.querySelector<HTMLButtonElement>(`#modes [data-mode="${nav.mode}"]`)!.click()
        document.querySelectorAll('#places button').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===nav.view)))
        name.value = bookmark.name
        status.textContent = 'Move the camera and pin again to update this view.'
      }
      const remove = document.createElement('button')
      remove.textContent = 'Remove'
      remove.setAttribute('aria-label',`Remove ${bookmark.name}`)
      remove.onclick = ()=>{
        if (!confirm(`Remove “${bookmark.name}” from this experiment?`)) return
        bookmarks.splice(bookmarks.indexOf(bookmark),1)
        if (name.value===bookmark.name) name.value = ''
        row.remove()
        status.textContent = 'View removed.'
        name.focus()
      }
      row.append(visit,remove)
      list.append(row)
    }
  }
  renderBookmarks()
  panel.ontoggle = ()=>{
    panel.querySelector('#discoveries')!.textContent = visited.size ? `Discovered: ${[...visited].join(' · ')}` : 'Explore on foot to discover hidden places.'
  }
  name.onkeydown = event=>{ if (event.key==='Enter') pin.click() }
  pin.onclick = ()=>{
    const label = name.value.trim()
    if (!label) {
      status.textContent = 'Give this view a name first.'
      name.focus()
      return
    }
    const existing = bookmarks.find(b=>b.name===label)
    if (existing) {
      if (!confirm(`Replace “${label}” with your current view?`)) return
      existing.pose = nav.pose()
    } else bookmarks.push({name:label,pose:nav.pose()})
    name.value = ''
    renderBookmarks()
    status.textContent = 'View pinned. Save the experiment to keep it in a file.'
  }

  // Recovery keeps the original scene URL and the device-local journal.
  function snapshot():ExperimentState {
    return {hours:engine.hours,timeline:engine.timeline,fog:engine.fog,
      rewildSince:engine.state.rewildSince,rate:Number(speed.value),playing:engine.speed>0,style,light:lighting(),
      pose:nav.pose(),bookmarks,visited:[...visited],journal:null}
  }
  save.onclick = async ()=>{
    save.disabled = true
    try {
      await engine.whenSettled()
      const file = await experimentFile(scene,{...snapshot(),journal:journal?.snapshot() ?? null})
      const link = document.createElement('a')
      link.href = URL.createObjectURL(file)
      link.download = 'bocian-experiment.json'
      link.click()
      setTimeout(()=>URL.revokeObjectURL(link.href),1000)
      status.textContent = 'Download requested. Open this file in Bocian on another device.'
    } catch (error) {
      status.textContent = `Could not save: ${error}`
    } finally {
      save.disabled = false
    }
  }
  open.onclick = ()=>picker.click()
  picker.onchange = async ()=>{
    const file = picker.files?.[0]
    if (!file) return
    picker.value = ''
    open.disabled = true
    status.textContent = 'Checking the file and building its map…'
    try {
      const {name,state} = await inspectExperiment(file,load,journal)
      if (!confirm(`Open “${name}” and merge its journal? Unsaved changes to this experiment will be lost.`)) {
        status.textContent = 'Current experiment kept.'
        return
      }
      // Each import is atomic and isolated from other tabs and the user's local map.
      const id = crypto.randomUUID()
      const cache = await caches.open(CACHE)
      await cache.put(`./experiment-${id}`,new Response(file))
      const query = new URLSearchParams({experiment:id,style:state.style,light:String(state.light)})
      location.assign(`?${query}`)
    } catch (error) {
      status.textContent = `File not opened: ${error}`
    } finally {
      open.disabled = false
    }
  }
  return snapshot
}
