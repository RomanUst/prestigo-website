import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, act, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { formatPragueTime, formatPragueUnlock, DRIVER_STATUS_LABEL } from '@/lib/driver-trip-format'
import { googleMapsDirectionsUrl, wazeNavigationUrl } from '@/lib/driver-nav-url'

const { refreshMock, openHelpPageMock, routeMapProbe } = vi.hoisted(() => ({
  refreshMock: vi.fn(),
  openHelpPageMock: vi.fn(),
  routeMapProbe: {
    props: null as null | {
      height?: number | string
      onRouteInfo?: (km: number, min: number) => void
      onRouteError?: () => void
      stops?: ReadonlyArray<{ lat: number; lng: number }>
      origin?: { lat: number; lng: number } | null
      destination?: { lat: number; lng: number } | null
    },
  },
}))

// The address lookup of a booking stored without coordinates; by default it finds nothing.
const resolveEndpointsMock = vi.hoisted(() => vi.fn())

// RouteMap loads Google Maps; the screen tests only need its props contract.
vi.mock('@/components/booking/RouteMap', () => ({
  default: (props: NonNullable<typeof routeMapProbe.props>) => {
    routeMapProbe.props = props
    return <div data-testid="route-map" role="img" aria-label="Route map" />
  },
  resolveRouteEndpoints: (...args: unknown[]) => resolveEndpointsMock(...args),
}))

const routerPushMock = vi.fn()
const routerReplaceMock = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock, push: routerPushMock, replace: routerReplaceMock }),
  // The loader tests (Phase 98) import the real loader, whose libraries build navigation helpers from these.
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  usePathname: () => '/',
}))

// 87-UAT gap 3: the hard navigation to the help page is observed, not performed.
vi.mock('@/lib/driver-help-contract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/driver-help-contract')>()
  return { ...actual, openDriverHelpPage: openHelpPageMock }
})

import TripCompleted from '@/app/(internal)/driver/trip/[token]/TripCompleted'
import InvalidTripLinkView from '@/app/(internal)/driver/trip/[token]/InvalidTripLinkView'
import { BUSINESS_TEL_URL, BUSINESS_PHONE_DISPLAY } from '@/lib/contact-channels'
import TripScreen, { type TripScreenProps } from '@/app/(internal)/driver/trip/[token]/TripScreen'
import SlideToAdvance from '@/app/(internal)/driver/trip/[token]/SlideToAdvance'
import type { DriverReservationView } from '@/lib/reservation-content'
import { createFakeReservationDb } from './helpers/fake-reservation-db'

// Phase 98 (98-13): the loader tests below run the real TripScreenForToken against a recording stand-in database.
const h98 = vi.hoisted(() => ({
  db: null as unknown as { client: unknown },
  loadStopsSafe: vi.fn(),
  getNoShowThresholds: vi.fn(),
  getStartGate: vi.fn(),
  getNoShowView: vi.fn(),
}))
vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => h98.db.client }))
vi.mock('@/lib/booking-stops', () => ({ loadStopsSafe: h98.loadStopsSafe }))
vi.mock('@/lib/start-gate', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/start-gate')>()),
  getStartGate: h98.getStartGate,
}))
vi.mock('@/lib/no-show', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show')>()),
  getNoShowView: h98.getNoShowView,
}))
vi.mock('@/lib/no-show-wait', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/no-show-wait')>()),
  getNoShowThresholds: h98.getNoShowThresholds,
}))

const TOKEN = 'a0000004-0000-4000-8000-000000000004'

// Phase 96 (96-11): the one gated driver view. By default the phone window is open and Alice has one number.
type OkReservation = Extract<DriverReservationView, { ok: true }>
function makeReservation(overrides: Partial<OkReservation> = {}): OkReservation {
  return {
    ok: true,
    isPartner: false,
    passengers: [{ name: 'Alice Smith', phones: ['+420123456789'] }],
    hasPhones: true,
    phonesUnlockAt: null,
    nameSign: null,
    passengerCount: 1,
    notes: [],
    airport: { pickup: null, dropoff: null },
    bookedMinutes: null,
    ...overrides,
  }
}

function makeProps(
  overrides: Partial<TripScreenProps['view']> = {},
  noShow: Partial<TripScreenProps['noShow']> = {},
): TripScreenProps {
  return {
    token: TOKEN,
    view: { status: 'assigned', nextStep: 'en_route', lockReason: null, unlocksAt: null, ...overrides },
    trip: {
      bookingReference: 'PRG-100',
      pickupDate: '2026-11-04',
      pickupTime: '10:00',
      originAddress: 'Prague Airport',
      destinationAddress: 'Wenceslas Square',
      origin: { lat: 50.1, lng: 14.26 },
      destination: { lat: 50.08, lng: 14.42 },
      passengerName: 'Alice Smith',
      reservation: makeReservation(),
      vehicleLabel: 'Business Class',
      vehicle: { make: 'Mercedes-Benz', model: 'E-Class', colour: 'Black', plate: '1AB 2345' },
      driverName: 'John Driver',
      flight: null,
      distanceKm: 12.4,
      landing: null,
      freeWaitUntil: null,
      stops: [],
    },
    initialNote: null,
    noShow: { availableAt: null, requestedAt: null, ...noShow },
  }
}

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  routeMapProbe.props = null
  resolveEndpointsMock.mockReset()
  resolveEndpointsMock.mockResolvedValue(null)
  refreshMock.mockClear()
  openHelpPageMock.mockClear()
  routerPushMock.mockClear()
  routerReplaceMock.mockClear()
  window.sessionStorage.clear()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function knob() {
  return screen.getByRole('button', { name: /Next step|Too early|Waiting/i })
}

describe('lib/driver-trip-format', () => {
  it('formatPragueTime returns the Prague wall clock across the DST change of 2026-10-25', () => {
    expect(formatPragueTime('2026-10-24T05:15:00Z')).toBe('07:15') // CEST, UTC+2
    expect(formatPragueTime('2026-10-26T05:15:00Z')).toBe('06:15') // CET, UTC+1
    expect(formatPragueTime('2026-10-25T00:30:00Z')).toBe('02:30') // CEST, before the change
    expect(formatPragueTime('2026-10-25T01:30:00Z')).toBe('02:30') // CET, after the change
  })

  it('formatPragueUnlock says "Unlocks at" on the same Prague day', () => {
    const now = Date.parse('2026-11-04T04:00:00Z')
    expect(formatPragueUnlock('2026-11-04T05:15:00Z', now)).toBe('Unlocks at 06:15')
  })

  it('formatPragueUnlock names the day when the unlock is on another Prague day', () => {
    const now = Date.parse('2026-11-03T20:00:00Z')
    expect(formatPragueUnlock('2026-11-04T05:15:00Z', now)).toBe('Unlocks on Wed 4 Nov at 06:15')
  })

  it('uses the Prague day, not the UTC day (23:30Z is already tomorrow in Prague)', () => {
    const now = Date.parse('2026-11-03T22:30:00Z') // 23:30 Prague, 3 Nov
    expect(formatPragueUnlock('2026-11-03T23:30:00Z', now)).toBe('Unlocks on Wed 4 Nov at 00:30')
  })

  it('has the status labels of the UI-SPEC', () => {
    expect(DRIVER_STATUS_LABEL).toMatchObject({
      assigned: 'Assigned',
      en_route: 'En route',
      on_location: 'On site',
      on_board: 'On board',
      confirmed: 'Confirmed',
      pending: 'Pending',
      unpaid: 'Unpaid',
    })
  })
})

describe('SlideToAdvance', () => {
  it('ready: shows the label and a role=button knob that activates on Enter and Space', async () => {
    const onActivate = vi.fn()
    const user = userEvent.setup()
    render(<SlideToAdvance label="On my way" state="ready" onActivate={onActivate} />)
    expect(screen.getByText('On my way')).toBeInTheDocument()
    const k = screen.getByRole('button', { name: 'Next step: On my way. Double tap to confirm.' })
    expect(k).not.toHaveAttribute('aria-disabled', 'true')
    k.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onActivate).toHaveBeenCalledTimes(2)
  })

  it('awaiting-confirm shows "Confirm to continue"', () => {
    render(<SlideToAdvance label="On my way" state="awaiting-confirm" onActivate={vi.fn()} />)
    expect(screen.getByText('Confirm to continue')).toBeInTheDocument()
  })

  it('submitting shows "Saving…", aria-busy and ignores Enter and Space', async () => {
    const onActivate = vi.fn()
    const user = userEvent.setup()
    const { container } = render(<SlideToAdvance label="On my way" state="submitting" onActivate={onActivate} />)
    expect(screen.getByText('Saving…')).toBeInTheDocument()
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
    const k = screen.getByRole('button')
    k.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onActivate).not.toHaveBeenCalled()
  })

  it.each([
    ['locked-early', 'Too early to start', 'Unlocks at 06:15'],
    ['locked-waiting', 'Waiting for the office', 'The office has not released this trip yet.'],
  ] as const)('%s renders both lines, aria-disabled and never activates', async (state, line1, line2) => {
    const onActivate = vi.fn()
    const user = userEvent.setup()
    const { container } = render(
      <SlideToAdvance label={line1} secondaryLine={line2} state={state} onActivate={onActivate} />,
    )
    expect(screen.getByText(line1)).toBeInTheDocument()
    expect(screen.getByText(line2)).toBeInTheDocument()
    expect(container.querySelector('svg.lucide-lock')).not.toBeNull()
    const k = screen.getByRole('button')
    expect(k).toHaveAttribute('aria-disabled', 'true')
    k.focus()
    await user.keyboard('{Enter}')
    await user.keyboard(' ')
    expect(onActivate).not.toHaveBeenCalled()
  })
})

describe('TripScreen: one next step', () => {
  it('shows exactly one control labelled with the next step only and no Back control', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByText('On my way')).toBeInTheDocument()
    for (const other of ['I have arrived', 'Passenger on board', 'Complete trip']) {
      expect(screen.queryByText(other)).not.toBeInTheDocument()
    }
    expect(screen.queryByRole('button', { name: /back/i })).not.toBeInTheDocument()
    expect(screen.getByText('PRESTIGO')).toBeInTheDocument()
  })

  it('shows the current status badge and the pickup address and time', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByText('Assigned')).toBeInTheDocument()
    expect(screen.getByText('10:00')).toBeInTheDocument()
    expect(screen.getByText('Prague Airport')).toBeInTheDocument()
    expect(screen.getByText('Wenceslas Square')).toBeInTheDocument()
  })

  it('renders no price, amount or currency on a non-cash trip (Phase 89: an amount only for cash, see the cash blocks below)', () => {
    const { container } = render(<TripScreen {...makeProps()} />)
    expect(container.textContent ?? '').not.toMatch(/€|EUR|CZK|\bprice\b|amount/i)
  })

  it('shows the next label that the server view dictates after a refresh', () => {
    const { rerender } = render(<TripScreen {...makeProps()} />)
    rerender(<TripScreen {...makeProps({ status: 'en_route', nextStep: 'on_site' })} />)
    expect(screen.getByText('I have arrived')).toBeInTheDocument()
    expect(screen.getByText('En route')).toBeInTheDocument()
    expect(screen.queryByText('On my way')).not.toBeInTheDocument()
  })
})

describe('TripScreen: locked states', () => {
  it('before the unlock instant: "Too early to start" with the unlock time, aria-disabled, no dialog', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T04:00:00Z'))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ lockReason: 'too_early', unlocksAt: '2026-11-04T05:15:00Z' })} />)
    expect(screen.getByText('Too early to start')).toBeInTheDocument()
    expect(screen.getByText('Unlocks at 06:15')).toBeInTheDocument()
    const k = knob()
    expect(k).toHaveAttribute('aria-disabled', 'true')
    k.focus()
    await user.keyboard('{Enter}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('another Prague day: "Unlocks on Wed 4 Nov at 06:15"', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-03T12:00:00Z'))
    render(<TripScreen {...makeProps({ lockReason: 'too_early', unlocksAt: '2026-11-04T05:15:00Z' })} />)
    expect(screen.getByText('Unlocks on Wed 4 Nov at 06:15')).toBeInTheDocument()
  })

  it.each(['confirmed', 'pending', 'unpaid'])('%s shows "Waiting for the office"', (status) => {
    render(<TripScreen {...makeProps({ status, nextStep: null, lockReason: 'waiting' })} />)
    expect(screen.getByText('Waiting for the office')).toBeInTheDocument()
    expect(knob()).toHaveAttribute('aria-disabled', 'true')
  })
})

