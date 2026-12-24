import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, act, cleanup, fireEvent } from '@testing-library/react'
import TripScreen, { type TripScreenProps } from '@/app/(internal)/driver/trip/[token]/TripScreen'
import PositionStatusLine, { POSITION_LINE_TEXT } from '@/app/(internal)/driver/trip/[token]/PositionStatusLine'
import { createFakeReservationDb } from './helpers/fake-reservation-db'

// Phase 101 plan 101-07 (STAT-08, D-07, D-09): the driver's side on screen. The loader decides with one optional prop,
// the one trip screen mounts the hook and shows the status line, the "On my way" dialog tells him, and no step ever
// waits for a position. What only a real phone shows (the prompt, the look at 360 px) is not tested here.

const h = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  loadStopsSafe: vi.fn(),
  getNoShowThresholds: vi.fn(),
  getStartGate: vi.fn(),
  getNoShowView: vi.fn(),
  refresh: vi.fn(),
}))

// RouteMap loads Google Maps.
vi.mock('@/components/booking/RouteMap', () => ({
  default: () => <div data-testid="route-map" />,
  resolveRouteEndpoints: async () => null,
}))
// One router object for every render, as in Next (the app router comes from a context).
vi.mock('next/navigation', () => {
  const router = { refresh: h.refresh, push: vi.fn(), replace: vi.fn() }
  return {
    useRouter: () => router,
    redirect: vi.fn(),
    permanentRedirect: vi.fn(),
    usePathname: () => '/',
  }
})
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h.db.client }))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: h.loadStopsSafe }))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h.getStartGate,
}))
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: h.getNoShowView,
}))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: h.getNoShowThresholds,
}))

const TOKEN = 'a0000007-0000-4000-8000-000000000007'
const DRIVER = 'd0000000-0000-4000-8000-000000000001'
const POSITION_URL = `/api/driver/trip/${TOKEN}/position`
const PROGRESS_URL = `/api/driver/trip/${TOKEN}/progress`

// ── The loader and its database double ──────────────────────────────────────────

const selects: string[] = []

function setUpDb(extra: Record<string, unknown> = {}) {
  const booking = {
    id: 'b0000001-0000-4000-8000-000000000001',
    booking_reference: 'PRG-100',
    booking_source: 'gnet',
    pickup_utc: null,
    pickup_date: '2026-12-19',
    pickup_time: '10:30',
    origin_address: 'Prague Airport',
    destination_address: 'Wenceslas Square',
    origin_lat: 50.1,
    origin_lng: 14.26,
    destination_lat: 50.08,
    destination_lng: 14.42,
    client_first_name: 'Alice',
    client_last_name: 'Smith',
    flight_number: null,
    flight_iata: null,
    vehicle_class: 'business',
    distance_km: 12.4,
    completed_at: null,
    no_show_requested_at: null,
    status: 'en_route',
    driver_id: DRIVER,
    ...extra,
  }
  const row = {
    id: 'a0000008-0000-4000-8000-000000000008',
    driver_id: DRIVER,
    status: 'accepted',
    trip_note: null,
    vehicle_id: null,
    fleet_vehicles: null,
    drivers: { name: 'John Driver' },
    bookings: booking,
  }
  const reservationDb = createFakeReservationDb({
    bookings: { rows: [{ ...booking, passengers: 1, booked_minutes: null }] },
    booking_passengers: { rows: [] },
    booking_notes: { rows: [] },
    booking_location_parts: { rows: [] },
    gnet_bookings: { rows: [] },
  })
  h.db = {
    client: {
      from: (table: string) => {
        if (table === 'driver_assignments') {
          return {
            select: (cols: string) => {
              selects.push(cols)
              return { eq: () => ({ single: async () => ({ data: row, error: null }) }) }
            },
          }
        }
        return reservationDb.client.from(table)
      },
    },
  }
}

async function loaderElement(options: { backHref?: string; showDriverFee?: boolean } = {}) {
  const mod = await import('@/app/(internal)/driver/trip/[token]/TripScreenForToken')
  return (await mod.default({ token: TOKEN, ...options })) as React.ReactElement<TripScreenProps>
}

// ── The phone ───────────────────────────────────────────────────────────────────

