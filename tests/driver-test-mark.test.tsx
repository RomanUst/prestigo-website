import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import ClosedRideView from '@/components/driver/ClosedRideView'
import OfferCard from '@/components/driver/OfferCard'
import { RideRow } from '@/components/driver/RideList'
import { listLiveOffers, OFFER_SELECT, type OfferView } from '@/lib/driver-cabinet/offers'
import { resolveCabinetRide, RIDE_DETAIL_SELECT, type RideSummary } from '@/lib/driver-cabinet/ride-detail'
import type { RideRowView } from '@/lib/driver-cabinet/rides'
import { createFakeDriverCabinetDb } from './helpers/fake-driver-cabinet-db'

// Phase 100 plan 100-20 (CERT-01; D-10, UI-SPEC S9): the TEST mark on the driver's own screens. Only the mark is
// added; a trip that is not test (the field false or missing) looks and reads as before.

const ROW: RideRowView = {
  assignmentId: 'a1',
  pickupDate: '2026-11-25',
  time: '10:30',
  pickup: 'Airport',
  dropoff: 'Hotel',
  firstName: 'Jan',
  plate: '1AB 2345',
  vehicleLabel: 'Business Van',
  badge: null,
  accessibleName: '10:30, Airport to Hotel, passenger Jan, plate 1AB 2345, Business Van',
  bookingStatus: 'assigned',
  feeCzk: 2500,
}

