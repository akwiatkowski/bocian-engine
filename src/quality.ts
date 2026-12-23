const defaults = {
  foliage:24, // m: individual leaves at walking distance, solid crowns in the skyline
  wind:true,
  resolution:devicePixelRatio >= 1.5 ? 1.5 : 1,
  reflections:true,
  effects:true,
}
export type Quality = typeof defaults

export function graphics(redraw:()=>void) {
  const dialog=document.querySelector<HTMLDialogElement>('#graphics')!
  const foliage=dialog.querySelector<HTMLSelectElement>('#foliage')!
  const resolution=dialog.querySelector<HTMLSelectElement>('#resolution')!
  const wind=dialog.querySelector<HTMLInputElement>('#wind')!
  const reflections=dialog.querySelector<HTMLInputElement>('#reflections')!
  const effects=dialog.querySelector<HTMLInputElement>('#effects')!
  const key='bocian.graphics.v1'
  const quality:Quality={...defaults,...JSON.parse(localStorage.getItem(key) ?? '{}')}
  function sync() {
    foliage.value=String(quality.foliage)
    wind.checked=quality.wind
    wind.disabled=!quality.foliage
    resolution.value=String(quality.resolution)
    reflections.checked=quality.reflections
    effects.checked=quality.effects
  }
  sync()
  dialog.onchange=()=>{
    quality.foliage=Number(foliage.value)
    wind.disabled=!quality.foliage
    quality.wind=wind.checked
    quality.resolution=Number(resolution.value)
    quality.reflections=reflections.checked
    quality.effects=effects.checked
    localStorage.setItem(key,JSON.stringify(quality))
    redraw()
  }
  dialog.querySelector<HTMLButtonElement>('#defaults')!.onclick=()=>{
    Object.assign(quality,defaults)
    localStorage.removeItem(key)
    sync()
    redraw()
  }
  dialog.querySelector<HTMLButtonElement>('#done')!.onclick=()=>dialog.close()
  document.querySelector<HTMLButtonElement>('#settings')!.onclick=()=>dialog.showModal()
  return {quality,dialog}
}
