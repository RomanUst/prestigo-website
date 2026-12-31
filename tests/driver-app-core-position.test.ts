import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { positionRequestSchema, type PositionRequest, type PositionResponse } from '@/shared/driver-api'
import {
  FIRST_FIX_LIMIT_MS,
  FRESH_FIX_CAP_MS,
  JITTER_MS,
  WAIT_RETRY_MS,
  createPositionEngine,
  sharesPosition,
  type Fix,
  type PhoneFault,
} from '@/apps/driver/src/core/position'
import type { ApiResult } from '@/apps/driver/src/core/result'

import { activeTrip } from './fixtures/driver-app/core'

const FIX: Fix = { lat: 50.1, lng: 14.4, accuracy: 12, ageMs: 0 }
const word = (status: string) => ({ kind: 'ok', data: { status } }) as const
const refused = (status: number, code: string) => ({ kind: 'refused', status, code, body: null }) as const
const LIMITED = { kind: 'busy', limited: true, retryAfterMs: null } as const
const OFFLINE = { kind: 'offline' } as const
const NEXT = 30_000 + JITTER_MS

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2027-01-10T08:00:00Z') }))
afterEach(() => void vi.useRealTimers())

const settle = () => vi.advanceTimersByTimeAsync(0)

function setup() {
  let fix: (fix: Fix) => void = () => undefined
  let fault: (fault: PhoneFault) => void = () => undefined
  const endWatch = vi.fn()
  const watch = vi.fn((onFix: typeof fix, onFault: typeof fault) => {
    fix = onFix
    fault = onFault
    return endWatch
  })
  const freshFix = vi.fn(async (): Promise<Fix | PhoneFault> => FIX)
  const send = vi.fn(async (_body: PositionRequest): Promise<ApiResult<PositionResponse>> => word('accepted'))
  const onEnd = vi.fn()
  const engine = createPositionEngine({ watch, freshFix, send, now: Date.now, random: () => 1, onEnd })
  return {
    engine, watch, endWatch, freshFix, send, onEnd,
    async fix(change: Partial<Fix> = {}) {
      fix({ ...FIX, ...change })
      await settle()
    },
    async fault(kind: PhoneFault) {
      fault(kind)
      await settle()
    },
    bodies: () => send.mock.calls.map(call => call[0]),
  }
}

describe('when the position may be shared', () => {
  it.each([
    ['assigned', false], ['en_route', true], ['on_location', true], ['on_board', false], ['completed', false],
  ])('%s: %s', (status, allowed) => {
    expect(sharesPosition(activeTrip({ status, positionSharing: true }))).toBe(allowed)
    expect(sharesPosition(activeTrip({ status, positionSharing: false }))).toBe(false)
  })
})

describe('sending', () => {
  it('does nothing before the screen is shown', async () => {
    const t = setup()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(t.watch).not.toHaveBeenCalled()
    expect(t.engine.get()).toBe('off')
  })

  it('sends the first fix at once and then in its own pace, as an age and never as a time', async () => {
    const t = setup()
    t.engine.setShown(true)
    expect(t.engine.get()).toBe('starting')
    await t.fix({ ageMs: 1_500.4 })
    expect(t.bodies()).toEqual([{ lat: 50.1, lng: 14.4, accuracy: 12, ageMs: 1_500 }])
    expect(t.engine.get()).toBe('sharing')
    await t.fix()
    await vi.advanceTimersByTimeAsync(NEXT - 1)
    expect(t.send).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(t.send).toHaveBeenCalledTimes(2)
    for (const body of t.bodies()) expect(positionRequestSchema.safeParse(body).success).toBe(true)
  })

  it('reads a fresh fix when the held one is older than 20 seconds', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fix()
    t.freshFix.mockResolvedValueOnce({ ...FIX, lat: 50.2 })
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.freshFix).toHaveBeenCalledTimes(1)
    expect(t.bodies()[1]).toMatchObject({ lat: 50.2, ageMs: 0 })
  })

  it('never sends a fix older than a minute, nor one that is not usable', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fix({ ageMs: 61_000 })
    await t.fix({ accuracy: null })
    await t.fix({ accuracy: 5_000 })
    await t.fix({ lat: 0 })
    expect(t.send).not.toHaveBeenCalled()
    await t.fix()
    t.freshFix.mockImplementation(() => new Promise(() => undefined))
    await vi.advanceTimersByTimeAsync(NEXT + FRESH_FIX_CAP_MS)
    expect(t.bodies()[1]).toMatchObject({ ageMs: 45_000 })
    await vi.advanceTimersByTimeAsync(NEXT + FRESH_FIX_CAP_MS)
    expect(t.bodies()[2]).toEqual({ state: 'unavailable' })
    expect(t.engine.get()).toBe('unavailable')
  })

  it('has one request on its way at a time', async () => {
    const t = setup()
    let finish = (_answer: ApiResult<PositionResponse>) => undefined as void
    t.send.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    t.engine.setShown(true)
    await t.fix()
    await t.fix()
    await vi.advanceTimersByTimeAsync(90_000)
    expect(t.send).toHaveBeenCalledTimes(1)
    finish(word('accepted'))
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.send).toHaveBeenCalledTimes(2)
  })
})

