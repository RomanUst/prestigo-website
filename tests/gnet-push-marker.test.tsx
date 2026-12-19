import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { TripEditPanel } from '@/components/admin/TripEditPanel'
import { GnetPushMarker } from '@/components/admin/gnet/GnetPushMarker'
import { flagsOf } from '@/components/admin/dispatch/BoardCard'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import { DECLINE_REASON_CODES, DECLINE_REASON_LABELS, type GnetPushSummary } from '@/lib/gnet-push-state'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it.
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

// Phase 97 plan 10 (D-09, D-15, D-19, D-03): list and board markers derived from the push summary.

const basePush = (over: Partial<GnetPushSummary> = {}): GnetPushSummary => ({
  furthestDelivered: null,
  lastDelivered: null,
  failed: null,
  refusedCancel: null,
  waiting: 0,
  exchangeClosed: null,
  declined: null,
  awaitingClose: false,
  closeRequested: false,
  closePrefillEur: null,
  canResend: false,
  correctableUntil: null,
  correctionOpen: false,
  ...over,
})

const failed = (over: Partial<NonNullable<GnetPushSummary['failed']>> = {}): NonNullable<GnetPushSummary['failed']> => ({
  code: 'ASSIGNED',
  at: '2026-12-18T10:00:00.000Z',
  error: 'GNet returned 500 <b>secret</b>',
  nextAttemptAt: null,
  retriesLeft: 2,
  exhausted: false,
  ...over,
})

const booking = (push: GnetPushSummary | null | undefined, source: 'gnet' | 'online' = 'gnet') =>
  ({
    id: 'b1',
    booking_source: source,
    gnet: push === undefined ? null : { push },
  }) as unknown as Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>

describe('GnetPushMarker - failed push (tracer)', () => {
  it('renders one danger chip GNet push failed with the failure code in the title', () => {
    render(<GnetPushMarker booking={booking(basePush({ failed: failed() }))} />)
    const chip = screen.getByTestId('gnet-push-marker-push_failed-b1')
    expect(chip.textContent).toBe('GNet push failed')
    expect(chip.getAttribute('title')).toContain('ASSIGNED')
    expect(chip.innerHTML).toContain('var(--status-danger-fg)')
    // T-97-34: no GNet error text anywhere in the marker
    expect(document.body.textContent).not.toContain('secret')
    expect(chip.getAttribute('title')).not.toContain('secret')
  })

  it('renders GNet refused cancel in the danger family', () => {
    render(<GnetPushMarker booking={booking(basePush({ refusedCancel: { at: null, error: 'nope' } }))} />)
    const chip = screen.getByTestId('gnet-push-marker-cancel_refused-b1')
    expect(chip.textContent).toBe('GNet refused cancel')
    expect(chip.innerHTML).toContain('var(--status-danger-fg)')
  })

  it('renders Awaiting close in the amber family', () => {
    render(<GnetPushMarker booking={booking(basePush({ awaitingClose: true }))} />)
    const chip = screen.getByTestId('gnet-push-marker-awaiting_close-b1')
    expect(chip.textContent).toBe('Awaiting close')
    expect(chip.innerHTML).toContain('var(--status-amber-fg)')
  })

  it('renders several chips in gnetPushMarkers order', () => {
    render(
      <GnetPushMarker
        booking={booking(
          basePush({ failed: failed(), refusedCancel: { at: null, error: null }, awaitingClose: true }),
        )}
      />,
    )
    const ids = Array.from(document.querySelectorAll('[data-testid^="gnet-push-marker-"]')).map(n => n.getAttribute('data-testid'))
    expect(ids).toEqual([
      'gnet-push-marker-push_failed-b1',
      'gnet-push-marker-cancel_refused-b1',
      'gnet-push-marker-awaiting_close-b1',
    ])
  })

  it('renders the declined chip with the preset reason label and never the comment (D-03, T-97-34)', () => {
    render(
      <GnetPushMarker
        booking={booking(
          basePush({ declined: { reasonCode: 'too_late', comment: 'private note', at: '2026-12-18T10:00:00.000Z' } }),
        )}
      />,
    )
    const chip = screen.getByTestId('gnet-push-marker-declined-b1')
    expect(chip.textContent).toBe('Declined by us: Received too late')
    expect(document.body.textContent).not.toContain('private note')
    expect(chip.innerHTML).toContain('var(--status-danger-fg)')
  })

  it.each(DECLINE_REASON_CODES)('renders the label of reason %s', code => {
    const { unmount } = render(
      <GnetPushMarker
        booking={booking(basePush({ declined: { reasonCode: code, comment: null, at: '2026-12-18T10:00:00.000Z' } }))}
      />,
    )
    expect(screen.getByTestId('gnet-push-marker-declined-b1').textContent).toBe(
      `Declined by us: ${DECLINE_REASON_LABELS[code]}`,
    )
    unmount()
  })

  it('renders nothing for a null push, a missing gnet, a site booking, or a quiet summary', () => {
    const cases = [
      booking(null),
      booking(undefined),
      booking(basePush({ failed: failed() }), 'online'),
      booking(basePush()),
    ]
    for (const b of cases) {
      const { container, unmount } = render(<GnetPushMarker booking={b} />)
      expect(container.innerHTML).toBe('')
      unmount()
    }
  })

  it('only filters the chips', () => {
    render(
      <GnetPushMarker
        booking={booking(basePush({ failed: failed(), refusedCancel: { at: null, error: null } }))}
        only={['cancel_refused']}
      />,
    )
    expect(screen.queryByTestId('gnet-push-marker-push_failed-b1')).toBeNull()
    expect(screen.getByTestId('gnet-push-marker-cancel_refused-b1')).toBeDefined()
  })
})