let watchers: PositionCallback[]
let watchPosition: ReturnType<typeof vi.fn>
let clearWatch: ReturnType<typeof vi.fn>
let getCurrentPosition: ReturnType<typeof vi.fn>
let fetchMock: ReturnType<typeof vi.fn>

const coords = () => ({ coords: { latitude: 50.1008, longitude: 14.2632, accuracy: 12 }, timestamp: 0 }) as GeolocationPosition

function stubGeolocation() {
  watchers = []
  watchPosition = vi.fn((success: PositionCallback) => {
    watchers.push(success)
    return 40 + watchers.length
  })
  clearWatch = vi.fn()
  getCurrentPosition = vi.fn((success: PositionCallback) => success(coords()))
  Object.defineProperty(navigator, 'geolocation', {
    value: { watchPosition, clearWatch, getCurrentPosition },
    configurable: true,
  })
}

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const flush = () => advance(0)

/** One fix from the newest watch, and the requests it causes. */
async function fix() {
  await act(async () => {
    watchers.at(-1)!(coords())
    await vi.advanceTimersByTimeAsync(0)
  })
}

const json = (status: number, body: unknown) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)

// ── The screen ──────────────────────────────────────────────────────────────────

type View = TripScreenProps['view']

const VIEW: Record<string, View> = {
  assigned: { status: 'assigned', nextStep: 'en_route', lockReason: null, unlocksAt: null },
  en_route: { status: 'en_route', nextStep: 'on_site', lockReason: null, unlocksAt: null },
  on_location: { status: 'on_location', nextStep: 'on_board', lockReason: null, unlocksAt: null },
  on_board: { status: 'on_board', nextStep: 'completed', lockReason: null, unlocksAt: null },
}

function makeProps(view: View, extra: Partial<TripScreenProps> = {}): TripScreenProps {
  return {
    token: TOKEN,
    view,
    trip: {
      bookingReference: 'PRG-100',
      pickupDate: '2026-11-04',
      pickupTime: '10:00',
      originAddress: 'Prague Airport',
      destinationAddress: 'Wenceslas Square',
      origin: { lat: 50.1, lng: 14.26 },
      destination: { lat: 50.08, lng: 14.42 },
      passengerName: 'Alice Smith',
      reservation: {
        ok: true,
        isPartner: true,
        passengers: [{ name: 'Alice Smith', phones: ['+420123456789'] }],
        hasPhones: true,
        phonesUnlockAt: null,
        nameSign: null,
        passengerCount: 1,
        notes: [],
        airport: { pickup: null, dropoff: null },
        bookedMinutes: null,
      },
      vehicleLabel: 'Business Class',
      vehicle: null,
      driverName: 'John Driver',
      flight: null,
      distanceKm: 12.4,
      landing: null,
      freeWaitUntil: null,
      stops: [],
      isPartner: true,
    },
    initialNote: null,
    noShow: { availableAt: null, requestedAt: null },
    ...extra,
  }
}

const partner = (view: View, extra: Partial<TripScreenProps> = {}) => makeProps(view, { positionSharing: true, ...extra })
const line = () => screen.queryByTestId('driver-position-line')

/** The region with nothing to say: on the sheet for a screen reader, with no text, icon or other child. */
function expectEmptyLine() {
  expect(line()).toHaveAttribute('role', 'status')
  expect(line()).toHaveAttribute('data-state', 'off')
  expect(line()!.childNodes).toHaveLength(0)
}

beforeEach(() => {
  vi.useFakeTimers()
  selects.length = 0
  h.refresh.mockClear()
  h.loadStopsSafe.mockResolvedValue([])
  h.getNoShowThresholds.mockResolvedValue({ airportMin: 60, cityMin: 15 })
  h.getStartGate.mockResolvedValue({ unlocksAtMs: null, open: true })
  h.getNoShowView.mockResolvedValue({ noShowAvailableAt: null, noShowRequestedAt: null })
  setUpDb()
  window.sessionStorage.clear()
  fetchMock = vi.fn(() => json(200, { status: 'accepted' }))
  vi.stubGlobal('fetch', fetchMock)
  stubGeolocation()
})

afterEach(() => {
  // Unmount first, while the stubs are still there.
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  delete (navigator as unknown as Record<string, unknown>).geolocation
  delete (navigator as unknown as Record<string, unknown>).wakeLock
})

// ── Cases ───────────────────────────────────────────────────────────────────────

