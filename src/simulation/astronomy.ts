import type { Location } from './contracts'
import { DAY, YEAR } from './models'

const rad = Math.PI/180
const turn = 2*Math.PI
const sinTilt = Math.sin(23.436*rad), cosTilt = Math.cos(23.436*rad)
const horizon = Math.sin(-0.833*rad) // upper limb and standard atmospheric refraction
const civil = Math.sin(-6*rad), nautical = Math.sin(-12*rad), astronomical = Math.sin(-18*rad)
const epoch = (Date.UTC(2026,0,1)-Date.UTC(2000,0,1,12))/86400000

type Direction = {x:number; y:number; z:number}

// Weather samples only need the positive sine of altitude, not a lunar orbit
// or rise/set times. Keep this path allocation-free during long replays.
export function solarElevation(hours:number, location:Location) {
  const days = sinceJ2000(hours,location.utcOffset)
  const sidereal = siderealAngle(days,location.longitude)
  return Math.max(0,project(solarLongitude(days),0,location.latitude*rad,sidereal))
}

export function astronomy(hours:number, location:Location) {
  const days = sinceJ2000(hours,location.utcOffset)
  const latitude = location.latitude*rad
  const sidereal = siderealAngle(days,location.longitude)
  const longitude = solarLongitude(days)
  const sun = {x:0,y:0,z:0}, moon = {x:0,y:0,z:0}
  project(longitude,0,latitude,sidereal,sun)

  // Largest periodic terms from Meeus, Astronomical Algorithms, tables 47.A/B.
  const anomaly = (134.9634+13.06499295*days)*rad
  const elongation = (297.8502+12.19074912*days)*rad
  const argument = (93.2721+13.22935024*days)*rad
  const moonLongitude = rad*(218.3164+13.17639648*days + 6.289*Math.sin(anomaly)
    + 1.274*Math.sin(2*elongation-anomaly) + 0.658*Math.sin(2*elongation)
    + 0.214*Math.sin(2*anomaly) - 0.186*Math.sin(solarAnomaly(days)) - 0.114*Math.sin(2*argument))
  const moonLatitude = rad*(5.128*Math.sin(argument) + 0.280*Math.sin(anomaly+argument)
    + 0.277*Math.sin(anomaly-argument) + 0.173*Math.sin(2*elongation-argument))
  project(moonLongitude,moonLatitude,latitude,sidereal,moon)
  // Move the observer from Earth's centre to its surface (mean lunar distance).
  moon.y -= 6371/384400
  const distance = Math.hypot(moon.x,moon.y,moon.z)
  moon.x /= distance
  moon.y /= distance
  moon.z /= distance
  const phase = moonLongitude-longitude
  const moonPhase = phase/turn-Math.floor(phase/turn)
  const moonIllumination = (1-Math.cos(phase)*Math.cos(moonLatitude))/2

  // Solve the hour angle at the apparent horizon using declination at local
  // noon. The same civil date must give identical events at every clock tick.
  const noon = sinceJ2000(Math.floor(hours/DAY)*DAY+12,location.utcOffset)
  const noonLongitude = solarLongitude(noon)
  const sinDeclination = Math.sin(noonLongitude)*sinTilt
  const cosHour = (horizon-Math.sin(latitude)*sinDeclination)/(Math.cos(latitude)*Math.sqrt(1-sinDeclination**2))
  const daylight = DAY*Math.acos(Math.max(-1,Math.min(1,cosHour)))/Math.PI
  const ascension = Math.atan2(Math.sin(noonLongitude)*cosTilt,Math.cos(noonLongitude))
  const transit = 12+(ascension-siderealAngle(noon,location.longitude))*DAY/turn
  const polar = Math.abs(cosHour)>=1
  const sunrise = polar ? null : localHour(transit-daylight/2)
  const sunset = polar ? null : localHour(transit+daylight/2)
  return {daylight,sunrise,sunset,solar:Math.max(0,sun.y),sun,moon,moonPhase,moonIllumination,
    sidereal,twilight:twilightStage(sun.y)}
}

function twilightStage(height:number) {
  if (height>=horizon) return 'day'
  if (height>=civil) return 'civil'
  if (height>=nautical) return 'nautical'
  if (height>=astronomical) return 'astronomical'
  return 'night'
}

function localHour(hour:number) {
  return (hour%DAY+DAY)%DAY
}

function leapYearsThrough(year:number) {
  return Math.floor(year/4)-Math.floor(year/100)+Math.floor(year/400)
}

// The viewer has 365 days per year: its March 1 skips February 29 in leap years.
function sinceJ2000(hours:number, utcOffset:number) {
  const lastMarch = 2026+Math.floor((hours-59*DAY)/YEAR)
  return epoch+(hours-utcOffset)/DAY+leapYearsThrough(lastMarch)-leapYearsThrough(2025)
}

// US Naval Observatory, Approximate Solar Coordinates; angles in radians.
function solarAnomaly(days:number) {
  return (357.529+0.98560028*days)*rad
}

function solarLongitude(days:number) {
  const anomaly = solarAnomaly(days)
  return (280.459+0.98564736*days+1.915*Math.sin(anomaly)+0.020*Math.sin(2*anomaly))*rad
}

function siderealAngle(days:number, longitude:number) {
  return (280.46061837+360.98564736629*days+longitude)%360*rad
}

// Ecliptic -> equatorial -> local east/up/south. Never divide by cos(latitude)
// or by a horizontal distance: the path stays defined even at the zenith.
function project(longitude:number, latitude:number, siteLatitude:number, sidereal:number, direction?:Direction) {
  const x = Math.cos(longitude)*Math.cos(latitude)
  const y = Math.sin(longitude)*Math.cos(latitude)
  const equator = y*cosTilt-Math.sin(latitude)*sinTilt
  const pole = y*sinTilt+Math.sin(latitude)*cosTilt
  const meridian = x*Math.cos(sidereal)+equator*Math.sin(sidereal)
  const height = Math.sin(siteLatitude)*pole+Math.cos(siteLatitude)*meridian
  if (direction) {
    direction.x = equator*Math.cos(sidereal)-x*Math.sin(sidereal)
    direction.y = height
    direction.z = Math.sin(siteLatitude)*meridian-Math.cos(siteLatitude)*pole
  }
  return height
}
