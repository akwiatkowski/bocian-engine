import * as T from 'three/webgpu'
import { lens, type Lens } from './air'
import type { Navigation } from './navigation'
import type { Style } from './options'
import { resources } from './resources'
import { calendar } from './simulation/calendar'
import type { LiveClock } from './simulation/live'
import { checkPostcard, postcardURL, privateSurvey, shareLink, type Optics, type Postcard } from './postcard'
import './photo.css'

export { readPostcard, type Optics } from './postcard'

interface PhotoMode {
  renderer:T.WebGPURenderer
  scene:T.Scene
  survey:Blob
  engine:LiveClock
  nav:Navigation
  style:Style
  lighting():number
  motion():number
  redraw():void
  postcard?:Pick<Postcard,'pose'|'optics'>
  optics?:Optics
}

// Keep navigation's own FOV intact across mode switches and resize. Three's
// optical zoom multiplies the native focal length without moving the observer.
export function applyFocalLength(camera:T.PerspectiveCamera,mm:number|null) {
  const zoom = mm===null ? 1 : mm/camera.getFocalLength()
  if (camera.zoom===zoom) return
  camera.zoom = zoom
  camera.updateProjectionMatrix()
}

export function photoMode({renderer,scene,survey,engine,nav,style,lighting,motion,redraw,postcard,optics}:PhotoMode) {
  if (postcard) nav.restore(postcard.pose)
  const settings = optics ?? postcard?.optics ?? defaults()
  function defaults():Optics {
    return {focalLength:null,focus:nav.mode==='walk' ? 5 : Math.round(nav.distance),depth:0,exposure:0}
  }
  const base = new URL(location.href)
  const privateMap = privateSurvey(base)
  const panel = document.createElement('details')
  panel.id = 'photo-mode'
  panel.innerHTML = `
    <summary>Photo mode &amp; postcards</summary>
    <p id="photo-iso" hidden>Choose Orbit or Walk for focal length and depth of field.</p>
    <label>Focal length<input id="focal-length" type="range" min="8" max="200" list="lens-marks"><span></span></label>
    <datalist id="lens-marks"><option>14</option><option>24</option><option>35</option><option>50</option><option>85</option><option>135</option></datalist>
    <label>Depth of field<input id="depth-of-field" type="range" min="0" max="100"><span></span></label>
    <label>Focus distance<input id="focus-distance" type="range" min="0.5" max="520" step="0.5"><span></span></label>
    <label>Exposure<input id="exposure" type="range" min="-3" max="3" step="0.1"><span></span></label>
    <p>Depth sets how far from focus the view becomes fully blurred.</p>
    <div class="line"><button id="reset-lens">Reset lens</button><button id="photo-png">Download PNG</button></div>
    <div class="line"><button id="save-shot" disabled>Save shot</button><button id="copy-postcard">Copy link</button></div>
    <input id="postcard-url" aria-label="Postcard link" readonly hidden>
    <p id="photo-privacy"></p>
    <div id="saved-shots" hidden>
      <select aria-label="Saved shots"></select>
      <div class="line"><a target="_blank" rel="noopener">Open shot in new tab</a><button>Remove</button></div>
    </div>
    <p role="status"></p>`
  document.querySelector('#experiment')!.before(panel)
  const button = document.createElement('button')
  button.id = 'photo'
  button.title = 'Photo mode · V'
  button.setAttribute('aria-label','Photo mode')
  button.setAttribute('aria-controls',panel.id)
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h4l2-3h6l2 3h4v14H3Z"/><circle cx="12" cy="13" r="4"/></svg>'
  document.querySelector('#settings')!.before(button)
  document.querySelector('dialog dl')!.insertAdjacentHTML('beforeend','<dt>Photo mode</dt><dd>V</dd>')
  const timeline = document.querySelector<HTMLElement>('#timeline')!
  const climate = document.querySelector<HTMLButtonElement>('#climate')!
  button.onclick = ()=>{
    if (!timeline.hidden && panel.open) {
      panel.open = false
      climate.click()
      return
    }
    if (timeline.hidden) climate.click()
    panel.open = true
    panel.scrollIntoView({block:'start'})
  }
  window.addEventListener('keydown',event=>{
    if (event.code!=='KeyV' || event.repeat || event.metaKey || event.ctrlKey || event.altKey ||
      event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement ||
      document.querySelector('dialog[open], main[hidden]')) return
    button.click()
  })
  // Panorama carries live pose and weather through a style change. A previous
  // postcard fragment must not win over those newer edits on the next load.
  document.querySelector('#style')!.addEventListener('change',()=>{
    if (postcard || optics) history.replaceState(null,'',location.pathname+location.search)
  },true)

  const focal = panel.querySelector<HTMLInputElement>('#focal-length')!
  const depth = panel.querySelector<HTMLInputElement>('#depth-of-field')!
  const focus = panel.querySelector<HTMLInputElement>('#focus-distance')!
  const exposure = panel.querySelector<HTMLInputElement>('#exposure')!
  const iso = panel.querySelector<HTMLElement>('#photo-iso')!
  const save = panel.querySelector<HTMLButtonElement>('#save-shot')!
  const copy = panel.querySelector<HTMLButtonElement>('#copy-postcard')!
  const url = panel.querySelector<HTMLInputElement>('#postcard-url')!
  const png = panel.querySelector<HTMLButtonElement>('#photo-png')!
  const status = panel.querySelector<HTMLElement>('[role=status]')!
  const saved = panel.querySelector<HTMLElement>('#saved-shots')!
  const list = saved.querySelector('select')!
  const open = saved.querySelector('a')!
  const remove = saved.querySelector('button')!
  copy.disabled = privateMap
  panel.querySelector('#photo-privacy')!.textContent = privateMap
    ? 'Private survey. Shots stay in this browser with this map. Share the PNG instead of a link.'
    : 'Shots stay in this browser. Links include the view, map address and weather history.'

  let nativeLength = 0
  let mode = ''
  function display(input:HTMLInputElement,value:number,text:string) {
    input.valueAsNumber = value
    input.nextElementSibling!.textContent = text
    input.setAttribute('aria-valuetext',text)
  }
  function sync() {
    const mm = settings.focalLength ?? nativeLength
    display(focal,mm,`${Math.round(mm)} mm`)
    display(depth,settings.depth,settings.depth ? `±${settings.depth} m` : 'Off')
    display(focus,settings.focus,`${settings.focus} m`)
    display(exposure,settings.exposure,`${settings.exposure.toFixed(1)} EV`)
    iso.hidden = nav.mode!=='plan'
    focal.disabled = depth.disabled = !iso.hidden
    focus.disabled = !iso.hidden || !settings.depth
  }
  panel.oninput = event=>{
    if (event.target===focal) settings.focalLength = focal.valueAsNumber
    if (event.target===depth) settings.depth = depth.valueAsNumber
    if (event.target===focus) settings.focus = focus.valueAsNumber
    if (event.target===exposure) settings.exposure = exposure.valueAsNumber
    sync()
    redraw()
  }
  panel.querySelector<HTMLButtonElement>('#reset-lens')!.onclick = ()=>{
    Object.assign(settings,defaults())
    sync()
    redraw()
  }

  async function snapshot():Promise<Postcard> {
    await engine.whenSettled()
    return {pose:nav.pose(),hours:engine.hours,style,light:lighting(),motionSeconds:motion(),timeline:engine.timeline,
      fog:engine.fog,rewildSince:engine.state.rewildSince,optics:{...settings}}
  }
  copy.onclick = async ()=>{
    url.hidden = true
    try {
      const link = shareLink(base,await snapshot())
      try {
        await navigator.clipboard.writeText(link)
        status.textContent = 'Postcard link copied.'
      } catch {
        url.value = link
        url.hidden = false
        url.select()
        status.textContent = 'Copy the selected link.'
      }
    } catch (error) { status.textContent = `Could not share: ${error}` }
  }
  let key = ''
  let shots:Postcard[] = []
  panel.ontoggle = async ()=>{
    if (!panel.open) return
    // A landmark may have changed since scene load. Start at its focal plane,
    // but never move focus once the photographer has enabled depth of field.
    if (!settings.depth) {
      settings.focus=defaults().focus
      sync()
    }
    if (key) return
    try {
      key = await shotKey(base,survey)
      loadShots()
    } catch { status.textContent = 'Saved shots unavailable. Check browser storage.' }
  }
  window.addEventListener('storage',event=>{
    if (key && (event.key===key || event.key===null)) loadShots()
  })
  function loadShots() {
    try {
      shots = JSON.parse(localStorage.getItem(key) ?? '[]')
      for (const shot of shots) checkPostcard(shot)
      showShots()
      save.disabled = false
    } catch {
      saved.hidden = save.disabled = true
      status.textContent = 'Saved shots unavailable. Check browser storage.'
    }
  }
  function showShots() {
    list.replaceChildren()
    saved.hidden = !shots.length
    for (const shot of shots) {
      const minutes = Math.floor(shot.hours*60+1e-8)
      const time = `${String(Math.floor(minutes/60)%24).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`
      list.add(new Option(`${shots.length-list.length} · ${shot.pose.landmark} · ${calendar(shot.hours).label} ${time} · ${shot.style}`))
    }
    if (shots.length) selectShot()
  }
  function selectShot() {
    open.href = postcardURL(base,shots[list.selectedIndex]).href
  }
  list.onchange = selectShot
  function store(next:Postcard[]) {
    localStorage.setItem(key,JSON.stringify(next))
    shots = next
    showShots()
  }
  save.onclick = async ()=>{
    try {
      const shot = await snapshot()
      checkPostcard(shot)
      store([shot,...shots])
      status.textContent = 'Shot saved in this browser.'
    } catch (error) { status.textContent = `Could not save: ${error}` }
  }
  remove.onclick = ()=>{
    if (!confirm('Remove this shot from this browser?')) return
    try {
      store(shots.filter((_,index)=>index!==list.selectedIndex))
      status.textContent = 'Shot removed.'
    } catch (error) { status.textContent = `Could not remove: ${error}` }
  }

  let capture = false
  png.onclick = async ()=>{
    png.disabled = true
    try {
      await engine.whenSettled()
      capture = true
      redraw()
    } catch (error) {
      png.disabled = false
      status.textContent = `Could not photograph: ${error}`
    }
  }
  const graded = new Map<T.Camera,Lens>(), plain = new Map<T.Camera,Lens>()
  resources(scene).own({dispose() { graded.clear(); plain.clear() }})
  function prepare(camera:T.Camera,preview:boolean) {
    if (button.disabled!==nav.underground.active) {
      button.disabled=panel.hidden=nav.underground.active
    }
    if (camera instanceof T.PerspectiveCamera) applyFocalLength(camera,preview ? null : settings.focalLength)
    if (preview) return
    const mm = camera instanceof T.PerspectiveCamera ? Math.round(camera.getFocalLength()) : 0
    if (mm!==nativeLength || mode!==nav.mode) {
      nativeLength = mm
      mode = nav.mode
      sync()
    }
  }
  function render(camera:T.Camera,effects:boolean,preview:boolean) {
    const ev = preview ? 0 : settings.exposure
    const blur = preview || nav.mode==='plan' ? 0 : settings.depth
    if (effects || ev || blur) {
      const lenses = effects ? graded : plain
      let post = lenses.get(camera)
      if (!post) {
        post = lens(renderer,scene,camera,effects)
        lenses.set(camera,post)
      }
      post(ev,settings.focus,blur).render()
    } else renderer.render(scene,camera)
    // Capture before the browser discards the drawing buffer. Controls, stats
    // and inspector are DOM siblings, never pixels in this canvas.
    if (!capture || preview) return
    capture = false
    try {
      renderer.domElement.toBlob(blob=>{
        png.disabled = false
        if (!blob) {
          status.textContent = 'Could not encode the image.'
          return
        }
        const link = document.createElement('a')
        link.href = URL.createObjectURL(blob)
        link.download = 'bocian-postcard.png'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(link.href),1000)
        status.textContent = 'PNG download requested.'
      },'image/png')
    } catch (error) {
      png.disabled = false
      status.textContent = `Could not download: ${error}`
    }
  }
  return {prepare,render,optics:settings}
}

// The cache slot behind ?local can be replaced at any time. Only offer shots
// from the exact same bytes, without storing the private survey a second time.
export async function shotKey(url:URL,survey:Blob) {
  if (!privateSurvey(url)) return 'bocian-shots-v1:'+(url.searchParams.get('scene') || 'default')
  const digest = await crypto.subtle.digest('SHA-256',await survey.arrayBuffer())
  return 'bocian-shots-v1:private:'+new Uint8Array(digest).join('.')
}