describe('answers', () => {
  it('wait: six short retries, then the normal pace', async () => {
    const t = setup()
    t.send.mockResolvedValue(word('wait'))
    t.engine.setShown(true)
    await t.fix()
    for (let retry = 1; retry <= 6; retry += 1) {
      expect(t.engine.get()).toBe('starting')
      await vi.advanceTimersByTimeAsync(WAIT_RETRY_MS)
    }
    expect(t.send).toHaveBeenCalledTimes(7)
    expect(t.engine.get()).toBe('waiting')
    await vi.advanceTimersByTimeAsync(WAIT_RETRY_MS)
    expect(t.send).toHaveBeenCalledTimes(7)
  })

  it('one wait after an accepted position changes nothing, the second does', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fix()
    t.send.mockResolvedValue(word('wait'))
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.engine.get()).toBe('sharing')
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.engine.get()).toBe('waiting')
  })

  it.each([
    ['closed', word('closed'), 'closed'],
    ['unavailable', word('unavailable'), 'unavailable'],
    ['taken away', refused(409, 'not_available'), 'gone'],
    ['signed out', refused(401, 'unauthorized'), null],
  ])('%s: stops for good', async (_name, answer, reason) => {
    const t = setup()
    t.send.mockResolvedValue(answer)
    t.engine.setShown(true)
    await t.fix()
    expect(t.engine.get()).toBe('off')
    expect(t.endWatch).toHaveBeenCalled()
    expect(t.onEnd.mock.calls).toEqual(reason === null ? [] : [[reason]])
    await t.fix()
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.send).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('no answer says offline at once and goes on', async () => {
    const t = setup()
    t.send.mockResolvedValueOnce(OFFLINE)
    t.engine.setShown(true)
    await t.fix()
    expect(t.engine.get()).toBe('offline')
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.engine.get()).toBe('sharing')
  })

  it('one refused send is passed over, two are not', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fix()
    t.send.mockResolvedValue(LIMITED)
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.engine.get()).toBe('sharing')
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.engine.get()).toBe('offline')
  })
})

describe('a phone without a position', () => {
  it('denied: told once, without a place', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fault('denied')
    await t.fault('denied')
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.bodies()).toEqual([{ state: 'denied' }])
    expect(t.engine.get()).toBe('denied')
  })

  it('a report the office did not take is told again', async () => {
    const t = setup()
    t.send.mockResolvedValueOnce(OFFLINE)
    t.engine.setShown(true)
    await t.fault('denied')
    await vi.advanceTimersByTimeAsync(NEXT)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.bodies()).toEqual([{ state: 'denied' }, { state: 'denied' }])
  })

  it('two faults in a row, or a minute without a usable fix: unavailable', async () => {
    const faults = setup()
    faults.engine.setShown(true)
    await faults.fault('failed')
    expect(faults.engine.get()).toBe('starting')
    await faults.fault('failed')
    expect(faults.engine.get()).toBe('unavailable')

    const silent = setup()
    silent.engine.setShown(true)
    await vi.advanceTimersByTimeAsync(FIRST_FIX_LIMIT_MS)
    expect(silent.engine.get()).toBe('unavailable')
    expect(silent.bodies()).toEqual([{ state: 'unavailable' }])
  })

  it('the first fix after that goes at once', async () => {
    const t = setup()
    t.engine.setShown(true)
    await vi.advanceTimersByTimeAsync(FIRST_FIX_LIMIT_MS)
    await t.fix()
    expect(t.bodies()[1]).toMatchObject({ lat: 50.1 })
    expect(t.engine.get()).toBe('sharing')
  })

  it('back from the settings with Location allowed', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fault('denied')
    t.engine.setShown(false)
    t.engine.setShown(true)
    expect(t.watch).toHaveBeenCalledTimes(2)
    await t.fix()
    expect(t.engine.get()).toBe('sharing')
  })
})

describe('only while the trip screen is shown', () => {
  it('hidden: no watch, no request, no timer; paused on the return', async () => {
    const t = setup()
    t.engine.setShown(true)
    await t.fix()
    t.engine.setShown(false)
    expect(t.endWatch).toHaveBeenCalledTimes(1)
    await t.fix()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(t.send).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    t.engine.setShown(true)
    expect(t.engine.get()).toBe('paused')
    await t.fix()
    expect(t.engine.get()).toBe('sharing')
    expect(t.send).toHaveBeenCalledTimes(2)
  })

  it('hidden and shown again while a request is on its way: goes on by itself', async () => {
    const t = setup()
    let finish = (_answer: ApiResult<PositionResponse>) => undefined as void
    t.send.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    t.engine.setShown(true)
    await t.fix()
    t.engine.setShown(false)
    t.engine.setShown(true)
    finish(word('accepted'))
    await vi.advanceTimersByTimeAsync(NEXT)
    expect(t.send.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it('hidden while a request is on its way: nothing more after its answer', async () => {
    const t = setup()
    let finish = (_answer: ApiResult<PositionResponse>) => undefined as void
    t.send.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    t.engine.setShown(true)
    await t.fix()
    t.engine.setShown(false)
    finish(word('wait'))
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.send).toHaveBeenCalledTimes(1)
  })

  it('nothing is sent after the stop, whatever still comes', async () => {
    const t = setup()
    let give = (_fix: Fix) => undefined as void
    t.engine.setShown(true)
    await t.fix()
    t.freshFix.mockReturnValueOnce(new Promise(resolve => (give = resolve)))
    await vi.advanceTimersByTimeAsync(NEXT)
    t.engine.stop()
    give(FIX)
    await t.fix()
    await t.fault('denied')
    t.engine.setShown(false)
    t.engine.setShown(true)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(t.send).toHaveBeenCalledTimes(1)
    expect(t.engine.get()).toBe('off')
    expect(vi.getTimerCount()).toBe(0)
  })
})
