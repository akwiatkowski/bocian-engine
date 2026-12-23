import { calendar } from './simulation/calendar'
import type { Simulation } from './simulation/engine'
import { historySamples, type HistorySample, type HistorySite, type Scalar } from './simulation/history'
import { DAY, YEAR } from './simulation/models'
import './history.css'

type Metric = keyof HistorySample['values']
export const scalarLabels:Record<Scalar,string> = {
  sunHours:'Potential sunshine',
  temperature:'Temperature', rain:'Precipitation', wind:'Wind speed', wetness:'Surface wetness',
  soil:'Soil moisture', groundwater:'Groundwater', drought:'Drought stress', snow:'Snow depth',
  ice:'Lake ice', waterLevel:'Water level', flow:'Routed flow', ponding:'Ponding', flood:'Flood', succession:'Succession',
}
const labels:Record<Metric,string> = {
  density:'Plant cover', height:'Crop height', bloom:'Bloom', fruit:'Fruit / seed', age:'Estimated tree age',
  heat:'Growing degree days', humidity:'Regional humidity', ...scalarLabels,
}
const spans = { '7 days':7*DAY, '90 days':90*DAY, '1 year':YEAR, '5 years':5*YEAR, '50 years':50*YEAR }
const inks:Record<string,string> = { Drought:'#ffcd78', Storm:'#e1b4ef', Flood:'#6db5ff', Freeze:'#b7dce0', Growth:'#bce699' }

export function measurement(metric:Metric,value:number) {
  switch (metric) {
    case 'sunHours': return `${value.toFixed(1)} h/day`
    case 'temperature': return `${value.toFixed(1)} °C`
    case 'soil': return `${value.toFixed(3)} m³/m³`
    case 'snow': case 'ice': case 'ponding': return `${(100*value).toFixed(1)} cm`
    case 'wind': return `${value.toFixed(1)} m/s`
    case 'rain': return `${value.toFixed(2)} mm/h`
    case 'flow': return `${value.toFixed(2)} mm`
    case 'waterLevel': return `${value.toFixed(2)} m`
    case 'heat': return `${Math.round(value)} °C·d`
    case 'age': return `${value.toFixed(1)} yr`
    default: return `${Math.round(value*100)}%`
  }
}

function stamp(hour:number) {
  return `${calendar(hour).label} · ${String(hour%DAY).padStart(2,'0')}:00`
}

function explain(point:HistorySample,site:HistorySite) {
  const {values,stage,baseline,succession,conditions} = point
  const {specimen} = site
  const notes:string[] = []
  if (specimen && 'crop' in specimen && stage===succession) {
    notes.push(`The original ${specimen.crop} rows have been replaced by natural vegetation.`)
  } else if (specimen) {
    const offset = specimen.offsetDays
    const kind = 'species' in specimen ? specimen.species : specimen.crop
    notes.push(`${kind} · ${stage} · ${measurement('density',values.density!)} cover.`)
    notes.push(`Growth follows the calendar and accumulated warmth (${measurement('heat',values.heat)}).`)
    if (offset) notes.push(`This site runs ${Math.abs(offset)} d ${offset<0?'earlier':'later'} than usual${stage!==baseline?`; the standard stage is ${baseline}`:''}.`)
  }
  if (values.succession>0) notes.push(`${succession} · ${measurement('succession',values.succession)} since abandonment.`)
  if (site.water) {
    notes.push(`Level relative to survey: ${measurement('waterLevel',values.waterLevel)}. Routed runoff (${measurement('flow',values.flow)}) raises water above the slower groundwater response (${measurement('groundwater',values.groundwater)} storage).`)
    if (site.lake && values.ice>0) notes.push(`Earlier cold left ${measurement('ice',values.ice)} of ice. Thaw takes time.`)
  } else if (values.ponding>0 || conditions.Flood) {
    notes.push(`Runoff collects in low ground. Standing water here: ${measurement('ponding',values.ponding)}.`)
  } else if (conditions.Drought || values.drought>0.1) {
    notes.push(`Stress (${measurement('drought',values.drought)}) reflects days of dry soil, not just the latest rain.`)
  } else if (!specimen) {
    notes.push(`Rain and snowmelt recharge soil (${measurement('soil',values.soil)}). Drainage and evaporation dry it out.`)
  }
  if (conditions.Storm) notes.push(`Storm winds reach ${measurement('wind',values.wind)} here.`)
  if (conditions.Freeze) notes.push(`Freezing air slows melt at ${measurement('temperature',values.temperature)}.`)
  return notes.join(' ')
}

