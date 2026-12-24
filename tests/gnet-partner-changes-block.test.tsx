import React, { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { GnetPartnerChangesBlock, hasPartnerChangeContent } from '@/components/admin/gnet/GnetPartnerChangesBlock'
import { GnetPartnerChangeMarker } from '@/components/admin/gnet/GnetPartnerChangeMarker'
import { BookingDetailPanel } from '@/components/admin/BookingDetailPanel'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { BookingMovesApi } from '@/components/admin/useBookingMoves'
import { formatReferenceAmount, officeFieldLabel, type GnetPartnerChangeSummary } from '@/lib/gnet-partner-change'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it.
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

// Phase 99 plan 10 (D-05, D-07, D-09, D-13, D-16, D-17, D-18): the "Partner changes" block of the booking view.

type PartnerEvent = GnetPartnerChangeSummary['unreviewed'][number]

// 13:30 UTC on 22 December is 14:30 in Prague.
const AT = '2026-12-22T13:30:00Z'
const SHOWN = '22 Dec, 14:30'
const REVIEW_URL = '/api/admin/bookings/b1/gnet-change-reviewed'
const REVIEW_ERROR = 'Could not mark as reviewed. Try again.'

const event = (over: Partial<PartnerEvent> = {}): PartnerEvent => ({
  id: 'e1',
  kind: 'update',
  outcome: 'applied',
  reason: null,
  fields: ['pickup_time'],
  at: AT,
  assignmentRemoved: false,
  priceCheck: false,
  pickupMovedInsideHour: false,
  ...over,
})

const summary = (over: Partial<GnetPartnerChangeSummary> = {}): GnetPartnerChangeSummary => ({
  unreviewed: [],
  cancelRefusedAt: null,
  updateRefusedAt: null,
  changedAt: null,
  driverNotSeenAt: null,
  cancelledByPartnerAt: null,
  priceCheck: null,
  ...over,
})

const gnetBooking = (changes: GnetPartnerChangeSummary | null | undefined, over: Partial<AdminBooking> = {}): AdminBooking =>
  ({
    id: 'b1',
    booking_reference: 'PRG-TEST',
    booking_source: 'gnet',
    status: 'confirmed',
    pickup_date: '2026-12-30',
    pickup_time: '10:00',
    trip_type: 'transfer',
    vehicle_class: 'business',
    amount_czk: 5000,
    amount_eur: 200,
    passengers: 2,
    luggage: 2,
    origin_address: 'Prague Airport',
    destination_address: 'Old Town Square',
    created_at: '2026-12-01T10:00:00Z',
    gnet: { push: null, partner: null, partner_changes: changes },
    ...over,
  }) as unknown as AdminBooking

const moves = (): BookingMovesApi => ({
  isUpdating: vi.fn(() => false),
  conflictFor: vi.fn(() => null),
  requestStatusChange: vi.fn(),
  requestMove: vi.fn(),
  openNoShow: vi.fn(),
  openCancel: vi.fn(),
  refreshBooking: vi.fn(),
  anyDialogOpen: false,
  paymentBumpFor: vi.fn(() => 0),
  dialogs: null,
})

let fetchMock: ReturnType<typeof vi.fn>
let reviewAnswer: () => Promise<{ ok: boolean; status?: number; json: () => Promise<unknown> }>

const reviewCalls = () => fetchMock.mock.calls.filter(c => String(c[0]) === REVIEW_URL)
const historyCalls = () => fetchMock.mock.calls.filter(c => String(c[0]).includes('/audit-log'))
const answer = (body: unknown, ok = true) => async () => ({ ok, json: async () => body })

beforeEach(() => {
  reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: summary() })
  fetchMock = vi.fn().mockImplementation((url: string) => {
    if (url === REVIEW_URL) return reviewAnswer()
    // the other sections of the panel fetch their own data: an empty answer is enough here
    return Promise.resolve({ ok: true, json: () => Promise.resolve({}) })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const button = () => screen.queryByRole('button', { name: 'Reviewed' })

describe('hasPartnerChangeContent', () => {
  it('is true for an unreviewed event, an unseen change or a partner cancel', () => {
    expect(hasPartnerChangeContent(summary({ unreviewed: [event()] }))).toBe(true)
    expect(hasPartnerChangeContent(summary({ driverNotSeenAt: AT }))).toBe(true)
    expect(hasPartnerChangeContent(summary({ cancelledByPartnerAt: AT }))).toBe(true)
  })

  it('is false without any of them', () => {
    expect(hasPartnerChangeContent(summary())).toBe(false)
    expect(hasPartnerChangeContent(null)).toBe(false)
    expect(hasPartnerChangeContent(undefined)).toBe(false)
  })
})

describe('GnetPartnerChangesBlock: Reviewed', () => {
  it('shows one line per unreviewed event, newest first, each with its time', () => {
    render(
      <GnetPartnerChangesBlock
        booking={gnetBooking(
          summary({
            unreviewed: [
              event({ id: 'e2', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [] }),
              event({ id: 'e1', at: '2026-12-21T09:00:00Z' }),
            ],
          }),
        )}
        onPatched={vi.fn()}
      />,
    )
    const lines = screen.getAllByTestId(/^gnet-partner-event-/)
    expect(lines.map(l => l.getAttribute('data-testid'))).toEqual(['gnet-partner-event-e2', 'gnet-partner-event-e1'])
    expect(lines[0].textContent).toContain('Partner asked to cancel — refused')
    expect(lines[0].textContent).toContain(SHOWN)
    expect(lines[1].textContent).toContain('Changed by partner')
    expect(lines[1].textContent).toContain('21 Dec, 10:00')
  })

  it('posts to the route, patches the row with the returned summary and calls onReviewed', async () => {
    const fresh = summary({ driverNotSeenAt: AT })
    reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: fresh })
    const onPatched = vi.fn()
    const onReviewed = vi.fn()
    const booking = gnetBooking(summary({ unreviewed: [event()], changedAt: AT, driverNotSeenAt: AT }))
    render(<GnetPartnerChangesBlock booking={booking} onPatched={onPatched} onReviewed={onReviewed} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1))
    expect(reviewCalls()).toHaveLength(1)
    expect(reviewCalls()[0][1]).toMatchObject({ method: 'POST' })
    expect(onPatched).toHaveBeenCalledWith('b1', { gnet: { ...booking.gnet, partner_changes: fresh } })
    expect(onReviewed).toHaveBeenCalledTimes(1)
  })

  it('keeps the driver-not-seen and partner-cancel marks when the answer carries no summary', async () => {
    reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: null })
    const onPatched = vi.fn()
    const booking = gnetBooking(
      summary({
        unreviewed: [event()],
        changedAt: AT,
        cancelRefusedAt: AT,
        updateRefusedAt: AT,
        priceCheck: { referenceAmountEur: null },
        driverNotSeenAt: AT,
        cancelledByPartnerAt: AT,
      }),
    )
    render(<GnetPartnerChangesBlock booking={booking} onPatched={onPatched} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1))
    expect(onPatched.mock.calls[0][1].gnet.partner_changes).toEqual(
      summary({ driverNotSeenAt: AT, cancelledByPartnerAt: AT }),
    )
  })

  it.each([
    ['an error answer', answer({ error: 'review_failed' }, false)],
    ['a network failure', () => Promise.reject(new Error('offline'))],
  ])('shows the failure message on %s and changes nothing', async (_name, failing) => {
    reviewAnswer = failing
    const onPatched = vi.fn()
    const onReviewed = vi.fn()
    render(
      <GnetPartnerChangesBlock
        booking={gnetBooking(summary({ unreviewed: [event()] }))}
        onPatched={onPatched}
        onReviewed={onReviewed}
      />,
    )

    fireEvent.click(button()!)

    expect((await screen.findByRole('alert')).textContent).toBe(REVIEW_ERROR)
    expect(onPatched).not.toHaveBeenCalled()
    expect(onReviewed).not.toHaveBeenCalled()
    expect((button() as HTMLButtonElement).disabled).toBe(false)
  })

  it('sends one request for a double press and disables the button while saving', () => {
    reviewAnswer = () => new Promise(() => {})
    render(<GnetPartnerChangesBlock booking={gnetBooking(summary({ unreviewed: [event()] }))} onPatched={vi.fn()} />)
    const reviewed = screen.getByTestId('gnet-partner-reviewed-b1') as HTMLButtonElement

    fireEvent.click(reviewed)
    fireEvent.click(reviewed)

    expect(reviewCalls()).toHaveLength(1)
    expect(reviewed.disabled).toBe(true)
    expect(reviewed.textContent).toBe('Saving...')
  })
})

