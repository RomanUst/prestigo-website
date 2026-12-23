import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { StrictMode } from 'react'
import { renderHook, act, cleanup } from '@testing-library/react'
import { useDriverPosition } from '@/app/(internal)/driver/trip/[token]/useDriverPosition'
import { positionBodySchema } from '@/lib/gnet-position-rules'

// The phone side of the position feed (Phase 101): the hook against a mocked geolocation, wake lock, visibility,
// fetch and fake timers. What only a real phone shows (the prompt, a locked screen, the battery) is not tested here.

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

const TOKEN = 'a0000006-0000-4000-8000-000000000006'
const URL = `/api/driver/trip/${TOKEN}/position`
const TOKEN2 = 'a0000009-0000-4000-8000-000000000009'
const URL2 = `/api/driver/trip/${TOKEN2}/position`
const LAT = 50.1008
const LNG = 14.2632
const LAT2 = 50.2301
const LNG2 = 12.8712
const COORDINATES = [LAT, LNG, LAT2, LNG2].map(String)

type Props = { token: string; enabled: boolean; status: string | null }
type Watcher = { id: number; success: PositionCallback; error: PositionErrorCallback; options?: PositionOptions }
type Sentinel = { release: ReturnType<typeof vi.fn> }

let watchers: Watcher[]
let watchPosition: ReturnType<typeof vi.fn>
let clearWatch: ReturnType<typeof vi.fn>
let getCurrentPosition: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>
let consoleSpies: ReturnType<typeof vi.spyOn>[]
let expectedRefreshes: number
/** The addresses a case may request: its own token's position path, unless it names a second one. */
let allowedUrls: string[]
let visibility: DocumentVisibilityState
let random: ReturnType<typeof vi.spyOn>

function json(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)
}
const word = (status: string) => () => json(200, { status })

const coords = (latitude = LAT, longitude = LNG, accuracy = 12) =>
  ({ coords: { latitude, longitude, accuracy }, timestamp: 0 }) as GeolocationPosition

function stubGeolocation() {
  watchers = []
  watchPosition = vi.fn((success: PositionCallback, error: PositionErrorCallback, options?: PositionOptions) => {
    const id = 41 + watchers.length
    watchers.push({ id, success, error, options })
    return id
  })
  clearWatch = vi.fn()
  getCurrentPosition = vi.fn((success: PositionCallback) => success(coords()))
  Object.defineProperty(navigator, 'geolocation', {
    value: { watchPosition, clearWatch, getCurrentPosition },
    configurable: true,
  })
}

const flush = () => advance(0)
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

/** One fix from the newest watch, and the requests it causes. */
async function fix(latitude = LAT, longitude = LNG, accuracy = 12) {
  await act(async () => {
    watchers.at(-1)!.success(coords(latitude, longitude, accuracy))
    await vi.advanceTimersByTimeAsync(0)
  })
}

function mount(props: Partial<Props> = {}) {
  return renderHook((p: Props) => useDriverPosition(p), {
    initialProps: { token: TOKEN, enabled: true, status: 'en_route', ...props },
  })
}
const props = (status: string | null, enabled = true): Props => ({ token: TOKEN, enabled, status })

const hide = () => {
  visibility = 'hidden'
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
}
async function show() {
  visibility = 'visible'
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
  })
}
async function backOnline() {
  await act(async () => {
    window.dispatchEvent(new Event('online'))
    await vi.advanceTimersByTimeAsync(0)
  })
}

/** A request that stays open until the test answers it; an abort rejects it, as the browser does. */
function openRequest() {
  let answer!: (status: number, body: unknown) => Promise<void>
  fetchMock.mockImplementationOnce(
    (_url: string, init: RequestInit) =>
      new Promise((resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
        answer = async (status, body) => {
          resolve(await json(status, body))
          await flush()
        }
      }),
  )
  return (status = 200, body: unknown = { status: 'accepted' }) => answer(status, body)
}

function stubWakeLock(mode: 'ok' | 'rejects' = 'ok') {
  const sentinels: Sentinel[] = []
  const request = vi.fn(() => {
    if (mode === 'rejects') return Promise.reject(new DOMException('low battery', 'NotAllowedError'))
    const sentinel: Sentinel = { release: vi.fn(() => Promise.resolve()) }
    sentinels.push(sentinel)
    return Promise.resolve(sentinel)
  })
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
  return { request, sentinels }
}

async function watchError(code: number) {
  await act(async () => {
    watchers.at(-1)!.error({ code, message: 'x' } as GeolocationPositionError)
    await vi.advanceTimersByTimeAsync(0)
  })
}
const failingFreshFix = (code: number) =>
  getCurrentPosition.mockImplementation((_success: PositionCallback, failure: PositionErrorCallback) =>
    failure({ code, message: 'x' } as GeolocationPositionError),
  )

const bodies = () => fetchMock.mock.calls.map((call) => JSON.parse((call[1] as RequestInit).body as string))

beforeEach(() => {
  vi.useFakeTimers()
  expectedRefreshes = 0
  allowedUrls = [URL]
  visibility = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility })
  random = vi.spyOn(Math, 'random').mockReturnValue(0)
  router.refresh.mockClear()
  router.push.mockClear()
  router.replace.mockClear()
  fetchMock = vi.fn(word('accepted'))
  vi.stubGlobal('fetch', fetchMock)
  stubGeolocation()
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  )
})

afterEach(() => {
  // Unmount first, while the stubs are still there.
  cleanup()
  // Over every case: own requests only, to the position path, with a body the route takes.
  for (const [url] of fetchMock.mock.calls) expect(allowedUrls).toContain(url)
  for (const body of bodies()) expect(positionBodySchema.safeParse(body).success).toBe(true)
  expect(router.refresh).toHaveBeenCalledTimes(expectedRefreshes)
  expect(router.push).not.toHaveBeenCalled()
  expect(router.replace).not.toHaveBeenCalled()
  // No coordinate in any console line.
  const lines = consoleSpies
    .flatMap((spy) => spy.mock.calls as unknown[][])
    .map((args) => args.map((arg) => String(JSON.stringify(arg) ?? arg)).join(' '))
  for (const line of lines) for (const value of COORDINATES) expect(line).not.toContain(value)

  consoleSpies.forEach((spy) => spy.mockRestore())
  random.mockRestore()
  delete (document as unknown as Record<string, unknown>).visibilityState
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (navigator as unknown as Record<string, unknown>).geolocation
  delete (navigator as unknown as Record<string, unknown>).wakeLock
})

