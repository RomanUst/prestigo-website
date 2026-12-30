/** Phase 105 plan 03 (APP-04, D-03, D-11): the rides kept on the phone, and the clock of Prague. */
import { describe, expect, it } from 'vitest'
import { pragueDate, pragueDay, pragueInstant, pragueTime } from '@/apps/driver/src/core/prague'
import { createRidesStore } from '@/apps/driver/src/core/rides-store'
import { OTHER_RIDE_ID, RIDE_ID, fakeStore, row, tripAnswer } from './fixtures/driver-app/core'

const PICKUP = Date.parse('2027-01-10T09:00:00Z')
const HOUR = 3_600_000

function setup(start = PICKUP - HOUR) {
  const clock = { now: start }
  const store = fakeStore()
  return { clock, store, rides: createRidesStore({ store, now: () => clock.now }) }
}
const list = (...rows: ReturnType<typeof row>[]) => ({ groups: [{ dateIso: '2027-01-10', label: 'Today', rows }] })

describe('Prague', () => {
  it.each([
    ['2027-01-10', '10:00', '2027-01-10T09:00:00.000Z'],
    ['2027-07-10', '10:00', '2027-07-10T08:00:00.000Z'],
    // 28 March 2027: 02:00 becomes 03:00
    ['2027-03-28', '01:59', '2027-03-28T00:59:00.000Z'],
    ['2027-03-28', '02:30', '2027-03-28T01:30:00.000Z'],
    ['2027-03-28', '03:00', '2027-03-28T01:00:00.000Z'],
    // 31 October 2027: 03:00 becomes 02:00
    ['2027-10-31', '01:59', '2027-10-30T23:59:00.000Z'],
    ['2027-10-31', '02:30', '2027-10-31T00:30:00.000Z'],
    ['2027-10-31', '03:00', '2027-10-31T02:00:00.000Z'],
  ])('%s %s', (date, time, instant) => {
    expect(new Date(pragueInstant(date, time)!).toISOString()).toBe(instant)
  })

  it('agrees with the calendar of the system over two years, in every hour near a change', () => {
    const format = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    const changes = ['2027-03-28', '2027-10-31', '2028-03-26', '2028-10-29'].map(day => Date.parse(`${day}T01:00:00Z`))
    const near = changes.flatMap(change => Array.from({ length: 48 }, (_, index) => change + (index - 24) * HOUR))
    // 25 hours: every hour of the day comes by.
    const wide = Array.from({ length: 700 }, (_, index) => Date.UTC(2027, 0, 1) + index * 25 * HOUR)
    for (const ms of [...near, ...wide]) {
      const part = Object.fromEntries(format.formatToParts(ms).map(item => [item.type, item.value]))
      expect(`${pragueDate(ms)} ${pragueTime(ms)}`).toBe(`${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`)
    }
  })

  it('names the day and refuses what is not a time', () => {
    expect(pragueDay('2027-11-02T23:30:00Z')).toBe('Wed 3 Nov')
    expect(pragueTime('soon')).toBeNull()
    expect(pragueInstant('10.1.2027', '10:00')).toBeNull()
  })
})

describe('keeping', () => {
  it('gives back the list and a trip with the time of saving', async () => {
    const { rides, clock } = setup()
    await rides.saveUpcoming(rides.mark(), list(row()))
    await rides.takeTripAnswer(rides.mark(), RIDE_ID, { kind: 'ok', data: tripAnswer() })
    clock.now += 60_000
    expect(await rides.readUpcoming()).toEqual({ savedAt: PICKUP - HOUR, data: list(row()) })
    expect((await rides.readTrip(RIDE_ID))?.data).toEqual(tripAnswer().trip)
  })

  it('a record of another form counts as absent', async () => {
    const { rides, store } = setup()
    store.data.set('upcoming', '{"savedAt":1,"data":{"groups":[{}]}}')
    store.data.set(`trip:${RIDE_ID}`, 'broken')
    expect(await rides.readUpcoming()).toBeNull()
    expect(await rides.readTrip(RIDE_ID)).toBeNull()
  })

  it('a store that fails reads as empty', async () => {
    const { rides, store } = setup()
    store.broken = true
    expect(await rides.readUpcoming()).toBeNull()
  })
})