describe('GnetPartnerChangesBlock: Reviewed confirms only what was on screen (WR-05, UWR-02)', () => {
  const sentBody = () => JSON.parse(String((reviewCalls()[0][1] as RequestInit).body))

  /** Keeps the row the way the list does: the patch of the press comes back as the next booking. */
  function Stateful({ initial }: { initial: AdminBooking }) {
    const [booking, setBooking] = useState(initial)
    return <GnetPartnerChangesBlock booking={booking} onPatched={(_id, patch) => setBooking(b => ({ ...b, ...patch }))} />
  }

  it('posts the ids of the unreviewed events it was drawn from, newest first', async () => {
    render(
      <GnetPartnerChangesBlock
        booking={gnetBooking(
          summary({
            unreviewed: [
              event({ id: 'e3', kind: 'cancel', outcome: 'cancelled', fields: [] }),
              event({ id: 'e2', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [] }),
              event({ id: 'e1' }),
            ],
          }),
        )}
        onPatched={vi.fn()}
      />,
    )

    fireEvent.click(button()!)

    await waitFor(() => expect(reviewCalls()).toHaveLength(1))
    expect(sentBody()).toEqual({ eventIds: ['e3', 'e2', 'e1'] })
  })

  it('sends at most 100 ids, the newest ones', async () => {
    const unreviewed = Array.from({ length: 101 }, (_, i) => event({ id: `e${i}` }))
    render(<GnetPartnerChangesBlock booking={gnetBooking(summary({ unreviewed }))} onPatched={vi.fn()} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(reviewCalls()).toHaveLength(1))
    expect(sentBody().eventIds).toEqual(unreviewed.slice(0, 100).map(e => e.id))
  })

  it('keeps on screen an event that arrived after the screen was drawn', async () => {
    const late = event({ id: 'late', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [] })
    reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: summary({ unreviewed: [late], cancelRefusedAt: AT }) })
    render(<Stateful initial={gnetBooking(summary({ unreviewed: [event()], changedAt: AT }))} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(screen.queryByTestId('gnet-partner-event-e1')).toBeNull())
    expect(sentBody()).toEqual({ eventIds: ['e1'] })
    expect(screen.getByTestId('gnet-partner-event-late').textContent).toContain('Partner asked to cancel — refused')
    expect(button()).not.toBeNull()
  })

  it('changes nothing without a fresh summary when not every unreviewed event was sent', async () => {
    reviewAnswer = answer({ ok: true, reviewed: 100, partnerChanges: null })
    const onPatched = vi.fn()
    const before = summary({ unreviewed: Array.from({ length: 101 }, (_, i) => event({ id: `e${i}` })), changedAt: AT })
    render(<GnetPartnerChangesBlock booking={gnetBooking(before)} onPatched={onPatched} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(onPatched).toHaveBeenCalledTimes(1))
    expect(onPatched.mock.calls[0][1].gnet.partner_changes).toEqual(before)
  })
})