describe('TripScreen: confirm then POST', () => {
  it('Enter opens the dialog and sends nothing until the primary button is pressed', async () => {
    fetchMock.mockReturnValue(jsonResponse(200, { ok: true, status: 'en_route', nextStep: 'on_site' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)

    knob().focus()
    await user.keyboard('{Enter}')

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveAttribute('aria-modal', 'true')
    expect(within(dialog).getByText('Confirm: On my way')).toBeInTheDocument()
    expect(within(dialog).getByText(/Are you sure you want to move to/)).toBeInTheDocument()
    expect(screen.getByText('Confirm to continue')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: "Yes, I'm on my way" }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ step: 'en_route' })
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Status updated: On my way.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('"Not yet" closes the dialog with no request and the knob returns to ready', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    knob().focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('button', { name: 'Not yet' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Not yet' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText('On my way')).toBeInTheDocument()
    expect(screen.queryByText('Confirm to continue')).not.toBeInTheDocument()
  })

  it('Escape closes the dialog with no request', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    knob().focus()
    await user.keyboard('{Enter}')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('the final step adds the irreversible-warning paragraph', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} />)
    knob().focus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('Confirm: Complete trip')).toBeInTheDocument()
    expect(
      screen.getByText('You cannot undo this. If a step is wrong, the office can fix it.'),
    ).toBeInTheDocument()
  })

  it('a 409 step_conflict closes the dialog and shows the conflict banner with the server status', async () => {
    fetchMock.mockReturnValue(
      jsonResponse(409, { ok: false, error: 'step_conflict', status: 'on_location', nextStep: 'on_board' }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    knob().focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))

    await waitFor(() =>
      expect(
        screen.getByText('The office has updated this trip (On site). Showing the latest step.'),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(refreshMock).toHaveBeenCalled()
  })

  it('a 409 too_early shows the too-early banner with the unlock time', async () => {
    fetchMock.mockReturnValue(
      jsonResponse(409, {
        ok: false,
        error: 'too_early',
        status: 'assigned',
        nextStep: 'en_route',
        unlocksAt: '2026-11-04T05:15:00Z',
      }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    knob().focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))

    await waitFor(() =>
      expect(screen.getByText('Too early to start. This step unlocks at 06:15.')).toBeInTheDocument(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('does not send a second request while the first is in flight', async () => {
    let resolve!: (r: Response) => void
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    knob().focus()
    await user.keyboard('{Enter}')
    const primary = screen.getByRole('button', { name: "Yes, I'm on my way" })
    await user.click(primary)
    await user.keyboard('{Enter}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, status: 'en_route', nextStep: 'on_site' }) } as Response)
    })
  })
})

async function openStepDialog(user: ReturnType<typeof userEvent.setup>) {
  knob().focus()
  await user.keyboard('{Enter}')
}

describe('TripScreen: completing the trip in session (D-17)', () => {
  const completedResponse = {
    ok: true,
    status: 'completed',
    nextStep: null,
    completedAt: '2026-11-04T09:41:00Z',
  }

  it('swaps to "Trip completed" with Booking, Date and Completed at only', async () => {
    fetchMock.mockReturnValue(jsonResponse(200, completedResponse))
    const user = userEvent.setup()
    const { container } = render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: 'Yes, complete trip' }))

    await waitFor(() => expect(screen.getByText('Trip completed')).toBeInTheDocument())
    expect(screen.getByText('Thank you. This trip is closed.')).toBeInTheDocument()
    expect(screen.getByText('Booking')).toBeInTheDocument()
    expect(screen.getByText('PRG-100')).toBeInTheDocument()
    expect(screen.getByText('Date')).toBeInTheDocument()
    expect(screen.getByText('Wed 4 Nov 2026')).toBeInTheDocument()
    expect(screen.getByText('Completed at')).toBeInTheDocument()
    expect(screen.getByText('10:41')).toBeInTheDocument() // 09:41Z = 10:41 CET

    const text = container.textContent ?? ''
    for (const secret of ['Alice', 'Smith', '+420123456789', 'Prague Airport', 'Wenceslas Square', 'Mercedes']) {
      expect(text).not.toContain(secret)
    }
    // non-cash trip: no amount unless cash (the cash trip is covered by the Phase 89 blocks at the end of this file)
    expect(text).not.toMatch(/€|EUR|CZK|\bprice\b|amount/i)
    // The closed link would answer "completed" (details hidden) on a refresh, which drops the summary.
    expect(refreshMock).not.toHaveBeenCalled()
  })
})

describe('TripCompleted and InvalidTripLinkView', () => {
  it('reopened variant has the heading, the body and no summary card', () => {
    const { container } = render(<TripCompleted variant="reopened" />)
    expect(screen.getByText('Trip completed')).toBeInTheDocument()
    expect(screen.getByText('Thank you. This trip is closed.')).toBeInTheDocument()
    expect(screen.queryByText('Booking')).not.toBeInTheDocument()
    expect(screen.queryByText('Completed at')).not.toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(/€|EUR|CZK/)
  })

  it('both completed variants link to the office phone', () => {
    const { unmount } = render(<TripCompleted variant="reopened" />)
    expect(screen.getByRole('link', { name: 'Call the office' })).toHaveAttribute('href', BUSINESS_TEL_URL)
    unmount()
    render(
      <TripCompleted
        variant="in-session"
        summary={{ bookingReference: 'PRG-1', pickupDate: '2026-11-04', completedAt: '2026-11-04T09:41:00Z' }}
      />,
    )
    expect(screen.getByRole('link', { name: 'Call the office' })).toHaveAttribute('href', BUSINESS_TEL_URL)
  })

  it('the cabinet gets a way back to the ride list; the token page has none', () => {
    const { unmount } = render(<TripCompleted variant="reopened" backHref="/driver/rides" />)
    expect(screen.getByRole('link', { name: 'Back to my rides' })).toHaveAttribute('href', '/driver/rides')
    unmount()
    render(<TripCompleted variant="reopened" />)
    expect(screen.queryByRole('link', { name: 'Back to my rides' })).not.toBeInTheDocument()
  })

  it('ended view has both lines and the office phone link', () => {
    render(<InvalidTripLinkView />)
    expect(screen.getByText('This trip link is no longer active.')).toBeInTheDocument()
    expect(screen.getByText(/If you think this is a mistake, call the office\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Call the office' })).toHaveAttribute('href', BUSINESS_TEL_URL)
  })
})

describe('TripScreen: Help (D-18)', () => {
  it('has a Help button in the header and no Back control', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByRole('button', { name: /^Help$/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /back/i })).not.toBeInTheDocument()
  })

  it('opens "Need help?" with the chat button, a tel: link and returns focus to Help on Close', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    const help = screen.getByRole('button', { name: /^Help$/ })
    await user.click(help)

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Need help?')).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        'Chat with the office or call if you cannot find the passenger, the trip details look wrong, or a step was tapped by mistake.',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Chat with the office' })).toBeEnabled()
    expect(within(dialog).getByRole('link', { name: /Call the office/ })).toHaveAttribute('href', BUSINESS_TEL_URL)
    expect(within(dialog).getByText(BUSINESS_PHONE_DISPLAY)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(help).toHaveFocus()
  })

  it('Escape closes the help dialog', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: /^Help$/ }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  describe('Chat with the office (87-UAT gap 3)', () => {
    const DRIVER_ID = 'a0000002-0000-4000-8000-000000000002'
    const HELP_CONFIG = {
      enabled: true,
      baseUrl: 'https://chat.example.test',
      websiteToken: 'site-token',
      user: {
        identifier: `driver:${DRIVER_ID}`,
        identifierHash: 'a'.repeat(64),
        name: 'Ivan Petrov (driver)',
        email: null,
        phone: null,
      },
      conversation: { chat_role: 'driver', driver_trip_ref: 'PRG-100' },
    }

    async function openHelpDialog() {
      const user = userEvent.setup()
      render(<TripScreen {...makeProps()} />)
      await user.click(screen.getByRole('button', { name: /^Help$/ }))
      return { user, dialog: screen.getByRole('dialog') }
    }

    it('sends exactly one POST to the help route, stores the config and navigates with a full page load', async () => {
      fetchMock.mockImplementation(() => jsonResponse(200, HELP_CONFIG))
      const { user, dialog } = await openHelpDialog()
      expect(fetchMock).not.toHaveBeenCalled()

      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))

      await waitFor(() => expect(openHelpPageMock).toHaveBeenCalledTimes(1))
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls[0][0]).toBe(`/api/driver/trip/${TOKEN}/help`)
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' })
      expect(JSON.parse(window.sessionStorage.getItem('prestigo_driver_help') ?? 'null')).toEqual(HELP_CONFIG)
      expect(routerPushMock).not.toHaveBeenCalled()
      expect(routerReplaceMock).not.toHaveBeenCalled()
    })

    it('shows "Opening chat…" disabled and aria-busy while the request is pending', async () => {
      fetchMock.mockImplementation(() => new Promise(() => {}))
      const { user, dialog } = await openHelpDialog()

      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))

      const busy = await within(dialog).findByRole('button', { name: /Opening chat/ })
      expect(busy).toBeDisabled()
      expect(busy).toHaveAttribute('aria-busy', 'true')
      expect(openHelpPageMock).not.toHaveBeenCalled()
    })

    const CHAT_ERROR_LINE = 'Chat is not available right now. Call the office instead.'

    it.each([
      ['200 { enabled: false }', () => jsonResponse(200, { enabled: false })],
      ['429', () => jsonResponse(429, { error: 'rate_limited' })],
      ['a rejected fetch', () => Promise.reject(new Error('network'))],
    ])('%s shows the error line, "Try chat again" and keeps the call link', async (_label, answer) => {
      fetchMock.mockImplementation(answer)
      const { user, dialog } = await openHelpDialog()

      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))

      expect(await within(dialog).findByText(CHAT_ERROR_LINE)).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: 'Try chat again' })).toBeEnabled()
      expect(within(dialog).getByRole('link', { name: /Call the office/ })).toHaveAttribute('href', BUSINESS_TEL_URL)
      expect(openHelpPageMock).not.toHaveBeenCalled()
      expect(window.sessionStorage.getItem('prestigo_driver_help')).toBeNull()
    })

    it('a request that never resolves ends in the error line after 10 s', async () => {
      vi.useFakeTimers()
      fetchMock.mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          }),
      )
      render(<TripScreen {...makeProps()} />)
      fireEvent.click(screen.getByRole('button', { name: /^Help$/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Chat with the office' }))
      expect(screen.getByRole('button', { name: /Opening chat/ })).toBeDisabled()

      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_500)
      })

      expect(screen.getByText(CHAT_ERROR_LINE)).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try chat again' })).toBeEnabled()
      expect(openHelpPageMock).not.toHaveBeenCalled()
    })

    it('400 invalid_token closes the dialog and refreshes into the ended view', async () => {
      fetchMock.mockImplementation(() => jsonResponse(400, { error: 'invalid_token' }))
      const { user, dialog } = await openHelpDialog()

      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))

      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      expect(refreshMock).toHaveBeenCalledTimes(1)
      expect(openHelpPageMock).not.toHaveBeenCalled()
    })

    it('Escape and a scrim click do not close the dialog while opening', async () => {
      fetchMock.mockImplementation(() => new Promise(() => {}))
      const { user, dialog } = await openHelpDialog()
      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))
      await within(dialog).findByRole('button', { name: /Opening chat/ })

      await user.keyboard('{Escape}')
      expect(screen.getByRole('dialog')).toBeInTheDocument()
      const scrim = dialog.parentElement as HTMLElement
      await user.click(scrim)
      expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('after an error Close works and returns focus to Help', async () => {
      fetchMock.mockImplementation(() => jsonResponse(429, {}))
      const { user, dialog } = await openHelpDialog()
      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))
      await within(dialog).findByText(CHAT_ERROR_LINE)

      await user.click(within(dialog).getByRole('button', { name: 'Close' }))

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Help$/ })).toHaveFocus()
    })

    it('reopening the dialog after an error starts from "Chat with the office" again', async () => {
      fetchMock.mockImplementation(() => jsonResponse(429, {}))
      const { user, dialog } = await openHelpDialog()
      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))
      await within(dialog).findByText(CHAT_ERROR_LINE)
      await user.click(within(dialog).getByRole('button', { name: 'Close' }))

      await user.click(screen.getByRole('button', { name: /^Help$/ }))
      const again = screen.getByRole('dialog')
      expect(within(again).getByRole('button', { name: 'Chat with the office' })).toBeEnabled()
      expect(within(again).queryByText(CHAT_ERROR_LINE)).not.toBeInTheDocument()
    })

    it('the chat button and the call link are at least 48px high', async () => {
      const { dialog } = await openHelpDialog()
      const chat = within(dialog).getByRole('button', { name: 'Chat with the office' })
      const call = within(dialog).getByRole('link', { name: /Call the office/ })
      expect(chat.style.minHeight).toBe('48px')
      expect(call.style.minHeight).toBe('48px')
    })

    it('a 200 with an invalid config stores nothing and shows the error line with the call link', async () => {
      fetchMock.mockImplementation(() => jsonResponse(200, { enabled: true, baseUrl: 'http://x', websiteToken: '' }))
      const { user, dialog } = await openHelpDialog()

      await user.click(within(dialog).getByRole('button', { name: 'Chat with the office' }))

      expect(await within(dialog).findByText('Chat is not available right now. Call the office instead.')).toBeInTheDocument()
      expect(window.sessionStorage.getItem('prestigo_driver_help')).toBeNull()
      expect(openHelpPageMock).not.toHaveBeenCalled()
      expect(within(dialog).getByRole('link', { name: /Call the office/ })).toHaveAttribute('href', BUSINESS_TEL_URL)
    })
  })
})

