import type { District } from './generate'
import type { Navigation } from './navigation'

export function exploration(nav:Navigation,district:District) {
  const action=document.querySelector<HTMLButtonElement>('#door')!
  const label=action.querySelector('span')!
  const found=document.querySelector<HTMLElement>('#found')!
  const title=found.querySelector('span')!
  const visited=new Set<string>()
  let until=0, previous=''
  action.onclick=()=>nav.doors.toggle()
  function update(now:number) {
    const walking=nav.mode==='walk'
    const text=walking ? nav.doors.action : ''
    if (text!==previous) {
      label.textContent=text
      action.hidden=!text
      previous=text
    }
    if (!walking) until=0
    else if (now>=until && visited.size<district.sites.length) {
      const {x,z}=nav.target
      for (const site of district.sites) {
        if ((x-site.x)**2+(z-site.z)**2>11**2 || visited.has(site.name)) continue
        visited.add(site.name)
        until=now+3600 // ms, one brief notice on first approach
        title.textContent=site.name
        break
      }
    }
    if (found.hidden!==(now>=until)) found.hidden=now>=until
  }
  return Object.assign(update,{visited})
}
