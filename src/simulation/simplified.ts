import { clamp } from '../land/grid'
import { plants } from './plants'
import { localConditions } from './environment'
import { DAY, dayOfYear, siteLocation, type Models } from './models'
import { solarElevation } from './astronomy'
import { drainage } from './drainage'
import { succession } from './succession'

// Model B: art-directed lowland Poland. Coefficients below are visual tuning
// targets, not station data or predictions of safe real-world ice thickness.
const TAU = 2*Math.PI
const FRONT = 12 // hours per weather front; precipitation occupies part of it
const BASE = 5 // °C, growing-degree-day base shared with the phenology profiles
const ROOT_ZONE = 250 // mm of topsoil in the single-layer bucket
const FIELD_CAPACITY = 0.32 // m³/m³, illustrative loam
const WILTING = 0.12 // m³/m³
const POROSITY = 0.46 // m³/m³
const AQUIFER = 120 // mm of effective groundwater storage

// Counter-based weather: seeking to a front must not consume any scene RNG.
// Integer avalanche constants from MurmurHash3 fmix32 (Austin Appleby).
function noise(key:number) {
  let bits = Math.imul(key ^ key>>>16, 0x85ebca6b)
  bits = Math.imul(bits ^ bits>>>13, 0xc2b2ae35)
  return ((bits ^ bits>>>16) >>> 0) / 2**32
}

// Daily and weekly normals in render3d follow the Open-Meteo archive's
// standard units. Missing samples fall back per variable, never to zero.
function normal(series:(number|null)[]|undefined,day:number,count:number) {
  if (!series || series.length!==count) return
  const k=day*count/365, i=Math.floor(k)
  const a=series[i], b=series[(i+1)%count]
  if (a==null || !Number.isFinite(a)) return
  return b!=null && Number.isFinite(b) ? a+(b-a)*(k-i) : a
}

const weather:Models['weather'] = (hour, seed, scenario, location=siteLocation(), climate) => {
  const day = dayOfYear(hour), localHour = (hour%DAY+DAY)%DAY
  const front = Math.floor(hour/FRONT)
  const phase = hour/FRONT-front
  // Eight independent channels per front. Blend air mass and wind through
  // the boundary, but let showers start and stop within the front.
  const key = seed + front*8
  const change = phase*phase*(3-2*phase)
  const air = noise(key)*(1-change)+noise(key+8)*change
  const angle = TAU*(noise(key+1)*(1-change)+noise(key+9)*change)
  const summer = Math.cos(TAU*(day-199)/365)
  const sun = solarElevation(hour,location)
  let cloud = noise(key+2)
  let rain = cloud>0.74 && phase<0.42 ? 0.4+noise(key+3)*1.5 : 0
  let speed = 1+air*5
  // Seasonal daily means -4..20 °C, afternoon peak lagging solar noon.
  let temperature = 8+12*summer + (air-0.5)*7 + (4-cloud*2)*Math.cos(TAU*(localHour-15)/DAY)
  let noon = 610+300*summer
  if (climate) {
    const {daily,weekly}=climate
    const mean=normal(daily?.temperatureMean,day,365)
    if (mean!==undefined) {
      const high=normal(daily?.temperatureMax,day,365) ?? mean+4
      const low=normal(daily?.temperatureMin,day,365) ?? mean-4
      const cycle=Math.cos(TAU*(localHour-15)/DAY)
      temperature=mean+(air-0.5)*7+cycle*Math.max(0,cycle>0 ? high-mean : mean-low)
      // A 30-year average blends snow-free and snowy winters. Model B's
      // reference winter represents the cold branch: approach the original
      // -4 °C daily mean only where the local normal reports persistent snow
      // (20 cm). Warm or snow-free regions keep their own seasonal cycle.
      const pack=normal(weekly?.snowDepth,day,52)
      if (pack && mean<4) temperature-=clamp(pack/0.2)*clamp((4-mean)/4)*Math.max(0,mean+4)
    }
    const dailyMm=normal(daily?.precipitation,day,365)
    // Two fronts/day, six wet hours on 26% of fronts. Unit-mean intensity
    // jitter preserves the expected daily sum, rather than raining daily.
    if (rain && dailyMm!==undefined && dailyMm>=0) rain=dailyMm*(0.5+noise(key+3))/(2*6*0.26)
    const kmh=normal(weekly?.windSpeed,day,52)
    if (kmh!==undefined && kmh>=0) speed*=kmh/(3.6*3.5) // baseline mean 3.5 m/s
    const sunshine=normal(weekly?.sunshine,day,52)
    if (sunshine!==undefined && sunshine>=0) cloud=clamp(cloud+(0.5-sunshine/12)*0.35)
    // Model B: scale the seasonal irradiance envelope by weekly shortwave
    // energy (MJ/m²/day); keep actual daylight and cloud modulation.
    const energy=normal(weekly?.solarRadiation,day,52)
    if (energy!==undefined && energy>=0) noon*=Math.min(1.6,energy/(11+9*summer))
  }
  switch (scenario) {
    case 'rain': rain=3; cloud=0.93; temperature=Math.max(3,temperature-2); break
    case 'drought': rain=0; cloud=0.06; temperature+=8; break
    case 'flood': rain=5; cloud=1; temperature=Math.max(4,temperature-3); break
    case 'blizzard': rain=1.35; cloud=1; temperature=-15; speed=16; break
    case 'thaw': rain=0.45; cloud=0.75; temperature=10; break
    case 'gale': speed=28+air*8; rain=2; cloud=0.95; break
  }
  const humidity = rain ? 0.96 : clamp(0.7+cloud*0.23-sun*0.27-(scenario==='drought' ? 0.28 : 0))
  const fog = clamp((humidity-0.75)*4)*(1-sun)*clamp(1-speed/8)
  // Noon irradiance envelope, W/m². Overcast retains diffuse light.
  const solar = noon*sun*(1-0.84*cloud)
  return {temperature, rain, cloud, humidity, solar, fog, windX:speed*Math.cos(angle), windZ:speed*Math.sin(angle)}
}