describe('ConfirmStepDialog behaviour', () => {
  it('starts on "Not yet" and Tab cycles inside the dialog', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    const primary = screen.getByRole('button', { name: "Yes, I'm on my way" })
    const notYet = screen.getByRole('button', { name: 'Not yet' })
    expect(notYet).toHaveFocus()
    await user.tab()
    expect(primary).toHaveFocus()
    await user.tab()
    expect(notYet).toHaveFocus()
    await user.tab({ shift: true })
    expect(primary).toHaveFocus()
  })

  it('while submitting both buttons are disabled and Escape does nothing', async () => {
    fetchMock.mockReturnValue(new Promise<Response>(() => {}))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))

    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(within(dialog).getByText('Saving…')).toBeInTheDocument())
    for (const b of within(dialog).getAllByRole('button')) expect(b).toBeDisabled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('a network error keeps the dialog open with an alert and "Try again", which re-sends once', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'Could not save this step. Your trip was not changed. Check your connection and try again.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockReturnValueOnce(jsonResponse(200, { ok: true, status: 'en_route', nextStep: 'on_site' }))
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(refreshMock).toHaveBeenCalledTimes(1)
  })

  it('a 500 behaves like a network error', async () => {
    fetchMock.mockReturnValue(jsonResponse(500, { ok: false, error: 'update_failed' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save this step.')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a 429 closes the dialog and shows the rate-limit banner', async () => {
    fetchMock.mockReturnValue(jsonResponse(429, { error: 'Too many requests' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))
    expect(await screen.findByText('Too many taps. Wait a moment and try again.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a 400 invalid_token refreshes the page (it will render the ended view)', async () => {
    fetchMock.mockReturnValue(jsonResponse(400, { error: 'invalid_token' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await openStepDialog(user)
    await user.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))
    await waitFor(() => expect(refreshMock).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('an info banner clears after 8 seconds', async () => {
    // fake timers + user-event deadlock (RTL's async wrapper awaits a faked setTimeout), so fireEvent here
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    fetchMock.mockReturnValue(
      jsonResponse(409, { ok: false, error: 'step_conflict', status: 'on_location', nextStep: 'on_board' }),
    )
    render(<TripScreen {...makeProps()} />)
    fireEvent.keyDown(knob(), { key: 'Enter' })
    fireEvent.click(screen.getByRole('button', { name: "Yes, I'm on my way" }))
    const text = 'The office has updated this trip (On site). Showing the latest step.'
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByText(text)).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(7000)
    })
    expect(screen.getByText(text)).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(1500)
    })
    expect(screen.queryByText(text)).not.toBeInTheDocument()
  })
})

describe('TripScreen: landing, free waiting and stops (Phase 91, STOP-04, STOP-05)', () => {
  function airportProps(): TripScreenProps {
    const props = makeProps()
    props.trip.pickupTime = '14:30'
    props.trip.landing = { date: '2027-06-10', time: '14:00', offsetMin: 30 }
    props.trip.freeWaitUntil = '15:30'
    props.trip.stops = [
      { position: 1, address: 'Karlovy Vary', waitMinutes: 45, lat: 50.23, lng: 12.87 },
      { position: 2, address: 'Plzen', waitMinutes: 0, lat: 49.74, lng: 13.37 },
    ]
    return props
  }

  function openSheet() {
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
  }

  it('shows landing, pickup, free waiting until and every stop with its wait', () => {
    render(<TripScreen {...airportProps()} />)
    openSheet()
    expect(screen.getByText('Landing 14:00')).toBeInTheDocument()
    expect(screen.getByText('Pickup 14:30')).toBeInTheDocument()
    expect(screen.getByText('Free waiting until 15:30')).toBeInTheDocument()
    expect(screen.getByText('Stop 1')).toBeInTheDocument()
    expect(screen.getByText('Karlovy Vary')).toBeInTheDocument()
    expect(screen.getByText('wait 45 min')).toBeInTheDocument()
    expect(screen.getByText('Stop 2')).toBeInTheDocument()
    expect(screen.getByText('no waiting')).toBeInTheDocument()
  })

  it('lists the stops in position order as given and carries no euro sign or amount', () => {
    const { container } = render(<TripScreen {...airportProps()} />)
    openSheet()
    const text = container.textContent ?? ''
    expect(text.indexOf('Stop 1')).toBeLessThan(text.indexOf('Stop 2'))
    expect(text).not.toMatch(/€|EUR|CZK|\bfee\b|\bprice\b|amount/i)
  })

  it('without landing and stops renders no Arrival or Stop rows (exactly as before), the free waiting row is optional', () => {
    render(<TripScreen {...makeProps()} />)
    openSheet()
    expect(screen.queryByText('Arrival')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Stop \d/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Free waiting until/)).not.toBeInTheDocument()
  })
})

describe('TripScreen: map gets the stops (Phase 91, STOP-01)', () => {
  it('passes the stops that have coordinates to the map, in order', () => {
    const props = makeProps()
    props.trip.stops = [
      { position: 1, address: 'Karlovy Vary', waitMinutes: 45, lat: 50.23, lng: 12.87 },
      { position: 2, address: 'No coordinates', waitMinutes: 0, lat: null, lng: null },
      { position: 3, address: 'Plzen', waitMinutes: 0, lat: 49.74, lng: 13.37 },
    ]
    render(<TripScreen {...props} />)
    expect(routeMapProbe.props?.stops).toEqual([
      { lat: 50.23, lng: 12.87 },
      { lat: 49.74, lng: 13.37 },
    ])
  })

  it('passes an empty stops list for a booking without stops', () => {
    render(<TripScreen {...makeProps()} />)
    expect(routeMapProbe.props?.stops ?? []).toEqual([])
  })
})

describe('TripScreen: passenger card, map and navigation (D-18)', () => {
  // Passenger contact moved into the expanded sheet (owner 2026-11-03, after the 87 UAT).
  function openSheet() {
    fireEvent.click(screen.getByRole('button', { name: 'Show trip details' }))
  }

  it('collapsed: the card above the map shows only the passenger name, no phone, vehicle or buttons', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByText('Passenger')).toBeInTheDocument()
    expect(screen.getByText('Alice Smith')).toBeInTheDocument()
    expect(screen.queryByText('+420123456789')).not.toBeInTheDocument()
    expect(screen.queryByText(/Business Class/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Call / })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Message / })).not.toBeInTheDocument()
  })

  it('expanded: passenger name and phone, booking, driver, vehicle class and vehicle rows', () => {
    render(<TripScreen {...makeProps()} />)
    openSheet()
    expect(screen.getAllByText('Passenger')).toHaveLength(1)
    expect(screen.getByText('Passengers')).toBeInTheDocument()
    expect(screen.getAllByText('Alice Smith')).toHaveLength(2)
    expect(screen.getByText('+420123456789')).toBeInTheDocument()
    expect(screen.getByText('PRG-100')).toBeInTheDocument()
    expect(screen.getByText('Driver')).toBeInTheDocument()
    expect(screen.getByText('John Driver')).toBeInTheDocument()
    expect(screen.getByText('Vehicle class')).toBeInTheDocument()
    expect(screen.getByText('Business Class')).toBeInTheDocument()
    expect(screen.getByText('Vehicle')).toBeInTheDocument()
    expect(screen.getByText('Mercedes-Benz E-Class, Black')).toBeInTheDocument()
    expect(screen.getByText('1AB 2345')).toBeInTheDocument()
    // the collapsed line sits under the pickup date
    expect(screen.getByTestId('driver-vehicle-line')).toHaveTextContent('Mercedes-Benz E-Class \u00b7 1AB 2345')
  })

  it('expanded: no Driver row without a driver name; no vehicle shows the ask-the-office text and no collapsed line', () => {
    const props = makeProps()
    props.trip.vehicle = null
    props.trip.driverName = null
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getByText('Business Class')).toBeInTheDocument()
    expect(screen.queryByText('Driver')).not.toBeInTheDocument()
    expect(screen.getByText('Vehicle')).toBeInTheDocument()
    expect(screen.getByText('Not chosen yet. Ask the office.')).toBeInTheDocument()
    expect(screen.queryByTestId('driver-vehicle-line')).not.toBeInTheDocument()
  })

  it('the vehicle is display only: no control to change it (D-08)', () => {
    render(<TripScreen {...makeProps()} />)
    openSheet()
    const row = screen.getByTestId('driver-vehicle-row')
    expect(row.querySelector('button, a, input, select')).toBeNull()
  })

  it('renders one SMS and one Call link per number with named aria-labels and 48px targets (D-01)', () => {
    render(<TripScreen {...makeProps()} />)
    openSheet()
    const call = screen.getByRole('link', { name: 'Call Alice Smith, +420123456789' })
    expect(call).toHaveAttribute('href', 'tel:+420123456789')
    expect(call).toHaveStyle({ minWidth: '48px', minHeight: '48px' })
    expect(call).toHaveAttribute('data-driver-focus')
    const sms = screen.getByRole('link', { name: 'Message Alice Smith, +420123456789' })
    expect(sms).toHaveAttribute('href', 'sms:+420123456789')
    expect(sms).toHaveStyle({ minWidth: '48px', minHeight: '48px' })
    expect(screen.getByTestId('driver-passengers')).toBeInTheDocument()
  })

  it('a passenger whose name is missing gets Call {number} / Message {number}', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({ passengers: [{ name: null, phones: ['+420 111 222 333'] }] })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getByRole('link', { name: 'Call +420 111 222 333' })).toHaveAttribute('href', 'tel:+420111222333')
    expect(screen.getByRole('link', { name: 'Message +420 111 222 333' })).toHaveAttribute('href', 'sms:+420111222333')
    expect(screen.getByText('Name not given')).toBeInTheDocument()
  })

  it('strips spaces and punctuation from the tel: and sms: number', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({ passengers: [{ name: 'Alice Smith', phones: ['+420 123-456 789'] }] })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getByRole('link', { name: /^Call Alice Smith/ })).toHaveAttribute('href', 'tel:+420123456789')
    expect(screen.getByRole('link', { name: /^Message Alice Smith/ })).toHaveAttribute('href', 'sms:+420123456789')
    expect(screen.getByText('+420 123-456 789')).toBeInTheDocument()
  })

  it('one row per number, each with its own pair, for every passenger (zero-one-many)', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({
      passengerCount: 2,
      passengers: [
        { name: 'Eva Stone', phones: ['+420111111111', '+420222222222'] },
        { name: 'Adam Stone', phones: ['+420333333333'] },
      ],
    })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getAllByRole('link', { name: /^Call / })).toHaveLength(3)
    expect(screen.getAllByRole('link', { name: /^Message / })).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Call Eva Stone, +420222222222' })).toHaveAttribute('href', 'tel:+420222222222')
    expect(screen.getByText('2 passengers')).toBeInTheDocument()
  })

  it('before the window (no phones key): no number, no tel: or sms: link, one hint line (D-05, T-96-22)', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({
      passengers: [{ name: 'Eva Stone' }, { name: 'Adam Stone' }],
      passengerCount: 2,
      hasPhones: true,
      phonesUnlockAt: '13:30',
    })
    const { container } = render(<TripScreen {...props} />)
    openSheet()
    expect(container.querySelector('a[href^="tel:"], a[href^="sms:"]')).toBeNull()
    expect(container.innerHTML).not.toMatch(/\+420|tel:|sms:/)
    const hint = screen.getByTestId('driver-phone-hint')
    expect(hint).toHaveTextContent('Phone appears at 13:30, one hour before pickup.')
    expect(screen.getAllByText(/Phone appears at/)).toHaveLength(1)
    expect(screen.queryByText('Phone not given')).not.toBeInTheDocument()
  })

  it('a passenger with phones [] inside the window shows Phone not given and no buttons (D-04)', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({
      passengerCount: 2,
      passengers: [
        { name: 'Eva Stone', phones: ['+420111111111'] },
        { name: 'Adam Stone', phones: [] },
      ],
    })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getAllByText('Phone not given')).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: /^Call / })).toHaveLength(1)
    expect(screen.queryByText(/No phone number was given/)).not.toBeInTheDocument()
  })

  it.each([
    ['inside the window', null],
    ['before the window', '13:30'],
  ])('hasPhones false %s: the office line, no hint, no buttons (D-04)', (_label, unlock) => {
    const props = makeProps()
    props.trip.reservation = makeReservation({
      passengers: unlock === null ? [{ name: 'Alice Smith', phones: [] }] : [{ name: 'Alice Smith' }],
      hasPhones: false,
      phonesUnlockAt: null,
    })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getByText('No phone number was given. Contact the office.')).toBeInTheDocument()
    expect(screen.queryByText(/Phone appears at/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^(Call|Message) / })).not.toBeInTheDocument()
  })

  it('a loader failure ({ ok: false }) keeps the lead name, shows no number and a status line (fail closed)', () => {
    const props = makeProps()
    props.trip.reservation = { ok: false }
    const { container } = render(<TripScreen {...props} />)
    openSheet()
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('Passenger details could not be loaded. Contact the office.')
    expect(screen.getAllByText('Alice Smith')).toHaveLength(2)
    expect(container.innerHTML).not.toMatch(/\+420|tel:|sms:/)
    expect(screen.queryByText(/Phone appears at|No phone number was given/)).not.toBeInTheDocument()
  })

  it('the name sign shows in its own box with its caption, inner spaces kept, pre-wrap, never truncated (D-02)', () => {
    const props = makeProps()
    props.trip.reservation = makeReservation({ nameSign: '  Mr  SMITH  ' })
    render(<TripScreen {...props} />)
    openSheet()
    const sign = screen.getByTestId('driver-name-sign')
    expect(sign.textContent).toBe('  Mr  SMITH  ')
    expect(sign).toHaveStyle({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 'var(--driver-fs-heading)' })
    expect(sign.style.textOverflow).toBe('')
    expect(screen.getByText('Name sign')).toBeInTheDocument()
  })

  it('no name sign renders no box and no caption', () => {
    render(<TripScreen {...makeProps()} />)
    openSheet()
    expect(screen.queryByTestId('driver-name-sign')).not.toBeInTheDocument()
    expect(screen.queryByText('Name sign')).not.toBeInTheDocument()
  })

  it('the count line sits beside the Passengers caption: 1 passenger / N passengers', () => {
    const one = render(<TripScreen {...makeProps()} />)
    openSheet()
    expect(screen.getByText('1 passenger')).toBeInTheDocument()
    one.unmount()
    const props = makeProps()
    props.trip.reservation = makeReservation({ passengerCount: 5 })
    render(<TripScreen {...props} />)
    openSheet()
    expect(screen.getByText('5 passengers')).toBeInTheDocument()
  })

  it('the card above the map shows the server label with +N and never a stored number', () => {
    const props = makeProps()
    props.trip.passengerName = 'Anna Novak +4'
    props.trip.reservation = makeReservation({ passengerCount: 5, passengers: [{ name: 'Anna Novak' }], hasPhones: true, phonesUnlockAt: '13:30' })
    const { container } = render(<TripScreen {...props} />)
    expect(screen.getByText('Anna Novak +4')).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/\d{6,}/)
    // collapsed: the passenger block is not in the markup at all
    expect(screen.queryByTestId('driver-passengers')).not.toBeInTheDocument()
  })

  it('partner text is rendered as text: a hostile name and name sign create no element (T-96-34)', () => {
    const hostile = '<img src=x onerror=alert(1)>'
    const props = makeProps()
    props.trip.reservation = makeReservation({ nameSign: hostile, passengers: [{ name: hostile, phones: ['+420123456789'] }] })
    const { container } = render(<TripScreen {...props} />)
    openSheet()
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByTestId('driver-name-sign').textContent).toBe(hostile)
    expect(screen.getAllByText(hostile).length).toBeGreaterThanOrEqual(2)
  })

  it('narrow screen: several passengers, two numbers each and a 300-character name sign wrap instead of overflowing', () => {
    const props = makeProps()
    const long = 'W'.repeat(300)
    props.trip.reservation = makeReservation({
      nameSign: long,
      passengerCount: 3,
      passengers: ['Eva', 'Adam', 'Mia'].map((n, i) => ({
        name: `${n} ${'Stonehouse'.repeat(3)}`,
        phones: [`+42011111111${i}`, `+42022222222${i}`],
      })),
    })
    render(
      <div style={{ width: 320 }}>
        <TripScreen {...props} />
      </div>,
    )
    openSheet()
    const block = screen.getByTestId('driver-passengers')
    expect(block).toHaveStyle({ minWidth: '0' })
    const sign = screen.getByTestId('driver-name-sign')
    expect(sign).toHaveStyle({ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' })
    const links = screen.getAllByRole('link', { name: /^(Call|Message) / })
    expect(links).toHaveLength(12)
    for (const link of links) expect(link).toHaveStyle({ minWidth: '48px', minHeight: '48px' })
    // every number row is a wrapping flex row whose number can shrink and break
    for (const link of links) {
      const row = link.parentElement as HTMLElement
      expect(row).toHaveStyle({ display: 'flex', flexWrap: 'wrap', minWidth: '0' })
      const number = row.querySelector('p') as HTMLElement
      expect(number).toHaveStyle({ minWidth: '0', overflowWrap: 'anywhere' })
    }
    expect(block.contains(links[0]!)).toBe(true)
  })

  it('a long passenger name is a single ellipsised line in the card above the map', () => {
    const props = makeProps()
    props.trip.passengerName = 'Maximilian '.repeat(20).trim()
    render(<TripScreen {...props} />)
    const name = screen.getByText(props.trip.passengerName)
    expect(name).toHaveStyle({ whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' })
  })

  it('mounts RouteMap with the fluid height and no chip until the route arrives', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByTestId('route-map')).toBeInTheDocument()
    expect(routeMapProbe.props?.height).toBe('clamp(200px, 32dvh, 320px)')
    expect(screen.queryByText(/\(est\.\)/)).not.toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Trip map' })).toBeInTheDocument()
  })

  it('shows "12.4 km · 18 min (est.)" after onRouteInfo fires', () => {
    render(<TripScreen {...makeProps()} />)
    act(() => routeMapProbe.props?.onRouteInfo?.(12.4, 18))
    expect(screen.getByText('12.4 km · 18 min (est.)')).toBeInTheDocument()
  })

  it('on a Directions failure shows "12.4 km (est.)" from distance_km only', () => {
    render(<TripScreen {...makeProps()} />)
    expect(screen.queryByText('12.4 km (est.)')).not.toBeInTheDocument()
    act(() => routeMapProbe.props?.onRouteError?.())
    expect(screen.getByText('12.4 km (est.)')).toBeInTheDocument()
  })

  it('on a Directions failure without distance_km there is no chip', () => {
    const props = makeProps()
    props.trip.distanceKm = null
    render(<TripScreen {...props} />)
    act(() => routeMapProbe.props?.onRouteError?.())
    expect(screen.queryByText(/\(est\.\)/)).not.toBeInTheDocument()
  })

  it('places the chip top-left and nothing over the bottom of the map (attribution stays visible)', () => {
    render(<TripScreen {...makeProps()} />)
    act(() => routeMapProbe.props?.onRouteInfo?.(12.4, 18))
    const chip = screen.getByText('12.4 km · 18 min (est.)')
    expect(chip).toHaveStyle({ position: 'absolute', top: '8px', left: '8px' })
    const region = screen.getByRole('region', { name: 'Trip map' })
    for (const el of Array.from(region.querySelectorAll<HTMLElement>('*'))) {
      expect(el.style.bottom).toBe('')
    }
  })

  it.each([
    ['origin', { origin: null }],
    ['destination', { destination: null }],
  ])('a missing %s coordinate that the address lookup cannot find shows the placeholder and does not mount RouteMap', async (_n, patch) => {
    const props = makeProps()
    props.trip = { ...props.trip, ...patch }
    render(<TripScreen {...props} />)
    expect(screen.getByText('Loading map…')).toBeInTheDocument()
    expect(await screen.findByText('Map unavailable')).toBeInTheDocument()
    expect(screen.getByText('Use the pickup and drop-off addresses below, or tap Navigate.')).toBeInTheDocument()
    expect(screen.queryByTestId('route-map')).not.toBeInTheDocument()
    expect(routeMapProbe.props).toBeNull()
  })

  it('a booking without coordinates gets its map from the addresses (one lookup, kept across refreshes)', async () => {
    resolveEndpointsMock.mockResolvedValue({ origin: { lat: 50.08, lng: 14.45 }, destination: { lat: 50.1, lng: 14.26 } })
    const props = makeProps()
    props.trip = { ...props.trip, origin: null, destination: null }
    const { rerender } = render(<TripScreen {...props} />)
    expect(await screen.findByTestId('route-map')).toBeInTheDocument()
    expect(resolveEndpointsMock).toHaveBeenCalledWith(props.trip.originAddress, props.trip.destinationAddress)
    expect(routeMapProbe.props?.origin).toMatchObject({ lat: 50.08, lng: 14.45 })
    expect(routeMapProbe.props?.destination).toMatchObject({ lat: 50.1, lng: 14.26 })
    expect(screen.queryByText('Map unavailable')).not.toBeInTheDocument()
    rerender(<TripScreen {...props} trip={{ ...props.trip }} />)
    expect(resolveEndpointsMock).toHaveBeenCalledTimes(1)
  })

  it('a known coordinate pair is kept and only the missing end is looked up by address', async () => {
    resolveEndpointsMock.mockResolvedValue({ origin: { lat: 1, lng: 2 }, destination: { lat: 50.1, lng: 14.26 } })
    const props = makeProps()
    const known = props.trip.origin!
    props.trip = { ...props.trip, destination: null }
    render(<TripScreen {...props} />)
    await screen.findByTestId('route-map')
    expect(resolveEndpointsMock).toHaveBeenCalledWith(known, props.trip.destinationAddress)
    expect(routeMapProbe.props?.origin).toMatchObject(known)
    expect(routeMapProbe.props?.destination).toMatchObject({ lat: 50.1, lng: 14.26 })
  })

  it('no coordinates and no address: the placeholder at once, no lookup', () => {
    const props = makeProps()
    props.trip = { ...props.trip, destination: null, destinationAddress: '' }
    render(<TripScreen {...props} />)
    expect(screen.getByText('Map unavailable')).toBeInTheDocument()
    expect(resolveEndpointsMock).not.toHaveBeenCalled()
  })

  it('a lookup that never answers gives up after 12 s; a late answer still draws the map', async () => {
    vi.useFakeTimers()
    let answer: (v: unknown) => void = () => undefined
    resolveEndpointsMock.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const props = makeProps()
    props.trip = { ...props.trip, origin: null }
    render(<TripScreen {...props} />)
    expect(screen.getByText('Loading map…')).toBeInTheDocument()
    act(() => { vi.advanceTimersByTime(12_000) })
    expect(screen.getByText('Map unavailable')).toBeInTheDocument()
    await act(async () => { answer({ origin: { lat: 50.08, lng: 14.45 }, destination: { lat: 50.1, lng: 14.26 } }) })
    expect(screen.getByTestId('route-map')).toBeInTheDocument()
  })

  it('a failed Maps load ends in the placeholder', async () => {
    resolveEndpointsMock.mockRejectedValue(new Error('maps'))
    const props = makeProps()
    props.trip = { ...props.trip, origin: null }
    render(<TripScreen {...props} />)
    expect(await screen.findByText('Map unavailable')).toBeInTheDocument()
  })

  it('Navigate buttons open a chooser whose Google Maps link goes to the coordinates in a new tab', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    const expected = [
      ['Navigate to pickup', 'https://www.google.com/maps/dir/?api=1&destination=50.1,14.26'],
      ['Navigate to drop-off', 'https://www.google.com/maps/dir/?api=1&destination=50.08,14.42'],
    ]
    for (const [name, href] of expected) {
      await user.click(screen.getByRole('button', { name }))
      const google = within(screen.getByRole('dialog', { name })).getByRole('link', { name: 'Google Maps' })
      expect(google).toHaveAttribute('href', href)
      expect(google).toHaveAttribute('target', '_blank')
      expect(google).toHaveAttribute('rel', 'noopener noreferrer')
      expect(google.getAttribute('href')).not.toContain(TOKEN)
      await user.keyboard('{Escape}')
    }
  })

  it('Navigate falls back to the encoded address when coordinates are missing', async () => {
    const user = userEvent.setup()
    const props = makeProps()
    props.trip = { ...props.trip, origin: null, originAddress: 'Wenceslas Square 1' }
    render(<TripScreen {...props} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('link', { name: 'Google Maps' })).toHaveAttribute(
      'href',
      'https://www.google.com/maps/dir/?api=1&destination=Wenceslas%20Square%201',
    )
    expect(within(dialog).getByRole('link', { name: 'Waze' })).toHaveAttribute(
      'href',
      'https://waze.com/ul?q=Wenceslas%20Square%201&navigate=yes',
    )
  })

  it('renders no Navigate button when there are neither coordinates nor an address', () => {
    const props = makeProps()
    props.trip = { ...props.trip, destination: null, destinationAddress: '' }
    render(<TripScreen {...props} />)
    expect(screen.queryByRole('button', { name: 'Navigate to drop-off' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Navigate to pickup' })).toBeInTheDocument()
  })

  it('keeps the chip across a router.refresh re-render with fresh prop objects', () => {
    const { rerender } = render(<TripScreen {...makeProps()} />)
    act(() => routeMapProbe.props?.onRouteInfo?.(12.4, 18))
    rerender(<TripScreen {...makeProps()} />)
    expect(screen.getByText('12.4 km · 18 min (est.)')).toBeInTheDocument()
  })
})

describe('TripScreen: no-show request (D-15, D-16)', () => {
  const ON_SITE = { status: 'on_location', nextStep: 'on_board' as const }
  // 2026-11-04 13:35Z = 14:35 Prague (CET).
  const AVAILABLE_AT = '2026-11-04T13:35:00Z'

  function noShowButton() {
    return screen.queryByRole('button', { name: 'Request no-show' })
  }

  it('before availableAt: caption with the Prague time, no button, the slide control still says Passenger on board', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T13:00:00Z'))
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    expect(screen.getByText('You can request a no-show after 14:35.')).toBeInTheDocument()
    expect(noShowButton()).not.toBeInTheDocument()
    expect(screen.getByText('Passenger on board')).toBeInTheDocument()
  })

  it('at availableAt a single timer swaps the caption for the neutral button', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-04T13:34:00Z'))
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    expect(noShowButton()).not.toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(60_000)
    })
    const btn = noShowButton()
    expect(btn).toBeInTheDocument()
    expect(btn).toHaveStyle({ minHeight: '48px', width: '100%' })
    expect(screen.queryByText(/You can request a no-show after/)).not.toBeInTheDocument()
    // Neutral outline: not the accent fill and not a danger colour.
    expect(btn!.getAttribute('style')).not.toMatch(/accent|danger/)
  })

  it('shows the button at once when availableAt has already passed or is unknown', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    const { unmount } = render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    expect(noShowButton()).toBeInTheDocument()
    unmount()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: null })} />)
    expect(noShowButton()).toBeInTheDocument()
  })

  it('opens the no-show dialog; "Not yet" sends nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Request a no-show')).toBeInTheDocument()
    expect(
      within(dialog).getByText('The office will try to reach the passenger. Nothing is charged and the trip stays open.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Not yet' })).toHaveFocus()
    // The step slide is not in "awaiting confirm": the no-show dialog is separate.
    expect(screen.queryByText('Confirm to continue')).not.toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Not yet' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(noShowButton()).toBeInTheDocument()
  })

  it('"Send request" posts { action: request_no_show } once and replaces the button with the requested line', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    fetchMock.mockReturnValue(
      jsonResponse(200, {
        ok: true,
        status: 'on_location',
        nextStep: 'on_board',
        noShowRequestedAt: '2026-11-04T13:41:00Z',
      }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    expect(fetchMock).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Send request' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ action: 'request_no_show' })

    expect(
      await screen.findByText('No-show requested at 14:41. The office is trying to reach the passenger.'),
    ).toBeInTheDocument()
    expect(noShowButton()).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(refreshMock).toHaveBeenCalled()
    // Status is unchanged and the step control is still available.
    expect(screen.getByText('Passenger on board')).toBeInTheDocument()
  })

  it('the requested line is role=status', () => {
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT, requestedAt: '2026-11-04T13:41:00Z' })} />)
    const line = screen.getByText('No-show requested at 14:41. The office is trying to reach the passenger.')
    expect(line.closest('[role="status"]')).not.toBeNull()
  })

  it('requestedAt set on load: only the requested line renders', () => {
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT, requestedAt: '2026-11-04T13:41:00Z' })} />)
    expect(screen.getByText(/No-show requested at 14:41/)).toBeInTheDocument()
    expect(noShowButton()).not.toBeInTheDocument()
    expect(screen.queryByText(/You can request a no-show after/)).not.toBeInTheDocument()
  })

  it('the office dismissing the request (next refresh, requestedAt null) brings the button back', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    const { rerender } = render(
      <TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT, requestedAt: '2026-11-04T13:41:00Z' })} />,
    )
    expect(noShowButton()).not.toBeInTheDocument()
    rerender(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT, requestedAt: null })} />)
    expect(noShowButton()).toBeInTheDocument()
  })

  it('a 409 too_early closes the dialog, shows an amber banner and refreshes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    fetchMock.mockReturnValue(
      jsonResponse(409, {
        ok: false,
        error: 'too_early',
        status: 'on_location',
        nextStep: 'on_board',
        noShowAvailableAt: '2026-11-04T14:30:00Z',
      }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    await user.click(screen.getByRole('button', { name: 'Send request' }))
    await waitFor(() =>
      expect(screen.getByText('Too early to request a no-show. You can request it after 15:30.')).toBeInTheDocument(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(refreshMock).toHaveBeenCalled()
  })

  it('a 409 step_conflict shows the conflict banner and refreshes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    fetchMock.mockReturnValue(
      jsonResponse(409, { ok: false, error: 'step_conflict', status: 'on_board', nextStep: 'completed' }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    await user.click(screen.getByRole('button', { name: 'Send request' }))
    await waitFor(() =>
      expect(
        screen.getByText('The office has updated this trip (On board). Showing the latest step.'),
      ).toBeInTheDocument(),
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(refreshMock).toHaveBeenCalled()
  })

  it('a network failure keeps the dialog open with a retry', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    fetchMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    await user.click(screen.getByRole('button', { name: 'Send request' }))
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it.each([
    ['assigned', 'en_route'],
    ['en_route', 'on_site'],
    ['on_board', 'completed'],
  ] as const)('status %s: no no-show block at all', (status, nextStep) => {
    render(<TripScreen {...makeProps({ status, nextStep }, { availableAt: AVAILABLE_AT })} />)
    expect(screen.queryByText(/no-show/i)).not.toBeInTheDocument()
    expect(noShowButton()).not.toBeInTheDocument()
  })

  it('never mentions money beyond the locked sentence', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-04T14:00:00Z'))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps(ON_SITE, { availableAt: AVAILABLE_AT })} />)
    await user.click(noShowButton()!)
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/€|EUR|CZK|fee|penalty|refund/i)
    expect(text.match(/charged/gi)).toHaveLength(1)
  })
})

