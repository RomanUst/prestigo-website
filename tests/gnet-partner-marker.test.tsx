import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import BookingsTable from '@/components/admin/BookingsTable'
import { BookingPanelProvider } from '@/components/admin/BookingPanelProvider'
import { GnetPartnerChangeMarker } from '@/components/admin/gnet/GnetPartnerChangeMarker'
import { flagsOf } from '@/components/admin/dispatch/BoardCard'
import { formatPushTime } from '@/components/admin/gnet/pushTime'
import { BadgeShell } from '@/components/admin/StatusBadge'
import type { AdminBooking } from '@/components/admin/bookingTypes'
import type { GnetPartnerChangeSummary } from '@/lib/gnet-partner-change'

// AddressInput is a next-intl consumer; the trip-edit panel mounts it.
vi.mock('@/components/booking/AddressInput', () => ({ default: () => null }))

// Phase 99 plan 06 (D-05, D-07, D-13, D-16, D-17, D-18): partner change chips derived from the event summary.
// Plan 19 (UWR-06): short labels that wrap. Nothing renders in a browser here, so the layout rule is asserted on styles.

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

// 13:30 UTC on 22 December is 14:30 in Prague.
const AT = '2026-12-22T13:30:00Z'
const SHOWN = '22 Dec, 14:30'

const booking = (changes: GnetPartnerChangeSummary | null | undefined, source: 'gnet' | 'online' = 'gnet') =>
  ({
    id: 'b1',
    booking_source: source,
    gnet: changes === undefined ? null : { partner_changes: changes },
  }) as unknown as Pick<AdminBooking, 'id' | 'booking_source' | 'gnet'>

// The chips only: the second (time) line of a timed chip has a test id of its own under the same prefix.
const chips = () =>
  Array.from(
    document.querySelectorAll('[data-testid^="gnet-partner-marker-"]:not([data-testid^="gnet-partner-marker-time-"])'),
  ).map(n => n.getAttribute('data-testid'))

const chipOf = (kind: string) => screen.getByTestId(`gnet-partner-marker-${kind}-b1`)
const timeOf = (kind: string) => screen.queryByTestId(`gnet-partner-marker-time-${kind}-b1`)
/** BadgeShell: the outer span with the frame, then the dot and the label span inside it. */
const badgeOf = (chip: HTMLElement) => chip.firstElementChild as HTMLElement
const labelOf = (chip: HTMLElement) => badgeOf(chip).lastElementChild as HTMLElement

const everything = summary({
  cancelRefusedAt: AT,
  updateRefusedAt: AT,
  changedAt: AT,
  driverNotSeenAt: AT,
  cancelledByPartnerAt: AT,
  priceCheck: { referenceAmountEur: null },
  unreviewed: [
    {
      id: 'e1',
      kind: 'update',
      outcome: 'applied',
      reason: null,
      fields: ['pickup_time'],
      at: AT,
      assignmentRemoved: false,
      priceCheck: true,
      pickupMovedInsideHour: false,
    },
  ],
})

