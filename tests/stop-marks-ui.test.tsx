import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react'

// Phase 98 (98-13, D-15, D-16, STAT-06): the driver's stop marks block. The phone geolocation, the permission query and
// the progress route are stand-ins; the component is the real one.

const { refreshMock } = vi.hoisted(() => ({ refreshMock: vi.fn() }))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock, push: vi.fn(), replace: vi.fn() }),
}))

import StopMarks from '@/app/(internal)/driver/trip/[token]/StopMarks'
import TripScreen, { type TripScreenProps } from '@/app/(internal)/driver/trip/[token]/TripScreen'
import type { DriverStopMarkView } from '@/lib/stop-marks'

vi.mock('@/components/booking/RouteMap', () => ({
  default: () => <div data-testid="route-map" role="img" aria-label="Route map" />,
}))

const TOKEN = 'a0000004-0000-4000-8000-000000000004'
const STOPS = [
  { position: 1, address: 'Karlovy Vary, Hotel Pupp' },
  { position: 2, address: 'Plzen, Namesti Republiky' },
]

function json(status: number, body: unknown) {
  return Promise.resolve({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response)
}

let fetchMock: ReturnType<typeof vi.fn>
let getCurrentPosition: ReturnType<typeof vi.fn>

function stubGeolocation(mode: 'ok' | 'denied' | 'hang' | 'absent') {
  if (mode === 'absent') {
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true })
    return
  }
  getCurrentPosition = vi.fn((success: PositionCallback, failure: PositionErrorCallback) => {
    if (mode === 'ok') {
      success({ coords: { latitude: 50.2301, longitude: 12.8712, accuracy: 12 } } as GeolocationPosition)
    } else if (mode === 'denied') {
      failure({ code: 1, message: 'denied' } as GeolocationPositionError)
    }
  })
  Object.defineProperty(navigator, 'geolocation', { value: { getCurrentPosition }, configurable: true })
}

function stubPermission(state: 'granted' | 'denied' | 'prompt' | 'absent') {
  if (state === 'absent') {
    Object.defineProperty(navigator, 'permissions', { value: undefined, configurable: true })
    return
  }
  Object.defineProperty(navigator, 'permissions', {
    value: { query: vi.fn().mockResolvedValue({ state, onchange: null }) },
    configurable: true,
  })
}

function renderBlock(initialMarks: DriverStopMarkView[] = [], stops = STOPS) {
  return render(<StopMarks token={TOKEN} stops={stops} initialMarks={initialMarks} />)
}