describe('useDriverPosition: outside the window', () => {
  it.each<[string, Partial<Props>]>([
    ['the feature is off', { enabled: false }],
    ['the trip is assigned', { status: 'assigned' }],
    ['the passenger is on board', { status: 'on_board' }],
    ['the trip is completed', { status: 'completed' }],
    ['there is no status', { status: null }],
  ])('reads nothing and does nothing when %s', async (_name, over) => {
    const reads: string[] = []
    for (const key of ['geolocation', 'wakeLock']) {
      Object.defineProperty(navigator, key, {
        configurable: true,
        get: () => {
          reads.push(key)
          return undefined
        },
      })
    }
    const onDocument = vi.spyOn(document, 'addEventListener')
    const onWindow = vi.spyOn(window, 'addEventListener')

    const hook = mount(over)
    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'off' })
    expect(reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
    const types = [...onDocument.mock.calls, ...onWindow.mock.calls].map((call) => call[0])
    expect(types).not.toContain('visibilitychange')
    expect(types).not.toContain('online')
    expect(vi.getTimerCount()).toBe(0)
    onDocument.mockRestore()
    onWindow.mockRestore()
  })
})

describe('useDriverPosition: from the first fix to sharing and to a clean stop', () => {
  it.each(['en_route', 'on_location'])('registers one watch while the trip is %s and sends nothing yet', async (status) => {
    const hook = mount({ status })
    await flush()

    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(watchers[0].options).toEqual({ enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 })
    expect(hook.result.current).toEqual({ state: 'starting' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends the first fix at once: the age and three numbers, nothing else', async () => {
    mount()
    await fix()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(URL)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(bodies()[0]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 })
  })

  it('says sharing once the position is accepted', async () => {
    const hook = mount()
    await fix()

    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('stops on closed, stays stopped inside the window and starts again only after it was left', async () => {
    fetchMock.mockImplementation(word('closed'))
    const hook = mount()
    await fix()

    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    expect(hook.result.current).toEqual({ state: 'off' })
    await fix(LAT2, LNG2)
    hook.rerender(props('on_location'))
    await advance(120_000)
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)

    hook.rerender(props('on_board'))
    fetchMock.mockImplementation(word('accepted'))
    hook.rerender(props('en_route'))
    await flush()
    expect(watchPosition).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await fix(LAT2, LNG2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('stops the same way when the status leaves the window', async () => {
    const hook = mount()
    await fix()

    hook.rerender(props('on_board'))
    await advance(120_000)

    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    expect(hook.result.current).toEqual({ state: 'off' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('on unmount clears the watch and every timer and aborts the request in flight', async () => {
    fetchMock.mockImplementation(() => new Promise(() => {}))
    const hook = mount()
    await fix()
    const signal = (fetchMock.mock.calls[0][1] as RequestInit).signal as AbortSignal
    expect(signal.aborted).toBe(false)

    hook.unmount()

    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    expect(signal.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps nothing over a stop: the next activation waits for a new fix', async () => {
    const hook = mount()
    await fix()

    hook.rerender(props('on_board'))
    hook.rerender(props('en_route'))
    await advance(120_000)

    expect(watchPosition).toHaveBeenCalledTimes(2)
    // No position of the old activation; the new one, a minute without a fix, only says so.
    expect(bodies()).toEqual([{ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 }, { state: 'unavailable' }])
  })
})

describe('useDriverPosition: the pace and the fresh fix', () => {
  it.each([
    [0, 30_000],
    [0.5, 31_500],
  ])('sends again after 30 seconds plus Math.random() %s of 3 seconds', async (value, interval) => {
    random.mockReturnValue(value)
    mount()
    await fix()

    await advance(interval - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(interval)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sends nothing for a fix in between and then the newest one', async () => {
    mount()
    await fix()

    await advance(20_000)
    await fix(LAT2, LNG2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(10_000)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodies()[1]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 10_000 })
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('keeps one request at a time and gives it up after 10 seconds', async () => {
    openRequest()
    mount()
    await fix()
    const signal = (fetchMock.mock.calls[0][1] as RequestInit).signal as AbortSignal

    await advance(9_999)
    await fix(LAT2, LNG2)
    await backOnline()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(signal.aborted).toBe(false)

    await advance(1)
    expect(signal.aborted).toBe(true)
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('takes one fresh fix when the newest one is older than 20 seconds and sends that', async () => {
    getCurrentPosition.mockImplementation((success: PositionCallback) => success(coords(LAT2, LNG2, 8)))
    mount()
    await fix()

    await advance(30_000)

    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    expect(getCurrentPosition.mock.calls[0][2]).toEqual({ enableHighAccuracy: true, timeout: 8000, maximumAge: 0 })
    expect(bodies()[1]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 8, ageMs: 0 })
  })

  it('takes no fresh fix when the newest one is 20 seconds old', async () => {
    mount()
    await fix()

    await advance(10_000)
    await fix(LAT2, LNG2)
    await advance(20_000)

    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(bodies()[1].ageMs).toBe(20_000)
  })

  it('gives a silent fresh fix 12 seconds and never sends a fix older than 60 seconds', async () => {
    getCurrentPosition.mockImplementation(() => {})
    mount()
    await fix()

    await advance(41_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 42_000 })

    await advance(120_000)
    expect(bodies().filter((body) => 'lat' in body)).toHaveLength(2)
    expect(getCurrentPosition.mock.calls.length).toBeGreaterThan(1)
    // Two silent fresh fixes in a row are reported like two timeouts.
    expect(bodies().slice(2)).toEqual([{ state: 'unavailable' }])
  })

  it.each([
    ['a fix coarser than 1000 m', LAT, LNG, 1001],
    ['a zero latitude', 0, LNG, 12],
    ['a zero longitude', LAT, 0, 12],
    ['a latitude that is not a number', Number.NaN, LNG, 12],
    ['an accuracy without end', LAT, LNG, Number.POSITIVE_INFINITY],
  ])('never sends %s', async (_name, latitude, longitude, accuracy) => {
    const hook = mount()
    await fix(latitude, longitude, accuracy)
    await advance(59_999)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(hook.result.current).toEqual({ state: 'starting' })

    // No position body, only the report that the phone has no position it could send.
    await advance(1)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })
})

describe('useDriverPosition: a phone that gives no fix the route would take', () => {
  /** An approximate position: iOS with Precise Location off, or a network-only location mode. */
  const coarse = () => fix(LAT, LNG, 1500)
  const coarseFreshFix = () =>
    getCurrentPosition.mockImplementation((success: PositionCallback) => success(coords(LAT, LNG, 1500)))
  const coarseFor = async (minutes: number) => {
    for (let half = 0; half < minutes * 2; half += 1) {
      await advance(30_000)
      await coarse()
    }
  }
  const reports = () => bodies().filter((body) => 'state' in body)

  it('gives up after 60 seconds of coarse fixes from the start and reports it once', async () => {
    const hook = mount()
    await coarse()
    await advance(30_000)
    await coarse()
    await advance(29_999)
    expect(hook.result.current).toEqual({ state: 'starting' })
    expect(fetchMock).not.toHaveBeenCalled()

    await advance(1)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])

    await coarseFor(10)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })

  it('sends the first usable fix at once after it gave up', async () => {
    const hook = mount()
    await coarse()
    await advance(60_000)

    await fix()

    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('gives up when only coarse fixes follow a good one and the held fix has grown too old', async () => {
    const hook = mount()
    await fix()
    expect(hook.result.current).toEqual({ state: 'sharing' })
    coarseFreshFix()

    await advance(30_000)
    expect(bodies()[1].ageMs).toBe(30_000)
    await coarse()
    await advance(30_000)
    expect(bodies()[2].ageMs).toBe(60_000)
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(hook.result.current).toEqual({ state: 'sharing' })

    await advance(1)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(3)).toEqual([{ state: 'unavailable' }])

    await coarseFor(10)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('still sends a held fix that is 60000 ms old', async () => {
    mount()
    await fix()
    coarseFreshFix()
    hide()
    await advance(60_000)

    await show()

    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 60_000 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('drops a held fix that is 60001 ms old on the return without giving up', async () => {
    const hook = mount()
    await fix()
    coarseFreshFix()
    hide()
    await advance(60_001)

    await show()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(hook.result.current).toEqual({ state: 'paused' })
  })

  it('does not fire the start timer once a usable fix arrived', async () => {
    const hook = mount()
    await advance(10_000)
    await fix()

    await advance(120_000)

    expect(reports()).toEqual([])
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('keeps a refusal of Location as denied past the 60 seconds', async () => {
    const hook = mount()
    await advance(20_000)
    await watchError(1)

    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual([{ state: 'denied' }])
  })

  it('decides nothing while the page is hidden and gives up 60 seconds after the return', async () => {
    const hook = mount()
    await advance(30_000)
    hide()
    await advance(40_000)
    expect(fetchMock).not.toHaveBeenCalled()

    await show()
    await advance(59_999)
    expect(hook.result.current).not.toEqual({ state: 'unavailable' })
    expect(fetchMock).not.toHaveBeenCalled()

    await advance(1)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })

  it('sends no second report for two watch errors after it gave up through the start timer', async () => {
    const hook = mount()
    await advance(60_000)

    await watchError(2)
    await watchError(2)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })

  it.each(['status leaves the window', 'route says closed', 'component unmounts'])(
    'leaves no timer behind when the %s before any usable fix',
    async (how) => {
      if (how === 'route says closed') fetchMock.mockImplementation(word('closed'))
      const hook = mount()
      await advance(10_000)

      if (how === 'status leaves the window') hook.rerender(props('on_board'))
      else if (how === 'component unmounts') hook.unmount()
      else {
        await watchError(2)
        await watchError(2)
      }
      const sent = fetchMock.mock.calls.length
      expect(vi.getTimerCount()).toBe(0)
      await advance(120_000)

      expect(fetchMock).toHaveBeenCalledTimes(sent)
    },
  )
})

describe('useDriverPosition: hidden, back to the foreground, back online', () => {
  it('sends nothing while the page is hidden', async () => {
    mount()
    await fix()

    hide()
    await advance(20_000)
    await fix(LAT2, LNG2)
    await backOnline()
    await advance(100_000)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('keeps a first fix that arrives while hidden until the page is shown', async () => {
    visibility = 'hidden'
    mount()
    await fix()
    expect(fetchMock).not.toHaveBeenCalled()

    await show()

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('says paused on the return, sends once after a fresh fix and says sharing when accepted', async () => {
    getCurrentPosition.mockImplementation((success: PositionCallback) => success(coords(LAT2, LNG2)))
    const hook = mount()
    await fix()
    hide()
    await advance(25_000)
    const answer = openRequest()

    await show()

    expect(hook.result.current).toEqual({ state: 'paused' })
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodies()[1]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 })
    await answer()
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('sends the stored fix at once on the return when it is still young', async () => {
    mount()
    await fix()
    hide()
    await advance(5_000)

    await show()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodies()[1].ageMs).toBe(5_000)
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('sends once at once when the connection comes back', async () => {
    mount()
    await fix()
    await advance(5_000)

    await backOnline()

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['stop', 'unmount'])('removes its listeners on %s', async (how) => {
    const removedFromDocument = vi.spyOn(document, 'removeEventListener')
    const removedFromWindow = vi.spyOn(window, 'removeEventListener')
    const hook = mount()
    await fix()

    if (how === 'stop') hook.rerender(props('on_board'))
    else hook.unmount()
    await show()
    await backOnline()

    expect(removedFromDocument.mock.calls.map((call) => call[0])).toContain('visibilitychange')
    expect(removedFromWindow.mock.calls.map((call) => call[0])).toContain('online')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    removedFromDocument.mockRestore()
    removedFromWindow.mockRestore()
  })
})

describe('useDriverPosition: a hidden page says nothing about the phone', () => {
  const reports = () => bodies().filter((body) => 'state' in body)

  it.each([2, 3])('does not count two watch errors %s that arrive while it is hidden', async (code) => {
    const hook = mount()
    await fix()
    hide()
    await watchError(code)
    await watchError(code)
    const answer = openRequest()

    await show()

    expect(hook.result.current).toEqual({ state: 'paused' })
    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 })
    await answer()
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(120_000)
    expect(reports()).toEqual([])
  })

  it('takes a refusal of Location that arrives while it is hidden and reports it on the return', async () => {
    const hook = mount()
    await fix()
    hide()

    await watchError(1)
    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await show()
    expect(bodies().slice(1)).toEqual([{ state: 'denied' }])
  })

  it('counts the errors again from zero on every return', async () => {
    const hook = mount()
    await fix()
    await watchError(2)
    hide()
    await show()

    await watchError(2)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(reports()).toEqual([])

    await watchError(2)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
  })

  it('does not count a fresh fix that fails while it is hidden', async () => {
    let failure!: PositionErrorCallback
    getCurrentPosition.mockImplementation((_success: PositionCallback, error: PositionErrorCallback) => {
      failure = error
    })
    const hook = mount()
    await fix()
    await watchError(2)
    await advance(30_000)
    hide()

    await act(async () => {
      failure({ code: 2, message: 'x' } as GeolocationPositionError)
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stays starting when the driver leaves before the first fix and comes back', async () => {
    const hook = mount()
    await flush()
    hide()
    await advance(20_000)

    await show()

    expect(hook.result.current).toEqual({ state: 'starting' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['sharing', 'offline'])('says paused on the return from %s', async (before) => {
    if (before === 'offline') fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    const hook = mount()
    await fix()
    expect(hook.result.current).toEqual({ state: before })
    hide()
    openRequest()

    await show()

    expect(hook.result.current).toEqual({ state: 'paused' })
  })

  it.each([
    ['denied', 1, 2],
    ['unavailable', 2, 1],
  ] as const)('stays %s on the return', async (state, code, watches) => {
    const hook = mount()
    await watchError(code)
    await watchError(code)
    hide()

    await show()

    expect(hook.result.current).toEqual({ state })
    expect(watchPosition).toHaveBeenCalledTimes(watches)
  })
})

describe('useDriverPosition: only shown time counts against the phone', () => {
  const coarseFreshFix = () =>
    getCurrentPosition.mockImplementation((success: PositionCallback) => success(coords(LAT, LNG, 1500)))
  const reports = () => bodies().filter((body) => 'state' in body)
  const away = async (ms: number) => {
    hide()
    await advance(ms)
    await show()
  }

  it('gives the first fix a full shown minute when the driver left right after "On my way"', async () => {
    const hook = mount()
    await advance(5_000)

    await away(113_000)
    await advance(59_999)
    expect(hook.result.current).toEqual({ state: 'starting' })
    expect(fetchMock).not.toHaveBeenCalled()

    await advance(1)
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })

  it('runs no minute while the page is hidden', async () => {
    visibility = 'hidden'
    mount()
    await flush()
    expect(vi.getTimerCount()).toBe(0)

    await show()
    expect(vi.getTimerCount()).toBe(1)
    hide()

    expect(vi.getTimerCount()).toBe(0)
    await advance(300_000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each<[string, () => void]>([
    [
      'fails with a timeout',
      () => {
        coarseFreshFix()
        getCurrentPosition.mockImplementationOnce((_success: PositionCallback, failure: PositionErrorCallback) =>
          failure({ code: 3, message: 'x' } as GeolocationPositionError),
        )
      },
    ],
    [
      'finds no position',
      () => {
        coarseFreshFix()
        getCurrentPosition.mockImplementationOnce((_success: PositionCallback, failure: PositionErrorCallback) =>
          failure({ code: 2, message: 'x' } as GeolocationPositionError),
        )
      },
    ],
    ['is coarse', coarseFreshFix],
    ['never answers', () => getCurrentPosition.mockImplementation(() => {})],
  ])('lets the minute from the return decide when the fresh fix after 90 s away %s', async (_name, phone) => {
    const hook = mount()
    await fix()
    phone()

    await away(90_000)
    expect(hook.result.current).toEqual({ state: 'paused' })

    await advance(59_999)
    expect(hook.result.current).toEqual({ state: 'paused' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(1)).toEqual([{ state: 'unavailable' }])
  })

  it('sends the first usable fix after such a return at once', async () => {
    const hook = mount()
    await fix()
    coarseFreshFix()
    await away(90_000)
    await advance(2_000)

    await fix(LAT2, LNG2)

    expect(bodies()[1]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)
    expect(reports()).toEqual([])
  })

  it('does not give up when a young held fix grows too old inside the minute after the return', async () => {
    getCurrentPosition.mockImplementation(() => {})
    const hook = mount()
    await fix()
    await away(55_000)

    // The silent read is cut off 12 s after the return; the held fix is 67 s old then.
    await advance(12_000)
    expect(hook.result.current).toEqual({ state: 'paused' })
    await advance(47_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(1)).toEqual([{ state: 'unavailable' }])
  })

  it('still gives up at once on two errors in a row inside that minute', async () => {
    coarseFreshFix()
    const hook = mount()
    await fix()
    await away(90_000)

    await watchError(2)
    await watchError(2)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(1)).toEqual([{ state: 'unavailable' }])
  })
})

describe('useDriverPosition: the screen wake lock', () => {
  it.each(['stop', 'unmount'])('asks on start and on every return, and releases on %s', async (how) => {
    const { request, sentinels } = stubWakeLock()
    const hook = mount()
    await flush()
    expect(request.mock.calls).toEqual([['screen']])

    await fix()
    await advance(60_000)
    expect(request).toHaveBeenCalledTimes(1)
    hide()
    await show()
    expect(request).toHaveBeenCalledTimes(2)
    hide()
    await show()
    expect(request).toHaveBeenCalledTimes(3)

    if (how === 'stop') hook.rerender(props('on_board'))
    else hook.unmount()
    expect(sentinels.at(-1)!.release).toHaveBeenCalledTimes(1)
  })

  it('releases a lock that is granted only after the stop', async () => {
    const release = vi.fn(() => Promise.resolve())
    let grant!: (sentinel: Sentinel) => void
    const request = vi.fn(() => new Promise<Sentinel>((resolve) => (grant = resolve)))
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    const hook = mount()
    hook.unmount()

    grant({ release })
    await flush()

    expect(release).toHaveBeenCalledTimes(1)
  })

  it.each(['missing', 'rejecting'])('changes nothing when the wake lock is %s', async (mode) => {
    if (mode === 'rejecting') stubWakeLock('rejects')
    else expect('wakeLock' in navigator).toBe(false)
    const hook = mount()
    await fix()
    await advance(30_000)
    hide()
    await show()

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    hook.unmount()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useDriverPosition: Location refused', () => {
  it('says denied, reports it once without coordinates and sends no position', async () => {
    const hook = mount()
    await fix()

    await watchError(1)
    await watchError(1)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies().slice(1)).toEqual([{ state: 'denied' }])
    await backOnline()
    await advance(300_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getCurrentPosition).not.toHaveBeenCalled()
    expect(watchPosition).toHaveBeenCalledTimes(1)
  })

  it('registers the watch once more on each return and reports a later refusal again', async () => {
    const hook = mount()
    await watchError(1)
    hide()
    await show()

    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    expect(watchPosition).toHaveBeenCalledTimes(2)
    await watchError(1)
    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual([{ state: 'denied' }])

    hide()
    await show()
    expect(watchPosition).toHaveBeenCalledTimes(3)
    // A phone that still refuses says so to the new watch.
    await watchError(1)
    await advance(300_000)
    expect(watchPosition).toHaveBeenCalledTimes(3)
    expect(getCurrentPosition).not.toHaveBeenCalled()

    await fix()
    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })

    await watchError(1)
    await watchError(1)
    expect(bodies().slice(2)).toEqual([{ state: 'denied' }])
  })

  it('registers the watch again on a later return when the last one stayed silent', async () => {
    mount()
    await watchError(1)

    hide()
    await show()
    hide()
    await show()

    expect(watchPosition).toHaveBeenCalledTimes(3)
  })

  it('stays denied when the position already on its way is accepted', async () => {
    const answer = openRequest()
    const hook = mount()
    await fix()

    await watchError(1)
    await answer()

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()[1]).toEqual({ state: 'denied' })
    await advance(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

describe('useDriverPosition: Location allowed again on a phone that gives no usable fix', () => {
  const coarse = () => fix(LAT, LNG, 1500)
  const back = async () => {
    hide()
    await show()
  }

  it('gives up a minute after the watch is registered again when it gives only coarse fixes', async () => {
    const hook = mount()
    await advance(20_000)
    await watchError(1)
    await back()
    expect(watchPosition).toHaveBeenCalledTimes(2)
    await coarse()

    await advance(59_999)
    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual([{ state: 'denied' }])
    await advance(1)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'denied' }, { state: 'unavailable' }])
  })

  // Only a delivered fix proves that Location is now allowed: a phone set to "ask every time" may still be asking.
  it('stays denied and reports nothing new when the watch registered again gives nothing at all', async () => {
    const hook = mount()
    await watchError(1)
    await back()

    await advance(300_000)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual([{ state: 'denied' }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([
    [
      'before the refusal',
      async () => {
        await coarse()
        await watchError(1)
        await back()
      },
    ],
    [
      'by the watch of an earlier return',
      async () => {
        await watchError(1)
        await back()
        await coarse()
        await back()
      },
    ],
  ])('does not count a coarse fix given %s', async (_name, happens) => {
    const hook = mount()
    await happens()

    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual([{ state: 'denied' }])
  })

  it('keeps one timer over several returns: the minute counts from the last one', async () => {
    const hook = mount()
    await watchError(1)
    await back()
    await advance(30_000)
    await back()
    await coarse()

    await advance(59_999)
    expect(hook.result.current).toEqual({ state: 'denied' })
    await advance(1)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'denied' }, { state: 'unavailable' }])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is over with a usable fix inside the minute', async () => {
    const hook = mount()
    await watchError(1)
    await back()
    await advance(30_000)
    await fix()

    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(bodies().filter((body) => 'state' in body)).toEqual([{ state: 'denied' }])
  })

  it('leaves no timer behind when the status leaves the window inside the minute', async () => {
    const hook = mount()
    await watchError(1)
    await back()

    hook.rerender(props('on_board'))

    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useDriverPosition: no position from the phone', () => {
  it.each([2, 3])('says unavailable after two errors %s in a row and reports it once', async (code) => {
    const hook = mount()
    await watchError(code)
    expect(hook.result.current).toEqual({ state: 'starting' })
    expect(fetchMock).not.toHaveBeenCalled()

    await watchError(code)
    await watchError(code)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
    await fix()
    expect(bodies()[1]).toEqual({ lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('counts again from zero after a fix', async () => {
    const hook = mount()
    await watchError(2)
    await fix()
    await watchError(3)

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not send the fix it held when the phone gave up', async () => {
    const hook = mount()
    await fix()
    failingFreshFix(2)

    await watchError(2)
    await watchError(2)
    await backOnline()

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(1)).toEqual([{ state: 'unavailable' }])
  })

  it('does not count a fresh fix that stayed silent because the page was hidden', async () => {
    getCurrentPosition.mockImplementation(() => {})
    const hook = mount()
    await fix()
    await watchError(2)
    await advance(30_000)

    hide()
    await advance(12_000)

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('counts a failed fresh fix like a watch error of its code', async () => {
    failingFreshFix(2)
    const hook = mount()
    await fix()

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(bodies()[1].ageMs).toBe(30_000)
    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies().slice(2)).toEqual([{ state: 'unavailable' }])

    getCurrentPosition.mockImplementation((success: PositionCallback) => success(coords()))
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('reads a fresh fix refused with code 1 as denied', async () => {
    failingFreshFix(1)
    const hook = mount()
    await fix()

    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies().slice(1)).toEqual([{ state: 'denied' }])
    await advance(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['no geolocation', 'a watch that throws'])('says unavailable and reports it with %s', async (mode) => {
    if (mode === 'no geolocation') {
      Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true })
    } else {
      watchPosition.mockImplementation(() => {
        throw new Error('blocked')
      })
    }

    const hook = mount()
    await flush()
    hide()
    await show()
    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'unavailable' })
    expect(bodies()).toEqual([{ state: 'unavailable' }])
  })
})

describe('useDriverPosition: what the route and the network answer', () => {
  it.each<[string, () => Promise<Response>]>([
    ['the request fails', () => Promise.reject(new TypeError('offline'))],
    ['the server answers 500', () => json(500, { error: 'update_failed' })],
    ['the server answers 502 with a page', () => json(502, null)],
    ['a 200 carries no word', () => json(200, {})],
  ])('says offline when %s, goes on and reports nothing', async (_name, answer) => {
    fetchMock.mockImplementationOnce(answer)
    const hook = mount()
    await fix()
    expect(hook.result.current).toEqual({ state: 'offline' })

    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'sharing' })
    expect(bodies().filter((body) => 'state' in body)).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('says offline when a request is given up after 10 seconds', async () => {
    openRequest()
    const hook = mount()
    await fix()

    await advance(10_000)

    expect(hook.result.current).toEqual({ state: 'offline' })
  })

  it.each([
    [429, 'Too many requests'],
    [400, 'Invalid payload'],
  ])('skips one send on %s %s and keeps the state', async (status, error) => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementationOnce(() => json(status, { error }))

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('tries again after 5 seconds while the route says wait, six times, then at the normal pace', async () => {
    fetchMock.mockImplementation(word('wait'))
    const hook = mount()
    await fix()

    for (let retry = 1; retry <= 6; retry += 1) {
      await advance(4_999)
      expect(fetchMock).toHaveBeenCalledTimes(retry)
      await advance(1)
      expect(fetchMock).toHaveBeenCalledTimes(retry + 1)
    }
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(7)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(8)
    expect(hook.result.current).toEqual({ state: 'waiting' })
  })

  it('goes back to the normal pace after an accepted position', async () => {
    fetchMock.mockImplementationOnce(word('wait'))
    const hook = mount()
    await fix()
    await advance(5_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })

    fetchMock.mockImplementation(word('wait'))
    await advance(30_000)
    await advance(29_999)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it.each([
    ['sharing', 'accepted'],
    ['starting', 'wait'],
  ])('reads %s after a return answered wait when the first answer was %s', async (expected, first) => {
    fetchMock.mockImplementationOnce(word(first))
    const hook = mount()
    await fix()
    fetchMock.mockImplementation(word('wait'))
    hide()

    await show()

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(hook.result.current).toEqual({ state: expected })
  })

  it.each([
    ['sharing', 'accepted'],
    ['starting', 'wait'],
  ])('turns offline into %s on wait when the first answer was %s', async (expected, first) => {
    fetchMock.mockImplementationOnce(word(first))
    const hook = mount()
    await fix()
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    await backOnline()
    expect(hook.result.current).toEqual({ state: 'offline' })
    fetchMock.mockImplementation(word('wait'))

    await backOnline()

    expect(hook.result.current).toEqual({ state: expected })
  })

  it('stops for the life of the component on unavailable', async () => {
    fetchMock.mockImplementation(word('unavailable'))
    const hook = mount()
    await fix()

    expect(hook.result.current).toEqual({ state: 'off' })
    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    hook.rerender(props('on_board'))
    hook.rerender(props('en_route'))
    await advance(120_000)
    expect(hook.result.current).toEqual({ state: 'off' })
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('stops for good and refreshes the screen once on invalid_token', async () => {
    expectedRefreshes = 1
    fetchMock.mockImplementation(() => json(400, { error: 'invalid_token' }))
    const hook = mount()
    await fix()

    expect(hook.result.current).toEqual({ state: 'off' })
    hook.rerender(props('on_board'))
    hook.rerender(props('en_route'))
    await backOnline()
    await advance(120_000)
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('useDriverPosition: the answer to a state report', () => {
  it.each([
    ['denied', 1],
    ['unavailable', 2],
  ] as const)('leaves the state %s when the report is answered accepted', async (state, code) => {
    const hook = mount()
    await watchError(code)
    await watchError(code)

    expect(bodies()).toEqual([{ state }])
    expect(hook.result.current).toEqual({ state })
  })

  it('changes nothing on wait, starts no short retry and sends the report again at the normal pace', async () => {
    fetchMock.mockImplementation(word('wait'))
    const hook = mount()
    await watchError(1)
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(90_001)

    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(bodies()).toEqual(Array(5).fill({ state: 'denied' }))
  })

  it.each([
    ['closed', 0, () => json(200, { status: 'closed' })],
    ['unavailable', 0, () => json(200, { status: 'unavailable' })],
    ['invalid_token', 1, () => json(400, { error: 'invalid_token' })],
  ])('stops on %s', async (_name, refreshes, answer) => {
    expectedRefreshes = refreshes
    fetchMock.mockImplementation(answer)
    const hook = mount()
    await watchError(1)

    expect(hook.result.current).toEqual({ state: 'off' })
    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    hide()
    await show()
    expect(watchPosition).toHaveBeenCalledTimes(1)
  })

  it('sends a report that found no connection once more when the connection returns', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    const hook = mount()
    await watchError(1)
    await advance(10_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(hook.result.current).toEqual({ state: 'denied' })

    await backOnline()
    await backOnline()
    await advance(120_000)

    expect(bodies()).toEqual([{ state: 'denied' }, { state: 'denied' }])
  })
})

describe('useDriverPosition: a report that never arrived', () => {
  it('is dropped once the phone has a position again, and the next failure is reported', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    fetchMock.mockImplementation(word('wait'))
    mount()
    await watchError(2)
    await watchError(2)

    await fix()
    await backOnline()
    expect(bodies().filter((body) => 'state' in body)).toHaveLength(1)

    await watchError(2)
    await watchError(2)
    expect(bodies().filter((body) => 'state' in body)).toEqual([{ state: 'unavailable' }, { state: 'unavailable' }])
  })
})

describe('useDriverPosition: a report the route has not taken', () => {
  const reports = () => bodies().filter((body) => 'state' in body)
  const limited = () => json(429, { error: 'Too many requests' })

  it.each<[string, () => Promise<Response>]>([
    ['the request fails', () => Promise.reject(new TypeError('offline'))],
    ['the server answers 500', () => json(500, { error: 'update_failed' })],
    ['the limiter answers 429', limited],
    ['the body arrived too late (408)', () => json(408, { error: 'Request timeout' })],
    ['the route answers wait', word('wait')],
  ])('is sent again every 30 seconds until it is accepted when %s', async (_name, answer) => {
    fetchMock.mockImplementationOnce(answer).mockImplementationOnce(answer)
    const hook = mount()
    await watchError(1)

    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await advance(600_000)

    expect(bodies()).toEqual(Array(3).fill({ state: 'denied' }))
    expect(hook.result.current).toEqual({ state: 'denied' })
    // A retry asks the phone for nothing, so it can show no permission prompt.
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(getCurrentPosition).not.toHaveBeenCalled()
  })

  it('is sent again 30 seconds after it was cut off at 10 seconds', async () => {
    openRequest()
    mount()
    await watchError(1)

    await advance(39_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(600_000)

    expect(bodies()).toEqual(Array(2).fill({ state: 'denied' }))
  })

  it('waits for the page to be shown and takes the pace up from there', async () => {
    fetchMock.mockImplementation(word('wait'))
    mount()
    await watchError(1)
    hide()
    await advance(295_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await show()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('is sent again for a phone without geolocation too', async () => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true })
    fetchMock.mockImplementationOnce(limited)
    mount()
    await flush()

    await advance(30_000)
    await advance(600_000)

    expect(bodies()).toEqual(Array(2).fill({ state: 'unavailable' }))
  })

  it.each([
    ['closed', 0, () => json(200, { status: 'closed' })],
    ['unavailable', 0, () => json(200, { status: 'unavailable' })],
    ['invalid_token', 1, () => json(400, { error: 'invalid_token' })],
  ])('stops the hook when the retry is answered %s', async (_name, refreshes, answer) => {
    expectedRefreshes = refreshes
    fetchMock.mockImplementationOnce(limited).mockImplementation(answer)
    const hook = mount()
    await watchError(1)

    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'off' })
    expect(clearWatch).toHaveBeenCalledWith(watchers[0].id)
    expect(vi.getTimerCount()).toBe(0)
    await advance(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['status leaves the window', 'component unmounts'])('leaves no retry behind when the %s', async (how) => {
    fetchMock.mockImplementation(limited)
    const hook = mount()
    await watchError(1)

    if (how === 'component unmounts') hook.unmount()
    else hook.rerender(props('on_board'))

    expect(vi.getTimerCount()).toBe(0)
    await advance(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  // A refusal that repeats a failure already reported must leave the repeat of that report alone.
  it.each<[string, () => Promise<Response>]>([
    ['500', () => json(500, { error: 'update_failed' })],
    ['429', limited],
    ['wait', word('wait')],
  ])('is still repeated after the watch registered again refuses too, when the answers were %s', async (_name, answer) => {
    fetchMock.mockImplementation(answer)
    const hook = mount()
    await watchError(1)
    await advance(30_000)
    hide()
    await show()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    // The question of a phone set to "ask every time" is answered seconds after the return.
    await advance(4_000)
    await watchError(1)

    await advance(25_999)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await advance(1)
    expect(fetchMock).toHaveBeenCalledTimes(4)
    await advance(60_000)
    expect(fetchMock).toHaveBeenCalledTimes(6)
    fetchMock.mockImplementation(word('accepted'))
    await advance(30_000)
    await advance(600_000)

    expect(bodies()).toEqual(Array(7).fill({ state: 'denied' }))
    expect(hook.result.current).toEqual({ state: 'denied' })
    expect(watchPosition).toHaveBeenCalledTimes(2)
  })

  it('keeps its pace while the same watch repeats its refusal', async () => {
    fetchMock.mockImplementation(limited)
    mount()
    await watchError(1)

    for (let told = 1; told <= 12; told += 1) {
      await advance(10_000)
      await watchError(1)
    }
    expect(fetchMock).toHaveBeenCalledTimes(5)
    fetchMock.mockImplementation(word('accepted'))
    await advance(30_000)
    await advance(600_000)

    expect(bodies()).toEqual(Array(6).fill({ state: 'denied' }))
  })

  it('is dropped when a usable fix overtook it on its way, and the next failure is reported', async () => {
    const answer = openRequest()
    const hook = mount()
    await watchError(2)
    await watchError(2)

    await fix()
    await answer(429, { error: 'Too many requests' })
    await advance(120_000)

    expect(reports()).toHaveLength(1)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await watchError(2)
    await watchError(2)
    expect(reports()).toEqual(Array(2).fill({ state: 'unavailable' }))
  })

  it('is not sent at all when a usable fix overtook it while it waited behind a position', async () => {
    const answer = openRequest()
    mount()
    await fix()
    await watchError(2)
    await watchError(2)

    await fix()
    await answer()
    await advance(120_000)

    expect(reports()).toEqual([])
  })

  it('is replaced by a later failure of another kind', async () => {
    const answer = openRequest()
    mount()
    await watchError(2)
    await watchError(2)
    await watchError(1)

    await answer(429, { error: 'Too many requests' })
    await advance(300_000)

    expect(bodies()).toEqual([{ state: 'unavailable' }, { state: 'denied' }])
  })
})

describe('useDriverPosition: a position whose answer is lost', () => {
  // The server may have taken it, and then it no longer holds what was reported before.
  it.each<[string, () => Promise<Response>]>([
    ['the request fails', () => Promise.reject(new TypeError('offline'))],
    ['the server answers 500', () => json(500, { error: 'update_failed' })],
  ])('reports the same refusal again when %s', async (_name, answer) => {
    const hook = mount()
    await watchError(1)
    hide()
    await show()
    fetchMock.mockImplementationOnce(answer)
    await fix()
    expect(hook.result.current).toEqual({ state: 'offline' })

    await watchError(1)

    expect(bodies()).toEqual([
      { state: 'denied' },
      { lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 },
      { state: 'denied' },
    ])
  })

  it('reports the same "no position" again', async () => {
    const hook = mount()
    await watchError(2)
    await watchError(2)
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    await fix()
    expect(hook.result.current).toEqual({ state: 'offline' })

    await watchError(2)
    await watchError(2)

    expect(bodies()).toEqual([
      { state: 'unavailable' },
      { lat: LAT, lng: LNG, accuracy: 12, ageMs: 0 },
      { state: 'unavailable' },
    ])
  })
})

describe('useDriverPosition: a position our server does not pass on yet', () => {
  const reports = () => bodies().filter((body) => 'state' in body)
  const gaveUp = async (code = 2) => {
    await watchError(code)
    await watchError(code)
  }

  it('reads starting over the six short retries and waiting from the seventh wait, at the same pace', async () => {
    fetchMock.mockImplementation(word('wait'))
    const hook = mount()
    await fix()

    for (let answered = 1; answered <= 6; answered += 1) {
      expect(fetchMock).toHaveBeenCalledTimes(answered)
      expect(hook.result.current).toEqual({ state: 'starting' })
      await advance(5_000)
    }
    expect(fetchMock).toHaveBeenCalledTimes(7)
    expect(hook.result.current).toEqual({ state: 'waiting' })

    for (let sends = 8; sends <= 12; sends += 1) {
      await advance(29_999)
      expect(fetchMock).toHaveBeenCalledTimes(sends - 1)
      await advance(1)
      expect(fetchMock).toHaveBeenCalledTimes(sends)
      expect(hook.result.current).toEqual({ state: 'waiting' })
    }
    expect(reports()).toEqual([])
  })

  it('keeps sharing over one wait, reads waiting from the second in a row and sharing again on accepted', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementation(word('wait'))

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'waiting' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'waiting' })

    fetchMock.mockImplementation(word('accepted'))
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })

    fetchMock.mockImplementation(word('wait'))
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('counts a wait on both sides of a lost answer as two in a row', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementationOnce(word('wait'))
    await advance(30_000)
    fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')))
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'offline' })
    fetchMock.mockImplementationOnce(word('wait'))

    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'waiting' })
  })

  it('stays waiting on a return to the screen: nothing was being shared', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementation(word('wait'))
    await advance(60_000)
    hide()
    openRequest()

    await show()

    expect(hook.result.current).toEqual({ state: 'waiting' })
  })

  it.each([
    ['nothing was accepted yet', false, 'starting'],
    ['a position was accepted before', true, 'sharing'],
  ])('drops an outdated "no position" on wait when %s', async (_name, before, state) => {
    const hook = mount()
    if (before) await fix()
    await gaveUp()
    expect(hook.result.current).toEqual({ state: 'unavailable' })
    fetchMock.mockImplementation(word('wait'))

    await fix()

    expect(hook.result.current).toEqual({ state })
  })

  it('reads waiting for a recovered phone once the short retries are used up', async () => {
    fetchMock.mockImplementation(word('wait'))
    const hook = mount()
    await fix()
    await advance(30_000)
    await gaveUp()
    expect(hook.result.current).toEqual({ state: 'unavailable' })

    await fix()

    expect(hook.result.current).toEqual({ state: 'waiting' })
  })

  it('drops an outdated "Location is off" when the fix after the return is answered wait', async () => {
    const hook = mount()
    await watchError(1)
    hide()
    await show()
    fetchMock.mockImplementation(word('wait'))

    await fix()

    expect(hook.result.current).toEqual({ state: 'starting' })
  })

  it('sends the fix of a recovered phone at once, not at the next tick', async () => {
    const hook = mount()
    await fix()
    await gaveUp()
    await advance(5_000)

    await fix(LAT2, LNG2)

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(bodies()[2]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })
    // Only the first fix after the give-up: the next one waits for the tick as ever.
    await fix()
    await advance(19_999)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    await advance(10_001)
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('sends it right after the report of the give-up that is still on its way', async () => {
    const hook = mount()
    await fix()
    const answer = openRequest()
    await gaveUp()
    await fix(LAT2, LNG2)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    await answer()

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(bodies()[2]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 })
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('sends it right after a position sent before the give-up that is still on its way', async () => {
    const answer = openRequest()
    const hook = mount()
    await fix()
    await gaveUp()
    await fix(LAT2, LNG2)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await answer()

    expect(bodies()[1]).toEqual({ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('sends the fix once when it arrives while the tick waits for a fresh one', async () => {
    let give!: PositionCallback
    const hook = mount()
    await fix()
    await gaveUp()
    getCurrentPosition.mockImplementation((success: PositionCallback) => {
      give = success
    })
    await advance(30_000)
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)

    await fix(LAT2, LNG2)
    await act(async () => {
      give(coords(LAT2, LNG2))
      await vi.advanceTimersByTimeAsync(0)
    })

    expect(bodies().slice(2)).toEqual([{ lat: LAT2, lng: LNG2, accuracy: 12, ageMs: 0 }])
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it.each([
    ['unavailable', 2],
    ['denied', 1],
  ] as const)('keeps %s when a position sent before the give-up is answered wait', async (state, code) => {
    const answer = openRequest()
    const hook = mount()
    await fix()
    await gaveUp(code)

    await answer(200, { status: 'wait' })

    expect(hook.result.current).toEqual({ state })
  })
})

describe('useDriverPosition: a run of refused sends', () => {
  const reports = () => bodies().filter((body) => 'state' in body)
  const refused = () => json(429, { error: 'Too many requests' })
  const lost = () => Promise.reject(new TypeError('offline'))

  // The route never answers 411; the row only says that any refusal counts.
  const REFUSALS = [
    [429, 'Too many requests'],
    [403, 'Forbidden'],
    [413, 'Payload too large'],
    [411, 'Length required'],
    [408, 'Request timeout'],
    [400, 'Invalid payload'],
  ] as const

  it.each(REFUSALS)('leaves sharing at the second %s %s in a row and keeps the pace', async (status, error) => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementation(() => json(status, { error }))

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'offline' })

    for (let sends = 4; sends <= 8; sends += 1) {
      await advance(29_999)
      expect(fetchMock).toHaveBeenCalledTimes(sends - 1)
      await advance(1)
      expect(fetchMock).toHaveBeenCalledTimes(sends)
      expect(hook.result.current).toEqual({ state: 'offline' })
    }
    expect(reports()).toEqual([])
  })

  it('leaves starting at the second refused send when nothing was ever accepted', async () => {
    fetchMock.mockImplementation(refused)
    const hook = mount()
    await fix()
    expect(hook.result.current).toEqual({ state: 'starting' })

    // No short retry after a refusal.
    await advance(29_999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await advance(1)

    expect(hook.result.current).toEqual({ state: 'offline' })
  })

  it('says sharing again on accepted and counts the refusals from zero', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementation(refused)
    await advance(90_000)
    expect(hook.result.current).toEqual({ state: 'offline' })

    fetchMock.mockImplementation(word('accepted'))
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    fetchMock.mockImplementationOnce(refused)
    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it('counts two refusals with a wait between them', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementationOnce(refused).mockImplementationOnce(word('wait')).mockImplementationOnce(refused)

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'offline' })
  })

  it('does not bring sharing back with a wait after a run of refused sends', async () => {
    const hook = mount()
    await fix()
    fetchMock.mockImplementationOnce(refused).mockImplementationOnce(refused).mockImplementationOnce(word('wait'))
    await advance(60_000)
    expect(hook.result.current).toEqual({ state: 'offline' })

    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'waiting' })
  })

  it('does not reset the refusals on a lost answer', async () => {
    const hook = mount()
    await fix()
    fetchMock
      .mockImplementationOnce(refused)
      .mockImplementationOnce(lost)
      .mockImplementationOnce(word('wait'))
      .mockImplementationOnce(refused)

    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'offline' })
    await advance(30_000)
    expect(hook.result.current).toEqual({ state: 'sharing' })
    await advance(30_000)

    expect(hook.result.current).toEqual({ state: 'offline' })
  })
})

describe('useDriverPosition: another token and strict mode', () => {
  const other: Props = { token: TOKEN2, enabled: true, status: 'en_route' }
  const urls = () => fetchMock.mock.calls.map((call) => call[0])

  it('stops everything of the old token and starts once for the new one', async () => {
    allowedUrls = [URL, URL2]
    const { sentinels } = stubWakeLock()
    const hook = mount()
    await fix()
    openRequest()
    await advance(30_000)
    const signal = (fetchMock.mock.calls[1][1] as RequestInit).signal as AbortSignal
    expect(signal.aborted).toBe(false)

    hook.rerender(other)
    await flush()

    expect(signal.aborted).toBe(true)
    expect(clearWatch.mock.calls).toEqual([[watchers[0].id]])
    expect(watchPosition).toHaveBeenCalledTimes(2)
    expect(sentinels[0].release).toHaveBeenCalledTimes(1)
    // The start timer of the new token and nothing left of the old one.
    expect(vi.getTimerCount()).toBe(1)

    await act(async () => {
      watchers[0].success(coords(LAT2, LNG2))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await fix()
    await advance(60_000)

    expect(urls().slice(0, 2)).toEqual([URL, URL])
    expect(urls().slice(2)).toEqual([URL2, URL2, URL2])
    expect(hook.result.current).toEqual({ state: 'sharing' })
  })

  it.each([
    ['invalid_token', 1, () => json(400, { error: 'invalid_token' })],
    ['unavailable', 0, () => json(200, { status: 'unavailable' })],
  ])('keeps the stop on %s to the token it was given for', async (_name, refreshes, answer) => {
    expectedRefreshes = refreshes
    allowedUrls = [URL, URL2]
    fetchMock.mockImplementationOnce(answer)
    const hook = mount()
    await fix()
    expect(hook.result.current).toEqual({ state: 'off' })

    hook.rerender(other)
    await flush()
    expect(watchPosition).toHaveBeenCalledTimes(2)
    await fix()
    expect(urls()).toEqual([URL, URL2])
    expect(hook.result.current).toEqual({ state: 'sharing' })

    hook.rerender(props('en_route'))
    await advance(120_000)

    expect(hook.result.current).toEqual({ state: 'off' })
    expect(watchPosition).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('leaves one live watch and one held wake lock in strict mode', async () => {
    const { sentinels } = stubWakeLock()
    const hook = renderHook((p: Props) => useDriverPosition(p), {
      initialProps: props('en_route'),
      wrapper: StrictMode,
    })
    await flush()

    expect(watchPosition).toHaveBeenCalledTimes(2)
    expect(clearWatch.mock.calls).toEqual([[watchers[0].id]])
    expect(sentinels).toHaveLength(2)
    expect(sentinels[0].release).toHaveBeenCalledTimes(1)
    expect(sentinels[1].release).not.toHaveBeenCalled()

    await act(async () => {
      watchers[0].success(coords(LAT2, LNG2))
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(fetchMock).not.toHaveBeenCalled()
    await fix()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(hook.result.current).toEqual({ state: 'sharing' })

    hook.unmount()
    expect(clearWatch.mock.calls).toEqual([[watchers[0].id], [watchers[1].id]])
    expect(sentinels[1].release).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('useDriverPosition: what it gives out and what it imports', () => {
  it('returns the state and nothing else', async () => {
    const hook = mount()
    await fix()

    expect(Object.keys(hook.result.current)).toEqual(['state'])
  })

  it('imports react, the router and the pure rules module only', () => {
    const source = readFileSync(
      path.join(process.cwd(), 'app/(internal)/driver/trip/[token]/useDriverPosition.ts'),
      'utf8',
    )
    const specifiers = [...source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1])

    expect(source.startsWith("'use client'")).toBe(true)
    expect(specifiers.sort()).toEqual(['@/lib/gnet-position-rules', 'next/navigation', 'react'])
    expect(source).not.toMatch(/console\./)
  })
})
