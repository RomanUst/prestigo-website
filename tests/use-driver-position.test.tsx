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

const bodies = () => fetchMock.mock.calls.map((call) => JSON.parse((call[1] as RequestInit).body as string))

beforeEach(() => {
  vi.useFakeTimers()
  expectedRefreshes = 0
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