describe('TripScreen: sheet handle, details and driver note (D-21)', () => {
  function handle() {
    return screen.getByRole('button', { name: /(Show|Hide) trip details/ })
  }

  function swipe(el: Element, fromY: number, toY: number, dx = 0) {
    fireEvent.touchStart(el, { touches: [{ clientX: 100, clientY: fromY }] })
    fireEvent.touchEnd(el, { changedTouches: [{ clientX: 100 + dx, clientY: toY }] })
  }

  it('a short swipe up on the handle opens the details, a swipe down closes them', () => {
    render(<TripScreen {...makeProps()} />)
    swipe(handle(), 400, 360)
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Passengers')).toBeInTheDocument()
    swipe(handle(), 360, 400)
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Passengers')).not.toBeInTheDocument()
  })

  it('a swipe up on the pickup time row opens the details too', () => {
    render(<TripScreen {...makeProps()} />)
    const timeRow = screen.getByText(/Tue|Mon|Wed|Thu|Fri|Sat|Sun/).closest('div')!.parentElement!
    swipe(timeRow, 500, 450)
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('a mostly horizontal drag does nothing', () => {
    render(<TripScreen {...makeProps()} />)
    swipe(handle(), 400, 360, 80)
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
  })

  it('a swipe down on the sheet head closes the details wherever the content is scrolled', () => {
    render(<TripScreen {...makeProps()} />)
    swipe(handle(), 400, 340)
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
    screen.getByTestId('driver-trip-scroll').scrollTop = 200
    swipe(handle(), 340, 400)
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
  })

  it('collapsed: a swipe up anywhere on the sheet opens the details, decided while the finger moves', () => {
    render(<TripScreen {...makeProps()} />)
    const address = screen.getByText('Pickup')
    fireEvent.touchStart(address, { touches: [{ clientX: 100, clientY: 500 }] })
    fireEvent.touchMove(address, { touches: [{ clientX: 102, clientY: 470 }] })
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
    // Lifting the finger further up or back down does not decide a second time.
    fireEvent.touchEnd(address, { changedTouches: [{ clientX: 102, clientY: 520 }] })
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('expanded: a drag on the details below the head scrolls, it does not close them', () => {
    render(<TripScreen {...makeProps()} />)
    swipe(handle(), 400, 340)
    swipe(screen.getByText('Passengers'), 300, 400)
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('the browser never takes the swipe for a scroll: touch-action none on the collapsed sheet and on the head', () => {
    render(<TripScreen {...makeProps()} />)
    const sheet = screen.getByRole('region', { name: 'Trip' })
    expect(sheet).toHaveStyle({ touchAction: 'none' })
    expect(handle()).toHaveStyle({ touchAction: 'none' })
    swipe(handle(), 400, 340)
    expect(sheet).toHaveStyle({ touchAction: 'auto' })
    expect(handle()).toHaveStyle({ touchAction: 'none' })
  })

  it('the step control is the last row of a one-viewport screen, outside the scrolling content', () => {
    const { container } = render(<TripScreen {...makeProps()} />)
    const main = container.querySelector('main')!
    expect(main).toHaveStyle({ height: '100dvh', overflow: 'hidden' })
    const bar = screen.getByTestId('driver-step-bar')
    const scroll = screen.getByTestId('driver-trip-scroll')
    expect(bar.parentElement).toBe(main)
    expect(scroll.parentElement).toBe(main)
    expect(scroll).toHaveStyle({ overflowY: 'auto' })
    expect(scroll.contains(bar)).toBe(false)
    expect(bar.style.position).toBe('')
    expect(scroll.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // Still the last row with the details open.
    swipe(handle(), 400, 340)
    expect(screen.getByTestId('driver-trip-scroll').contains(screen.getByTestId('driver-step-bar'))).toBe(false)
  })

  it('a movement under the threshold does nothing, and the click after a swipe does not undo it', () => {
    render(<TripScreen {...makeProps()} />)
    swipe(handle(), 400, 390)
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
    swipe(handle(), 400, 340)
    fireEvent.click(handle())
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('the handle is collapsed by default with a 48px hit area and toggles aria-expanded and the label', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
    expect(handle()).toHaveAccessibleName('Show trip details')
    expect(handle()).toHaveStyle({ minHeight: '48px' })
    expect(screen.queryByText('Booking')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Note for the office')).not.toBeInTheDocument()

    await user.click(handle())
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
    expect(handle()).toHaveAccessibleName('Hide trip details')
    expect(screen.getByText('Booking')).toBeInTheDocument()

    await user.click(handle())
    expect(handle()).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Booking')).not.toBeInTheDocument()
  })

  it('expanded: shows the booking reference with tabular numerals', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    const ref = screen.getByText('PRG-100')
    expect(ref).toHaveStyle({ fontVariantNumeric: 'tabular-nums' })
  })

  it('the Flight row renders only when present and there is no Notes from the client row any more', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    expect(screen.queryByText('Flight')).not.toBeInTheDocument()
    expect(screen.queryByText('Notes from the client')).not.toBeInTheDocument()
    unmount()

    const props = makeProps()
    props.trip = { ...props.trip, flight: 'OK 123' }
    render(<TripScreen {...props} />)
    await user.click(handle())
    expect(screen.getByText('Flight')).toBeInTheDocument()
    expect(screen.getByText('OK 123')).toBeInTheDocument()
    expect(screen.queryByText('Notes from the client')).not.toBeInTheDocument()
  })

  it('renders one captioned row per driver-visible note, after the stops and before Note for the office', async () => {
    const user = userEvent.setup()
    const props = makeProps()
    props.trip = {
      ...props.trip,
      stops: [{ position: 2, address: 'Plzen', waitMinutes: 0, lat: null, lng: null }],
      reservation: makeReservation({
        isPartner: true,
        notes: [
          { scope: 'trip', stopPosition: null, body: 'Gate 4' },
          { scope: 'stop', stopPosition: 2, body: 'Bags' },
          { scope: 'driver', stopPosition: null, body: 'Call on arrival' },
          { scope: 'other', stopPosition: null, body: 'Side door' },
        ],
      }),
    }
    const { container } = render(<TripScreen {...props} />)
    await user.click(handle())
    const captions = ['Trip note', 'Stop 2 note', 'Driver note', 'Other note']
    for (const caption of captions) expect(screen.getByText(caption)).toBeInTheDocument()
    for (const body of ['Gate 4', 'Bags', 'Call on arrival', 'Side door']) expect(screen.getByText(body)).toBeInTheDocument()
    const text = container.textContent ?? ''
    const order = ['Plzen', ...captions, 'Note for the office'].map((t) => text.indexOf(t))
    expect(order.every((i) => i >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(screen.queryByText('Notes from the client')).not.toBeInTheDocument()
  })

  it('no driver-visible notes render no note rows; a loader error renders none either', async () => {
    const user = userEvent.setup()
    const empty = render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    expect(empty.container.textContent ?? '').not.toMatch(/Trip note|Pickup note|Drop-off note|Stop \d+ note|Driver note|Other note/)
    empty.unmount()

    const props = makeProps()
    props.trip = { ...props.trip, reservation: { ok: false } }
    const failed = render(<TripScreen {...props} />)
    await user.click(handle())
    expect(failed.container.textContent ?? '').not.toMatch(/Trip note|Pickup note|Drop-off note|Stop \d+ note|Driver note|Other note/)
    expect(screen.getByLabelText('Note for the office')).toBeInTheDocument()
  })

  describe('Phase 96 (RECV-05, RECV-06, RECV-07, D-12..D-15): stops, hourly line, airport lines', () => {
    const stops = [
      { position: 1, address: 'Karlovy Vary', waitMinutes: 45, lat: null, lng: null },
      { position: 2, address: 'Plzen', waitMinutes: 0, lat: null, lng: null },
    ]

    it('a partner booking shows Stop 1, Stop 2 in stored order with the address and no waiting or wait text', async () => {
      const user = userEvent.setup()
      const props = makeProps()
      props.trip = { ...props.trip, stops, isPartner: true }
      const { container } = render(<TripScreen {...props} />)
      await user.click(handle())
      expect(screen.getByText('Stop 1')).toBeInTheDocument()
      expect(screen.getByText('Stop 2')).toBeInTheDocument()
      const text = container.textContent ?? ''
      expect(text).not.toMatch(/no waiting|wait \d+ min|waiting included|fee/i)
      expect(text.indexOf('Karlovy Vary')).toBeLessThan(text.indexOf('Plzen'))
    })

    it('a site booking keeps wait 45 min / no waiting', async () => {
      const user = userEvent.setup()
      const props = makeProps()
      props.trip = { ...props.trip, stops }
      render(<TripScreen {...props} />)
      await user.click(handle())
      expect(screen.getByText('wait 45 min')).toBeInTheDocument()
      expect(screen.getByText('no waiting')).toBeInTheDocument()
    })

    it('zero stops render no Stop rows', async () => {
      const user = userEvent.setup()
      render(<TripScreen {...makeProps()} />)
      await user.click(handle())
      expect(screen.queryByText(/^Stop \d+$/)).not.toBeInTheDocument()
    })

    it('an hourly booking shows the line under the pickup time, collapsed too; none for a transfer or a tour', async () => {
      const props = makeProps()
      props.trip = { ...props.trip, hourly: { duration: '2 h 30 min' } }
      const first = render(<TripScreen {...props} />)
      const line = screen.getByTestId('driver-hourly-line')
      expect(line).toHaveTextContent('Hourly trip \u00b7 2 h 30 min')
      expect(line).toHaveStyle({ fontWeight: 500, overflowWrap: 'anywhere' })
      first.unmount()

      const unknown = makeProps()
      unknown.trip = { ...unknown.trip, hourly: { duration: null } }
      const second = render(<TripScreen {...unknown} />)
      expect(screen.getByTestId('driver-hourly-line')).toHaveTextContent(/^Hourly trip$/)
      second.unmount()

      const plain = render(<TripScreen {...makeProps()} />)
      expect(screen.queryByTestId('driver-hourly-line')).not.toBeInTheDocument()
      plain.unmount()

      const tour = makeProps()
      tour.trip = { ...tour.trip, hourly: { duration: '3 h' }, tour: { title: 'Day trip: Dresden', hoursText: null } }
      render(<TripScreen {...tour} />)
      expect(screen.queryByTestId('driver-hourly-line')).not.toBeInTheDocument()
      expect(screen.getByTestId('driver-tour-line')).toBeInTheDocument()
    })

    it('an airport leg shows Airport and its line directly under that address, outside the clamp, also collapsed', async () => {
      const user = userEvent.setup()
      const props = makeProps()
      props.trip = { ...props.trip, reservation: makeReservation({ airport: { pickup: 'PRG \u00b7 LH 1234', dropoff: null } }) }
      render(<TripScreen {...props} />)
      const line = screen.getByTestId('driver-airport-line-pickup')
      expect(line).toHaveTextContent('Airport')
      expect(line).toHaveTextContent('PRG \u00b7 LH 1234')
      expect(line.className).not.toContain('driver-address-clamp')
      expect(line.closest('.driver-address-clamp')).toBeNull()
      expect(screen.getByText('Prague Airport')).toHaveClass('driver-address-clamp')
      expect(screen.queryByTestId('driver-airport-line-dropoff')).not.toBeInTheDocument()
      // directly under the pickup address row: the same list item
      expect(line.closest('li')).toHaveTextContent('Prague Airport')
      await user.click(handle())
      expect(screen.getByTestId('driver-airport-line-pickup')).toBeInTheDocument()
    })

    it('when the airport line carries the flight the Flight row is not rendered; without it, or without a flight in the line, it stays', async () => {
      const user = userEvent.setup()
      const withLine = makeProps()
      withLine.trip = { ...withLine.trip, flight: 'LH 1234', reservation: makeReservation({ airport: { pickup: 'PRG \u00b7 LH 1234', dropoff: null } }) }
      const first = render(<TripScreen {...withLine} />)
      await user.click(handle())
      expect(screen.queryByText('Flight')).not.toBeInTheDocument()
      first.unmount()

      const codeOnly = makeProps()
      codeOnly.trip = { ...codeOnly.trip, flight: 'LH 1234', reservation: makeReservation({ airport: { pickup: 'PRG', dropoff: null } }) }
      const second = render(<TripScreen {...codeOnly} />)
      await user.click(handle())
      expect(screen.getByText('Flight')).toBeInTheDocument()
      second.unmount()

      const none = makeProps()
      none.trip = { ...none.trip, flight: 'OK 123' }
      render(<TripScreen {...none} />)
      await user.click(handle())
      expect(screen.getByText('Flight')).toBeInTheDocument()
    })

    it('a stop with an airport line shows it under the stop address', async () => {
      const user = userEvent.setup()
      const props = makeProps()
      props.trip = { ...props.trip, isPartner: true, stops: [{ position: 1, address: 'Vienna', waitMinutes: 0, lat: null, lng: null, airport: 'VIE' }] }
      render(<TripScreen {...props} />)
      await user.click(handle())
      const line = screen.getByTestId('driver-airport-line-stop-1')
      expect(line).toHaveTextContent('Airport')
      expect(line).toHaveTextContent('VIE')
    })

    it('a 300-character airport line wraps instead of scrolling sideways', async () => {
      const long = 'PRG \u00b7 ' + 'X'.repeat(300)
      const props = makeProps()
      props.trip = { ...props.trip, reservation: makeReservation({ airport: { pickup: long, dropoff: null } }) }
      render(<TripScreen {...props} />)
      expect(screen.getByText(long)).toHaveStyle({ overflowWrap: 'anywhere' })
    })
  })

  it('addresses clamp to 2 lines only while the sheet is collapsed', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    expect(screen.getByText('Prague Airport')).toHaveClass('driver-address-clamp')
    expect(screen.getByText('Wenceslas Square')).toHaveClass('driver-address-clamp')
    await user.click(handle())
    expect(screen.getByText('Prague Airport')).not.toHaveClass('driver-address-clamp')
    expect(screen.getByText('Wenceslas Square')).not.toHaveClass('driver-address-clamp')
  })

  it('the note textarea is prefilled, 16px text, maxLength 2000 and Send note is disabled while empty', async () => {
    const user = userEvent.setup()
    const props = makeProps()
    props.initialNote = 'Running 5 min late'
    const { unmount } = render(<TripScreen {...props} />)
    await user.click(handle())
    const area = screen.getByLabelText('Note for the office')
    expect(area).toHaveValue('Running 5 min late')
    expect(area).toHaveAttribute('maxlength', '2000')
    expect(area).toHaveAttribute('placeholder', 'Optional, for example: passenger running late')
    expect(area).toHaveStyle({ fontSize: 'var(--driver-fs-body)' })
    expect(screen.getByRole('button', { name: 'Send note' })).toBeEnabled()
    unmount()

    render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    expect(screen.getByLabelText('Note for the office')).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Send note' })).toBeDisabled()
  })

  it('posts { note } only; Sending… disables the textarea; then "Note sent", cleared by the next edit', async () => {
    let resolve!: (r: Response) => void
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    const area = screen.getByLabelText('Note for the office')
    fireEvent.change(area, { target: { value: 'Passenger running late' } })
    await user.click(screen.getByRole('button', { name: 'Send note' }))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ note: 'Passenger running late' })
    expect(screen.getByRole('button', { name: 'Sending…' })).toBeDisabled()
    expect(screen.getByLabelText('Note for the office')).toBeDisabled()
    expect(screen.getByLabelText('Note for the office')).toHaveAttribute('aria-busy', 'true')

    await act(async () => {
      resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true }) } as Response)
    })
    expect(screen.getByText('Note sent')).toBeInTheDocument()
    expect(screen.getByLabelText('Note for the office')).toBeEnabled()
    // A note is independent of steps: no status change, no refresh was requested for it.
    expect(refreshMock).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Note for the office'), { target: { value: 'Passenger running late!' } })
    expect(screen.queryByText('Note sent')).not.toBeInTheDocument()
  })

  it.each([
    ['a 500 answer', () => jsonResponse(500, { error: 'update_failed' })],
    ['a network error', () => Promise.reject(new Error('offline'))],
  ])('%s shows the role=alert error and keeps the text', async (_n, answer) => {
    fetchMock.mockImplementation(answer)
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    fireEvent.change(screen.getByLabelText('Note for the office'), { target: { value: 'hello' } })
    await user.click(screen.getByRole('button', { name: 'Send note' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not send the note. Try again.')
    expect(screen.getByLabelText('Note for the office')).toHaveValue('hello')
    expect(screen.getByRole('button', { name: 'Send note' })).toBeEnabled()
  })

  it('a 2000-character note and a long partner note wrap (overflow-wrap, pre-wrap) instead of scrolling sideways', async () => {
    const user = userEvent.setup()
    const props = makeProps()
    props.trip = {
      ...props.trip,
      reservation: makeReservation({ notes: [{ scope: 'trip', stopPosition: null, body: 'W'.repeat(300) }] }),
    }
    render(<TripScreen {...props} />)
    await user.click(handle())
    expect(screen.getByText('W'.repeat(300))).toHaveStyle({ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' })
    const area = screen.getByLabelText('Note for the office')
    expect(area).toHaveStyle({ width: '100%', boxSizing: 'border-box' })
    fireEvent.change(area, { target: { value: 'n'.repeat(2000) } })
    expect((area as HTMLTextAreaElement).value).toHaveLength(2000)
  })

  it('the expanded sheet and the note draft survive a re-render with new props (router.refresh)', async () => {
    const user = userEvent.setup()
    const { rerender } = render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    fireEvent.change(screen.getByLabelText('Note for the office'), { target: { value: 'draft in progress' } })
    rerender(<TripScreen {...makeProps({ status: 'en_route', nextStep: 'on_site' })} />)
    expect(handle()).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('Note for the office')).toHaveValue('draft in progress')
    expect(screen.getByText('I have arrived')).toBeInTheDocument()
  })

  it('the draft survives collapsing and expanding the sheet', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(handle())
    fireEvent.change(screen.getByLabelText('Note for the office'), { target: { value: 'keep me' } })
    await user.click(handle())
    await user.click(handle())
    expect(screen.getByLabelText('Note for the office')).toHaveValue('keep me')
  })
})

describe('TripScreen: freshness (UI-SPEC "Freshness")', () => {
  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  }

  afterEach(() => {
    setVisibility('visible')
  })

  it('refreshes every 30 s while the page is visible', () => {
    vi.useFakeTimers()
    setVisibility('visible')
    render(<TripScreen {...makeProps()} />)
    act(() => {
      vi.advanceTimersByTime(29_000)
    })
    expect(refreshMock).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(1_000)
    })
    expect(refreshMock).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(refreshMock).toHaveBeenCalledTimes(2)
  })

  it('does not refresh on the timer while the page is hidden', () => {
    vi.useFakeTimers()
    setVisibility('hidden')
    render(<TripScreen {...makeProps()} />)
    act(() => {
      vi.advanceTimersByTime(120_000)
    })
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('refreshes once when the page becomes visible and once on the online event', () => {
    vi.useFakeTimers()
    setVisibility('hidden')
    render(<TripScreen {...makeProps()} />)
    setVisibility('visible')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(refreshMock).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    expect(refreshMock).toHaveBeenCalledTimes(2)
  })

  it('a visibilitychange to hidden does not refresh', () => {
    vi.useFakeTimers()
    render(<TripScreen {...makeProps()} />)
    setVisibility('hidden')
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it.each(['completed', 'cancelled', 'no_show'])('does not poll for the terminal status %s', (status) => {
    vi.useFakeTimers()
    render(<TripScreen {...makeProps({ status, nextStep: null })} />)
    act(() => {
      vi.advanceTimersByTime(120_000)
      window.dispatchEvent(new Event('online'))
    })
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('stops all timers and listeners on unmount', () => {
    vi.useFakeTimers()
    const { unmount } = render(<TripScreen {...makeProps()} />)
    unmount()
    act(() => {
      vi.advanceTimersByTime(120_000)
      window.dispatchEvent(new Event('online'))
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('the completed in-session screen never triggers a refresh', async () => {
    fetchMock.mockReturnValue(
      jsonResponse(200, { ok: true, status: 'completed', nextStep: null, completedAt: '2026-11-04T10:05:00Z' }),
    )
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} />)
    knob().focus()
    await user.keyboard('{Enter}')
    await user.click(screen.getByRole('button', { name: 'Yes, complete trip' }))
    await screen.findByText('Trip completed')
    vi.useFakeTimers()
    act(() => {
      vi.advanceTimersByTime(120_000)
      window.dispatchEvent(new Event('online'))
    })
    expect(refreshMock).not.toHaveBeenCalled()
  })

  it('at unlocksAt the locked control becomes ready without a reload and announces "Start step unlocked."', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-04T05:14:00Z'))
    render(<TripScreen {...makeProps({ lockReason: 'too_early', unlocksAt: '2026-11-04T05:15:00Z' })} />)
    expect(knob()).toHaveAttribute('aria-disabled', 'true')
    expect(screen.getByText('Too early to start')).toBeInTheDocument()
    act(() => {
      vi.advanceTimersByTime(61_000)
    })
    expect(screen.queryByText('Too early to start')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next step: On my way. Double tap to confirm.' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByText('Start step unlocked.')).toBeInTheDocument()
  })
})

describe('TripScreen: navigation chooser (87-UAT gap 2)', () => {
  it('the pickup Navigate control is a button that opens a Google Maps / Waze chooser', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    const opener = screen.getByRole('button', { name: 'Navigate to pickup' })
    expect(opener).toHaveAttribute('aria-haspopup', 'dialog')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await user.click(opener)

    const dialog = screen.getByRole('dialog', { name: 'Navigate to pickup' })
    expect(within(dialog).getByText('Prague Airport')).toBeInTheDocument()
    const google = within(dialog).getByRole('link', { name: 'Google Maps' })
    const waze = within(dialog).getByRole('link', { name: 'Waze' })
    expect(google).toHaveAttribute('href', googleMapsDirectionsUrl({ lat: 50.1, lng: 14.26 }))
    expect(waze).toHaveAttribute('href', wazeNavigationUrl({ lat: 50.1, lng: 14.26 }))
    expect(waze).toHaveAttribute('href', 'https://waze.com/ul?ll=50.1,14.26&navigate=yes')
    for (const a of [google, waze]) {
      expect(a).toHaveAttribute('target', '_blank')
      expect(a).toHaveAttribute('rel', 'noopener noreferrer')
      expect(a.getAttribute('href')).not.toContain(TOKEN)
      expect(a.getAttribute('href')).not.toContain('PRG-100')
    }
  })

  it('opening the chooser sends no request', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('NavigateChooser behaviour (87-UAT gap 2)', () => {
  it('the drop-off button opens the drop-off address with both links for its coordinates', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to drop-off' }))
    const dialog = screen.getByRole('dialog', { name: 'Navigate to drop-off' })
    expect(within(dialog).getByText('Wenceslas Square')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Google Maps' })).toHaveAttribute(
      'href',
      googleMapsDirectionsUrl({ lat: 50.08, lng: 14.42 }),
    )
    expect(within(dialog).getByRole('link', { name: 'Waze' })).toHaveAttribute(
      'href',
      'https://waze.com/ul?ll=50.08,14.42&navigate=yes',
    )
  })

  it('is a modal dialog with initial focus on Google Maps; Tab and Shift+Tab cycle inside', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true')
    const google = screen.getByRole('link', { name: 'Google Maps' })
    const waze = screen.getByRole('link', { name: 'Waze' })
    const cancel = screen.getByRole('button', { name: 'Cancel' })
    expect(google).toHaveFocus()
    await user.tab()
    expect(waze).toHaveFocus()
    await user.tab()
    expect(cancel).toHaveFocus()
    await user.tab()
    expect(google).toHaveFocus()
    await user.tab({ shift: true })
    expect(cancel).toHaveFocus()
  })

  it('Escape closes it and focus returns to the Navigate button that opened it', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    const opener = screen.getByRole('button', { name: 'Navigate to drop-off' })
    await user.click(opener)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(opener).toHaveFocus()
  })

  it('Cancel closes it; a click on the scrim closes it; a click inside the sheet does not', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    await user.click(screen.getByText('Prague Airport', { selector: 'p' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    const scrim = screen.getByRole('dialog').parentElement as HTMLElement
    expect(scrim).toHaveClass('driver-dialog-scrim')
    await user.click(scrim)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('choosing an app closes the chooser without cancelling the link default action', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    const waze = screen.getByRole('link', { name: 'Waze' })
    // fireEvent.click returns false when a handler called preventDefault (that would block the link).
    const notPrevented = fireEvent.click(waze)
    expect(notPrevented).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('every chooser control is at least 48px high and the sheet uses the shared dialog classes', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Navigate to pickup' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('driver-dialog-sheet')
    for (const el of [
      ...within(dialog).getAllByRole('link'),
      ...within(dialog).getAllByRole('button'),
    ]) {
      expect(el).toHaveStyle({ minHeight: '48px' })
    }
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Phase 89 plan 89-14 (CASH-04, D-11, D-21, D-22): the driver's cash step, UI-SPEC Surface 6
// ---------------------------------------------------------------------------------------------------------------------

const CASH_DUE = { amountLabel: 'EUR 80 (label)', state: 'due' as const }
const CASH_SETTLED = { amountLabel: 'EUR 80 (label)', state: 'settled' as const }

describe('TripScreen: cash chip and completion warning (UI-SPEC 6.1)', () => {
  it('a cash trip shows the neutral "Cash payment" chip in the details and never the amount before completion', async () => {
    const user = userEvent.setup()
    const { container } = render(<TripScreen {...makeProps()} cash={CASH_DUE} />)
    expect(screen.queryByText('Cash payment')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.getByText('Cash payment')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toContain(CASH_DUE.amountLabel)
  })

  it('a non-cash trip shows no chip', async () => {
    const user = userEvent.setup()
    render(<TripScreen {...makeProps()} />)
    await user.click(screen.getByRole('button', { name: 'Show trip details' }))
    expect(screen.queryByText('Cash payment')).not.toBeInTheDocument()
  })

  it('the final step dialog shows the warning block with the amount and both sentences; completion is not blocked', async () => {
    fetchMock.mockReturnValue(jsonResponse(200, { ok: true, status: 'completed', nextStep: null, completedAt: '2026-11-04T09:41:00Z' }))
    const user = userEvent.setup()
    render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} cash={CASH_DUE} />)
    await openStepDialog(user)

    const dialog = screen.getByRole('dialog')
    const warning = within(dialog).getByRole('status')
    expect(within(warning).getByText('CASH TO COLLECT')).toBeInTheDocument()
    expect(within(warning).getByText(CASH_DUE.amountLabel)).toBeInTheDocument()
    expect(within(warning).getByText('Collect this amount in cash from the passenger before you finish.')).toBeInTheDocument()
    expect(
      within(warning).getByText('If the passenger wants to pay by card instead, call the office before you complete the trip.'),
    ).toBeInTheDocument()
    expect(within(dialog).getByText('You cannot undo this. If a step is wrong, the office can fix it.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not yet' })).toHaveFocus()

    // completion works unchanged and sends only the step
    await user.click(within(dialog).getByRole('button', { name: 'Yes, complete trip' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ step: 'completed' })
    await waitFor(() => expect(screen.getByText('Trip completed')).toBeInTheDocument())
    // the cash card follows the completion
    expect(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` })).toBeInTheDocument()
  })

  it('the warning is only on the final step and only while the cash is due', async () => {
    const user = userEvent.setup()
    const first = render(<TripScreen {...makeProps()} cash={CASH_DUE} />)
    await openStepDialog(user)
    expect(within(screen.getByRole('dialog')).queryByText('CASH TO COLLECT')).not.toBeInTheDocument()
    first.unmount()

    const settled = render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} cash={CASH_SETTLED} />)
    await openStepDialog(user)
    expect(within(screen.getByRole('dialog')).queryByText('CASH TO COLLECT')).not.toBeInTheDocument()
    settled.unmount()

    render(<TripScreen {...makeProps({ status: 'on_board', nextStep: 'completed' })} />)
    await openStepDialog(user)
    expect(within(screen.getByRole('dialog')).queryByText('CASH TO COLLECT')).not.toBeInTheDocument()
  })
})

describe('TripCompleted: the cash card (UI-SPEC 6.2, D-11, D-21)', () => {
  const SUMMARY = { bookingReference: 'PRG-1', pickupDate: '2026-11-04', completedAt: '2026-11-04T09:41:00Z' }

  it.each([
    ['in-session', { variant: 'in-session' as const, summary: SUMMARY }],
    ['reopened', { variant: 'reopened' as const }],
  ])('%s variant shows the amount, the question, the button and the call-the-office line', (_name, base) => {
    render(<TripCompleted {...base} token={TOKEN} cash={CASH_DUE} />)
    expect(screen.getByText('CASH TO COLLECT')).toBeInTheDocument()
    expect(screen.getByText(CASH_DUE.amountLabel)).toBeInTheDocument()
    expect(screen.getByText('Did the passenger pay you this amount in cash?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` })).toBeInTheDocument()
    expect(screen.getByText('If the passenger did not pay, call the office.')).toBeInTheDocument()
    // the existing help, and no second answer (D-21)
    expect(screen.getByRole('link', { name: 'Call the office' })).toHaveAttribute('href', BUSINESS_TEL_URL)
    expect(screen.queryByRole('button', { name: /did not pay/i })).not.toBeInTheDocument()
    expect(screen.queryByText('The passenger did not pay')).not.toBeInTheDocument()
  })

  it('opens the confirm dialog with initial focus on "Not yet" and sends nothing until the primary button', async () => {
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))

    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Confirm cash received')).toBeInTheDocument()
    expect(within(dialog).getByText(`You received ${CASH_DUE.amountLabel} in cash from the passenger?`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Not yet' })).toHaveFocus()
    expect(fetchMock).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Not yet' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('Escape cancels the dialog with no request', async () => {
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('confirming posts exactly { action: confirm_cash } (no amount) and turns the card into the ok line', async () => {
    fetchMock.mockReturnValue(jsonResponse(200, { ok: true, status: 'completed', nextStep: null, cash: 'settled' }))
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))
    await user.click(screen.getByRole('button', { name: `Yes, I received ${CASH_DUE.amountLabel}` }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toEqual({ action: 'confirm_cash' })

    const line = await screen.findByText(`Cash received: ${CASH_DUE.amountLabel}. Thank you.`)
    expect(line).toHaveAttribute('role', 'status')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /I received/ })).not.toBeInTheDocument()
    expect(screen.queryByText('If the passenger did not pay, call the office.')).not.toBeInTheDocument()
  })

  it('a replay (200 with replay) shows the same line', async () => {
    fetchMock.mockReturnValue(jsonResponse(200, { ok: true, status: 'completed', nextStep: null, cash: 'settled', replay: true }))
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))
    await user.click(screen.getByRole('button', { name: `Yes, I received ${CASH_DUE.amountLabel}` }))
    expect(await screen.findByText(`Cash received: ${CASH_DUE.amountLabel}. Thank you.`)).toBeInTheDocument()
  })

  it('an already settled booking opens on the ok line with no buttons', () => {
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_SETTLED} />)
    expect(screen.getByText(`Cash received: ${CASH_SETTLED.amountLabel}. Thank you.`)).toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it.each([
    [409, 'This booking changed. Reload the page.'],
    [422, 'This booking changed. Reload the page.'],
    [429, 'Too many taps. Wait a moment.'],
    [500, 'Could not send your answer. Try again.'],
  ])('a %s answer shows its copy with role alert and keeps the card', async (status, copy) => {
    fetchMock.mockReturnValue(jsonResponse(status, {}))
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))
    await user.click(screen.getByRole('button', { name: `Yes, I received ${CASH_DUE.amountLabel}` }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(copy)
    expect(screen.queryByText(/Cash received:/)).not.toBeInTheDocument()
  })

  it('a network failure shows the generic copy and the driver can try again', async () => {
    fetchMock.mockImplementationOnce(() => Promise.reject(new Error('network')))
    fetchMock.mockImplementationOnce(() => jsonResponse(200, { ok: true, status: 'completed', nextStep: null, cash: 'settled' }))
    const user = userEvent.setup()
    render(<TripCompleted variant="reopened" token={TOKEN} cash={CASH_DUE} />)
    await user.click(screen.getByRole('button', { name: `I received ${CASH_DUE.amountLabel}` }))
    await user.click(screen.getByRole('button', { name: `Yes, I received ${CASH_DUE.amountLabel}` }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send your answer. Try again.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(`Cash received: ${CASH_DUE.amountLabel}. Thank you.`)).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('a non-cash trip is unchanged: no card, no amount, no extra line', () => {
    const { container } = render(<TripCompleted variant="reopened" />)
    expect(screen.queryByText('CASH TO COLLECT')).not.toBeInTheDocument()
    expect(screen.queryByText('If the passenger did not pay, call the office.')).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(/€|EUR|CZK|amount|cash/i)
  })
})

describe('InvalidTripLinkView: the cancelled line (UI-SPEC 6.3)', () => {
  it('says the trip was cancelled and shows the reference only', () => {
    const { container } = render(<InvalidTripLinkView cancelledReference="PRG-100" />)
    expect(screen.getByText('This trip was cancelled. You do not need to go.')).toBeInTheDocument()
    expect(screen.getByText('Booking PRG-100')).toBeInTheDocument()
    expect(screen.queryByText('This trip link is no longer active.')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Call the office' })).toHaveAttribute('href', BUSINESS_TEL_URL)
    expect(container.textContent ?? '').not.toMatch(/Alice|Smith|Prague Airport|€|EUR|CZK/)
  })

  it('without a reference it stays the uniform view', () => {
    const { container } = render(<InvalidTripLinkView />)
    expect(screen.getByText('This trip link is no longer active.')).toBeInTheDocument()
    expect(container.textContent ?? '').not.toMatch(/cancelled|Booking/)
  })
})

describe('Phase 98 (98-13): the token page and the cabinet ride share one loader, one vehicle line and one Stops block', () => {
  const DRIVER = 'd0000000-0000-4000-8000-000000000001'
  const LOADER_TOKEN = 'a0000005-0000-4000-8000-000000000005'
  const selects: string[] = []
  let markTables: string[] = []

  function assignmentRow() {
    return {
      id: 'a0000006-0000-4000-8000-000000000006',
      driver_id: DRIVER,
      status: 'accepted',
      trip_note: null,
      vehicle_id: 'veh-1',
      fleet_vehicles: { make: 'Mercedes-Benz', model: 'E-Class', color: 'Black', plate: '1AB 2345' },
      drivers: { name: 'John Driver' },
      bookings: {
        id: 'b0000001-0000-4000-8000-000000000001',
        booking_reference: 'PRG-98',
        booking_source: null,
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
        status: 'on_board',
        driver_id: DRIVER,
        driver_price_czk: 2500,
      },
    }
  }

  function setUpDb(status = 'on_board') {
    const row = assignmentRow()
    row.bookings.status = status
    const reservationDb = createFakeReservationDb({
      bookings: { rows: [{ ...row.bookings, passengers: 1, booked_minutes: null }] },
      booking_passengers: { rows: [] },
      booking_notes: { rows: [] },
      booking_location_parts: { rows: [] },
    })
    h98.db = {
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
          if (table === 'booking_stop_marks') {
            markTables.push(table)
            return {
              select: () => ({
                eq: () => ({
                  order: async () => ({
                    data: [
                      { stop_position: 1, arrived_at: '2026-12-19T09:05:00Z', left_at: null, arrived_lat: 50.2301, left_lat: null },
                    ],
                    error: null,
                  }),
                }),
              }),
            }
          }
          return reservationDb.client.from(table)
        },
      },
    }
  }

  async function loaderElement(options: { backHref?: string; showDriverFee?: boolean } = {}) {
    const mod = await import('@/app/(internal)/driver/trip/[token]/TripScreenForToken')
    return (await mod.default({ token: LOADER_TOKEN, ...options })) as React.ReactElement
  }

  beforeEach(() => {
    selects.length = 0
    markTables = []
    h98.loadStopsSafe.mockResolvedValue([
      { position: 1, address: 'Karlovy Vary, Hotel Pupp', lat: 50.23, lng: 12.87, waitMinutes: 0, parts: null },
    ])
    h98.getNoShowThresholds.mockResolvedValue({ airportMin: 60, cityMin: 15 })
    h98.getStartGate.mockResolvedValue({ unlocksAtMs: null, open: true })
    h98.getNoShowView.mockResolvedValue({ noShowAvailableAt: null, noShowRequestedAt: null })
    setUpDb()
  })

  it('both variants render the same vehicle line and the same Stops block for one on_board trip with one stop', async () => {
    const plain = render(await loaderElement())
    const plainVehicle = screen.getByTestId('driver-vehicle-line').textContent
    const plainStops = screen.getByTestId('driver-stop-marks').textContent
    plain.unmount()

    render(await loaderElement({ backHref: '/driver/rides', showDriverFee: true }))
    expect(screen.getByTestId('driver-vehicle-line').textContent).toBe(plainVehicle)
    expect(screen.getByTestId('driver-stop-marks').textContent).toBe(plainStops)
    expect(plainVehicle).toBe('Mercedes-Benz E-Class \u00b7 1AB 2345')
    // the saved mark of the loader reaches the block, as a time only
    expect(plainStops).toContain('At the stop since 10:05')
    expect(plainStops).not.toContain('50.2301')
    expect(screen.getByRole('button', { name: 'Mark leaving stop 1' })).toBeInTheDocument()
  })

  it('the token page selects no driver_price_czk and no free-text vehicle; the cabinet adds only the fee column', async () => {
    await loaderElement()
    await loaderElement({ backHref: '/driver/rides', showDriverFee: true })
    expect(selects).toHaveLength(2)
    expect(selects[0]).not.toMatch(/driver_price_czk|amount_eur|price/i)
    expect(selects[0]).not.toMatch(/vehicle_info/)
    expect(selects[0]).toContain('fleet_vehicles(make, model, color, plate)')
    expect(selects[1].replace(', driver_price_czk', '')).toBe(selects[0])
  })

  it('the saved marks are read only while the booking is on board', async () => {
    setUpDb('en_route')
    const el = await loaderElement()
    expect(markTables).toEqual([])
    expect((el.props as { initialStopMarks?: unknown }).initialStopMarks).toBeUndefined()
    render(el)
    expect(screen.queryByTestId('driver-stop-marks')).not.toBeInTheDocument()
    expect(screen.getByTestId('driver-vehicle-line')).toBeInTheDocument()
  })
})