describe('ride row (S9)', () => {
  it('a test ride shows the chip and its link name starts with "Test trip, "', () => {
    render(<RideRow row={{ ...ROW, isTest: true }} />)
    expect(screen.getByText('TEST')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe(`Test trip, ${ROW.accessibleName}`)
  })

  it('a started test ride keeps its status badge and gets the chip in the same line', () => {
    render(<RideRow row={{ ...ROW, isTest: true, badge: 'en_route', bookingStatus: 'en_route' }} />)
    const status = screen.getByText('En route')
    const chip = screen.getByText('TEST')
    const line = chip.parentElement!.parentElement!
    expect(line.contains(status)).toBe(true)
    expect(line.getAttribute('style')).toContain('flex-wrap: wrap')
  })

  it.each([
    ['missing', {}],
    ['false', { isTest: false }],
  ])('a ride that is not test (field %s) has no chip, no extra line and the unchanged name', (_label, over) => {
    const { container } = render(<RideRow row={{ ...ROW, ...over }} />)
    expect(screen.queryByText('TEST')).toBeNull()
    expect(screen.getByRole('link').getAttribute('aria-label')).toBe(ROW.accessibleName)
    // The text column starts with the pickup address, as before: no empty badge line.
    expect(container.querySelector('a > span:nth-child(2) > :first-child')?.textContent).toBe('Airport')
  })
})

const OFFER: OfferView = {
  assignmentId: 'a1',
  pickupDate: '2026-11-25',
  dayLabel: 'Today',
  time: '10:30',
  pickup: 'Airport',
  dropoff: 'Hotel',
  firstName: 'Jan',
  vehicleLabel: 'Business Van',
  feeLabel: '2 500 Kč',
}

const DRIVER = 'd0000000-0000-4000-8000-000000000001'

/** One pending assignment per booking, for one driver. `over` lands on the booking row. */
function cabinetDb(overs: Array<Record<string, unknown>>, status = 'pending') {
  return createFakeDriverCabinetDb({
    drivers: [{ id: DRIVER, name: 'Ana' }] as never,
    bookings: overs.map((over, i) => ({
      id: `b${i}`,
      booking_reference: `PRG-${i}`,
      status: 'assigned',
      pickup_date: '2026-11-25',
      pickup_time: `1${i}:00`,
      pickup_utc: null,
      origin_address: 'Airport',
      destination_address: 'Hotel',
      client_first_name: 'Jan',
      vehicle_class: 'business_van',
      driver_price_czk: 2500,
      ...over,
    })) as never,
    driver_assignments: overs.map((_over, i) => ({
      id: `a${i}`,
      booking_id: `b${i}`,
      driver_id: DRIVER,
      status,
      trip_token: `t${i}`,
      created_at: '2026-11-01T08:00:00.000Z',
    })) as never,
  })
}

describe('offer card (S9)', () => {
  it('the offers loader selects bookings.is_test and maps it to isTest, false without the column', async () => {
    expect(OFFER_SELECT).toMatch(/bookings!inner\([^)]*\bis_test\b[^)]*\)/)
    const db = cabinetDb([{}, { is_test: true }, { is_test: null }])
    const offers = await listLiveOffers(db.client as never, DRIVER, '2026-11-25')
    expect(offers.map((o) => o.isTest)).toEqual([false, true, false])
  })

  it('a test offer shows the chip above the day label', () => {
    render(<OfferCard offer={{ ...OFFER, isTest: true }} />)
    const chip = screen.getByText('TEST')
    const day = screen.getByText('Today')
    expect(day.parentElement!.contains(chip)).toBe(true)
    expect(chip.compareDocumentPosition(day) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('the mark is the only difference: every other text and the answer controls stay', () => {
    const actions = (
      <div>
        <button type="button">Accept</button>
        <button type="button">Decline</button>
      </div>
    )
    const plain = render(<OfferCard offer={OFFER} actions={actions} />)
    const plainText = plain.container.textContent
    const plainHtml = plain.container.innerHTML
    plain.unmount()

    const off = render(<OfferCard offer={{ ...OFFER, isTest: false }} actions={actions} />)
    expect(off.container.innerHTML).toBe(plainHtml)
    expect(screen.queryByText('TEST')).toBeNull()
    off.unmount()

    const test = render(<OfferCard offer={{ ...OFFER, isTest: true }} actions={actions} />)
    expect(test.container.textContent).toBe(`TEST${plainText}`)
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Accept', 'Decline'])
  })
})

const SUMMARY: RideSummary = {
  bookingReference: 'PRG-7',
  dateLabel: 'Fri 27 Nov 2026',
  pickupTime: '10:30',
  pickup: 'Airport',
  dropoff: 'Hotel',
  vehicleLabel: 'Business Van',
  feeLabel: null,
}

/** The value of the Booking row of the closed summary. */
const bookingValue = () => screen.getByText('Booking').nextElementSibling?.textContent

describe('closed ride summary (S9)', () => {
  it('the ride-detail loader selects bookings.is_test and maps it to isTest, false without the column', async () => {
    expect(RIDE_DETAIL_SELECT).toMatch(/bookings!inner\([^)]*\bis_test\b[^)]*\)/)
    const db = cabinetDb(
      [{ status: 'completed' }, { status: 'completed', is_test: true }, { status: 'completed', is_test: null }],
      'accepted',
    )
    const flags: Array<boolean | undefined> = []
    for (const id of ['a0', 'a1', 'a2']) {
      const r = await resolveCabinetRide(db.client as never, DRIVER, id)
      if (r.kind !== 'closed') throw new Error('closed expected')
      flags.push(r.summary.isTest)
    }
    expect(flags).toEqual([false, true, false])
  })

  it.each(['completed', 'cancelled', 'no_show'] as const)('a %s test ride reads "{reference} · TEST"', (state) => {
    render(<ClosedRideView state={state} backHref="/driver/rides?view=past" summary={{ ...SUMMARY, isTest: true }} />)
    expect(bookingValue()).toBe('PRG-7 · TEST')
  })

  it.each([
    ['missing', {}],
    ['false', { isTest: false }],
  ])('a ride that is not test (field %s) shows the reference alone', (_label, over) => {
    render(<ClosedRideView state="completed" backHref="/driver/rides?view=past" summary={{ ...SUMMARY, ...over }} />)
    expect(bookingValue()).toBe('PRG-7')
    expect(screen.queryByText(/TEST/)).toBeNull()
  })
})

// T-100-85: the office's GNet evidence and exchange views hold partner data and must never reach a driver screen.
describe('driver files import no admin evidence or exchange component', () => {
  const sources = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) return sources(full)
      return /\.tsx?$/.test(e.name) ? [full] : []
    })

  it('components/driver and lib/driver-cabinet take only the badge from components/admin', () => {
    const files = ['components/driver', 'lib/driver-cabinet'].flatMap((d) => sources(path.resolve(__dirname, '..', d)))
    expect(files.length).toBeGreaterThan(10)
    const specs = files.flatMap((f) =>
      [...fs.readFileSync(f, 'utf8').matchAll(/(?:from\s*|import\s*\(\s*|^\s*import\s+)['"]([^'"]+)['"]/gm)].map((m) => m[1]),
    )
    const offenders = specs.filter(
      (s) => /evidence|exchange/i.test(s) || (/components\/admin\//.test(s) && s !== '@/components/admin/StatusBadge'),
    )
    expect(offenders).toEqual([])
    expect(specs).toContain('@/components/admin/StatusBadge')
  })
})
