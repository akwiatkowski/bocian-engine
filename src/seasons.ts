import { Grid, Zone, clamp } from './land/grid'
import type { Deck } from './terrain'
import type { Ground } from './batch'

export const FLOOD_BAND = 10 // m of bank with a surveyed water profile
export const POND_DEPTH = 0.035 // m; thinner films wet the ground without blocking feet

// Model B visual thresholds (metres), not real-world ice safety guidance.
// Shallow bays close first. Current keeps the river core open except after
// an exceptionally cold, snowy spell, even where it crosses a frozen lake.
export function iceFreeboard(lake:number, depth:number, thickness:number, snow:number, grain:number) {
  const threshold = lake ? 0.07 + 0.04*clamp(depth/2) : 0.24 + 0.08*clamp(depth/0.55)
  if (!lake && depth > 0.22 && snow < 0.36) return 0
  if (thickness < threshold + grain*0.01) return 0
  return 0.025 + thickness*0.1 + Math.min(0.17,snow*0.35)
}

// Snow settles between trees, piles against structures and is pushed off roads.
export function snowDepth(zones:Uint8Array, i:number, cols:number, snow:number, grain:number) {
  if (!snow) return 0
  const flags = zones[i]
  if (flags & (Zone.Road | Zone.Rail)) return Math.min(0.025, snow*0.08)
  if (flags & Zone.Building) return 0
  const adjacent = zones[i-cols] | zones[i+cols] | (i%cols ? zones[i-1] : 0) | ((i+1)%cols ? zones[i+1] : 0)
  const bank = adjacent & (Zone.Road | Zone.Building | Zone.Rail)
  const drift = bank ? 1.55 : flags & Zone.Forest ? 0.58 : 1
  return Math.min(1.35, snow*drift*(0.78+0.44*grain))
}

// Both navigation and the rasterised landing mask use the actual spans rather
// than the wider exclusion zones used to keep vegetation away from paths.
export function deckHeight({start:[ax,az],end:[bx,bz],halfWidth,y,endY=y}:Deck, x:number, z:number) {
  const dx=bx-ax, dz=bz-az
  const t=((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz)
  if (t<0 || t>1 || (x-ax-t*dx)**2 + (z-az-t*dz)**2 > halfWidth**2) return
  return y + t*(endY-y)
}

export function deckSamples({cols,rows,spacing}:Ground, decks:Deck[]) {
  const grid = new Grid(cols,rows,spacing)
  const samples = new Map<number,number>()
  for (const deck of decks) {
    grid.stroke([deck.start,deck.end],deck.halfWidth,i=>{
      const x = i%cols*spacing-grid.halfWidth, z = Math.floor(i/cols)*spacing-grid.halfDepth
      const y = deckHeight(deck,x,z)
      if (y!==undefined && y>(samples.get(i) ?? -Infinity)) samples.set(i,y)
    })
  }
  return samples
}
