import { random, type World } from '../world'
import type { Crop, FieldSite, Growth, PlantModel, Species } from './contracts'

// Model B: illustrative lowland Polish phenology. Spring thresholds are degree
// days above 5 C since Jan 1 (~200 by May, ~950 by July); autumn follows the
// shortening days. Calendar dates are zero-based, including harvest windows.
const wild = {
  //        leaf-out -> full cover, bloom,      autumn -> dormant, winter cover
  alder:  { bud:65,  full:195, flower:15,  end:70,   fade:275, bare:315, winter:0 },
  birch:  { bud:85,  full:220, flower:85,  end:210,  fade:248, bare:298, winter:0 },
  fruit:  { bud:105, full:260, flower:105, end:250,  fade:260, bare:306, winter:0 },
  oak:    { bud:160, full:345, flower:215, end:360,  fade:276, bare:327, winter:0 },
  pine:   { bud:190, full:390, flower:275, end:415,  fade:275, bare:318, winter:0.94 },
  spruce: { bud:135, full:325, flower:170, end:290,  fade:264, bare:310, winter:0.97 },
  grass:  { bud:20,  full:180, flower:360, end:860,  fade:263, bare:328, winter:0.32 },
  sedge:  { bud:60,  full:290, flower:190, end:460,  fade:244, bare:306, winter:0.46 },
  flower: { bud:105, full:395, flower:285, end:1360, fade:219, bare:274, winter:0 },
}

const arable = {
  // Winter wheat and rapeseed are sown again after harvest and overwinter as short plants.
  wheat:    { bud:40,  full:620,  flower:530, end:775,  ripe:1160, first:202, last:228, plough:250, sow:264 },
  rapeseed: { bud:30,  full:345,  flower:135, end:445,  ripe:955,  first:186, last:211, plough:223, sow:232 },
  maize:    { bud:245, full:1190, flower:990, end:1330, ripe:1970, first:266, last:303, plough:325, sow:0 },
  potato:   { bud:180, full:735,  flower:570, end:940,  ripe:1760, first:237, last:270, plough:270, sow:0 },
}

function ramp(value:number, start:number, end:number) {
  const t = Math.max(0, Math.min(1, (value-start)/(end-start)))
  return t*t*(3-2*t)
}

function flowering(heat:number, start:number, end:number) {
  const edge = (end-start)*0.3
  return ramp(heat,start,start+edge) * (1-ramp(heat,end-edge,end))
}

function perennial(kind:Species, day:number, heat:number):Growth {
  const p = wild[kind]
  const herb = kind==='grass' || kind==='sedge' || kind==='flower'
  const evergreen = kind==='pine' || kind==='spruce'
  const shoots = ramp(heat,p.bud,p.full)
  const fall = ramp(day,p.fade,p.bare)
  const density = p.winter + (1-p.winter)*shoots*(1-fall)
  const height = herb ? density*(0.5+0.5*ramp(heat,p.bud,p.end)*(1-fall)) : 1
  const bloom = flowering(heat,p.flower,p.end)*(1-fall)
  const fruit = ramp(heat,p.end,kind==='fruit' ? 1000 : p.end+320)*(1-ramp(day,p.fade-8,p.bare))
  let autumn = ramp(day,p.fade,p.fade+24)
  if (evergreen) autumn = 0
  else if (herb) autumn = Math.max(autumn,1-shoots)
  else autumn *= 1-fall*fall
  let stage = 'in leaf'
  if (bloom>0.05) stage = 'flowering'
  else if (fall===1 || shoots===0) stage = evergreen ? 'evergreen' : 'dormant'
  else if (fall>0) stage = herb ? 'drying' : 'leaf fall'
  else if (shoots<1) stage = herb ? 'growing' : 'new shoots'
  else if (fruit>0.25) stage = herb ? 'seeding' : 'fruiting'
  return {stage,density,height,bloom,autumn,fruit}
}