describe('GnetPartnerChangeMarker', () => {
  it('renders nothing for a site booking, a missing gnet, a failed read or a quiet summary', () => {
    for (const b of [booking(everything, 'online'), booking(undefined), booking(null), booking(summary())]) {
      const { container, unmount } = render(<GnetPartnerChangeMarker booking={b} />)
      expect(container.innerHTML).toBe('')
      unmount()
    }
  })

  it.each([
    ['partner_cancel_refused', 'Cancel refused by us', 'Partner asked to cancel — refused', 'danger', true],
    ['partner_update_refused', 'Change refused by us', 'Partner asked for a change — refused', 'danger', false],
    ['partner_changed', 'Partner change', 'Changed by partner', 'amber', false],
    ['driver_not_seen', 'Change not seen', 'Driver has not seen the change', 'amber', false],
    ['price_check', 'Check price', 'Check the price', 'amber', false],
    ['cancelled_by_partner', 'Partner cancelled', 'Cancelled by partner', 'danger', true],
  ] as const)('%s: chip "%s", title "%s" with the Prague time, %s family', (kind, short, long, family, timed) => {
    render(<GnetPartnerChangeMarker booking={booking(everything)} only={[kind]} />)
    const chip = chipOf(kind)
    expect(badgeOf(chip).textContent).toBe(short)
    expect(chip.getAttribute('title')).toBe(`${long} · ${SHOWN}`)
    expect(chip.innerHTML).toContain(`var(--status-${family}-fg)`)
    // D-05, D-17: two kinds say when under the chip, never inside it.
    expect(chip.textContent).toBe(timed ? `${short}${SHOWN}` : short)
    if (!timed) expect(timeOf(kind)).toBeNull()
  })

  it.each(['partner_cancel_refused', 'cancelled_by_partner'] as const)(
    '%s prints its Prague time on a second muted line, as formatPushTime writes it',
    kind => {
      render(<GnetPartnerChangeMarker booking={booking(everything)} only={[kind]} />)
      const line = timeOf(kind)!
      expect(line.textContent).toBe(SHOWN)
      expect(line.textContent).toBe(formatPushTime(AT))
      expect(line.style.fontSize).toBe('var(--admin-fs-label)')
      expect(line.style.color).toBe('var(--admin-text-muted)')
      expect(line.previousElementSibling).toBe(badgeOf(chipOf(kind)))
    },
  )

  it('lets the chip shrink and wrap, so it can never widen the status column or a board card', () => {
    render(<GnetPartnerChangeMarker booking={booking(everything)} />)
    for (const id of chips()) {
      const chip = screen.getByTestId(id!)
      expect(chip.style.display).toBe('inline-flex')
      expect(chip.style.flexDirection).toBe('column')
      expect(chip.style.minWidth).toMatch(/^0(px)?$/)
      expect(chip.style.maxWidth).toBe('100%')
      expect(badgeOf(chip).style.whiteSpace).toBe('normal')
      expect(badgeOf(chip).style.textAlign).toBe('left')
      expect(badgeOf(chip).style.maxWidth).toBe('100%')
      expect(labelOf(chip).getAttribute('style')).toContain('overflow-wrap: anywhere')
      expect(labelOf(chip).getAttribute('style')).not.toContain('ellipsis')
    }
  })

  it('leaves every other BadgeShell on one line, cut with an ellipsis', () => {
    const { container } = render(<BadgeShell family="amber" label="Substitution" />)
    const badge = container.firstElementChild as HTMLElement
    expect(badge.style.whiteSpace).toBe('nowrap')
    expect(badge.style.textAlign).toBe('')
    const label = badge.lastElementChild as HTMLElement
    expect(label.style.textOverflow).toBe('ellipsis')
    expect(label.style.overflow).toBe('hidden')
    expect(label.getAttribute('style')).not.toContain('overflow-wrap')
  })

  it('has no time line and the long label alone as title when the time cannot be read', () => {
    render(<GnetPartnerChangeMarker booking={booking(summary({ cancelRefusedAt: 'not a time' }))} />)
    const chip = chipOf('partner_cancel_refused')
    expect(chip.getAttribute('title')).toBe('Partner asked to cancel — refused')
    expect(chip.textContent).toBe('Cancel refused by us')
    expect(timeOf('partner_cancel_refused')).toBeNull()
  })

  it('renders every chip in the fixed marker order', () => {
    render(<GnetPartnerChangeMarker booking={booking(everything)} />)
    expect(chips()).toEqual([
      'gnet-partner-marker-partner_cancel_refused-b1',
      'gnet-partner-marker-partner_update_refused-b1',
      'gnet-partner-marker-partner_changed-b1',
      'gnet-partner-marker-driver_not_seen-b1',
      'gnet-partner-marker-price_check-b1',
      'gnet-partner-marker-cancelled_by_partner-b1',
    ])
  })

  it('renders only the kinds named in `only`', () => {
    render(<GnetPartnerChangeMarker booking={booking(everything)} only={['driver_not_seen', 'partner_changed']} />)
    expect(chips()).toEqual([
      'gnet-partner-marker-partner_changed-b1',
      'gnet-partner-marker-driver_not_seen-b1',
    ])
  })
})

