const defaults = {
  foliage:24, // m: individual leaves at walking distance, solid crowns in the skyline
  wind:true,
  resolution:globalThis.devicePixelRatio >= 1.5 ? 1.5 : 1,
  reflections:true,
  effects:true,
}
export type Quality = typeof defaults

// Foliage radius (m), reflections, pixel ratio. Keep nearby leaves until last.
const limits = [
  [100, true,  1.5],
  [50,  true,  1.5],
  [36,  true,  1.5],
  [24,  true,  1.5],
  [24,  true,  1],
  [14,  true,  1],
  [14,  false, 1],
  [14,  false, 0.75],
  [0,   false, 0.75],
] as const
const RECOVERY_WINDOWS=6

export function adaptiveQuality(manual:Quality) {
  const quality={...manual}
  let enabled=false, level=0
  let frames=0, seconds=0, slow=0, fast=0, cooldown=0
  let windowsSinceUpgrade=Infinity, recoveryWindows=RECOVERY_WINDOWS

  function apply(next:number) {
    const [radius,reflect,scale]=limits[next]
    quality.foliage=Math.min(manual.foliage,radius)
    quality.reflections=manual.reflections && reflect
    quality.resolution=Math.min(manual.resolution,scale)
  }

  function configure(adaptive:boolean) {
    enabled=adaptive
    frames=seconds=slow=fast=cooldown=0
    windowsSinceUpgrade=Infinity
    recoveryWindows=RECOVERY_WINDOWS
    Object.assign(quality,manual)
    if (enabled) apply(level)
    else level=0
  }

  function adapt(elapsedSeconds:number,active:boolean) {
    if (!enabled) return false
    if (!active) {
      frames=seconds=slow=fast=0
      return false
    }
    // A suspended tab or one long shader compilation isn't sustained load.
    const elapsed=Math.min(elapsedSeconds,0.25)
    if (cooldown>0) {
      cooldown-=elapsed
      return false
    }
    frames++
    seconds+=elapsed
    if (seconds<1) return false
    const fps=frames/seconds
    frames=seconds=0
    windowsSinceUpgrade++
    slow=fps<32 ? slow+1 : 0
    fast=fps>52 ? fast+1 : 0
    if (slow<2 && fast<recoveryWindows) return false

    // Skip steps masked by manual limits, including features already switched off.
    const direction=slow ? 1 : -1
    const {foliage,reflections,resolution}=quality
    for (let next=level+direction; next>=0 && next<limits.length; next+=direction) {
      apply(next)
      if (quality.foliage===foliage && quality.reflections===reflections && quality.resolution===resolution) continue
      level=next
      // A promotion that immediately overloads the renderer needs a longer retry interval.
      if (slow) {
        recoveryWindows=windowsSinceUpgrade<=4 ? Math.min(60,recoveryWindows*2) : RECOVERY_WINDOWS
        windowsSinceUpgrade=Infinity
      } else {
        if (windowsSinceUpgrade!==Infinity) recoveryWindows=RECOVERY_WINDOWS
        windowsSinceUpgrade=0
      }
      slow=fast=0
      cooldown=1
      return true
    }
    return false
  }

  return {quality,configure,adapt}
}

export function graphics(redraw:()=>void) {
  const dialog=document.querySelector<HTMLDialogElement>('#graphics')!
  const foliage=dialog.querySelector<HTMLSelectElement>('#foliage')!
  const resolution=dialog.querySelector<HTMLSelectElement>('#resolution')!
  const wind=dialog.querySelector<HTMLInputElement>('#wind')!
  const reflections=dialog.querySelector<HTMLInputElement>('#reflections')!
  const effects=dialog.querySelector<HTMLInputElement>('#effects')!
  const adaptive=dialog.querySelector<HTMLInputElement>('#adaptive')!
  const status=dialog.querySelector<HTMLSpanElement>('#quality-status')!
  const key='bocian.graphics.v1'
  const saved:Partial<Quality & {adaptive:boolean}>=JSON.parse(localStorage.getItem(key) ?? '{}')
  const {adaptive:auto,...manual}={...defaults,adaptive:false,...saved}
  const controller=adaptiveQuality(manual)
  const {quality}=controller

  function showQuality() {
    status.hidden=!adaptive.checked
    if (!adaptive.checked) return
    const leaves=quality.foliage ? `Leaves ${quality.foliage} m` : 'Simple crowns'
    status.textContent=`${leaves} · Reflections ${quality.reflections ? 'on' : 'off'} · ${quality.resolution*100}%`
  }
  function sync() {
    foliage.value=String(manual.foliage)
    wind.checked=manual.wind
    wind.disabled=!manual.foliage
    resolution.value=String(manual.resolution)
    reflections.checked=manual.reflections
    effects.checked=manual.effects
    controller.configure(adaptive.checked)
    showQuality()
  }
  adaptive.checked=auto
  sync()
  dialog.onchange=()=>{
    manual.foliage=Number(foliage.value)
    manual.wind=wind.checked
    manual.resolution=Number(resolution.value)
    manual.reflections=reflections.checked
    manual.effects=effects.checked
    localStorage.setItem(key,JSON.stringify({...manual,adaptive:adaptive.checked}))
    sync()
    redraw()
  }
  dialog.querySelector<HTMLButtonElement>('#defaults')!.onclick=()=>{
    Object.assign(manual,defaults)
    adaptive.checked=false
    localStorage.removeItem(key)
    sync()
    redraw()
  }
  function adapt(elapsedSeconds:number,active:boolean) {
    if (controller.adapt(elapsedSeconds,active)) {
      showQuality()
      redraw()
    }
  }
  dialog.querySelector<HTMLButtonElement>('#done')!.onclick=()=>dialog.close()
  document.querySelector<HTMLButtonElement>('#settings')!.onclick=()=>dialog.showModal()
  return {quality,dialog,adapt}
}