describe('GnetPartnerChangesBlock: content', () => {
  const show = (changes: GnetPartnerChangeSummary) => {
    render(<GnetPartnerChangesBlock booking={gnetBooking(changes)} onPatched={vi.fn()} />)
    return screen.getByTestId('gnet-partner-changes-b1')
  }
  const lineText = (id: string) => screen.getByTestId(`gnet-partner-event-${id}`).textContent
  const HISTORY_LINE = 'Values: see Change history below.'
  const PRICE_LINE = 'Check the price: the agreed price stays. Newly computed reference: '

  it('names the changed fields of an applied update, with its time', () => {
    show(summary({ unreviewed: [event({ fields: ['pickup_time', 'stops', 'luggage'] })], changedAt: AT }))
    expect(lineText('e1')).toBe(`Changed by partner: Pickup time, Stops, Luggage ${SHOWN}`)
  })

  it('names the reason and the asked fields of a refused update', () => {
    show(
      summary({
        unreviewed: [event({ outcome: 'refused', reason: 'too_close', fields: ['pickup_date', 'destination_address'] })],
        updateRefusedAt: AT,
      }),
    )
    expect(lineText('e1')).toBe(
      `Partner asked for a change — refused (pickup less than 1 hour away): Pickup date, To ${SHOWN}`,
    )
  })

  it('names the reason of a refused cancel', () => {
    show(
      summary({
        unreviewed: [event({ kind: 'cancel', outcome: 'refused', reason: 'in_progress', fields: [] })],
        cancelRefusedAt: AT,
      }),
    )
    expect(lineText('e1')).toBe(`Partner asked to cancel — refused (driver on the way or trip in progress) ${SHOWN}`)
  })

  it('leaves out a reason and a field list it does not have', () => {
    show(
      summary({
        unreviewed: [
          event({ id: 'r', outcome: 'refused', reason: null, fields: [] }),
          event({ id: 'a', fields: [] }),
        ],
      }),
    )
    expect(lineText('r')).toBe(`Partner asked for a change — refused ${SHOWN}`)
    expect(lineText('a')).toBe(`Changed by partner ${SHOWN}`)
  })

  it('says when the driver has not seen the change', () => {
    const block = show(summary({ driverNotSeenAt: AT }))
    expect(block.textContent).toBe('Driver has not seen the change yet')
  })

  it('shows Cancelled by partner once, with the time, also while the cancel is unreviewed', () => {
    const block = show(
      summary({
        unreviewed: [event({ kind: 'cancel', outcome: 'cancelled', fields: [] })],
        cancelledByPartnerAt: AT,
      }),
    )
    expect(screen.getByTestId('gnet-partner-cancelled-b1').textContent).toBe(`Cancelled by partner ${SHOWN}`)
    expect(block.textContent!.split('Cancelled by partner')).toHaveLength(2)
    expect(screen.queryByTestId('gnet-partner-event-e1')).toBeNull()
    expect(block.textContent).not.toContain(HISTORY_LINE)
    expect(button()).not.toBeNull()
  })

  it('keeps Cancelled by partner after review, without a button', () => {
    const block = show(summary({ cancelledByPartnerAt: AT }))
    expect(block.textContent).toBe(`Cancelled by partner ${SHOWN}`)
    expect(button()).toBeNull()
  })

  it('says when the driver and vehicle were removed and when the pickup moved inside the hour', () => {
    show(summary({ unreviewed: [event({ assignmentRemoved: true, pickupMovedInsideHour: true })] }))
    expect(lineText('e1')).toContain('The assigned vehicle no longer fits the new class: driver and vehicle were removed')
    expect(lineText('e1')).toContain('The new pickup is less than 1 hour away')
  })

  it('shows neither warning for a plain change', () => {
    const block = show(summary({ unreviewed: [event()] }))
    expect(block.textContent).not.toContain('driver and vehicle were removed')
    expect(block.textContent).not.toContain('less than 1 hour away')
    expect(block.textContent).not.toContain('Check the price')
  })

  it('shows the newly computed reference figure beside the agreed price note', () => {
    show(summary({ unreviewed: [event({ priceCheck: true })], priceCheck: { referenceAmountEur: 640 } }))
    expect(screen.getByTestId('gnet-partner-price-check-b1').textContent).toBe(
      `${PRICE_LINE}${formatReferenceAmount(640)}`,
    )
  })

  const TEN_MINUTES = 10 * 60 * 1000
  const NOT_AVAILABLE = 'not available, check the price by hand'

  it.each<[string, 'pending' | 'done' | 'failed' | null, number, string]>([
    ['is pending and the change is fresh', 'pending', 0, 'being calculated'],
    ['is pending just under 10 minutes', 'pending', TEN_MINUTES - 1, 'being calculated'],
    ['is still pending after 10 minutes', 'pending', TEN_MINUTES, NOT_AVAILABLE],
    ['failed', 'failed', 0, NOT_AVAILABLE],
    ['is unknown', null, 0, NOT_AVAILABLE],
  ])('words the missing reference figure when the run %s', (_name, state, age, wording) => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse(AT) + age)
    show(
      summary({
        unreviewed: [event({ priceCheck: true })],
        priceCheck: { referenceAmountEur: null, state, at: AT },
      }),
    )
    expect(screen.getByTestId('gnet-partner-price-check-b1').textContent).toBe(`${PRICE_LINE}${wording}`)
  })

  it('points to the change history when any event is listed, and not otherwise', () => {
    const listed = show(summary({ unreviewed: [event()] }))
    expect(listed.textContent).toContain(HISTORY_LINE)
    cleanup()
    const unlisted = show(summary({ driverNotSeenAt: AT }))
    expect(unlisted.textContent).not.toContain(HISTORY_LINE)
  })

  it('orders: partner cancel, refused cancel, refused update, changes newest first, driver line, price line', () => {
    const block = show(
      summary({
        unreviewed: [
          event({ id: 'new-change', at: '2026-12-22T13:00:00Z', priceCheck: true }),
          event({ id: 'refused-update', outcome: 'refused', reason: 'too_close', at: '2026-12-22T12:00:00Z' }),
          event({ id: 'old-change', at: '2026-12-22T11:00:00Z' }),
          event({ id: 'refused-cancel', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [], at: '2026-12-22T10:00:00Z' }),
        ],
        cancelledByPartnerAt: AT,
        driverNotSeenAt: AT,
        priceCheck: { referenceAmountEur: null },
      }),
    )
    const order = Array.from(block.querySelectorAll('[data-testid]')).map(n => n.getAttribute('data-testid'))
    expect(order).toEqual([
      'gnet-partner-cancelled-b1',
      'gnet-partner-event-refused-cancel',
      'gnet-partner-event-refused-update',
      'gnet-partner-event-new-change',
      'gnet-partner-event-old-change',
      'gnet-partner-driver-not-seen-b1',
      'gnet-partner-price-check-b1',
      'gnet-partner-history-b1',
      'gnet-partner-reviewed-b1',
    ])
  })

  it('has no Reviewed button when nothing is unreviewed', () => {
    show(summary({ driverNotSeenAt: AT }))
    expect(button()).toBeNull()
  })

  it('renders fixed words only, never a value the partner sent', () => {
    const withValues = {
      ...event({ fields: ['origin_address', 'passenger_names', 'note:pickup'] }),
      old: 'Old Partner Value',
      new: 'New Partner Value',
      reasonText: 'Partner free text',
    } as PartnerEvent
    const block = show(summary({ unreviewed: [withValues] }))
    expect(block.textContent).toBe(
      `Changed by partner: ${['origin_address', 'passenger_names', 'note:pickup'].map(officeFieldLabel).join(', ')} ${SHOWN}${HISTORY_LINE}Reviewed`,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('BookingDetailPanel: the Partner changes field', () => {
  // Chips only: a timed chip's second line has a test id of its own under the same prefix (plan 99-19).
  const chips = () => screen.queryAllByTestId(/^gnet-partner-marker-(?!time-)/).map(n => n.getAttribute('data-testid'))
  const UNAVAILABLE = 'Partner changes unavailable.'

  /** One booking in state, shown by the booking view and by the list chip; the patch of a press reaches both. */
  function Screen({ initial }: { initial: AdminBooking }) {
    const [booking, setBooking] = useState(initial)
    const [api] = useState(moves)
    return (
      <>
        <BookingDetailPanel
          booking={booking}
          moves={api}
          onPatched={(_id, patch) => setBooking(b => ({ ...b, ...patch }))}
        />
        <GnetPartnerChangeMarker booking={booking} />
      </>
    )
  }

  it('after Reviewed the field and the list chip are gone, and the change history is read again', async () => {
    reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: summary() })
    render(<Screen initial={gnetBooking(summary({ unreviewed: [event()], changedAt: AT }))} />)
    expect(screen.getByText('Partner changes')).toBeDefined()
    expect(screen.getByTestId('gnet-partner-changes-b1')).toBeDefined()
    expect(chips()).toEqual(['gnet-partner-marker-partner_changed-b1'])
    await waitFor(() => expect(historyCalls()).toHaveLength(1))

    fireEvent.click(button()!)

    await waitFor(() => expect(screen.queryByText('Partner changes')).toBeNull())
    expect(screen.queryByTestId('gnet-partner-changes-b1')).toBeNull()
    expect(chips()).toEqual([])
    await waitFor(() => expect(historyCalls()).toHaveLength(2))
  })

  it('after Reviewed an event that arrived meanwhile stays in the field and on the chip', async () => {
    const late = event({ id: 'late', kind: 'cancel', outcome: 'refused', reason: 'too_close', fields: [] })
    reviewAnswer = answer({ ok: true, reviewed: 1, partnerChanges: summary({ unreviewed: [late], cancelRefusedAt: AT }) })
    render(<Screen initial={gnetBooking(summary({ unreviewed: [event()], changedAt: AT }))} />)

    fireEvent.click(button()!)

    await waitFor(() => expect(screen.getByTestId('gnet-partner-event-late')).toBeDefined())
    expect(screen.getByText('Partner changes')).toBeDefined()
    expect(screen.queryByTestId('gnet-partner-event-e1')).toBeNull()
    expect(chips()).toEqual(['gnet-partner-marker-partner_cancel_refused-b1'])
  })

  it('says the partner changes could not be read, with no button', () => {
    render(<BookingDetailPanel booking={gnetBooking(null)} moves={moves()} onPatched={vi.fn()} />)
    expect(screen.getByText('Partner changes')).toBeDefined()
    expect(screen.getByText(UNAVAILABLE)).toBeDefined()
    expect(screen.queryByTestId('gnet-partner-changes-b1')).toBeNull()
    expect(button()).toBeNull()
  })

  it.each([
    ['nothing to show', summary()],
    ['a row without the field', undefined],
  ])('has no field with %s', (_name, changes) => {
    render(<BookingDetailPanel booking={gnetBooking(changes)} moves={moves()} onPatched={vi.fn()} />)
    expect(screen.queryByText('Partner changes')).toBeNull()
    expect(screen.queryByText(UNAVAILABLE)).toBeNull()
  })

  it.each([
    ['something to show', summary({ unreviewed: [event()] })],
    ['an unread summary', null],
  ])('has no field for a site booking with %s', (_name, changes) => {
    render(
      <BookingDetailPanel
        booking={gnetBooking(changes, { booking_source: 'online' })}
        moves={moves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.queryByText('Partner changes')).toBeNull()
    expect(screen.queryByText(UNAVAILABLE)).toBeNull()
  })
})