export function historyView(engine:Simulation,anchor:Element) {
  const panel = document.createElement('details')
  panel.id = 'site-history'
  panel.innerHTML = `<summary>Site history</summary>
    <div class="line"><select aria-label="History measurement"></select><select aria-label="History range"></select></div>
    <p role="status"></p>
    <section hidden>
      <div class="line"><time></time><strong></strong></div>
      <div class="trace" title="Drag or use the arrow keys to inspect a reading"><svg viewBox="0 0 300 126" aria-hidden="true"></svg>
        <input type="range" min="0" aria-label="History sample">
      </div>
      <div class="events"></div>
      <select aria-label="Jump to history event"></select>
      <p></p><div class="line"><span></span><button>Update</button></div>
    </section>`
  anchor.after(panel)
  const [metric,span,events] = panel.querySelectorAll('select')
  const status = panel.querySelector('p')!
  const body = panel.querySelector('section')!
  const date = body.querySelector('time')!
  const reading = body.querySelector('strong')!
  const trace = body.querySelector<HTMLElement>('.trace')!
  const graph = trace.querySelector('svg')!
  const cursor = trace.querySelector('input')!
  const legend = body.querySelector('.events')!
  const reason = body.querySelector('p')!
  const caption = body.querySelector('span')!
  const update = body.querySelector('button')!
  for (const [label,hours] of Object.entries(spans)) span.add(new Option(label,String(hours)))
  span.value = String(spans['90 days'])
  let site:HistorySite
  let replay:Generator<HistorySample> | undefined
  let revision = -1, end = -1, index = 0
  let points:HistorySample[] = []
  let positions:string[] = []
  function invalidate() {
    revision = -1
    replay = undefined
    body.hidden = true
  }
  span.onchange = update.onclick = invalidate
  panel.ontoggle = () => { if (!panel.open) invalidate() }
  // Closing the inspector stops its frame callback, not the native disclosure.
  const inspector = panel.parentElement!
  new MutationObserver(()=>{
    if (inspector.hidden && replay) invalidate()
  }).observe(inspector,{attributeFilter:['hidden']})

  function select(next:HistorySite,name:string) {
    site = next
    panel.querySelector('summary')!.textContent = `${name} history`
    metric.replaceChildren()
    invalidate()
  }

  function addMeasurements() {
    const {specimen} = site
    for (const key of Object.keys(labels) as Metric[]) {
      if (key==='ice' && !site.lake) continue
      if (key==='age' && !(specimen && 'species' in specimen)) continue
      if (key==='height' && !(specimen && 'crop' in specimen)) continue
      if (!specimen && (key==='density' || key==='bloom' || key==='fruit')) continue
      metric.add(new Option(labels[key],key))
    }
    if (specimen) metric.value = 'density'
    else metric.value = site.water ? 'waterLevel' : 'temperature'
  }

  function show(at:number) {
    index = at
    const point = points[at]
    const key = metric.value as Metric
    date.textContent = stamp(point.hours)
    reading.textContent = measurement(key,point.values[key]!)
    reason.textContent = explain(point,site)
    events.value = point.events.length ? String(at) : ''
    if (trace.hidden) return
    cursor.valueAsNumber = point.hours-points[0].hours
    cursor.setAttribute('aria-valuetext',`${date.textContent}, ${reading.textContent}`)
    const [x,y] = positions[at].split(',')
    graph.querySelector('g')!.setAttribute('transform',`translate(${x})`)
    graph.querySelector('g circle')!.setAttribute('cy',y)
  }

  function plot() {
    if (trace.hidden) return show(index)
    const key = metric.value as Metric
    const values = points.map(point=>point.values[key]!)
    const low = Math.min(...values), high = Math.max(...values)
    const lowLabel = measurement(key,low).split(' ')[0]
    const highLabel = measurement(key,high).split(' ')[0]
    const flat = lowLabel===highLabel
    const start = points[0].hours
    const x = (hour:number) => 48+246*(hour-start)/(end-start)
    const y = (value:number) => flat ? 47 : 82-70*(value-low)/(high-low)
    positions = points.map((point,i)=>`${x(point.hours)},${y(values[i])}`)
    const ticks = points.map(point=>point.events.map((event,i)=>
      `<circle cx="${x(point.hours)}" cy="${94+i*4}" r="2" fill="${inks[event] ?? inks.Growth}"/>`).join('')).join('')
    const path = positions.join(' ')
    const day = (hour:number) => end-start<DAY ? `${hour%DAY}:00` : calendar(hour).label
    graph.innerHTML = `<path d="M48 12H294 M48 47H294 M48 82H294" stroke="#d3ddc933"/>
      <text x="0" y="${y(high)+4}">${highLabel}</text>
      ${flat?'':`<text x="0" y="86">${lowLabel}</text>`}
      <text x="48" y="123">${day(start)}</text><text x="294" y="123" text-anchor="end">${day(end)}</text>
      <polygon points="48,82 ${path} 294,82" fill="#b7dce022"/>
      <polyline points="${path}" fill="none" stroke="#b7dce0" stroke-width="1.7"/>
      ${ticks}<g><path d="M0 5V100" stroke="#ffcd78" stroke-dasharray="2 3"/>
        <circle r="4" stroke="#122a28" stroke-width="1.5" fill="#ffcd78"/></g>`
    show(index)
  }
  metric.onchange = () => { if (!body.hidden) plot() }
  events.onchange = () => { if (events.value) show(Number(events.value)) }
  cursor.oninput = () => {
    const target = points[0].hours+cursor.valueAsNumber
    let i = 0
    while (i+1<points.length && (points[i].hours+points[i+1].hours)/2<target) i++
    show(i)
  }
  cursor.onkeydown = event => {
    if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) return
    event.preventDefault()
    const delta = event.key==='ArrowLeft' || event.key==='ArrowDown' ? -1 : 1
    show(Math.max(0,Math.min(points.length-1,index+delta)))
  }

  function finish() {
    body.hidden = false
    trace.hidden = points.length===1
    status.textContent = trace.hidden ? 'No earlier readings. Advance the clock to see changes.' : ''
    cursor.max = String(end-points[0].hours)
    events.replaceChildren(new Option('Jump to event…',''))
    const keys = new Set<string>()
    points.forEach((point,i)=>{
      if (!point.events.length) return
      for (const event of point.events) keys.add(inks[event] ? event : 'Growth')
      events.add(new Option(`${stamp(point.hours)} · ${point.events.join(' / ')}`,String(i)))
    })
    events.hidden = events.length===1 || trace.hidden
    legend.replaceChildren()
    if (!events.hidden) for (const key of keys) {
      const label = document.createElement('span')
      label.style.color = inks[key]
      label.textContent = key
      legend.append(label)
    }
    caption.textContent = trace.hidden ? '10 m grid · first reading' : `10 m grid · ${points.length} readings through ${stamp(end)}`
    index = points.length-1
    plot()
  }

  function step() {
    if (!panel.open) return
    const now = engine.state.hours
    // Pin the end while playing so quick time-lapse cannot starve the replay.
    if (revision!==engine.historyRevision || now<end || (!engine.speed && now!==end)) {
      end = now
      revision = engine.historyRevision
      if (!metric.length) addMeasurements()
      points = []
      replay = historySamples(engine,site,Number(span.value))
      body.hidden = true
    }
    if (update.hidden!==(now===end)) update.hidden = now===end
    if (!replay) return
    const deadline = performance.now()+5
    do {
      const next = replay.next()
      if (next.done) {
        replay = undefined
        finish()
        return
      }
      points.push(next.value)
    } while (performance.now()<deadline)
    status.textContent = `Replaying ${calendar(points.at(-1)!.hours).label}…`
  }
  return {select,step}
}
