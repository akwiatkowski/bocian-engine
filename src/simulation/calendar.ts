import { DAY, YEAR } from './models'

export const FIRST_YEAR = 2026 // survey demo epoch, also the lunar phase reference
export const LAST_HOUR = 100*YEAR-1 // century covered by the viewer
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']

// Always look up the month in the same non-leap year, without local DST shifts.
export function calendar(hours:number) {
  const year = FIRST_YEAR + Math.floor(hours/YEAR)
  const day = Math.floor(hours%YEAR/DAY)
  const date = new Date(Date.UTC(FIRST_YEAR,0,day+1))
  const iso = year + date.toISOString().slice(4,10)
  const label = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${year}`
  return {day,iso,label}
}
