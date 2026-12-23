import type { Navigation } from './navigation'
import { seasons, styles, type Season, type Style } from './options'

// A world rebuild changes geometry (e.g. ice), so return to the same viewpoint
// through Navigation's safe landing search rather than restoring an old eye Y.
export function panorama(nav:Navigation, season:Season, style:Style, lighting:()=>number, wet:()=>boolean) {
  const controls = document.querySelector<HTMLElement>('#panorama')!
  function choose(label:string, values:readonly string[], current:string) {
    const select=document.createElement('select')
    select.setAttribute('aria-label',label)
    select.title=label
    for (const value of values) {
      const option=document.createElement('option')
      option.value=value
      option.textContent=value[0].toUpperCase()+value.slice(1)
      select.appendChild(option)
    }
    select.value=current
    select.onchange=()=>{
      const url=new URL(location.href)
      url.searchParams.set(label.toLowerCase(),select.value)
      url.searchParams.set('light',String(lighting()))
      if (wet()) url.searchParams.set('wet','1')
      else url.searchParams.delete('wet')
      sessionStorage.setItem('bocian-pose',JSON.stringify(nav.pose()))
      location.assign(url)
    }
    controls.appendChild(select)
    return select
  }
  choose('Season',seasons,season)
  choose('Style',styles,style)
}