describe('the loader decides who is asked for a position (D-02, D-05)', () => {
  it('passes positionSharing for a partner trip while the switch is on', async () => {
    vi.stubEnv('GNET_POSITION_SHARING', 'on')
    const element = await loaderElement()
    expect(element.type).toBe(TripScreen)
    expect(element.props.positionSharing).toBe(true)
  })

  it.each([undefined, '', 'off', 'ON', '1', 'true'])(
    'passes no such key for a partner trip when the setting is %j',
    async (value) => {
      vi.stubEnv('GNET_POSITION_SHARING', value as string)
      const element = await loaderElement()
      expect(element.type).toBe(TripScreen)
      expect('positionSharing' in element.props).toBe(false)
    },
  )

  it.each([null, 'online', 'manual'])('passes no such key when the booking source is %j', async (source) => {
    vi.stubEnv('GNET_POSITION_SHARING', 'on')
    setUpDb({ booking_source: source })
    const element = await loaderElement()
    expect(element.type).toBe(TripScreen)
    expect('positionSharing' in element.props).toBe(false)
  })

  it('keeps the same rule with the options of the cabinet', async () => {
    const cabinet = { backHref: '/driver/rides', showDriverFee: true }
    vi.stubEnv('GNET_POSITION_SHARING', 'on')
    expect((await loaderElement(cabinet)).props.positionSharing).toBe(true)
    setUpDb({ booking_source: 'manual' })
    expect('positionSharing' in (await loaderElement(cabinet)).props).toBe(false)
  })

  it('selects no column of the position feed', async () => {
    vi.stubEnv('GNET_POSITION_SHARING', 'on')
    await loaderElement()
    expect(selects).toHaveLength(1)
    expect(selects[0]).not.toMatch(/\bgps_/)
  })
})

