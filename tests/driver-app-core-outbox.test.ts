/** Phase 105 plan 03 (APP-05, D-02, D-13): a tap is neither lost nor made twice. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createOutbox, type Tap } from '@/apps/driver/src/core/outbox'
import type { ApiResult } from '@/apps/driver/src/core/result'
import { tripActionSchema, type ActionResponse, type TripAction } from '@/shared/driver-api'
import { OTHER_RIDE_ID, RIDE_ID, fakeStore, type FakeStore } from './fixtures/driver-app/core'

const START = Date.parse('2027-01-10T09:00:00Z')
const DRIVER = 'driver@example.com'
const OK: ApiResult<ActionResponse> = { kind: 'ok', data: { ok: true } }
const OFFLINE: ApiResult<ActionResponse> = { kind: 'offline' }
const refusal = (code: string, status = 409): ApiResult<ActionResponse> => ({ kind: 'refused', status, code, body: { error: code } })
const step = (name: 'en_route' | 'on_site' | 'on_board'): Tap => ({ type: 'step', step: name })
const mark = (event: 'arrive' | 'leave'): Tap => ({ type: 'stop_mark', stop: 1, event })

let ids = 0
function setup(store: FakeStore = fakeStore()) {
  const send = vi.fn<(id: string, action: TripAction) => Promise<ApiResult<ActionResponse>>>(async () => OK)
  const onTaken = vi.fn()
  const onRefused = vi.fn()
  const box = createOutbox({
    store, send, onTaken, onRefused, now: () => Date.now(),
    newId: () => `00000000-0000-4000-8000-${String(++ids).padStart(12, '0')}`,
  })
  return { box, store, send, onTaken, onRefused }
}
const settle = () => vi.advanceTimersByTimeAsync(0)
const sent = (send: ReturnType<typeof setup>['send']) => send.mock.calls.map(([, action]) => action)

beforeEach(() => void vi.useFakeTimers({ now: START }))
afterEach(() => void vi.useRealTimers())

describe('sending', () => {
  it('writes before it sends, then hands the answer on and leaves nothing', async () => {
    const { box, store, send, onTaken } = setup()
    await box.start(DRIVER)
    send.mockImplementation(async (_id, action) => {
      expect(store.data.get('queue')).toContain(action.actionId)
      expect(tripActionSchema.safeParse(action).success).toBe(true)
      return OK
    })
    await box.add(RIDE_ID, step('en_route'))
    await settle()
    expect(send).toHaveBeenCalledOnce()
    expect(onTaken).toHaveBeenCalledWith(expect.objectContaining({ assignmentId: RIDE_ID }), { ok: true })
    expect(box.get()).toEqual({ entries: [], notices: [], unsafe: false })
    expect(store.data.size).toBe(0)
  })

  it('sends although the phone could not keep it, and says so', async () => {
    const { box, store, send } = setup()
    await box.start(DRIVER)
    store.broken = true
    send.mockResolvedValue(OFFLINE)
    await box.add(RIDE_ID, step('en_route'))
    await settle()
    expect(send).toHaveBeenCalledOnce()
    expect(box.get().unsafe).toBe(true)
  })

  it('tries again after 2, 5, 15, 30 and 30 seconds with the same id and a growing age', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValue(OFFLINE)
    await box.add(RIDE_ID, step('en_route'))
    for (const seconds of [2, 5, 15, 30, 30]) {
      const before = send.mock.calls.length
      await vi.advanceTimersByTimeAsync(seconds * 1000 - 1)
      expect(send).toHaveBeenCalledTimes(before)
      await vi.advanceTimersByTimeAsync(1)
      expect(send).toHaveBeenCalledTimes(before + 1)
    }
    expect(new Set(sent(send).map(action => action.actionId)).size).toBe(1)
    expect(sent(send).map(action => action.tapAgeMs)).toEqual([0, 2000, 7000, 22_000, 52_000, 82_000])
  })

  it('waits as long as the server asks, also when the driver taps "Try again"', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValueOnce({ kind: 'busy', limited: true, retryAfterMs: 20_000 })
    await box.add(RIDE_ID, step('en_route'))
    await vi.advanceTimersByTimeAsync(10_000)
    box.retry()
    await vi.advanceTimersByTimeAsync(9_999)
    expect(send).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('"Try again" sends at once, and once', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValueOnce(OFFLINE).mockImplementation(() => new Promise(() => undefined))
    await box.add(RIDE_ID, step('en_route'))
    await settle()
    box.retry()
    box.retry()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('the age is never negative when the clock was set back', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValueOnce(OFFLINE)
    await box.add(RIDE_ID, step('en_route'))
    await settle()
    vi.setSystemTime(START - 3_600_000)
    box.retry()
    await settle()
    expect(sent(send)[1].tapAgeMs).toBe(0)
  })
})

describe('order', () => {
  it('one trip in the order of the taps, another trip does not wait', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockImplementation(async id => (id === RIDE_ID ? OFFLINE : OK))
    await box.add(RIDE_ID, step('en_route'))
    await box.add(RIDE_ID, step('on_site'))
    await box.add(OTHER_RIDE_ID, step('en_route'))
    await settle()
    expect(send.mock.calls.map(([id]) => id)).toEqual([RIDE_ID, OTHER_RIDE_ID])
    send.mockResolvedValue(OK)
    await vi.advanceTimersByTimeAsync(2000)
    expect(sent(send).slice(2)).toMatchObject([{ step: 'en_route' }, { step: 'on_site' }])
  })

  it('the same tap twice is one entry; two notes are two', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValue(OFFLINE)
    const [a, b] = await Promise.all([box.add(RIDE_ID, step('en_route')), box.add(RIDE_ID, step('en_route'))])
    expect(a).toBe(b)
    await box.add(RIDE_ID, { type: 'note', note: 'x' })
    await box.add(RIDE_ID, { type: 'note', note: 'x' })
    expect(box.get().entries).toHaveLength(3)
  })
})

describe('refusals', () => {
  it('leaves a notice that survives a restart until it is seen', async () => {
    const first = setup()
    await first.box.start(DRIVER)
    first.send.mockResolvedValue(refusal('step_conflict'))
    await first.box.add(RIDE_ID, step('en_route'))
    await settle()
    expect(first.onRefused).toHaveBeenCalledOnce()
    expect(first.box.get()).toMatchObject({ entries: [], notices: [{ kind: 'refused', code: 'step_conflict' }] })

    const second = setup(first.store)
    await second.box.start(DRIVER)
    expect(second.box.get().notices).toHaveLength(1)
    await second.box.dismiss(second.box.get().notices[0].id)
    expect(first.store.data.size).toBe(0)
    expect(second.send).not.toHaveBeenCalled()
  })

  it('goes on with the next action of the trip', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValueOnce(refusal('step_conflict'))
    await box.add(RIDE_ID, step('en_route'))
    await box.add(RIDE_ID, { type: 'note', note: 'x' })
    await settle()
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('restart', () => {
  it.each<[string, ApiResult<ActionResponse> | 'no answer yet']>([
    ['while it is being sent', 'no answer yet'],
    ['while it waits for the next attempt', OFFLINE],
  ])('%s: sent again with its old id', async (_name, answer) => {
    const first = setup()
    await first.box.start(DRIVER)
    if (answer === 'no answer yet') first.send.mockImplementation(() => new Promise(() => undefined))
    else first.send.mockResolvedValue(answer)
    const id = await first.box.add(RIDE_ID, step('en_route'))
    await settle()
    first.box.pause()
    await vi.advanceTimersByTimeAsync(60_000)
    const second = setup(first.store)
    await second.box.start(DRIVER)
    await settle()
    expect(sent(second.send)).toEqual([{ type: 'step', step: 'en_route', actionId: id, tapAgeMs: 60_000 }])
  })

  it('a stop mark that waited for its position goes out without it', async () => {
    const first = setup()
    await first.box.start(DRIVER)
    await first.box.add(RIDE_ID, mark('arrive'), { waitForPosition: true })
    first.box.pause()
    vi.setSystemTime(START + 20_000)
    const second = setup(first.store)
    await second.box.start(DRIVER)
    await settle()
    expect(sent(second.send)).toMatchObject([{ type: 'stop_mark', event: 'arrive' }])
  })

  it('drops what cannot be read and what is older than 30 days', async () => {
    const good = { id: '00000000-0000-4000-8000-0000000000aa', assignmentId: RIDE_ID, tap: step('en_route'), tappedAt: START, attempts: 3, holdUntil: null }
    const entries = [{ ...good, tappedAt: START - 31 * 86_400_000 }, { id: 'x' }, null, { ...good, tap: { type: 'step', step: 'fly' } }, good]
    const { box, send } = setup(fakeStore({ queue: JSON.stringify({ owner: DRIVER, entries, notices: 'none' }) }))
    await box.start(DRIVER)
    await settle()
    expect(send).toHaveBeenCalledOnce()
  })

  it('a queue that cannot be read is reported', async () => {
    const { box } = setup(fakeStore({ queue: '{' }))
    await box.start(DRIVER)
    expect(box.get().unsafe).toBe(true)
  })

  it('a tap made while the kept actions are read is not lost', async () => {
    const first = setup()
    await first.box.start(DRIVER)
    first.send.mockResolvedValue(OFFLINE)
    await first.box.add(RIDE_ID, step('en_route'))
    first.box.pause()
    const second = setup(first.store)
    const starting = second.box.start(DRIVER)
    await Promise.all([starting, second.box.add(RIDE_ID, step('on_site'))])
    await settle()
    expect(sent(second.send)).toMatchObject([{ step: 'en_route' }, { step: 'on_site' }])
  })
})

describe('position of a stop mark', () => {
  const geo = { lat: 50.1, lng: 14.4, accuracy: 10 }

  it('is kept at the tap and sent when the position is there', async () => {
    const { box, store, send } = setup()
    await box.start(DRIVER)
    const id = await box.add(RIDE_ID, mark('arrive'), { waitForPosition: true })
    expect(store.data.get('queue')).toContain(id)
    await vi.advanceTimersByTimeAsync(3000)
    expect(send).not.toHaveBeenCalled()
    await box.givePosition(id, geo)
    await settle()
    expect(sent(send)).toEqual([{ type: 'stop_mark', stop: 1, event: 'arrive', geo, actionId: id, tapAgeMs: 3000 }])
  })

  it('goes without one after 12 seconds; a later position changes nothing', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    const id = await box.add(RIDE_ID, mark('arrive'), { waitForPosition: true })
    await vi.advanceTimersByTimeAsync(12_000)
    expect(sent(send)[0]).not.toHaveProperty('geo')
    await box.givePosition(id, geo)
    await settle()
    expect(send).toHaveBeenCalledOnce()
  })

  it('arrival and leaving sent together after a long time: in order, and the driver is told', async () => {
    const { box, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValue(OFFLINE)
    await box.add(RIDE_ID, mark('arrive'))
    await vi.advanceTimersByTimeAsync(40 * 60_000)
    await box.add(RIDE_ID, mark('leave'))
    send.mockClear()
    send.mockResolvedValue(OK)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(sent(send)).toMatchObject([{ event: 'arrive' }, { event: 'leave' }])
    expect(box.get().notices).toMatchObject([{ kind: 'late', tap: { event: 'arrive' }, tappedAt: START }])
  })
})

describe('whose actions', () => {
  it('401 stops the queue and keeps it for the same driver', async () => {
    const { box, store, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValue(refusal('unauthorized', 401))
    const id = await box.add(RIDE_ID, step('en_route'))
    await vi.advanceTimersByTimeAsync(120_000)
    expect(send).toHaveBeenCalledOnce()
    expect(box.get()).toMatchObject({ entries: [{ id }], notices: [] })
    expect(store.data.get('queue')).toContain(id)
    send.mockResolvedValue(OK)
    await box.start(DRIVER)
    await settle()
    expect(sent(send)[1].actionId).toBe(id)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('another driver on this phone deletes them, in the memory and in the store', async () => {
    const { box, store, send } = setup()
    await box.start(DRIVER)
    send.mockResolvedValue(refusal('unauthorized', 401))
    await box.add(RIDE_ID, { type: 'note', note: 'private words' })
    await settle()
    send.mockClear()
    await box.start('other@example.com')
    await settle()
    expect(send).not.toHaveBeenCalled()
    expect(box.get().entries).toEqual([])
    expect(store.data.size).toBe(0)
  })

  it('signing out deletes everything, and a late answer changes nothing', async () => {
    const { box, store, send, onTaken } = setup()
    await box.start(DRIVER)
    let answer: (value: ApiResult<ActionResponse>) => void = () => undefined
    send.mockImplementation(() => new Promise(resolve => (answer = resolve)))
    await box.add(RIDE_ID, step('en_route'))
    await box.clear()
    answer(OK)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(onTaken).not.toHaveBeenCalled()
    expect(store.data.size).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
