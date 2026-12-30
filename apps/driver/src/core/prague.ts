// The wall clock of Prague, worked out with the European summer-time rule:
// from 01:00 UTC on the last Sunday of March to 01:00 UTC on the last Sunday
// of October the clock is two hours ahead of UTC, otherwise one.

const HOUR = 3_600_000
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function lastSundayAtOne(year: number, month: number): number {
  const lastDay = new Date(Date.UTC(year, month + 1, 0))
  return Date.UTC(year, month, lastDay.getUTCDate() - lastDay.getUTCDay(), 1)
}

function offsetAt(ms: number): number {
  const year = new Date(ms).getUTCFullYear()
  return ms >= lastSundayAtOne(year, 2) && ms < lastSundayAtOne(year, 9) ? 2 * HOUR : HOUR
}

/**
 * The instant of a date (YYYY-MM-DD) and a time (HH:MM) in Prague, or null when they cannot be read. An hour that
 * comes twice in October is the first one; an hour that does not exist in March is one hour later.
 */
export function pragueInstant(date: string, time: string): number | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const clock = /^(\d{2}):(\d{2})/.exec(time)
  if (!day || !clock) return null
  const wall = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(clock[1]), Number(clock[2]))
  const summer = wall - 2 * HOUR
  return offsetAt(summer) === 2 * HOUR ? summer : wall - HOUR
}

function toMs(instant: string | number): number | null {
  const ms = typeof instant === 'number' ? instant : Date.parse(instant)
  return Number.isFinite(ms) ? ms : null
}

/** 'HH:MM' in Prague, or null for a text that is not a time. */
export function pragueTime(instant: string | number): string | null {
  const ms = toMs(instant)
  return ms === null ? null : new Date(ms + offsetAt(ms)).toISOString().slice(11, 16)
}

/** 'YYYY-MM-DD' in Prague. */
export function pragueDate(instant: string | number): string | null {
  const ms = toMs(instant)
  return ms === null ? null : new Date(ms + offsetAt(ms)).toISOString().slice(0, 10)
}

/** 'Tue 4 Nov' in Prague. */
export function pragueDay(instant: string | number): string | null {
  const ms = toMs(instant)
  if (ms === null) return null
  const wall = new Date(ms + offsetAt(ms))
  return `${DAYS[wall.getUTCDay()]} ${wall.getUTCDate()} ${MONTHS[wall.getUTCMonth()]}`
}
