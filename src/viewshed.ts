import type { District } from './generate'
import type { Navigation } from './navigation'
import type { Simulation } from './simulation/engine'
import { MAP_SIZE, MIST, Sightlines, VISIBLE, type Panorama, type Profile, type Station } from './sightlines'
import './viewshed.css'

const GOLD = '#ffcd78', PAPER = '#fffbed', INK = '#122a28', LEAF = '#a4d89f', SKY = '#88b6c6'

export function viewshed(district:District,nav:Navigation,engine:Simulation) {
  const panel = document.createElement('details')
  panel.id = 'viewshed'
  panel.innerHTML = `<summary>Visibility &amp; panorama</summary>
    <label class="line">Place on either map <select><option>Observer A</option><option>Target B</option></select></label>
    <p id="sight-help">Click here or pick a site above. Arrow keys move the selected point 1 m; Shift moves 10 m. North is up.</p>
    <div class="sight-heights">
      <label>A · Eye height (m)<input type="number" min="0.1" max="500" step="0.01" value="1.68" required></label>
      <label>B · Height (m)<input type="number" min="0" max="500" step="0.01" value="0" required></label>
    </div>
    <canvas width="432" height="432" tabindex="0" role="application" aria-label="Place observation and target points" aria-describedby="sight-help sight-points"></canvas>
    <div class="sight-key"><span>Visible</span><span>Hidden</span><span>Haze</span></div>
    <p class="sight-area"></p>
    <div role="status" aria-atomic="true"><strong></strong><p id="sight-points"></p></div>
    <canvas width="600" height="200" role="img" aria-label="Elevation profile from A to B" aria-describedby="sight-points"></canvas>
    <p>Heights above ground. Gold follows the sightline across terrain, buildings and green tree cover. Dashed beyond the first obstruction.</p>
    <strong>360° skyline</strong>
    <canvas width="600" height="184" role="img" aria-label="Skyline elevation by bearing" aria-describedby="sight-peak"></canvas>
    <p id="sight-peak"></p>
    <p>Estimate from sampled terrain, roof footprints, trunks and seasonal crowns. Narrow gaps may be missed. Haze uses daylight contrast at ground level.</p>`
  document.querySelector('#chart')!.after(panel)
  const picker = panel.querySelector('select')!
  const [eye,height] = panel.querySelectorAll('input')
  const [map,section,skyline] = panel.querySelectorAll('canvas')
  const area = panel.querySelector('.sight-area')!, result = panel.querySelector('strong')!
  const points = panel.querySelector('#sight-points')!, peak = panel.querySelector('#sight-peak')!
  const {size} = district
  const observer = {x:nav.target.x,z:nav.target.z,height:eye.valueAsNumber}
  const offset = Math.min(120,size/3)
  const target = {x:observer.x+(observer.x>0 ? -offset : offset),z:observer.z,height:0}
  let survey:Sightlines | undefined, panorama:Panorama | undefined
  let changed = true, revision = -1, lastScan = -Infinity

  function select(x:number,z:number) {
    const point = picker.selectedIndex ? target : observer
    point.x = Math.min(size/2,Math.max(-size/2,x))
    point.z = Math.min(size/2,Math.max(-size/2,z))
    if (point===observer) panorama = undefined
    changed = true
  }
  map.onclick = event => {
    const bounds = map.getBoundingClientRect()
    select(((event.clientX-bounds.left)/bounds.width-0.5)*size,((event.clientY-bounds.top)/bounds.height-0.5)*size)
  }
  map.onkeydown = event => {
    const {x,z} = picker.selectedIndex ? target : observer
    const step = event.shiftKey ? 10 : 1
    switch (event.key) {
      case 'ArrowLeft': select(x-step,z); break
      case 'ArrowRight': select(x+step,z); break
      case 'ArrowUp': select(x,z-step); break
      case 'ArrowDown': select(x,z+step); break
      default: return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  panel.oninput = () => {
    if (!eye.validity.valid || !height.validity.valid) return
    if (observer.height!==eye.valueAsNumber) panorama = undefined
    observer.height = eye.valueAsNumber
    target.height = height.valueAsNumber
    changed = true
  }

  function step() {
    if (!panel.open) return
    const state = engine.state
    if (!changed && (revision===state.revision || performance.now()-lastScan<750)) return
    survey ??= new Sightlines(district,nav)
    if (!panorama || revision!==state.revision) {
      panorama = survey.panorama(observer,state)
      lastScan = performance.now()
      revision = state.revision
      area.textContent = `${(panorama.coverage*100).toFixed(1)}% of terrain visible · ${size} m across · haze limit ${Math.round(panorama.range)} m`
    }
    const profile = survey.profile(observer,target,state)
    const direction = profile.distance ? ` · ${Math.round(profile.bearing)%360}°` : ''
    const verdict = profile.blocker ? `Blocked by ${profile.blocker} at ${profile.at.toFixed(1)} m` : 'Clear sightline'
    const title = `${verdict} · ${profile.distance.toFixed(1)} m${direction}`
    const caption = `A ${position(observer,profile.eye)} · B ${position(target,profile.end)}`
    if (result.textContent!==title) result.textContent = title
    if (points.textContent!==caption) points.textContent = caption
    drawMap(map,panorama,observer,target,size)
    drawProfile(section,profile)
    drawSkyline(skyline,panorama.skyline,profile,peak)
    changed = false
  }
  return {select,step}
}

function position({x,z}:Station,elevation:number) {
  return `${Math.abs(Math.round(x))} m ${x<0?'W':'E'}, ${Math.abs(Math.round(z))} m ${z<0?'N':'S'}, elevation ${elevation.toFixed(1)} m`
}

function drawMap(canvas:HTMLCanvasElement,{pixels}:Panorama,observer:Station,target:Station,size:number) {
  const context = canvas.getContext('2d')!
  const side = canvas.width, scale = side/MAP_SIZE
  const hatch = new Path2D()
  // Paint runs of identical cells together, especially the large haze field.
  for (let i=0;i<pixels.length;) {
    let end = i+1
    while (end%MAP_SIZE && pixels[end]===pixels[i]) end++
    context.fillStyle = pixels[i]===VISIBLE ? LEAF : pixels[i]===MIST ? SKY : '#294442'
    const x = i%MAP_SIZE*scale, y = Math.floor(i/MAP_SIZE)*scale
    if (pixels[i]===MIST) hatch.rect(x,y,(end-i)*scale,scale)
    context.fillRect(x,y,(end-i)*scale,scale)
    i = end
  }
  context.save()
  context.clip(hatch)
  context.strokeStyle = '#527272'; context.lineWidth = 2
  context.beginPath()
  for (let x=0;x<2*side;x+=12) {
    context.moveTo(x,0); context.lineTo(x-side,side)
  }
  context.stroke()
  context.restore()
  const ax = (observer.x/size+0.5)*side, az = (observer.z/size+0.5)*side
  const bx = (target.x/size+0.5)*side, bz = (target.z/size+0.5)*side
  context.beginPath()
  context.moveTo(ax,az); context.lineTo(bx,bz)
  context.strokeStyle = INK; context.lineWidth = 6; context.stroke()
  context.strokeStyle = GOLD; context.lineWidth = 3; context.stroke()
  context.font = 'bold 22px system-ui'; context.textAlign = 'center'
  for (const [label,x,y] of [['A',ax,az],['B',bx,bz]] as const) {
    context.fillStyle = label==='A' ? GOLD : PAPER
    context.beginPath(); context.arc(x,y,8,0,Math.PI*2); context.fill(); context.strokeStyle = INK; context.stroke()
    const left = Math.max(14,Math.min(side-14,x)), top = y<44 ? y+28 : y-28
    context.fillStyle = INK; context.fillRect(left-14,top-14,28,28)
    context.fillStyle = label==='A' ? GOLD : PAPER; context.fillText(label,left,top+8)
  }
}

function drawProfile(canvas:HTMLCanvasElement,{samples,blocker,at,distance}:Profile) {
  const context = canvas.getContext('2d')!
  context.setTransform(2,0,0,2,0,0)
  context.clearRect(0,0,300,100)
  let low = Infinity, high = -Infinity
  for (const sample of samples) {
    low = Math.min(low,sample.ground,sample.line)
    high = Math.max(high,sample.solid,sample.top,sample.line)
  }
  low = Math.floor(low); high = Math.max(low+1,Math.ceil(high))
  const y = (height:number) => 92-84*(height-low)/(high-low)
  const spacing = 238/(samples.length-1)
  context.font = '12px system-ui'; context.fillStyle = PAPER
  context.fillText(`${high} m`,3,14); context.fillText(`${low} m`,3,94)
  for (let i=0;i<samples.length;i++) {
    const {ground,solid,kind,top,bottom} = samples[i]
    const x = 56+i*spacing
    context.fillStyle = '#527272'; context.fillRect(x,y(ground),spacing+0.5,100-y(ground))
    context.fillStyle = kind==='building' ? SKY : '#c19873'
    context.fillRect(x,y(solid),spacing+0.5,y(ground)-y(solid))
    if (top>bottom) {
      context.fillStyle = LEAF
      context.fillRect(x,y(top),spacing+0.5,y(bottom)-y(top))
    }
  }
  context.strokeStyle = GOLD; context.lineWidth = 2
  const start = samples[0].line, end = samples[samples.length-1].line
  const cut = distance ? at/distance : 1
  context.beginPath(); context.moveTo(56,y(start)); context.lineTo(56+238*cut,y(start+(end-start)*cut)); context.stroke()
  if (blocker) {
    context.setLineDash([4,3]); context.beginPath()
    context.moveTo(56+238*cut,y(start+(end-start)*cut)); context.lineTo(294,y(end)); context.stroke()
    context.setLineDash([])
  }
}

function drawSkyline(canvas:HTMLCanvasElement,skyline:Float32Array,profile:Profile,caption:Element) {
  const context = canvas.getContext('2d')!
  context.setTransform(2,0,0,2,0,0)
  context.clearRect(0,0,300,92)
  let peak = -1, low = -5, high = 5
  for (const [angle,height] of skyline.entries()) {
    if (!Number.isFinite(height)) continue
    if (peak<0 || height>skyline[peak]) peak = angle
    low = Math.min(low,height); high = Math.max(high,height)
  }
  const y = (height:number) => 70-64*(height-low)/(high-low)
  context.fillStyle = LEAF
  for (const [angle,height] of skyline.entries()) {
    if (Number.isFinite(height)) context.fillRect(10+angle*280/360,y(height),1,72-y(height))
  }
  context.fillStyle = PAPER; context.fillRect(10,y(0),280,1)
  context.font = '12px system-ui'; context.textAlign = 'center'
  for (const [i,label] of [...'NESWN'].entries()) context.fillText(label,10+i*70,87)
  if (profile.distance) {
    context.fillStyle = GOLD; context.fillRect(10+profile.bearing*280/360,2,2,70)
  }
  caption.textContent = peak<0 ? 'No skyline within range.' : `Highest point ${skyline[peak].toFixed(1)}° at ${peak}° · white marks eye level${profile.distance ? ', gold points to B' : ''}.`
}