// Task 2: the dispatch board card flags a failed push or a refused cancel, nothing else of the exchange.
describe('flagsOf - GNet push flags on the board card', () => {
  const board = (push: GnetPushSummary | null, source: 'gnet' | 'online' = 'gnet') =>
    ({
      id: 'g1',
      booking_source: source,
      status: 'assigned',
      vehicle_class: 'business_van',
      passengers: 2,
      payment_mode: null,
      payment_state: null,
      no_show_requested_at: null,
      fee_case_status: null,
      reservation: null,
      gnet: {
        requested_vehicle_type: 'SUV',
        mapped_vehicle_class: 'business_van',
        mapping_exact: false,
        price_calc_state: 'done',
        partner: null,
        push,
      },
    }) as unknown as AdminBooking

  it('adds gnet-push-failed directly after the gnet flag, before Substitution', () => {
    const flags = flagsOf(board(basePush({ failed: failed() })))
    expect(flags.map(f => f.key)).toEqual(['gnet', 'gnet-push-failed', 'gnet-substitution'])
    expect(flags[1].label).toBe('GNet push failed')
  })

  it('adds gnet-cancel-refused for a refused cancel', () => {
    const flags = flagsOf(board(basePush({ refusedCancel: { at: null, error: null } })))
    expect(flags.map(f => f.key)).toEqual(['gnet', 'gnet-cancel-refused', 'gnet-substitution'])
    expect(flags[1].label).toBe('GNet refused cancel')
  })

  it('adds no flag for awaiting close or declined, and none without a push summary', () => {
    const quiet = flagsOf(board(basePush({ awaitingClose: true, declined: { reasonCode: 'other', comment: null, at: 'x' } })))
    expect(quiet.map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
    expect(flagsOf(board(null)).map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
    expect(flagsOf(board(basePush({ failed: failed() }), 'online')).map(f => f.key)).toEqual([])
  })

  it('renders the chip only (no GNet error text) in the flag node', () => {
    const flags = flagsOf(board(basePush({ failed: failed() })))
    render(<>{flags[1].node}</>)
    expect(screen.getByTestId('gnet-push-marker-push_failed-g1').textContent).toBe('GNet push failed')
    expect(document.body.textContent).not.toContain('secret')
  })
})

// Task 3 (D-21, D-17, D-14): the partner-price note says what happened to GNet.
describe('TripEditPanel - partner price note from gnet_update', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const partnerBooking = {
    id: 'pp1',
    booking_reference: 'PRE-PP',
    booking_source: 'gnet',
    pickup_date: '2027-06-10',
    pickup_time: '14:30',
    client_first_name: 'Ivan',
    client_last_name: 'Petrov',
    client_email: 'ivan@example.com',
    client_phone: '+420111222333',
    trip_type: 'transfer',
    vehicle_class: 'business',
    amount_czk: 5000,
    amount_eur: null,
    origin_address: 'Prague Airport',
    destination_address: 'Old Town Square',
    status: 'confirmed',
    gnet: null,
  } as unknown as AdminBooking

  function stubPartnerPrice(patchAnswer: Record<string, unknown>, get: Record<string, unknown> = {}) {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((_url: string, init?: { method?: string }) => {
        if (init?.method === 'PATCH') {
          return Promise.resolve({ ok: true, json: () => Promise.resolve(patchAnswer) })
        }
        return Promise.resolve({ ok: true, json: () => Promise.resolve(get) })
      }),
    )
  }

  async function saveAndReadNote(patchAnswer: Record<string, unknown>) {
    stubPartnerPrice({ ok: true, agreed_amount_eur: 120, amount_eur: 120, amount_czk: 3000, ...patchAnswer })
    render(<TripEditPanel booking={partnerBooking} patchBooking={vi.fn()} onUpdated={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Partner price in EUR'), { target: { value: '120' } })
    fireEvent.click(screen.getByText('Save Partner Price'))
    await waitFor(() => expect(screen.getByText(/^Saved\./)).toBeDefined())
    return screen.getByTestId('partner-price').textContent ?? ''
  }

  it.each([
    ['queued', 'Saved. GNet receives the new price with the current status.'],
    ['with_confirm', 'Saved. The price goes to GNet with CONFIRMED.'],
    ['not_sent_completed', 'Saved. Not sent to GNet: the trip is completed. Close trip uses this price.'],
    ['not_sent_closed', 'Saved. Not sent to GNet: the exchange with the partner is closed.'],
  ])('gnet_update %s', async (value, sentence) => {
    expect(await saveAndReadNote({ gnet_update: value })).toContain(sentence)
  })

  it('falls back to Saved. for an unknown or missing value', async () => {
    const unknown = await saveAndReadNote({ gnet_update: 'something_else' })
    expect(unknown).not.toContain('GNet receives')
    expect(unknown).not.toContain('Not sent to GNet')
  })

  it('falls back to Saved. when gnet_update is missing', async () => {
    const text = await saveAndReadNote({})
    expect(text).not.toContain('GNet receives')
    expect(text).not.toContain('goes to GNet')
  })

  it('keeps the GET note from last_push_error and last_push_status', async () => {
    stubPartnerPrice({}, { agreed_amount_eur: 99, last_push_error: 'boom' })
    render(<TripEditPanel booking={partnerBooking} patchBooking={vi.fn()} onUpdated={vi.fn()} />)
    await waitFor(() => expect(screen.getByText('Last GNet update failed: boom')).toBeDefined())
  })
})
