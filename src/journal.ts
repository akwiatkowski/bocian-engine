import type { District } from './generate'
import { Zone } from './land/grid'
import type { Navigation } from './navigation'
import { snowDepth } from './seasons'
import { calendar, FIRST_YEAR, LAST_HOUR } from './simulation/calendar'
import { cell, type Scenario, type WorldState } from './simulation/contracts'
import type { Simulation } from './simulation/engine'
import { DAY, SCENARIO_HOURS, YEAR } from './simulation/models'
import { siteGrowth } from './simulation/succession'
import type { Voice } from './wildlife'
import './journal.css'

interface Site { x:number; z:number; tree:number; field:number }
export interface JournalEntry {
  hours:number
  scenario:Scenario
  kind:'tree'|'field'|'site'|'animal'
  id:number // one-based specimen number or survey cell
  x:number
  z:number
  species:string
  stage:string
  bloom:number // fraction
  snow:number // metres of snow on the ground
  ice:number // metres of ice where the lake surface has closed
  note:string
}
export interface Journal { version:1; scene:string; entries:JournalEntry[] }

const PREFIX = 'bocian-journal-v1:'
const NOTE_LENGTH = 1000
const keys = new WeakMap<District,string>()
export function journalKey(district:District) {
  const cached = keys.get(district)
  if (cached) return cached
  const {name,location,size,ground,zones,trees,walls,derelict} = district
  // Imports can share a name and a fallback location. Styles can also change
  // the tree inventory and the population seed. Fingerprint immutable data only.
  const heights = new Uint32Array(ground.heights.buffer,ground.heights.byteOffset,ground.heights.length)
  let terrain = 0, forest = 0
  for (let i=0;i<zones.length;i++) {
    terrain = Math.imul(terrain ^ heights[i],16777619) ^ zones[i] ^ district.fieldIds[i]<<8 ^ district.lake[i]<<24
  }
  for (const tree of trees) {
    forest = Math.imul(forest ^ Math.round(tree.x*100),16777619)
    forest = Math.imul(forest ^ Math.round(tree.z*100),16777619) ^ tree.species.charCodeAt(0)
  }
  const key = PREFIX + JSON.stringify([name,location.latitude,location.longitude,location.utcOffset,
    size,ground.cols,ground.rows,derelict,walls.length,district.trunks.length,trees.length,terrain,forest])
  keys.set(district,key)
  return key
}

function subject(entry:JournalEntry) { return `${entry.kind}:${entry.id}` }
function identity(entry:JournalEntry) { return `${subject(entry)}:${entry.hours}:${entry.scenario}` }

export function validateJournal(value:unknown,district?:District):value is Journal {
  if (!value || typeof value!=='object') return false
  const book = value as Partial<Journal>
  if (book.version!==1 || typeof book.scene!=='string' || !book.scene.startsWith(PREFIX) ||
      (district && book.scene!==journalKey(district)) || !Array.isArray(book.entries)) return false
  const seen = new Set<string>()
  for (const entry of book.entries) {
    if (!entry || !Number.isInteger(entry.hours) || entry.hours<0 || entry.hours>LAST_HOUR ||
        typeof entry.scenario!=='string' || !Object.hasOwn(SCENARIO_HOURS,entry.scenario) ||
        !['tree','field','site','animal'].includes(entry.kind) || !Number.isSafeInteger(entry.id) || entry.id<1 ||
        !Number.isFinite(entry.x) || !Number.isFinite(entry.z) || typeof entry.species!=='string' ||
        typeof entry.stage!=='string' || typeof entry.note!=='string' || entry.note.length>NOTE_LENGTH ||
        !Number.isFinite(entry.bloom) || entry.bloom<0 || entry.bloom>1 ||
        !Number.isFinite(entry.snow) || entry.snow<0 || !Number.isFinite(entry.ice) || entry.ice<0) return false
    if (district) {
      if (entry.kind==='tree' && district.trees[entry.id-1]?.species!==entry.species) return false
      if (entry.kind==='field' && district.fields[entry.id-1]?.crop!==entry.species) return false
      if (entry.kind==='site' && entry.id>district.zones.length) return false
      // Birds can circle up to two flight radii beyond a lakeside nest.
      const limit = district.size/2+(entry.kind==='animal' ? 64 : 0)
      if (Math.max(Math.abs(entry.x),Math.abs(entry.z))>limit) return false
    }
    const id = identity(entry)
    if (seen.has(id)) return false
    seen.add(id)
  }
  return true
}

