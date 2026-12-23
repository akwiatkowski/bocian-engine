import type * as T from 'three/webgpu'
import type { District } from './generate'
import { inspector, percent, readings, windDirection } from './inspector'
import type { Navigation } from './navigation'
import { seasons, styles, type Season, type Style } from './options'
import type { Scenario } from './simulation/contracts'
import { SEASON_DAY } from './simulation/engine'
import type { LiveClock } from './simulation/live'
import { DAY, YEAR, SCENARIO_HOURS } from './simulation/models'

import { FIRST_YEAR, LAST_HOUR, calendar } from './simulation/calendar'
import { astronomy } from './simulation/astronomy'
import { cell } from './simulation/contracts'

function clockLabel(minutes:number) {
  return `${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`
}
function seasonFor(month:number):Season {
  if (month<3 || month===12) return 'winter'
  if (month<6) return 'spring'
  return month<9 ? 'summer' : 'autumn'
}

function choose(selector:string, values:readonly string[]) {
  const select = document.querySelector<HTMLSelectElement>(selector)!
  for (const value of values) select.add(new Option(value[0].toUpperCase()+value.slice(1),value))
  return select
}

function preview(scenario:Scenario) {
  const hours = SCENARIO_HOURS[scenario]
  if (!hours) return 'Natural weather follows the calendar. Earlier events still affect the landscape.'
  const duration = hours < DAY ? `${hours} h` : `${hours/DAY} days`
  return `This event rewrites up to ${duration} before the selected hour and lasts until changed. Choose Natural to let the landscape recover.`
}