function crop(kind:keyof typeof arable, day:number, heat:number):Growth {
  const p = arable[kind]
  const winterCover = p.sow ? 0.3 : 0
  if (day>=p.last || (day>=p.first && heat>=p.ripe)) {
    if (p.sow && day>=p.sow) {
      const emerged = ramp(day,p.sow+4,p.sow+26)
      return {stage:emerged<1 ? 'sown' : 'overwintering',density:winterCover*emerged,height:0.12*emerged,bloom:0,autumn:0,fruit:0}
    }
    if (day<p.plough && kind!=='potato') {
      return {stage:'stubble',density:0.32,height:0.12,bloom:0,autumn:1,fruit:0}
    }
    return {stage:'harvested',density:0,height:0,bloom:0,autumn:0,fruit:0}
  }
  const growth = ramp(heat,p.bud,p.full)
  const bloom = flowering(heat,p.flower,p.end)
  const fruit = ramp(heat,p.end,p.ripe)
  const autumn = ramp(fruit,0.32,1)
  const density = winterCover + (1-winterCover)*ramp(growth,0,0.75)
  const height = p.sow ? 0.12+0.88*growth : growth
  let stage = 'growing'
  if (!growth) stage = p.sow ? 'overwintering' : 'seedbed'
  else if (fruit===1) stage = 'ripe'
  else if (autumn>0) stage = 'ripening'
  else if (fruit>0) stage = 'filling'
  else if (bloom>0) stage = 'flowering'
  return {stage,density,height,bloom,autumn,fruit}
}

export const plants:PlantModel = {
  growth(kind,state,offsetDays) {
    // Positive offsets delay this individual. Convert days to a local heat
    // shift, tapering to zero at the annual reset so no early buds cross Jan 1.
    const day = state.day-offsetDays
    const accumulated = state.memory.heat
    const shifted = accumulated-offsetDays*Math.min(11,accumulated/26)
    // A prolonged winter thaw cannot trigger full leaf-out before spring.
    const heat = Math.max(0,Math.min(shifted,(day-45)*12))
    if (kind==='wheat' || kind==='maize' || kind==='potato' || kind==='rapeseed') return crop(kind,day,heat)
    if (kind!=='meadow') return perennial(kind,day,heat)
    const meadow = perennial('grass',day,heat)
    // Two hay cuts, then four weeks to recover. Cut seed heads do not regrow.
    const cut = day>=223 ? 223 : 152
    if (day>=cut) {
      const recovery = ramp(day,cut,cut+28)
      meadow.height *= 0.15+0.85*recovery
      meadow.density *= 0.56+0.44*recovery
      meadow.bloom = meadow.fruit = 0
      if (recovery<1) meadow.stage = day<cut+3 ? 'cut' : 'regrowth'
    }
    return meadow
  },
}

const crops:Crop[] = ['wheat','wheat','maize','rapeseed','potato','meadow']
function taggedCrop(tag:string | null | undefined):Crop | undefined {
  switch (tag?.trim().toLowerCase()) {
    case 'wheat': case 'rye': case 'barley': case 'cereal': case 'cereals': return 'wheat'
    case 'maize': case 'corn': case 'silage_maize': return 'maize'
    case 'potato': case 'potatoes': return 'potato'
    case 'rape': case 'rapeseed': case 'canola': case 'oilseed_rape': return 'rapeseed'
    case 'grass': case 'hay': case 'meadow': case 'pasture': return 'meadow'
  }
}

export function fieldsFor(world:World):FieldSite[] {
  return world.farmland.map((ring,index)=>{
    // Hash vertices, not feature order. Rotating/reversing a closed OSM ring
    // or supplying a crop tag later must not change its planting date.
    let seed = 0
    for (let i=0;i<ring.length;i++) {
      const [x,z] = ring[i]
      if (i===ring.length-1 && x===ring[0][0] && z===ring[0][1]) break
      seed += Math.imul(Math.round(x*10),73856093) ^ Math.imul(Math.round(z*10),19349663)
    }
    const rng = random(seed)
    const offsetDays = Math.floor(rng()*17)-8
    const crop = taggedCrop(world.farmlandCrops?.[index]) ?? taggedCrop(world.crops?.[index]) ?? crops[Math.floor(rng()*crops.length)]
    return {crop,offsetDays,ring}
  })
}
