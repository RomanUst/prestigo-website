import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { GnetPartnerChangesBlock, hasPartnerChangeContent } from '@/components/admin/gnet/GnetPartnerChangesBlock'
import { BookingDetailPanel } from '@/components/admin/BookingDetailPanel'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { BookingMovesApi } from '@/components/admin/useBookingMoves'
import type { GnetPartnerChangeSummary } from '@/lib/gnet-partner-change'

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

describe('BookingDetailPanel: the Partner changes field', () => {
  it('mounts the block for a GNet booking with something to show, and Reviewed refetches the change history', async () => {
    render(
      <BookingDetailPanel
        booking={gnetBooking(summary({ unreviewed: [event()], changedAt: AT }))}
        moves={moves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.getByText('Partner changes')).toBeDefined()
    expect(screen.getByTestId('gnet-partner-changes-b1')).toBeDefined()
    await waitFor(() => expect(historyCalls()).toHaveLength(1))

    fireEvent.click(button()!)

    await waitFor(() => expect(historyCalls()).toHaveLength(2))
  })

  it.each([
    ['nothing to show', summary()],
    ['no summary', null],
  ])('has no field with %s', (_name, changes) => {
    render(<BookingDetailPanel booking={gnetBooking(changes)} moves={moves()} onPatched={vi.fn()} />)
    expect(screen.queryByText('Partner changes')).toBeNull()
  })

  it('has no field for a site booking', () => {
    render(
      <BookingDetailPanel
        booking={gnetBooking(summary({ unreviewed: [event()] }), { booking_source: 'online' })}
        moves={moves()}
        onPatched={vi.fn()}
      />,
    )
    expect(screen.queryByText('Partner changes')).toBeNull()
  })
})
