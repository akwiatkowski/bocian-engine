import { checkView, type ViewState } from './experiment-file'
import type { Style } from './options'

export interface Optics {
  focalLength:number|null // mm, null follows the navigation camera
  focus:number // metres along the viewing axis
  depth:number // metres from the focal plane to full blur, zero disables blur
  exposure:number // EV
}
export interface Postcard extends ViewState {
  optics:Optics
  motionSeconds:number // the train can be the camera's moving landmark
}

const PREFIX = '#photo1='

export function checkPostcard(card:Postcard) {
  checkView(card)
  if (!Number.isFinite(card.motionSeconds) || card.motionSeconds<0 || card.motionSeconds>1e9) {
    throw new Error('Invalid motion time.')
  }
  const {focalLength,focus,depth,exposure} = card.optics
  if (!(focalLength===null || Number.isFinite(focalLength) && focalLength>=8 && focalLength<=200)
    || !Number.isFinite(focus) || focus<0.5 || focus>520
    || !Number.isFinite(depth) || depth<0 || depth>100
    || !Number.isFinite(exposure) || Math.abs(exposure)>3) throw new Error('Invalid lens settings.')
}

// A private shot can be reopened against the same survey, but its source
// must never go on the clipboard, including blob URLs and signed map URLs.
export function privateSurvey(url:URL) {
  const query = url.searchParams
  if (query.has('local') || query.has('experiment')) return true
  const scene = query.get('scene')
  if (!scene) return false
  const source = new URL(scene,url)
  return !['http:','https:'].includes(source.protocol) || !!(source.username || source.password || source.search || source.hash)
}

export function postcardURL(base:URL,card:Postcard) {
  checkPostcard(card)
  const url = new URL(base.origin+base.pathname)
  for (const key of ['experiment','local','scene']) {
    const source = base.searchParams.get(key)
    if (source!==null) {
      url.searchParams.set(key,source)
      break
    }
  }
  // Style is needed before terrain generation. Hours also distinguishes a
  // shot from opening an experiment at its original clock and pose.
  const {style,light,hours,pose,timeline,rewildSince,fog,optics,motionSeconds} = card
  url.searchParams.set('style',style)
  url.searchParams.set('light',String(light))
  url.searchParams.set('hours',String(hours))
  url.hash = PREFIX+encodeURIComponent(JSON.stringify({pose,timeline,rewildSince,fog,optics,motionSeconds}))
  return url
}

export function shareLink(base:URL,card:Postcard) {
  if (privateSurvey(base)) throw new Error('Private survey. Share the downloaded PNG instead.')
  return postcardURL(base,card).href
}

export function readPostcard(url:URL) {
  if (!url.hash.startsWith(PREFIX)) return
  const query = url.searchParams
  try {
    const {pose,timeline,rewildSince,fog,optics,motionSeconds}:Postcard = JSON.parse(decodeURIComponent(url.hash.slice(PREFIX.length)))
    const hours = Number(query.get('hours') || NaN)
    const light = Number(query.get('light') || NaN)
    const style = query.get('style') as Style
    checkPostcard({pose,timeline,rewildSince,fog,optics,hours,light,style,motionSeconds})
    return {pose,optics,style,light,motionSeconds,clock:{hours,timeline,rewildSince,fog,speed:0}}
  } catch {
    // A clipped or edited fragment must not feed unchecked coordinates into navigation.
    return undefined
  }
}