function emptyJournal(district:District):Journal {
  return {version:1,scene:journalKey(district),entries:[]}
}

function load(district:District) {
  try {
    const raw = localStorage.getItem(journalKey(district))
    if (raw===null) return emptyJournal(district)
    const book:unknown = JSON.parse(raw)
    if (validateJournal(book,district)) return book
  } catch { /* Storage can be blocked or the saved JSON damaged. Never overwrite it. */ }
}

export function readJournal(district:District) {
  return load(district) ?? emptyJournal(district)
}

function store(book:Journal) {
  try {
    if (book.entries.length) localStorage.setItem(book.scene,JSON.stringify(book))
    else localStorage.removeItem(book.scene)
    return true
  } catch { return false }
}

// Import without erasing observations or replacing a locally edited note.
export function writeJournal(district:District,incoming:unknown) {
  if (!validateJournal(incoming,district)) return false
  const book = load(district)
  if (!book) return false
  const local = new Set(book.entries.map(identity))
  for (const entry of incoming.entries) if (!local.has(identity(entry))) book.entries.push(entry)
  return store(book)
}

export function observeSite(district:District,site:Site,state:WorldState):JournalEntry {
  const {x,z,tree,field} = site
  const {ground,zones} = district
  const {cols,rows,spacing} = ground
  const col = Math.max(0,Math.min(cols-1,Math.round(x/spacing+(cols-1)/2)))
  const row = Math.max(0,Math.min(rows-1,Math.round(z/spacing+(rows-1)/2)))
  const i = row*cols+col
  const {hours,scenario,environment:grid} = state
  const k = cell(grid,x,z)
  const plant = tree>=0 ? district.trees[tree] : district.fields[field-1]
  const growth = plant && siteGrowth(plant,state,k)
  // Use the rendered shoreline: exposed beds and thin, still open ice are
  // not a freeze observation. Clearance is solid surface minus water level.
  const water = district.surface[i]-Math.max(0,district.clearance[i])>ground.heights[i]
  const frozen = water && district.lake[i] && (zones[i]&Zone.Water) && district.clearance[i]>0
  const pack = water ? 0 : snowDepth(zones,i,cols,grid.snow[k],(ground.colors[i]&31)/31)
  return {hours,scenario,x,z,kind:tree>=0 ? 'tree' : field ? 'field' : 'site',id:tree>=0 ? tree+1 : field || i+1,
    species:plant ? ('species' in plant ? plant.species : plant.crop) : '',stage:growth?.stage ?? '',
    bloom:growth?.bloom ?? 0,snow:pack,ice:frozen ? grid.ice[k] : 0,note:''}
}

export function observeAnimal(voice:Voice,state:WorldState):JournalEntry {
  const {hours,scenario} = state
  const {x,z} = voice.position
  const stage = voice.season!=='settled' ? voice.season : voice.feed>0.5 ? 'feeding' : voice.spread>0.5 ? 'wings spread' : 'settled'
  return {hours,scenario,x,z,kind:'animal',id:voice.id,species:voice.kind,stage,bloom:0,snow:0,ice:0,note:''}
}

const events = ['Blossom','Storks north','Snow','Lake ice'] as const
type Sightings = Partial<Record<typeof events[number],JournalEntry>>
export function compareYears(entries:readonly JournalEntry[]) {
  const years = new Map<number,Sightings>()
  // A rewind can add an earlier sighting. Never interpolate across skipped
  // dates or label an unobserved onset as the first day of a season.
  for (const entry of entries.toSorted((a,b)=>a.hours-b.hours)) {
    const year = FIRST_YEAR+Math.floor(entry.hours/YEAR)
    const seen:Sightings = years.get(year) ?? {}
    if (entry.kind==='tree' && entry.stage==='flowering' && entry.bloom>0) seen.Blossom ??= entry
    if (entry.kind==='animal' && entry.species==='stork' && entry.stage==='north') seen['Storks north'] ??= entry
    if (entry.snow>=0.001) seen.Snow ??= entry // at least 1 mm of settled snow
    if (entry.ice>0) seen['Lake ice'] ??= entry
    years.set(year,seen)
  }
  return years
}