export function panorama(nav:Navigation, district:District, engine:LiveClock, style:Style, lighting:()=>number) {
  const main = document.querySelector('main')!
  const season = choose('#season',seasons)
  const look = choose('#style',styles)
  const climate = document.querySelector<HTMLButtonElement>('#climate')!
  const inspect = document.querySelector<HTMLButtonElement>('#inspect')!
  const timeline = document.querySelector<HTMLElement>('#timeline')!
  const atlas = document.querySelector<HTMLElement>('#inspector')!
  const play = document.querySelector<HTMLButtonElement>('#play')!
  const icon = document.querySelector('#play-icon')!
  const stamp = document.querySelector<HTMLTimeElement>('#stamp')!
  const conditions = document.querySelector('#conditions')!
  const date = document.querySelector<HTMLInputElement>('#date')!
  const track = document.querySelector<HTMLInputElement>('#year-track')!
  const hour = document.querySelector<HTMLInputElement>('#hour')!
  const sunrise = document.querySelector<HTMLTimeElement>('#sunrise')!
  const sunset = document.querySelector<HTMLTimeElement>('#sunset')!
  const speed = document.querySelector<HTMLSelectElement>('#speed')!
  const scenario = choose('#scenario',Object.keys(SCENARIO_HOURS))
  const episode = document.querySelector('#episode')!
  const fog = document.querySelector<HTMLInputElement>('#fog')!
  const fogValue = document.querySelector('#fog-value')!
  const autoFog = document.querySelector<HTMLButtonElement>('#auto-fog')!
  const reset = document.querySelector<HTMLButtonElement>('#reset-weather')!
  const weatherValues = readings('#weather-values')
  const memoryValues = readings('#memory-values')
  const observerValues = readings('#observer-values')
  const updateMap = inspector(nav,district,atlas,engine)
  const moon = document.querySelector('#moon')!
  const lunarPhase = document.querySelector('#lunar-phase')!
  const {latitude,longitude,utcOffset} = engine.state.location
  document.querySelector('#meridian')!.textContent =
    `${latitude.toFixed(2)}°, ${longitude.toFixed(2)}° · UTC${utcOffset>=0 ? '+' : ''}${utcOffset}`
  const rewild = document.querySelector<HTMLButtonElement>('#rewild')!
  const note = document.querySelector('#succession-note')!
  const originalNote = note.textContent
  const years = document.querySelector<HTMLElement>('#years')!
  const intervals = years.querySelectorAll<HTMLButtonElement>('button')
  rewild.onclick = () => {
    engine.speed = 0
    engine.setRewildSince(engine.state.rewildSince===null ? engine.state.hours : null)
  }
  for (const button of intervals) button.onclick = () => {
    engine.speed = 0
    engine.seek(engine.state.rewildSince!+Number(button.dataset.years)*YEAR)
  }
  look.value = style
  const playback = sessionStorage.getItem('bocian-playback')
  if (playback) {
    sessionStorage.removeItem('bocian-playback')
    const {rate,playing} = JSON.parse(playback)
    speed.value = rate
    if (playing) engine.speed = Number(rate)
  }
  look.onchange = async () => {
    await engine.whenSettled()
    const url = new URL(location.href)
    const query = url.searchParams
    query.set('style',look.value)
    query.set('hours',String(engine.hours))
    query.set('weather',engine.state.scenario)
    if (engine.state.rewildSince===null) query.delete('rewild')
    else query.set('rewild',String(engine.state.rewildSince))
    query.set('light',String(lighting()))
    if (engine.fog === null) query.delete('fog')
    else query.set('fog',String(engine.fog))
    query.delete('season')
    query.delete('wet')
    sessionStorage.setItem('bocian-pose',JSON.stringify(nav.pose()))
    sessionStorage.setItem('bocian-timeline',JSON.stringify(engine.timeline))
    sessionStorage.setItem('bocian-playback',JSON.stringify({rate:speed.value,playing:engine.speed>0}))
    location.assign(url)
  }

  function seekDay(day:number) {
    const {hours} = engine
    engine.seek(hours-hours%YEAR + day*DAY + hours%DAY)
  }
  season.onchange = () => seekDay(SEASON_DAY[season.value as Season])
  track.oninput = () => seekDay(track.valueAsNumber)
  date.onfocus = () => { engine.speed = 0 }
  date.onchange = () => {
    const [year,month,day] = date.value.split('-').map(Number)
    date.setCustomValidity(month===2 && day===29 ? 'This simulation uses 365-day years. Choose 28 February or 1 March.' : '')
    if (!date.reportValidity()) return
    const elapsed = Date.UTC(FIRST_YEAR,month-1,day)-Date.UTC(FIRST_YEAR,0,1)
    engine.seek((year-FIRST_YEAR)*YEAR + elapsed/3600000 + engine.hours%DAY)
  }
  date.onblur = () => {
    date.setCustomValidity('')
    date.value = calendar(engine.hours).iso
  }
  hour.onfocus = () => { engine.speed = 0 }
  hour.onchange = () => {
    if (hour.validity.valid) engine.seek(Math.floor(engine.hours/DAY)*DAY + hour.valueAsNumber/3600000)
  }
  hour.onblur = () => { lastMinute = -1 }
  for (const button of timeline.querySelectorAll<HTMLButtonElement>('[data-hours]')) {
    button.onclick = () => engine.seek(engine.hours + Number(button.dataset.hours))
  }
  speed.onchange = () => { if (engine.speed) engine.speed = Number(speed.value) }
  play.onclick = () => { engine.speed = engine.speed ? 0 : Number(speed.value) }
  scenario.onchange = () => engine.setScenario(scenario.value as Scenario)
  reset.onclick = () => engine.resetWeather()
  fog.oninput = () => engine.setFog(fog.valueAsNumber/100)
  autoFog.onclick = () => engine.setFog(engine.fog === null ? engine.state.weather.fog : null)

  let revision = -1
  function toggle(panel:HTMLElement) {
    if (document.pointerLockElement) document.exitPointerLock()
    const open = panel.hidden
    timeline.hidden = !open || panel!==timeline
    atlas.hidden = !open || panel!==atlas
    climate.setAttribute('aria-expanded',String(!timeline.hidden))
    inspect.setAttribute('aria-expanded',String(!atlas.hidden))
    revision = -1
    if (open) panel.scrollTop = 0
    else (panel===timeline ? climate : inspect).focus()
  }
  climate.onclick = () => toggle(timeline)
  inspect.onclick = () => toggle(atlas)
  for (const panel of [timeline,atlas]) {
    panel.querySelector<HTMLButtonElement>('.close')!.onclick = () => toggle(panel)
    panel.onkeydown = event => {
      if (event.target instanceof HTMLInputElement && event.key!=='Escape') event.stopPropagation()
    }
  }
  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement && !atlas.hidden) {
      atlas.hidden = true
      inspect.setAttribute('aria-expanded','false')
    }
  })
  window.addEventListener('keydown', event => {
    if (main.hidden || event.repeat || event.metaKey || event.ctrlKey || event.altKey || document.querySelector('dialog[open]')) return
    if (event.code==='Escape') {
      if (!timeline.hidden) toggle(timeline)
      else if (!atlas.hidden) toggle(atlas)
      return
    }
    if (event.target instanceof HTMLSelectElement) return
    switch (event.code) {
      case 'KeyC': toggle(timeline); break
      case 'KeyM': toggle(atlas); break
      case 'BracketLeft': engine.seek(engine.hours-DAY); break
      case 'BracketRight': engine.seek(engine.hours+DAY); break
      case 'Space':
        if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLElement && event.target.matches('summary')) return
        event.preventDefault()
        play.click()
    }
  })

  let lastSpeed = -1, lastMinute = -1, lastSite = -1
  let today = calendar(engine.hours)
  return (camera:T.Camera) => {
    const {state} = engine
    if (state.hours===LAST_HOUR) engine.speed = 0
    if (main.hidden) return
    if (!atlas.hidden) updateMap(camera,state)
    if (lastSpeed!==engine.speed) {
      lastSpeed = engine.speed
      const action = engine.speed ? 'Pause simulation' : 'Play simulation'
      play.setAttribute('aria-label',action)
      play.title = `${action} · Space`
      icon.setAttribute('d',engine.speed ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4v16l13-8Z')
    }
    if (revision!==state.revision) today = calendar(state.hours)
    const {day,iso,label} = today
    // Round away sub-microsecond error when converting a picked minute to hours and back.
    const minute = Math.floor(engine.hours*60+1e-8)
    const env=state.environment, {x,z}=nav.target
    const k=cell(env,x,z)
    if (minute!==lastMinute || lastSite!==k || revision!==state.revision) {
      lastSite=k
      conditions.textContent = `${state.scenario[0].toUpperCase()+state.scenario.slice(1)} · ${env.temperature[k].toFixed(1)} °C`
      if (!timeline.hidden) observerValues({
        'Rain / snow here':`${env.rain[k].toFixed(2)} mm/h`,
        'Wind here':`${env.wind[k].toFixed(1)} m/s ${windDirection({windX:env.windX[k],windZ:env.windZ[k]})}`,
        'Local cloud cover':percent(env.cloud[k]),
      })
    }
    if (minute!==lastMinute) {
      lastMinute = minute
      const time = clockLabel(minute%(DAY*60))
      stamp.dateTime = `${iso}T${time}`
      stamp.textContent = `${label} · ${time}`
      if (document.activeElement!==hour) hour.value = time
    }
    if (revision===state.revision) return
    revision = state.revision
    const {weather,memory,hours} = state
    const month = Number(iso.slice(5,7))
    season.value = seasonFor(month)
    play.disabled = hours===LAST_HOUR
    if (timeline.hidden) return
    const sky=astronomy(engine.hours,state.location)
    sunrise.textContent = sky.sunrise===null ? (sky.daylight ? 'Polar day' : 'Polar night') : clockLabel(Math.round(sky.sunrise*60)%(DAY*60))
    sunset.textContent = sky.sunset===null ? '—' : clockLabel(Math.round(sky.sunset*60)%(DAY*60))
    const waxing=sky.moonPhase<0.5
    moon.textContent=`Moon ${percent(sky.moonIllumination)}`
    // Project the terminator onto a disk of radius 9 in the 20-unit viewBox.
    const curve=2*sky.moonIllumination-1
    lunarPhase.setAttribute('d',`M10 1 A9 9 0 0 ${+waxing} 10 19 A${9*Math.abs(curve)} 9 0 0 ${+(waxing===(curve>0))} 10 1Z`)
    const start=state.rewildSince
    years.hidden=start===null
    rewild.setAttribute('aria-pressed',String(start!==null))
    rewild.textContent=start===null ? 'Rewild land' : 'Restore farming'
    note.textContent=start===null ? originalNote : `Abandoned ${calendar(start).label}. Jump to years since abandonment:`
    if (start!==null) for (const button of intervals) button.disabled=start+Number(button.dataset.years)*YEAR>LAST_HOUR
    scenario.value = state.scenario
    if (document.activeElement!==date) date.value = iso
    track.valueAsNumber = day
    track.setAttribute('aria-valuetext',label)
    episode.textContent = preview(state.scenario)
    reset.hidden = engine.timeline.length===0
    autoFog.setAttribute('aria-pressed',String(engine.fog===null))
    fog.valueAsNumber = Math.round(weather.fog*100)
    fogValue.textContent = percent(weather.fog)
    weatherValues({
      'Precipitation': `${weather.rain.toFixed(2)} mm/h`,
      'Wind': `${Math.hypot(weather.windX,weather.windZ).toFixed(1)} m/s ${windDirection(weather)}`,
      'Humidity': percent(weather.humidity), 'Cloud cover': percent(weather.cloud),
      'Sunlight': `${Math.round(weather.solar)} W/m²`, 'Daylight': `${state.daylight.toFixed(1)} h`,
    })
    memoryValues({
      'Ground wetness': percent(memory.wetness), 'Mud': percent(memory.mud), 'Puddles': percent(memory.puddles),
      'Soil moisture': `${memory.soil.toFixed(3)} m³/m³`, 'Groundwater': percent(memory.groundwater),
      'Water level': `${memory.waterLevel.toFixed(2)} m`, 'Flood': percent(memory.flood),
      'Drought stress': percent(memory.drought), 'Wind damage': percent(memory.damage),
      'Snow': `${(memory.snow*100).toFixed(1)} cm`, 'Soil frost': `${(memory.frost*100).toFixed(1)} cm`,
      'Lake ice': `${(memory.ice*100).toFixed(1)} cm`, 'Growing degree days': `${Math.round(memory.heat)} °C·d`,
    })
  }
}