beforeEach(() => {
  refreshMock.mockClear()
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  stubGeolocation('ok')
  stubPermission('granted')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('StopMarks (S11)', () => {
  it('renders the caption, the hint, one row per stop with an arrival button and the mistake line', async () => {
    renderBlock()
    expect(screen.getByText('Stops')).toBeInTheDocument()
    expect(
      await screen.findByText("Tap when you arrive and when you leave. Your phone's position is saved with each tap."),
    ).toBeInTheDocument()
    expect(screen.getByText('Stop 1')).toBeInTheDocument()
    expect(screen.getByText('Karlovy Vary, Hotel Pupp')).toHaveClass('driver-address-clamp')
    expect(screen.getAllByText('At the stop')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 1' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 2' })).toBeInTheDocument()
    expect(screen.queryByText('Left the stop')).not.toBeInTheDocument()
    expect(screen.getByText('Pressed by mistake? Add a note for the office below.')).toBeInTheDocument()
  })

  it('the buttons are 48px neutral outline buttons with the focus marker', () => {
    renderBlock()
    const button = screen.getByRole('button', { name: 'Mark arrival at stop 1' })
    expect(button).toHaveAttribute('data-driver-focus')
    expect(button).toHaveStyle({ minHeight: '48px', background: 'transparent' })
    expect(button.getAttribute('style')).toContain('var(--admin-border-strong)')
  })

  it('a tap asks the phone position with the required options and posts the geo with the stop and the event', async () => {
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: true, leavePosition: false }),
    )
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(getCurrentPosition.mock.calls[0][2]).toEqual({ enableHighAccuracy: true, timeout: 8000, maximumAge: 0 })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe(`/api/driver/trip/${TOKEN}/progress`)
    expect(init.method).toBe('POST')
    const body = JSON.parse(init.body)
    expect(body).toEqual({ action: 'stop_mark', stop: 1, event: 'arrive', geo: { lat: 50.2301, lng: 12.8712, accuracy: 12 } })
    expect('time' in body).toBe(false)
  })

  it('shows the server time in the Prague wall clock, then the Left the stop button, and announces the save', async () => {
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: true, leavePosition: false }),
    )
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    expect(await screen.findByText('At the stop since 10:05')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark leaving stop 1' })).toHaveTextContent('Left the stop')
    expect(screen.queryByRole('button', { name: 'Mark arrival at stop 1' })).not.toBeInTheDocument()
    expect(screen.queryByText('Saved without position.')).not.toBeInTheDocument()
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('Stop 1: arrival saved.')
    // never a zone name next to the time
    expect(screen.getByTestId('stop-mark-row-1').textContent ?? '').not.toMatch(/CET|CEST|UTC|GMT/)
  })

  it('leaving moves the row to "At the stop {from} to {to}" with no button left', async () => {
    fetchMock.mockReturnValue(
      json(200, {
        ok: true,
        stop: 1,
        arrivedAt: '2026-12-19T09:05:00Z',
        leftAt: '2026-12-19T09:40:00Z',
        arrivalPosition: true,
        leavePosition: true,
      }),
    )
    renderBlock([{ position: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, hasArrivalPosition: true, hasLeavePosition: false }])
    expect(screen.getByText('At the stop since 10:05')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mark leaving stop 1' }))
    expect(await screen.findByText('At the stop 10:05 to 10:40')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /stop 1$/ })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('Stop 1: leaving saved.')
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).event).toBe('leave')
    // stop 2 is untouched: exactly one button for it
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 2' })).toBeInTheDocument()
  })

  it('the pressed button reads Saving... and is disabled while waiting; a second tap sends nothing', async () => {
    let resolveFetch: (r: Response) => void = () => {}
    fetchMock.mockReturnValue(new Promise<Response>((resolve) => (resolveFetch = resolve)))
    renderBlock()
    const button = screen.getByRole('button', { name: 'Mark arrival at stop 1' })
    fireEvent.click(button)
    await waitFor(() => expect(button).toHaveTextContent('Saving...'))
    expect(button).toBeDisabled()
    fireEvent.click(button)
    fireEvent.click(button)
    expect(getCurrentPosition).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await act(async () => {
      resolveFetch({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: true, leavePosition: false }) } as Response)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('a refused position is sent without geo and the row shows "Saved without position."', async () => {
    stubGeolocation('denied')
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: false, leavePosition: false }),
    )
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    expect(await screen.findByText('Saved without position.')).toBeInTheDocument()
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body).toEqual({ action: 'stop_mark', stop: 1, event: 'arrive' })
    expect('geo' in body).toBe(false)
    // the mark counts like any other
    expect(screen.getByText('At the stop since 10:05')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark leaving stop 1' })).toBeInTheDocument()
  })

  it('a phone without geolocation still sends the mark, without geo', async () => {
    stubGeolocation('absent')
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: false, leavePosition: false }),
    )
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect('geo' in JSON.parse(fetchMock.mock.calls[0][1].body)).toBe(false)
  })

  it('a position that never arrives does not hold the button forever (hard cap), the mark goes without geo', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    stubGeolocation('hang')
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: false, leavePosition: false }),
    )
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    expect(fetchMock).not.toHaveBeenCalled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_500)
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect('geo' in JSON.parse(fetchMock.mock.calls[0][1].body)).toBe(false)
  })

  it('a 500 shows the per-row alert and the button is available again; nothing changed on screen', async () => {
    fetchMock.mockReturnValue(json(500, { error: 'update_failed' }))
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Could not save. Check your connection and try again.')
    const button = screen.getByRole('button', { name: 'Mark arrival at stop 1' })
    expect(button).not.toBeDisabled()
    expect(button).toHaveTextContent('At the stop')
    expect(screen.queryByText(/At the stop since/)).not.toBeInTheDocument()
  })

  it('a network failure shows the same alert and re-enables the button', async () => {
    fetchMock.mockRejectedValue(new Error('offline'))
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.')
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 1' })).not.toBeDisabled()
  })

  it('a 429 shows the rate-limit line', async () => {
    fetchMock.mockReturnValue(json(429, { error: 'rate_limited' }))
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many taps. Wait a moment and try again.')
  })

  it('a 409 refreshes the server view (the trip moved on) and keeps the button', async () => {
    fetchMock.mockReturnValue(json(409, { error: 'not_on_board' }))
    renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    await screen.findByRole('alert')
    expect(refreshMock).toHaveBeenCalled()
  })

  it('permission denied replaces the hint with the amber location notice; the buttons keep working', async () => {
    stubPermission('denied')
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, arrivalPosition: false, leavePosition: false }),
    )
    renderBlock()
    expect(await screen.findByTestId('stop-marks-location-off')).toHaveTextContent(
      'Location is off for this app, so taps are saved without a position.',
    )
    expect(screen.queryByTestId('stop-marks-hint')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  })

  it('permission prompt shows the ask hint; so does a browser without the permission query', async () => {
    stubPermission('prompt')
    const { unmount } = renderBlock()
    expect(
      await screen.findByText('Your phone will ask to share your position. Choose Allow so the office can see where you were.'),
    ).toBeInTheDocument()
    unmount()
    stubPermission('absent')
    renderBlock()
    expect(
      screen.getByText('Your phone will ask to share your position. Choose Allow so the office can see where you were.'),
    ).toBeInTheDocument()
  })

  it('a permission query that throws is ignored', async () => {
    Object.defineProperty(navigator, 'permissions', {
      value: {
        query: () => {
          throw new Error('unsupported')
        },
      },
      configurable: true,
    })
    renderBlock()
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 1' })).toBeInTheDocument()
  })

  it('marks already saved on the server show their state from the first render, with the no-position line when needed', () => {
    renderBlock([
      { position: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: '2026-12-19T09:40:00Z', hasArrivalPosition: true, hasLeavePosition: false },
    ])
    expect(screen.getByText('At the stop 10:05 to 10:40')).toBeInTheDocument()
    expect(screen.getByText('Saved without position.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /stop 1$/ })).not.toBeInTheDocument()
  })

  it('up to 20 stops all render as rows', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ position: i + 1, address: `Address ${i + 1}` }))
    renderBlock([], many)
    expect(screen.getAllByRole('button', { name: /^Mark arrival at stop \d+$/ })).toHaveLength(20)
  })

  it('never renders minutes, amounts or coordinates', async () => {
    fetchMock.mockReturnValue(
      json(200, { ok: true, stop: 1, arrivedAt: '2026-12-19T09:05:00Z', leftAt: '2026-12-19T09:50:00Z', arrivalPosition: true, leavePosition: true }),
    )
    const { container } = renderBlock()
    fireEvent.click(screen.getByRole('button', { name: 'Mark arrival at stop 1' }))
    await screen.findByText('At the stop 10:05 to 10:50')
    const text = container.textContent ?? ''
    expect(text).not.toMatch(/\d+\.\d{3,}/)
    expect(text).not.toContain('50.2301')
    expect(text).not.toContain('12.8712')
    expect(text).not.toMatch(/\bmin\b|€|EUR|CZK|\bprice\b/i)
  })
})