function position({x,z}:JournalEntry) {
  return `${Math.round(Math.abs(x))} m ${x<0?'W':'E'} · ${Math.round(Math.abs(z))} m ${z<0?'N':'S'}`
}

function name(entry:JournalEntry) {
  if (entry.kind==='site') return `Site · ${position(entry)}`
  if (entry.kind==='animal') return `${entry.species} #${entry.id}`
  return `${entry.kind==='tree'?'Tree':'Field'} ${entry.id} · ${entry.species}`
}

function evidence(entry:JournalEntry) {
  const details:string[] = [entry.scenario]
  if (entry.kind!=='site') details.push(position(entry))
  if (entry.stage) details.push(entry.stage==='north' || entry.stage==='south' ? `flying ${entry.stage}` : entry.stage)
  if (entry.bloom>0) details.push(`${Math.round(entry.bloom*100)}% bloom`)
  if (entry.snow>=0.001) details.push(`${Math.round(entry.snow*1000)} mm snow`)
  if (entry.ice>0) details.push(`${Math.round(entry.ice*100)} cm lake ice`)
  return details.join(' · ')
}

function stamp(entry:JournalEntry) {
  return `${calendar(entry.hours).label} · ${String(entry.hours%DAY).padStart(2,'0')}:00`
}

export function journal(district:District,nav:Navigation,engine:Simulation) {
  const open = document.createElement('button')
  open.id = 'open-journal'
  open.textContent = 'Field journal'
  open.setAttribute('aria-haspopup','dialog')
  document.querySelector('#site')!.after(open)
  const dialog = document.createElement('dialog')
  dialog.id = 'journal'
  dialog.setAttribute('aria-labelledby','journal-title')
  dialog.innerHTML = `
    <div class="line"><h2 id="journal-title">Field journal</h2><button>Close</button></div>
    <time></time>
    <label>Inspected site or nearby animal<select id="journal-subject"></select></label>
    <p id="journal-evidence"></p>
    <label>Notes<textarea rows="2" maxlength="${NOTE_LENGTH}" placeholder="Optional field notes"></textarea></label>
    <div class="line"><button id="journal-save">Save observation</button><span role="status"></span></div>
    <label>Compare years<select id="journal-filter"></select></label>
    <table><caption>Earliest observation saved each year, not the date of onset. A dash means no record.</caption>
      <thead><tr><th>Year</th>${events.map(event=>`<th>${event}</th>`).join('')}</tr></thead><tbody></tbody></table>
    <h3>Bookmarks</h3><p>Visit a saved location at the current time. Animals may have moved.</p>
    <ol></ol><button id="journal-clear">Delete all entries for this scene</button>`
  document.body.append(dialog)
  dialog.querySelector('button')!.onclick = ()=>dialog.close()
  dialog.onkeydown = event=>event.stopPropagation()
  const choose = dialog.querySelector<HTMLSelectElement>('#journal-subject')!
  const filter = dialog.querySelector<HTMLSelectElement>('#journal-filter')!
  const note = dialog.querySelector('textarea')!
  const status = dialog.querySelector('[role=status]')!
  const save = dialog.querySelector<HTMLButtonElement>('#journal-save')!
  const clear = dialog.querySelector<HTMLButtonElement>('#journal-clear')!
  const rows = dialog.querySelector('tbody')!
  const list = dialog.querySelector('ol')!
  let site:Site = {x:nav.target.x,z:nav.target.z,tree:-1,field:0}
  document.addEventListener('bocian:site',event=>{ site = (event as CustomEvent<Site>).detail })
  let voices:readonly Voice[] = []
  let revision = -1
  let book:Journal
  let choices:JournalEntry[]

  open.onclick = ()=>{
    const state = engine.state
    const saved = load(district)
    book = saved ?? emptyJournal(district)
    save.disabled = !saved
    status.textContent = saved ? 'Stored on this device' : 'Cannot read local storage. Saving is disabled.'
    choices = [observeSite(district,site,state)]
    if (revision===state.revision) for (const voice of voices) choices.push(observeAnimal(voice,state))
    choose.replaceChildren()
    for (const entry of choices) choose.add(new Option(name(entry)+(entry.kind==='animal' ? ` · ${position(entry)}` : '')))
    dialog.querySelector('time')!.textContent = `${district.name} · ${stamp(choices[0])}`
    filter.replaceChildren()
    refresh()
    dialog.showModal()
    dialog.scrollTop = 0
  }

  function select() {
    const entry = choices[choose.selectedIndex]
    const id = identity(entry)
    const existing = book.entries.find(row=>identity(row)===id)
    dialog.querySelector('#journal-evidence')!.textContent = evidence(entry)
    note.value = existing?.note ?? ''
    save.textContent = existing ? 'Update observation' : 'Save observation'
  }
  choose.onchange = select
  save.onclick = ()=>{
    const entry = choices[choose.selectedIndex]
    const id = identity(entry)
    change(entries=>{
      const index = entries.findIndex(row=>identity(row)===id)
      entries[index<0 ? entries.length : index] = {...entry,note:note.value.trim()}
    },'Observation saved')
  }
  clear.onclick = ()=>{
    if (confirm(`Delete all observations and notes for ${district.name} in this scene?`)) {
      change(entries=>{ entries.length = 0 },'Journal cleared')
    }
  }

  function change(edit:(entries:JournalEntry[])=>void,message:string) {
    const latest = load(district)
    if (latest) edit(latest.entries)
    if (!latest || !store(latest)) {
      status.textContent = 'Not saved. Check browser storage and try again.'
      return
    }
    book = latest
    status.textContent = message
    refresh()
  }

  function refresh() {
    select()
    const previous = filter.value
    filter.replaceChildren(new Option('All observations',''))
    const subjects = new Set<string>()
    for (const entry of book.entries) {
      const id = subject(entry)
      if (subjects.has(id)) continue
      subjects.add(id)
      filter.add(new Option(name(entry),id))
    }
    if (subjects.has(previous)) filter.value = previous
    clear.hidden = !book.entries.length
    showRecords()
  }
  filter.onchange = showRecords

  function showRecords() {
    const entries = book.entries.filter(entry=>!filter.value || subject(entry)===filter.value)
    rows.replaceChildren()
    for (const [year,seen] of compareYears(entries)) {
      const row = rows.insertRow()
      const heading = document.createElement('th')
      heading.scope = 'row'
      heading.textContent = String(year)
      row.append(heading)
      for (const event of events) {
        const entry = seen[event]
        row.insertCell().textContent = entry ? calendar(entry.hours).label.slice(0,-5) : '—'
      }
    }
    list.replaceChildren()
    if (!entries.length) list.textContent = 'Save a site, a flowering tree or a nearby animal to start comparing years.'
    for (const entry of entries.sort((a,b)=>b.hours-a.hours)) {
      const row = document.createElement('li')
      const title = document.createElement('strong')
      title.textContent = `${name(entry)} · ${stamp(entry)}`
      const detail = document.createElement('p')
      detail.textContent = evidence(entry)
      const visit = document.createElement('button')
      visit.textContent = 'Visit'
      visit.setAttribute('aria-label',`Visit ${title.textContent}`)
      visit.onclick = ()=>{
        dialog.close()
        document.querySelector<HTMLButtonElement>('#modes [data-mode=orbit]')!.click()
        const edge = district.size/2
        const x = Math.max(-edge,Math.min(edge,entry.x))
        const z = Math.max(-edge,Math.min(edge,entry.z))
        nav.restore({...nav.pose(),x,z,distance:32,tilt:0.65,moved:true})
        const tree = entry.kind==='tree' ? entry.id-1 : -1
        document.dispatchEvent(new CustomEvent('bocian:revisit',{detail:{x,z,tree}}))
      }
      const remove = document.createElement('button')
      remove.textContent = 'Delete'
      remove.setAttribute('aria-label',`Delete ${title.textContent}`)
      remove.onclick = ()=>{
        if (!confirm(`Delete ${title.textContent} and its note?`)) return
        const id = identity(entry)
        change(records=>{
          const index = records.findIndex(record=>identity(record)===id)
          if (index!==-1) records.splice(index,1)
        },'Observation deleted')
        filter.focus()
      }
      row.append(title,detail)
      if (entry.note) {
        const text = document.createElement('div')
        text.textContent = entry.note
        row.append(text)
      }
      row.append(visit,remove)
      list.append(row)
    }
  }

  return {
    observe(nearby:readonly Voice[],state:WorldState) {
      // Voices are reused by the renderer. Copy readings only on opening the
      // modal, before the next animation frame; never log unseen time steps.
      voices = nearby
      revision = state.revision
    },
  }
}