describe('deleting', () => {
  it.each([
    ['one minute before 24 hours', 24 * HOUR - 60_000, true],
    ['at 24 hours', 24 * HOUR, false],
  ])('%s after pickup', async (_name, after, kept) => {
    const { rides, clock, store } = setup()
    await rides.saveUpcoming(rides.mark(), list(row()))
    await rides.takeTripAnswer(rides.mark(), RIDE_ID, { kind: 'ok', data: tripAnswer() })
    clock.now = PICKUP + after
    // Before the purge has run the answer is the same.
    expect((await rides.readTrip(RIDE_ID)) !== null).toBe(kept)
    expect((await rides.readUpcoming())!.data.groups.length > 0).toBe(kept)
    await rides.purge()
    expect(store.data.size).toBe(kept ? 2 : 0)
  })

  it('removes only the old rows of a list', async () => {
    const { rides, clock, store } = setup()
    const later = row({ assignmentId: OTHER_RIDE_ID, pickupDate: '2027-01-12', firstName: 'Later' })
    await rides.saveUpcoming(rides.mark(), list(row({ firstName: 'Early' }), later))
    clock.now = PICKUP + 25 * HOUR
    await rides.purge()
    expect(store.data.get('upcoming')).toContain('Later')
    expect(store.data.get('upcoming')).not.toContain('Early')
  })

  it.each([
    ['a closed ride', { kind: 'ok' as const, data: { kind: 'closed' } }, false],
    ['an offer', { kind: 'ok' as const, data: { kind: 'offer' } }, false],
    ['404 not_available', { kind: 'refused' as const, status: 404, code: 'not_available', body: {} }, false],
    ['503', { kind: 'busy' as const, limited: false, retryAfterMs: null }, true],
    ['no answer', { kind: 'offline' as const }, true],
    ['another refusal', { kind: 'refused' as const, status: 400, code: 'x', body: {} }, true],
  ])('%s', async (_name, answer, kept) => {
    const { rides } = setup()
    await rides.takeTripAnswer(rides.mark(), RIDE_ID, { kind: 'ok', data: tripAnswer() })
    await rides.takeTripAnswer(rides.mark(), RIDE_ID, answer)
    expect((await rides.readTrip(RIDE_ID)) !== null).toBe(kept)
  })

  it('sign-out leaves no key, and a late answer brings nothing back', async () => {
    const { rides, store } = setup()
    const mark = rides.mark()
    await rides.saveUpcoming(mark, list(row()))
    store.data.set('something old', 'x')
    const clearing = rides.clear()
    await Promise.all([clearing, rides.takeTripAnswer(mark, RIDE_ID, { kind: 'ok', data: tripAnswer() }), rides.saveUpcoming(mark, list(row()))])
    expect(store.data.size).toBe(0)
  })
})

describe('loading ahead', () => {
  it('takes the next rides, soonest first, at most six, and no fresh copy', async () => {
    const { rides, clock } = setup(Date.parse('2027-01-10T09:00:00Z'))
    const at = (id: string, pickupDate: string, time: string) => row({ assignmentId: id, pickupDate, time })
    const rows = [
      at('too-old', '2027-01-09', '21:00'),
      at('running', '2027-01-10', '08:00'),
      at('too-far', '2027-01-11', '22:01'),
      at('last', '2027-01-11', '22:00'),
      ...['a', 'b', 'c', 'd', 'e'].map((id, index) => at(id, '2027-01-10', `1${index}:30`)),
    ]
    expect(await rides.tripsToLoad(list(...rows))).toEqual(['running', 'a', 'b', 'c', 'd', 'e'])
    await rides.takeTripAnswer(rides.mark(), 'a', { kind: 'ok', data: tripAnswer({ assignmentId: 'a' }) })
    expect(await rides.tripsToLoad(list(...rows))).toEqual(['running', 'b', 'c', 'd', 'e', 'last'])
    clock.now += 5 * 60_000
    expect(await rides.tripsToLoad(list(...rows))).toContain('a')
  })
})
