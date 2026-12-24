// Prague wall-clock formats shared by the GNet block and the close dialog (no zone name, as the UI-SPEC asks).

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

const clockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// The exchange log outlives a year and order inside one minute matters, so its times add the year and the seconds.
const exchangeFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

// Built from the parts: the text between the date and the clock differs between browsers.
function exchangeParts(t: number): Partial<Record<Intl.DateTimeFormatPartTypes, string>> {
  return Object.fromEntries(exchangeFormat.formatToParts(new Date(t)).map((part) => [part.type, part.value]))
}

/** "22 Dec 2026, 14:30:05" in Prague time; the input as given when it is not a date. */
export function formatExchangeTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const p = exchangeParts(t)
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}:${p.second}`
}

/** "22 Dec 2026" in Prague time; the input as given when it is not a date. */
export function formatExchangeDate(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return iso
  const p = exchangeParts(t)
  return `${p.day} ${p.month} ${p.year}`
}

// en-CA writes a date as YYYY-MM-DD.
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Prague',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** "2026-12-22", the Prague calendar day, for comparing days; the input as given when it is not a date. */
export function pragueDay(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : dayFormat.format(new Date(t))
}

/** "18 Dec, 11:00" in Prague time; the input as given when it is not a date. */
export function formatPushTime(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : dateTimeFormat.format(new Date(t))
}

/** "11:00" in Prague time; the input as given when it is not a date. */
export function formatClock(iso: string): string {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : clockFormat.format(new Date(t))
}
