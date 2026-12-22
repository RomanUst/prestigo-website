import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, cleanup } from '@testing-library/react'
import { useDriverPosition } from '@/app/(internal)/driver/trip/[token]/useDriverPosition'
import { positionBodySchema } from '@/lib/gnet-position-rules'

// The phone side of the position feed (Phase 101): the hook against a mocked geolocation, wake lock, visibility,
// fetch and fake timers. What only a real phone shows (the prompt, a locked screen, the battery) is not tested here.

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))

const TOKEN = 'a0000006-0000-4000-8000-000000000006'
const URL = `/api/driver/trip/${TOKEN}/position`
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

const bodies = () => fetchMock.mock.calls.map((call) => JSON.parse((call[1] as RequestInit).body as string))

beforeEach(() => {
  vi.useFakeTimers()
  expectedRefreshes = 0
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
  for (const [url] of fetchMock.mock.calls) expect(url).toBe(URL)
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
    expect(fetchMock).toHaveBeenCalledTimes(1)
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
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(getCurrentPosition.mock.calls.length).toBeGreaterThan(1)
  })

  it.each([
    ['a fix coarser than 1000 m', LAT, LNG, 1001],
    ['a zero latitude', 0, LNG, 12],
    ['a zero longitude', LAT, 0, 12],
    ['a latitude that is not a number', Number.NaN, LNG, 12],
    ['an accuracy without end', LAT, LNG, Number.POSITIVE_INFINITY],
  ])('never sends %s', async (_name, latitude, longitude, accuracy) => {
    mount()
    await fix(latitude, longitude, accuracy)
    await advance(60_000)

    expect(fetchMock).not.toHaveBeenCalled()
  })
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