describe('BookingsTable: partner change chips', () => {
  const width = window.innerWidth
  afterEach(() => {
    vi.unstubAllGlobals()
    Object.defineProperty(window, 'innerWidth', { value: width, writable: true })
  })

  const row = {
    id: 'b1',
    booking_reference: 'PRE-PARTNER',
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
    origin_address: 'Prague Airport',
    destination_address: 'Old Town Square',
    passengers: 2,
    status: 'assigned',
    leg: null,
    linked_booking: null,
    reservation: null,
    gnet: {
      requested_vehicle_type: 'SEDAN',
      mapped_vehicle_class: 'business',
      mapping_exact: true,
      price_calc_state: 'done',
      partner: null,
      push: {
        furthestDelivered: null,
        lastDelivered: null,
        failed: null,
        refusedCancel: { at: null, error: null },
        waiting: 0,
        exchangeClosed: null,
        declined: null,
        awaitingClose: false,
        closeRequested: false,
        closePrefillEur: null,
        canResend: false,
        correctableUntil: null,
        correctionOpen: false,
      },
      partner_changes: summary({ cancelRefusedAt: AT }),
    },
  }

  it('shows the chip next to the GNet push chip in the desktop row and in the mobile card', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve(
            String(url).includes('/api/admin/bookings') ? { bookings: [row], total: 1, page: 0, limit: 20 } : {},
          ),
      }),
    ))
    // The mobile cards mount only on a narrow window; the desktop table is always in the DOM.
    Object.defineProperty(window, 'innerWidth', { value: 375, writable: true })

    render(
      <BookingPanelProvider>
        <BookingsTable />
      </BookingPanelProvider>,
    )

    for (const area of ['desktop-table', 'mobile-cards']) {
      await waitFor(() =>
        expect(within(screen.getByTestId(area)).getByTestId('gnet-partner-marker-partner_cancel_refused-b1')).toBeDefined(),
      )
      const chip = within(screen.getByTestId(area)).getByTestId('gnet-partner-marker-partner_cancel_refused-b1')
      const push = within(screen.getByTestId(area)).getByTestId('gnet-push-marker-cancel_refused-b1')
      expect(chip.parentElement).toBe(push.parentElement)
    }
  })
})

// Task 2: the dispatch board card flags the refusals, the change and the unseen change.
describe('flagsOf - partner change flags on the board card', () => {
  const card = (changes: GnetPartnerChangeSummary | null | undefined, source: 'gnet' | 'online' = 'gnet') =>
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
        push: null,
        ...(changes === undefined ? {} : { partner_changes: changes }),
      },
    }) as unknown as AdminBooking

  const boardKinds = [
    ['gnet-partner-cancel-refused', 'partner_cancel_refused', 'Partner asked to cancel — refused'],
    ['gnet-partner-update-refused', 'partner_update_refused', 'Partner asked for a change — refused'],
    ['gnet-partner-changed', 'partner_changed', 'Changed by partner'],
    ['gnet-driver-not-seen', 'driver_not_seen', 'Driver has not seen the change'],
  ] as const

  it('adds the four flags after gnet, before Substitution, each with its own chip only', () => {
    const flags = flagsOf(card(everything))
    expect(flags.map(f => f.key)).toEqual(['gnet', ...boardKinds.map(([key]) => key), 'gnet-substitution'])

    for (const [key, kind, label] of boardKinds) {
      const flag = flags.find(f => f.key === key)!
      expect(flag.label).toBe(label)
      const { unmount } = render(<>{flag.node}</>)
      expect(chips()).toEqual([`gnet-partner-marker-${kind}-g1`])
      unmount()
    }
  })

  it('has no flag for Check the price or Cancelled by partner', () => {
    const flags = flagsOf(
      card(summary({ priceCheck: { referenceAmountEur: null }, cancelledByPartnerAt: AT })),
    )
    expect(flags.map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
  })

  it('adds nothing without a summary or for a site booking, and keeps the existing flags', () => {
    expect(flagsOf(card(null)).map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
    expect(flagsOf(card(undefined)).map(f => f.key)).toEqual(['gnet', 'gnet-substitution'])
    expect(flagsOf(card(everything, 'online')).map(f => f.key)).toEqual([])
  })
})