// Temperature-index melt (degree-day method, Hock 2003); fresh snow uses
// the conventional 10:1 depth to liquid ratio. Ice growth slows with depth.
const cryosphere:Models['cryosphere'] = (m,w) => {
  const cold = Math.max(0,-w.temperature), warm = Math.max(0,w.temperature)
  const snowMm = w.rain*clamp((1-w.temperature)/2)
  const meltMm = Math.min(m.snow*100, warm*4/DAY)
  m.snow = Math.min(1.4, Math.max(0,m.snow+(snowMm-meltMm)/100))
  // Settlement towards compact cover in an ordinary winter; blowing snow
  // accumulates faster than settlement in a blizzard.
  m.snow -= Math.max(0,m.snow-0.16)*0.012
  const previousIce = m.ice
  m.ice = Math.min(0.55,Math.max(0,m.ice + (cold*0.00037/(1+8*m.ice)-warm*0.0014)))
  // Model B: fragments disperse over two days after the sheet breaks up.
  m.iceDebris = m.iceDebris*(1-1/(2*DAY))+Math.max(0,previousIce-m.ice)
  m.frost = Math.min(0.65,Math.max(0,m.frost + cold*0.00025/(1+6*m.snow)-warm*0.00095))
  return w.rain-snowMm+meltMm
}

// One-bucket balance (FAO-56 ch. 8 structure, simplified fluxes in mm/h).
// Paving loses its film in hours; roots and the aquifer integrate over days.
const soil:Models['soil'] = (m,w,liquid) => {
  const speed = Math.hypot(w.windX,w.windZ)
  const evaporation = (w.solar/950+0.012* Math.max(0,w.temperature))*(1-w.humidity)*(0.6+speed/18)
  m.wetness = clamp(m.wetness + liquid - 0.035 - evaporation)
  const infiltration = Math.min(liquid, Math.max(0,(POROSITY-m.soil)*ROOT_ZONE), 4/(1+20*m.frost))
  m.soil += (infiltration-evaporation*clamp((m.soil-0.05)/WILTING))/ROOT_ZONE
  const drainage = Math.max(0,m.soil-FIELD_CAPACITY)*ROOT_ZONE*0.07
  m.soil -= drainage/ROOT_ZONE
  const recharge = m.groundwater + drainage/AQUIFER
  m.groundwater = clamp(recharge - m.groundwater/(45*DAY) - evaporation/AQUIFER*0.12)
  const runoff = liquid-infiltration+Math.max(0,recharge-1)*AQUIFER
  m.puddles = clamp(m.puddles + (liquid+runoff)/9 - 0.026 - evaporation/3)
  m.mud = clamp((m.soil-0.25)*6 + m.puddles*0.4)*clamp(1-m.frost*15)
  // Plant stress has a slower recovery than a wet road. A shower cannot
  // instantly turn three weeks of parched pasture green.
  const stress = clamp((0.20-m.soil)/(0.20-WILTING))
  m.drought += (stress-m.drought)/((stress>m.drought ? 4 : 7)*DAY)
  m.damage = clamp(m.damage - 1/(5*DAY) + clamp((speed-20)/12)/3)
  m.heat += Math.max(0,w.temperature-BASE)/DAY
  return runoff
}

const hydrology:Models['hydrology'] = (m,runoff) => {
  // A catchment pulse drains in two days. The slower groundwater component
  // still affects bank exposure long after the flood has passed.
  m.flood = clamp(m.flood*(1-1/(2*DAY))+runoff/75)
  m.waterLevel = Math.min(0.65,0.12*(m.groundwater-0.5)+m.flood*0.62-m.drought*0.45)
}

export const simplified:Models = {weather, cryosphere, soil, hydrology, vegetation:plants, local:localConditions, drainage, succession}
