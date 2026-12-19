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