describe('StopMarks source gates', () => {
  const src = fs.readFileSync(path.resolve(__dirname, '../app/(internal)/driver/trip/[token]/StopMarks.tsx'), 'utf8')

  it('carries the required literals and no client time', () => {
    for (const literal of ['timeout: 8000', 'maximumAge: 0', "'stop_mark'", 'At the stop', 'Left the stop', 'Saved without position.']) {
      expect(src).toContain(literal)
    }
    expect(src).not.toMatch(/Date\.now\(\)|new Date\(/)
  })

  it('has no hard-coded colour', () => {
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(/)
  })
})

describe('StopMarks inside the trip sheet (D-15)', () => {
  function sheetProps(status: string, stops = STOPS, extra: Partial<TripScreenProps> = {}): TripScreenProps {
    return {
      token: TOKEN,
      view: { status, nextStep: 'completed', lockReason: null, unlocksAt: null },
      trip: {
        bookingReference: 'PRG-100',
        pickupDate: '2026-12-19',
        pickupTime: '10:00',
        originAddress: 'Prague Airport',
        destinationAddress: 'Wenceslas Square',
        origin: { lat: 50.1, lng: 14.26 },
        destination: { lat: 50.08, lng: 14.42 },
        passengerName: 'Alice Smith',
        reservation: { ok: false },
        vehicleLabel: 'Business Class',
        vehicle: null,
        driverName: null,
        flight: null,
        distanceKm: 12.4,
        landing: null,
        freeWaitUntil: null,
        stops: stops.map((s) => ({ ...s, waitMinutes: 0, lat: null, lng: null })),
      },
      initialNote: null,
      noShow: { availableAt: null, requestedAt: null },
      ...extra,
    }
  }

  it('on_board with stops renders the block directly after the address list', () => {
    const { container } = render(<TripScreen {...sheetProps('on_board')} />)
    const block = screen.getByTestId('driver-stop-marks')
    const list = container.querySelector('section[aria-label="Trip"] ol') as HTMLElement
    expect(list.nextElementSibling).toBe(block)
    expect(screen.getAllByRole('button', { name: /^Mark arrival at stop \d$/ })).toHaveLength(2)
  })

  it('en_route renders no block and no empty text', () => {
    render(<TripScreen {...sheetProps('en_route')} />)
    expect(screen.queryByTestId('driver-stop-marks')).not.toBeInTheDocument()
    expect(screen.queryByText('Stops')).not.toBeInTheDocument()
  })

  it('on_board with no stops renders no block', () => {
    render(<TripScreen {...sheetProps('on_board', [])} />)
    expect(screen.queryByTestId('driver-stop-marks')).not.toBeInTheDocument()
  })

  it('passes the saved marks from the loader to the block', () => {
    render(
      <TripScreen
        {...sheetProps('on_board', STOPS, {
          initialStopMarks: [
            { position: 2, arrivedAt: '2026-12-19T09:05:00Z', leftAt: null, hasArrivalPosition: true, hasLeavePosition: false },
          ],
        })}
      />,
    )
    expect(screen.getByText('At the stop since 10:05')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark leaving stop 2' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark arrival at stop 1' })).toBeInTheDocument()
  })
})