describe('the status line on the trip sheet (tracer)', () => {
  it('a partner trip on its way reaches "Sharing your position with the partner"', async () => {
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()
    await fix()

    expect(line()).toHaveAttribute('role', 'status')
    expect(line()).toHaveAttribute('data-state', 'sharing')
    expect(line()).toHaveTextContent('Sharing your position with the partner')
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([POSITION_URL])
  })

  it('before "On my way" the line is empty and there is no watch', async () => {
    render(<TripScreen {...partner(VIEW.assigned)} />)
    await advance(60_000)

    expectEmptyLine()
    expect(watchPosition).not.toHaveBeenCalled()
  })

  it('without the prop there is no line and the phone is not read at all', async () => {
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
    render(<TripScreen {...makeProps(VIEW.en_route)} />)
    await advance(60_000)

    expect(line()).toBeNull()
    expect(reads).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('stands on the sheet after the drop-off address and before the step bar', async () => {
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()

    const node = line()!
    expect(screen.getByRole('region', { name: 'Trip' })).toContainElement(node)
    const before = screen.getByText('Wenceslas Square')
    expect(node.compareDocumentPosition(before) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    const bar = screen.getByTestId('driver-step-bar')
    expect(node.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// Many screen readers announce only a change inside a region that already exists (review C-IN-07).
describe('the live region is on the sheet before its first sentence (D-07)', () => {
  it('is the same node from before "On my way" to after "Passenger on board"', async () => {
    answers(stepTo('en_route', 'on_site'))
    const { rerender } = render(<TripScreen {...partner(VIEW.assigned)} />)
    await flush()
    const region = line()!
    expectEmptyLine()
    expect(watchPosition).not.toHaveBeenCalled()

    await confirmStep("Yes, I'm on my way")
    expect(line()).toBe(region)
    expect(region.textContent).toBe('Getting your position…')

    await fix()
    expect(line()).toBe(region)
    expect(region.textContent).toBe('Sharing your position with the partner')

    // The refreshed views: the one of the confirmed step, then "I have arrived".
    rerender(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()
    rerender(<TripScreen {...partner(VIEW.on_location)} />)
    await flush()
    answers(stepTo('on_board', 'completed'))
    await confirmStep('Yes, passenger on board')

    expect(line()).toBe(region)
    expectEmptyLine()
    const sent = requestsTo(POSITION_URL).length
    await advance(120_000)
    expect(requestsTo(POSITION_URL)).toHaveLength(sent)
  })

  it('takes a first sentence that is a problem into the region mounted with the sheet', async () => {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true })
    const records: MutationRecord[] = []
    const observer = new MutationObserver((batch) => records.push(...batch))
    observer.observe(document.body, { childList: true, subtree: true })
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()
    records.push(...observer.takeRecords())
    observer.disconnect()

    expect(line()!.textContent).toBe(
      'Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual.',
    )
    // Nodes put into the region itself: it was on the page before its sentence.
    expect(records.some((record) => record.target === line() && record.addedNodes.length > 0)).toBe(true)
  })

  it('is the only thing the line adds: without the prop there is one status role less', async () => {
    const without = render(<TripScreen {...makeProps(VIEW.assigned)} />)
    await flush()
    const others = screen.queryAllByRole('status').length
    expect(line()).toBeNull()
    without.unmount()

    render(<TripScreen {...partner(VIEW.assigned)} />)
    await flush()
    expect(screen.queryAllByRole('status')).toHaveLength(others + 1)
  })
})

// The sentences of the plan, word for word. Compared as literals, not against the component's own map.
const SENTENCES = [
  ['starting', 'Getting your position…'],
  ['sharing', 'Sharing your position with the partner'],
  [
    'denied',
    'Location is off for this app, so your position is not shared with the partner. To turn it on, open your phone settings, find this app or your browser, and allow Location. Your trip steps work as usual.',
  ],
  [
    'unavailable',
    'Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual.',
  ],
  ['paused', 'Sharing was paused while this screen was off or another app was open. Starting again…'],
  ['offline', 'No connection to the office, so your position is not shared right now. It starts again by itself.'],
  [
    'waiting',
    'Your phone has a position, but it is not shared with the partner yet. There is nothing to change on your phone. Sharing starts by itself.',
  ],
] as const

const CALM = ['starting', 'sharing', 'paused'] as const
const PROBLEM = ['denied', 'unavailable', 'offline', 'waiting'] as const

/** Every inline style of the line, as written on the elements. */
const styles = (root: HTMLElement) =>
  [root, ...Array.from(root.querySelectorAll<HTMLElement>('*'))].map((el) => el.getAttribute('style') ?? '').join(' ')

describe('the status line: one sentence per state (D-07)', () => {
  it.each(SENTENCES)('%s reads its sentence in one polite live region', (state, sentence) => {
    render(<PositionStatusLine enabled state={state} />)

    const regions = screen.getAllByRole('status')
    expect(regions).toHaveLength(1)
    expect(regions[0]).toBe(line())
    expect(regions[0]).toHaveAttribute('data-state', state)
    expect(regions[0].textContent).toBe(sentence)
    const icons = regions[0].querySelectorAll('svg')
    expect(icons).toHaveLength(1)
    expect(icons[0]).toHaveAttribute('aria-hidden', 'true')
  })

  it.each(['off', 'denied'] as const)('renders nothing for %s while sharing is not possible', (state) => {
    const { container } = render(<PositionStatusLine enabled={false} state={state} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('at off is one empty region, out of the flow and with none of the looks of the line', () => {
    const { container } = render(<PositionStatusLine enabled state="off" />)

    expect(container.children).toHaveLength(1)
    expect(screen.getAllByRole('status')).toEqual([line()])
    expectEmptyLine()
    expect(line()!.textContent).toBe('')
    // The sheet spaces its children with a gap: only a child taken out of the flow adds none.
    const { style } = line()!
    expect(style.position).toBe('absolute')
    expect(style.width).toBe('1px')
    expect(style.height).toBe('1px')
    expect(style.overflow).toBe('hidden')
    expect(style.clipPath).toBe('inset(50%)')
    expect(style.padding).toBe('0px')
    expect(style.borderWidth).toBe('0px')
    expect(styles(line()!)).not.toMatch(/background|gap|--status-|--admin-/)
  })

  it('at off stays in the accessibility tree: a region that is not rendered is announced as new', () => {
    render(<PositionStatusLine enabled state="off" />)

    expect(line()).not.toHaveAttribute('hidden')
    expect(line()).not.toHaveAttribute('aria-hidden')
    expect(line()!.style.display).not.toBe('none')
    expect(line()!.style.visibility).not.toBe('hidden')
  })

  it.each(SENTENCES)('%s stands in the flow of the sheet', (state) => {
    render(<PositionStatusLine enabled state={state} />)

    const { style } = line()!
    expect(style.display).toBe('flex')
    for (const property of ['position', 'width', 'height', 'overflow', 'clipPath'] as const) {
      expect(style[property]).toBe('')
    }
  })

  it.each(SENTENCES)('keeps the same node from off to %s and back', (state, sentence) => {
    const { rerender } = render(<PositionStatusLine enabled state="off" />)
    const region = line()!

    rerender(<PositionStatusLine enabled state={state} />)
    expect(line()).toBe(region)
    expect(region.textContent).toBe(sentence)
    expect(region.style.position).toBe('')

    rerender(<PositionStatusLine enabled state="off" />)
    expect(line()).toBe(region)
    expectEmptyLine()
    expect(region.style.position).toBe('absolute')
  })

  it('has no colour literal in its source', () => {
    const source = readFileSync(resolve(process.cwd(), 'app/(internal)/driver/trip/[token]/PositionStatusLine.tsx'), 'utf8')
    expect(source).not.toMatch(/#[0-9a-fA-F]{3}|\b(?:rgb|rgba|hsl|hsla|oklch|oklab|color-mix)\(/)
    expect(source).not.toMatch(/(?:color|background)\s*:\s*['"`]?\s*(?:white|black|red|green|blue|gr[ae]y|orange|yellow|purple)\b/)
  })

  it('exports the seven sentences as one map keyed by the state', () => {
    expect(Object.keys(POSITION_LINE_TEXT).sort()).toEqual(SENTENCES.map(([state]) => state).sort())
  })

  it.each(CALM)('%s is calm: muted text, no background', (state) => {
    render(<PositionStatusLine enabled state={state} />)
    const css = styles(line()!)
    expect(css).toContain('var(--admin-text-muted)')
    expect(css).not.toContain('background')
    expect(css).not.toContain('--status-')
  })

  it.each(PROBLEM)('%s is a problem: the amber tokens of the step bar banner', (state) => {
    render(<PositionStatusLine enabled state={state} />)
    const css = styles(line()!)
    expect(css).toContain('background: var(--status-amber-bg)')
    expect(css).toContain('color: var(--status-amber-fg)')
    expect(css).toContain('border-radius: var(--admin-radius-md)')
    expect(css).toContain('padding: 8px 16px')
    expect(css).not.toContain('--admin-text-muted')
  })

  it.each(SENTENCES)('%s uses the driver body size, wraps, and has no colour of its own and no decimal number', (state) => {
    render(<PositionStatusLine enabled state={state} />)
    const css = styles(line()!)
    expect(css).toContain('font-size: var(--driver-fs-body)')
    expect(css).toContain('overflow-wrap: anywhere')
    expect(css).not.toMatch(/#[0-9a-fA-F]{3}|rgb|hsl|\b(white|black|red|green|blue|gr[ae]y|orange|yellow|purple)\b/)
    expect(line()!.textContent).not.toMatch(/\d\.\d/)
  })
})

// ── Task 3: the notice before "On my way", and the steps that never wait ────────

const NOTICE = 'From now until the passenger is on board, your position is shared with the partner, only while this screen is open.'
const UNAVAILABLE =
  'Your phone has no position right now. Sharing starts again by itself when it has one. Your trip steps work as usual.'

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element)
    await vi.advanceTimersByTimeAsync(0)
  })
}
const knob = () => screen.getByRole('button', { name: /Next step/i })
const openStep = () => click(knob())
const notice = () => screen.queryByTestId('driver-position-notice')

async function confirmStep(button: string) {
  await openStep()
  await click(screen.getByRole('button', { name: button }))
}

/** The step requests get `progress`; the position requests get `position` (accepted unless a case says otherwise). */
function answers(progress: () => Promise<Response>, position: () => Promise<Response> = () => json(200, { status: 'accepted' })) {
  fetchMock.mockImplementation((url: string) => (url === POSITION_URL ? position() : progress()))
}
const stepTo = (status: string, nextStep: string | null) => () => json(200, { ok: true, status, nextStep })
const requestsTo = (url: string) => fetchMock.mock.calls.filter((call) => call[0] === url)

async function renderLoaded() {
  const element = await loaderElement()
  render(element)
  await flush()
}

describe('the notice in the "On my way" dialog (D-09)', () => {
  it('stands once, directly after the question; title and buttons are what they were', async () => {
    render(<TripScreen {...partner(VIEW.assigned)} />)
    await openStep()

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getAllByTestId('driver-position-notice')).toHaveLength(1)
    expect(notice()!.tagName).toBe('P')
    expect(notice()!.textContent).toBe(NOTICE)
    expect(notice()!.previousElementSibling?.textContent).toBe('Are you sure you want to move to On my way?')
    expect(notice()!.getAttribute('style')).toContain('color: var(--admin-text-muted)')
    expect(within(dialog).getByRole('heading').textContent).toBe('Confirm: On my way')
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(["Yes, I'm on my way", 'Not yet'])
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Not yet' })).toHaveFocus()
  })

  it.each<[string, string, string | undefined]>([
    ['a partner trip while the switch is off', 'gnet', undefined],
    ['a site trip while the switch is on', 'online', 'on'],
  ])('is absent for %s', async (_name, source, setting) => {
    vi.stubEnv('GNET_POSITION_SHARING', setting as string)
    setUpDb({ booking_source: source, status: 'assigned' })
    await renderLoaded()
    await openStep()

    expect(screen.getByRole('dialog')).toHaveTextContent('Confirm: On my way')
    expect(notice()).toBeNull()
  })

  it('is there for a partner trip while the switch is on, through the loader', async () => {
    vi.stubEnv('GNET_POSITION_SHARING', 'on')
    setUpDb({ status: 'assigned' })
    await renderLoaded()
    await openStep()

    expect(notice()!.textContent).toBe(NOTICE)
  })

  it.each([
    ['I have arrived', VIEW.en_route],
    ['Passenger on board', VIEW.on_location],
    ['Complete trip', VIEW.on_board],
  ])('is absent in the dialog of "%s"', async (label, view) => {
    render(<TripScreen {...partner(view)} />)
    await flush()
    await openStep()

    expect(screen.getByRole('dialog')).toHaveTextContent(`Confirm: ${label}`)
    expect(notice()).toBeNull()
  })

  it('is absent in the help dialog', async () => {
    render(<TripScreen {...partner(VIEW.assigned)} />)
    await click(screen.getByRole('button', { name: 'Help' }))

    expect(screen.getByRole('dialog')).toHaveTextContent('Need help?')
    expect(notice()).toBeNull()
  })

  it('is absent in the no-show dialog', async () => {
    render(
      <TripScreen
        {...partner(VIEW.on_location, { noShow: { availableAt: '2000-01-01T00:00:00Z', requestedAt: null } })}
      />,
    )
    await click(screen.getByRole('button', { name: 'Request no-show' }))

    expect(screen.getByRole('dialog')).toHaveTextContent('Request a no-show')
    expect(notice()).toBeNull()
  })
})

describe('sharing follows the answer to a step, not the next refresh (D-05, D-06)', () => {
  it('starts at once when "On my way" is confirmed, and stays while the refreshed view is late', async () => {
    answers(stepTo('en_route', 'on_site'))
    render(<TripScreen {...partner(VIEW.assigned)} />)
    await flush()
    expect(watchPosition).not.toHaveBeenCalled()

    await confirmStep("Yes, I'm on my way")
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(line()).toHaveAttribute('data-state', 'starting')

    await advance(20_000)
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expect(clearWatch).not.toHaveBeenCalled()
    expect(line()).toHaveAttribute('data-state', 'starting')
  })

  it('stops at once when "Passenger on board" is confirmed, and never starts again from the old view', async () => {
    answers(stepTo('on_board', 'completed'))
    render(<TripScreen {...partner(VIEW.on_location)} />)
    await flush()
    await fix()
    expect(line()).toHaveAttribute('data-state', 'sharing')

    await confirmStep('Yes, passenger on board')
    expect(clearWatch).toHaveBeenCalledTimes(1)
    expectEmptyLine()

    const sent = requestsTo(POSITION_URL).length
    await advance(120_000)
    expect(requestsTo(POSITION_URL)).toHaveLength(sent)
    expect(watchPosition).toHaveBeenCalledTimes(1)
    expectEmptyLine()
  })

  it('follows the view again once it has moved on, so a step the office takes back shares again', async () => {
    answers(stepTo('on_board', 'completed'))
    const { rerender } = render(<TripScreen {...partner(VIEW.on_location)} />)
    await flush()
    await confirmStep('Yes, passenger on board')

    rerender(<TripScreen {...partner(VIEW.on_board)} />)
    await flush()
    expectEmptyLine()

    rerender(<TripScreen {...partner(VIEW.on_location)} />)
    await flush()
    expect(watchPosition).toHaveBeenCalledTimes(2)
    expect(line()).toHaveAttribute('data-state', 'starting')
    expect(line()).toHaveTextContent('Getting your position…')
  })

  it('is off once the completed screen shows', async () => {
    answers(() => json(200, { ok: true, status: 'completed', completedAt: '2026-11-04T11:00:00Z' }))
    render(<TripScreen {...partner(VIEW.on_location)} />)
    await flush()
    await fix()

    await confirmStep('Yes, passenger on board')

    expect(screen.queryByTestId('driver-step-bar')).toBeNull()
    expect(line()).toBeNull()
    expect(clearWatch).toHaveBeenCalledTimes(1)
    const sent = requestsTo(POSITION_URL).length
    await advance(120_000)
    expect(requestsTo(POSITION_URL)).toHaveLength(sent)
    expect(watchPosition).toHaveBeenCalledTimes(1)
  })
})

describe('the steps never wait for a position (D-08)', () => {
  it('sends the step at once and closes the dialog while a position request never settles', async () => {
    answers(stepTo('on_location', 'on_board'), () => new Promise<Response>(() => {}))
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()
    await fix()
    expect(requestsTo(POSITION_URL)).toHaveLength(1)

    await confirmStep('Yes, I have arrived')

    expect(requestsTo(PROGRESS_URL)).toHaveLength(1)
    expect(JSON.parse((requestsTo(PROGRESS_URL)[0][1] as RequestInit).body as string)).toEqual({ step: 'on_site' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Status updated: I have arrived.')).toBeInTheDocument()
    expect(h.refresh).toHaveBeenCalledTimes(1)
  })

  it.each<[string, () => Promise<Response>]>([
    ['the position request is rejected', () => Promise.reject(new TypeError('network'))],
    ['the position answer is a 500', () => json(500, {})],
    ['the position answer is a 400', () => json(400, { error: 'Invalid payload' })],
  ])('leaves the step, the note and Help as they are when %s', async (_name, position) => {
    fetchMock.mockImplementation((url: string, init: RequestInit) => {
      if (url === POSITION_URL) return position()
      const body = JSON.parse(init.body as string) as { step?: string; note?: string }
      return body.note ? json(200, { ok: true }) : json(200, { ok: true, status: 'on_location', nextStep: 'on_board' })
    })
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()
    await fix()
    const bar = screen.getByTestId('driver-step-bar')
    expect(within(bar).queryByRole('status')).toBeNull()
    expect(within(bar).queryByRole('alert')).toBeNull()

    await click(screen.getByRole('button', { name: 'Show trip details' }))
    fireEvent.change(screen.getByLabelText('Note for the office'), { target: { value: 'Running late' } })
    await click(screen.getByRole('button', { name: 'Send note' }))
    expect(screen.getByText('Note sent')).toBeInTheDocument()

    await click(screen.getByRole('button', { name: 'Help' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('Need help?')
    await click(screen.getByRole('button', { name: 'Close' }))

    await confirmStep('Yes, I have arrived')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('Status updated: I have arrived.')).toBeInTheDocument()
    expect(requestsTo(PROGRESS_URL)).toHaveLength(2)
    expect(within(bar).queryByRole('status')).toBeNull()
    expect(within(bar).queryByRole('alert')).toBeNull()
  })

  it.each<[string, () => void]>([
    ['has no geolocation', () => Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true })],
    [
      'throws from watchPosition',
      () =>
        watchPosition.mockImplementation(() => {
          throw new Error('broken')
        }),
    ],
  ])('works in a browser that %s', async (_name, breakIt) => {
    breakIt()
    answers(stepTo('on_location', 'on_board'))
    render(<TripScreen {...partner(VIEW.en_route)} />)
    await flush()

    expect(line()).toHaveAttribute('data-state', 'unavailable')
    expect(line()!.textContent).toBe(UNAVAILABLE)
    await confirmStep('Yes, I have arrived')
    expect(requestsTo(PROGRESS_URL)).toHaveLength(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
