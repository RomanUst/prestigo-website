import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react'
import { GnetEvidenceSection } from '@/components/admin/gnet/GnetEvidenceSection'
import type { AdminBooking, AdminLocationParts, AdminReservationContent } from '@/components/admin/bookingTypes'
import type { BookingEvidence, EvidencePartnerEvent } from '@/lib/gnet-exchange-read'
import type { ExchangeRow } from '@/lib/gnet-exchange-log'

// Phase 100 plan 29 (CERT-02, D-26, D-27, A-07, A-08): the "GNet evidence" section of the booking view.

const EVIDENCE_URL = '/api/admin/bookings/b1/gnet-evidence'

const parts = (over: Partial<AdminLocationParts> = {}): AdminLocationParts => ({
  line: null,
  city: null,
  state: null,
  postcode: null,
  country: null,
  airportIata: null,
  airlineCode: null,
  flightNumber: null,
  landmark: null,
  ...over,
})

const stop = (position: number, address: string | null, stopParts: AdminLocationParts | null = null) => ({
  position,
  address,
  lat: null,
  lng: null,
  waitMinutes: 0,
  freeMinutes: 0,
  blocks: 0,
  feePerBlockEur: null,
  feeEur: 0,
  parts: stopParts,
})

const reservation = (over: Partial<AdminReservationContent> = {}): AdminReservationContent => ({
  passengers: [
    { position: 1, firstName: 'Ada', middleName: null, lastName: 'Lovelace', email: null, phones: ['+420111222333'] },
    { position: 2, firstName: 'Grace', middleName: 'B', lastName: 'Hopper', email: null, phones: [] },
  ],
  nameSign: 'LOVELACE / Analytical Ltd',
  locationParts: {
    pickup: parts({ city: 'Prague', airportIata: 'PRG', airlineCode: 'LH', flightNumber: '1234' }),
    dropoff: parts({ city: 'Brno', postcode: '60200' }),
  },
  notes: [
    { scope: 'affiliate', stopPosition: null, body: 'Affiliate only text', visibleToDriver: false, context: null },
    { scope: 'other', stopPosition: null, body: 'Unrecognised text', visibleToDriver: false, context: 'billingNote' },
    { scope: 'stop', stopPosition: 2, body: 'Second stop text', visibleToDriver: true, context: null },
    { scope: 'stop', stopPosition: 1, body: 'First stop text', visibleToDriver: false, context: null },
    { scope: 'driver', stopPosition: null, body: 'For the driver', visibleToDriver: true, context: null },
    { scope: 'trip', stopPosition: null, body: 'Line one\nLine two', visibleToDriver: true, context: null },
    { scope: 'pickup', stopPosition: null, body: 'At arrivals', visibleToDriver: true, context: null },
    { scope: 'dropoff', stopPosition: null, body: 'Back door', visibleToDriver: false, context: null },
  ],
  ...over,
})

const booking = (over: Partial<AdminBooking> = {}): AdminBooking =>
  ({
    id: 'b1',
    booking_reference: 'PRG-20261230-AAAA',
    booking_source: 'gnet',
    status: 'confirmed',
    pickup_date: '2026-12-30',
    pickup_time: '10:05:00',
    trip_type: 'transfer',
    vehicle_class: 'business',
    passengers: 2,
    client_first_name: 'Ada',
    client_last_name: 'Lovelace',
    origin_address: 'Prague Airport, Terminal 2',
    destination_address: 'Namesti Svobody 1, Brno',
    created_at: '2026-12-22T10:00:00+00:00',
    stops: [stop(2, 'Second Stop 2', parts({ city: 'Jihlava' })), stop(1, 'First Stop 1', parts({ city: 'Benesov' }))],
    trip_vehicle: {
      id: 'v1',
      make: 'Mercedes-Benz',
      model: 'E-Class',
      color: 'Black',
      plate: '1AB 2345',
      year: 2025,
      vehicle_class: 'business',
      active: true,
    },
    gnet: {
      requested_vehicle_type: 'SEDAN',
      mapping_exact: true,
      mapped_vehicle_class: 'business',
      partner: null,
      push: null,
      partner_changes: null,
    },
    reservation: reservation(),
    ...over,
  }) as unknown as AdminBooking

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  // Never settles unless a case replaces it: items 1 to 5 must not wait for it.
  fetchMock = vi.fn(() => new Promise(() => {}))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const toggle = () => screen.getByTestId('gnet-evidence-toggle-b1')
const open = () => fireEvent.click(toggle())
const item = (n: number) => screen.getByTestId(`gnet-evidence-item-${n}-b1`)
const itemText = (n: number) => item(n).textContent ?? ''

describe('GnetEvidenceSection: the disclosure', () => {
  it('is closed on mount: no body in the DOM and no request (T15)', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.getElementById('gnet-evidence-body-b1')).toBeNull()
    expect(screen.queryByTestId('gnet-evidence-item-1-b1')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('is a button in the heading that controls the body, with the helper visible in both states', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    const helper = "The reservation as GNet's reviewer asks to see it, the partner's changes and the exchange. Read only."
    const button = toggle()
    expect(button.tagName).toBe('BUTTON')
    expect(button.getAttribute('type')).toBe('button')
    expect(button.textContent).toBe('GNet evidence')
    expect(button.parentElement?.tagName).toBe('H3')
    expect(button.getAttribute('aria-controls')).toBe('gnet-evidence-body-b1')
    expect(button.style.minHeight).toBe('44px')
    expect(screen.getByTestId('gnet-evidence-b1').tagName).toBe('SECTION')
    expect(screen.getByText(helper)).toBeDefined()

    open()
    expect(button.getAttribute('aria-expanded')).toBe('true')
    const body = document.getElementById('gnet-evidence-body-b1')!
    expect(body.getAttribute('role')).toBe('region')
    expect(body.getAttribute('aria-labelledby')).toBe(button.id)
    expect(screen.getByText(helper)).toBeDefined()

    open()
    expect(document.getElementById('gnet-evidence-body-b1')).toBeNull()
  })
})

describe('GnetEvidenceSection: items 1 to 5 from the booking on screen', () => {
  it('shows the five blocks at once, in order, with headings and robot check ids, without waiting', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    const headings = [1, 2, 3, 4, 5].map((n) => item(n).querySelector('h4')?.textContent)
    expect(headings).toEqual([
      'Pickup date and time FI-3',
      'Route FI-4',
      'Passengers FI-5',
      'Vehicle FI-6',
      'Notes FI-7',
    ])
    for (let n = 1; n < 5; n++) {
      expect(item(n).compareDocumentPosition(item(n + 1)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('item 1 shows the stored date and time strings as they are, with no zone', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    expect(screen.getByText('2026-12-30 · 10:05:00')).toBeDefined()
    expect(itemText(1)).toContain('Stored exactly as the partner sent it: local time at the pickup place, not converted.')
    expect(itemText(1)).not.toMatch(/Europe\/|Prague time|UTC|CET/)
  })

  it('item 2 lists pickup, the stops in stored order and drop-off with the airport line and the address parts', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    const rows = [...item(2).querySelectorAll('ol > li')].map((li) => li.textContent ?? '')
    expect(rows).toHaveLength(4)
    expect(rows[0]).toContain('Pickup')
    expect(rows[0]).toContain('Prague Airport, Terminal 2')
    expect(rows[1]).toContain('Stop 1')
    expect(rows[1]).toContain('First Stop 1')
    expect(rows[2]).toContain('Stop 2')
    expect(rows[2]).toContain('Second Stop 2')
    expect(rows[3]).toContain('Drop-off')
    expect(rows[3]).toContain('Namesti Svobody 1, Brno')
    expect(screen.getByTestId('gnet-airport-line-b1-evidence-pickup').textContent).toContain('PRG')
    expect(screen.getByTestId('gnet-address-parts-b1-evidence-pickup')).toBeDefined()
    expect(screen.getByTestId('gnet-address-parts-b1-evidence-stop-1').textContent).toContain('Benesov')
    expect(screen.getByTestId('gnet-address-parts-b1-evidence-stop-2').textContent).toContain('Jihlava')
    expect(screen.getByTestId('gnet-address-parts-b1-evidence-dropoff').textContent).toContain('60200')
    expect(itemText(2)).not.toContain('No stops in this reservation.')
  })

  it('item 2 says there are no stops and names an address that is not stored', () => {
    render(<GnetEvidenceSection booking={booking({ stops: [], destination_address: null as unknown as string })} />)
    open()
    expect(itemText(2)).toContain('No stops in this reservation.')
    expect(item(2).querySelectorAll('ol > li')).toHaveLength(2)
    expect(item(2).querySelectorAll('ol > li')[1].textContent).toContain('Address not stored.')
  })

  it('item 3 mounts the passengers block', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    const block = within(item(3)).getByTestId('gnet-passengers-b1')
    expect(block.textContent).toContain('Ada Lovelace')
    expect(block.textContent).toContain('Grace B Hopper')
    expect(block.textContent).toContain('+420111222333')
  })

  it('item 3 without passenger rows shows the count and the lead name', () => {
    render(<GnetEvidenceSection booking={booking({ reservation: reservation({ passengers: [] }) })} />)
    open()
    expect(itemText(3)).toContain('No passenger list stored. 2 passengers.')
    expect(itemText(3)).toContain('Ada Lovelace')
    expect(within(item(3)).queryByTestId('gnet-passengers-b1')).toBeNull()
  })

  it('item 4 mounts the vehicle line and names the assigned vehicle', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    expect(within(item(4)).getByTestId('gnet-vehicle-line-b1').textContent).toContain('SEDAN')
    expect(itemText(4)).toMatch(/Assigned vehicle: .*Mercedes-Benz.*E-Class/)
    expect(itemText(4)).not.toContain('The requested type was not recorded')
  })

  it('item 4 says when the requested type was not recorded and no vehicle is chosen', () => {
    const gnet = { ...booking().gnet!, requested_vehicle_type: null }
    render(<GnetEvidenceSection booking={booking({ gnet, trip_vehicle: null })} />)
    open()
    expect(itemText(4)).toContain('The requested type was not recorded for this reservation.')
    expect(itemText(4)).toContain('Assigned vehicle: not chosen.')
  })

  it('item 5 lists every note scope in display order with caption, text and visibility in words', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    const rows = [...item(5).querySelectorAll('li')].map((li) => [...li.children].map((c) => c.textContent))
    expect(rows).toEqual([
      ['Trip note', 'Line one\nLine two', 'Shown to the driver'],
      ['Pickup note', 'At arrivals', 'Shown to the driver'],
      ['Drop-off note', 'Back door', 'Hidden from the driver'],
      ['Stop 1 note', 'First stop text', 'Hidden from the driver'],
      ['Stop 2 note', 'Second stop text', 'Shown to the driver'],
      ['Driver note', 'For the driver', 'Shown to the driver'],
      ['Other note (billingNote)', 'Unrecognised text', 'Hidden from the driver'],
      ['Affiliate note', 'Affiliate only text', 'Office onlyNever shown to the driver.'],
      ['Name sign', 'LOVELACE / Analytical Ltd', 'Shown to the driver'],
    ])
    expect(itemText(5)).toContain('To change what the driver sees, use Partner notes above.')
    const text = item(5).querySelectorAll('li')[0].children[1] as HTMLElement
    expect(text.style.whiteSpace).toBe('pre-wrap')
    expect(item(5).querySelector('input')).toBeNull()
    expect(item(5).querySelector('[aria-live], [role="status"]')).toBeNull()
  })

  it('item 5 with only a name sign points at no block above, and with nothing says so', () => {
    const { unmount } = render(<GnetEvidenceSection booking={booking({ reservation: reservation({ notes: [] }) })} />)
    open()
    expect(itemText(5)).toContain('LOVELACE / Analytical Ltd')
    expect(itemText(5)).not.toContain('To change what the driver sees')
    unmount()

    render(<GnetEvidenceSection booking={booking({ reservation: reservation({ notes: [], nameSign: null }) })} />)
    open()
    expect(itemText(5)).toContain('The partner sent no notes.')
    expect(item(5).querySelectorAll('li')).toHaveLength(0)
  })

  it('renders partner text as text only', () => {
    const attack = '<img src=x onerror=alert(1)><script>alert(2)</script>'
    render(
      <GnetEvidenceSection
        booking={booking({
          origin_address: attack,
          reservation: reservation({
            nameSign: attack,
            notes: [{ scope: 'other', stopPosition: null, body: attack, visibleToDriver: false, context: attack }],
          }),
        })}
      />,
    )
    open()
    const section = screen.getByTestId('gnet-evidence-b1')
    expect(section.querySelector('img')).toBeNull()
    expect(section.querySelector('script')).toBeNull()
    expect(section.textContent).toContain(attack)
  })
})

// UWR-01: the loader puts a reservation object (and a gnet object) on every GNet row it could read, so a missing one
// means the read failed. That is not the same as "the partner sent nothing".
describe('GnetEvidenceSection: could not read is not "none"', () => {
  const NOT_READ = 'Could not read this part. Reload the bookings list.'
  const VEHICLE_NOT_READ = "Could not read the partner's vehicle request. Reload the bookings list."
  const OLD_LABEL = 'Notes (stored before per-field notes)'
  const unread = () => booking({ reservation: undefined })

  const show = (bk: AdminBooking) => {
    render(<GnetEvidenceSection booking={bk} />)
    open()
  }

  const VEHICLE_UNREAD = 'Could not read the assigned vehicle. Reload the bookings list.'
  const PARTS_NOT_READ =
    'Could not read the structured address parts of the pickup and drop-off. Reload the bookings list.'

  it('item 4 says the assigned vehicle could not be read, not that none was chosen', () => {
    show(booking({ trip_vehicle: null, trip_vehicle_unread: true }))
    expect(itemText(4)).toContain(VEHICLE_UNREAD)
    expect(itemText(4)).not.toContain('not chosen')
    expect(itemText(4)).not.toContain('Assigned vehicle:')
  })

  it('item 2 without the content keeps the flat addresses and says the parts could not be read', () => {
    show(unread())
    expect(itemText(2)).toContain('Prague Airport, Terminal 2')
    expect(itemText(2)).toContain('Namesti Svobody 1, Brno')
    expect(itemText(2)).toContain(PARTS_NOT_READ)
  })

  it('item 2 with the content says nothing about unread parts', () => {
    show(booking())
    expect(itemText(2)).not.toContain('Could not read')
  })

  it('item 3 without the content says it could not be read and keeps the count and the lead name', () => {
    show(unread())
    expect(itemText(3)).toContain(NOT_READ)
    expect(itemText(3)).toContain('2 passengers.')
    expect(itemText(3)).toContain('Ada Lovelace')
    expect(itemText(3)).not.toContain('No passenger list stored.')
  })

  it('item 5 without the content says it could not be read, not that the partner sent no notes', () => {
    show(booking({ reservation: undefined, special_requests: 'Old text' }))
    expect(itemText(5)).toContain(NOT_READ)
    expect(itemText(5)).not.toContain('The partner sent no notes.')
    expect(itemText(5)).not.toContain(OLD_LABEL)
  })

  it('content that was read and is empty keeps the two "none" sentences', () => {
    show(booking({ reservation: reservation({ passengers: [], notes: [], nameSign: null }), special_requests: '' }))
    expect(itemText(3)).toContain('No passenger list stored. 2 passengers.')
    expect(itemText(5)).toContain('The partner sent no notes.')
    expect(itemText(3) + itemText(5)).not.toContain('Could not read')
  })

  it('item 5 shows the old Notes field of an older reservation as wrapped text', () => {
    show(booking({ reservation: reservation({ notes: [], nameSign: null }), special_requests: 'Gate 2\nTwo large bags' }))
    const label = within(item(5)).getByText(OLD_LABEL)
    const text = label.nextElementSibling as HTMLElement
    expect(text.textContent).toBe('Gate 2\nTwo large bags')
    expect(text.style.whiteSpace).toBe('pre-wrap')
    expect(itemText(5)).not.toContain('The partner sent no notes.')
    expect(itemText(5)).not.toContain('No passenger list stored.')
    expect(itemText(5)).not.toMatch(/Shown to the driver|Hidden from the driver|To change what the driver sees/)
  })

  it('a name sign stays beside the old Notes field', () => {
    show(booking({ reservation: reservation({ notes: [] }), special_requests: 'Gate 2' }))
    expect(itemText(5)).toContain('LOVELACE / Analytical Ltd')
    expect(itemText(5)).toContain(OLD_LABEL)
    expect(itemText(5)).toContain('Gate 2')
  })

  it('does not repeat the old field when there are note rows', () => {
    show(booking({ special_requests: 'Old text' }))
    expect(item(5).querySelectorAll('li')).toHaveLength(9)
    expect(itemText(5)).not.toContain(OLD_LABEL)
    expect(itemText(5)).not.toContain('Old text')
  })

  it.each([
    ['null', null],
    ['missing', undefined],
  ])('item 4 with the GNet info %s says the vehicle request could not be read', (_name, gnet) => {
    show(booking({ gnet: gnet as null }))
    expect(itemText(4)).toContain(VEHICLE_NOT_READ)
    expect(itemText(4)).not.toContain('The requested type was not recorded')
    expect(itemText(4)).toMatch(/Assigned vehicle: .*Mercedes-Benz.*E-Class/)
  })

  it.each([
    ['both read', {}, true],
    ['the content not read', { reservation: undefined }, false],
    ['the GNet info not read', { gnet: null }, false],
  ])('the load error claims the fields above only with %s', async (_name, over, claims) => {
    fetchMock.mockImplementation(async () => ({ ok: false, status: 500, json: async () => ({}) }))
    show(booking(over as Partial<AdminBooking>))
    const alert = await screen.findByRole('alert')
    const sentence = alert.querySelector('p')?.textContent
    const short = 'Could not load the partner requests and the exchange.'
    expect(sentence).toBe(claims ? `${short} The fields above come from the booking.` : short)
  })

  it('shows text of the old field that looks like markup as text', () => {
    const attack = '<img src=x onerror=alert(1)><script>alert(2)</script>'
    show(booking({ reservation: reservation({ notes: [], nameSign: null }), special_requests: attack }))
    expect(item(5).querySelector('img, script')).toBeNull()
    expect(itemText(5)).toContain(attack)
  })
})

describe('GnetEvidenceSection: read only and quiet', () => {
  it('adds no status region and no duplicate id when it opens (T17)', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    const before = document.querySelectorAll('[role="status"]').length
    open()
    expect(document.querySelectorAll('[role="status"]').length).toBe(before)
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('contains no input, select or textarea (T18)', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    expect(screen.getByTestId('gnet-evidence-b1').querySelector('input, select, textarea')).toBeNull()
  })

  it('uses no raw-HTML prop (T21)', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../components/admin/gnet/GnetEvidenceSection.tsx'), 'utf8')
    expect(source).not.toContain('dangerouslySetInnerHTML')
  })
})

// == Items 6 to 8: one request ==========================================================================================

// 13:30 UTC on 22 December is 14:30 in Prague. The strings carry microseconds, as PostgREST prints them.
const APPLIED_AT = '2026-12-22T13:30:00.000001+00:00'
const REFUSED_AT = '2026-12-23T08:00:00.000002+00:00'
const CANCEL_REFUSED_AT = '2026-12-24T09:00:00.000003+00:00'
const CANCELLED_AT = '2026-12-25T10:00:00.000004+00:00'
const UPDATE_REASON = 'Change refused: pickup is less than 1 hour away. Please contact Prestigo dispatch.'
const CANCEL_REASON = 'Cancellation refused: the driver is on the way or the trip is in progress. Please contact Prestigo dispatch.'
const VALUES_UNREADABLE = 'Old and new values could not be read. See Change history above.'
const LOAD_ERROR = 'Could not load the partner requests and the exchange. The fields above come from the booking.'
const POINTER = 'The exact answer is in the exchange below.'
const CHANGED_HELPER =
  'The partner has changed this reservation since the first request. Earlier values are under Partner changes below.'

const partnerEvent = (over: Partial<EvidencePartnerEvent>): EvidencePartnerEvent => ({
  id: 'e1',
  at: APPLIED_AT,
  kind: 'update',
  outcome: 'applied',
  reasonCode: null,
  fields: ['pickup_time'],
  reasonText: null,
  ...over,
})

const exchange = (over: Partial<ExchangeRow> = {}): ExchangeRow => ({
  id: 'x1',
  at: APPLIED_AT,
  direction: 'in',
  kind: 'update',
  transactionId: 'T-1',
  httpStatus: 200,
  success: true,
  message: 'UPDATED',
  erased: false,
  ...over,
})

const evidence = (over: Partial<BookingEvidence> = {}): BookingEvidence => ({
  logStartsOn: '2026-12-01',
  exchanges: [exchange(), exchange({ id: 'x2', at: CANCELLED_AT, kind: 'cancel' })],
  partnerEvents: [
    partnerEvent({ id: 'e1', fields: ['pickup_time', 'luggage'] }),
    partnerEvent({ id: 'e2', at: REFUSED_AT, outcome: 'refused', reasonCode: 'too_close', reasonText: UPDATE_REASON, fields: ['passengers'] }),
    partnerEvent({ id: 'e3', at: CANCEL_REFUSED_AT, kind: 'cancel', outcome: 'refused', reasonCode: 'in_progress', reasonText: CANCEL_REASON, fields: [] }),
    partnerEvent({ id: 'e4', at: CANCELLED_AT, kind: 'cancel', outcome: 'cancelled', fields: [] }),
  ],
  partnerValues: [
    { at: APPLIED_AT, field: 'pickup_time', oldValue: '10:00:00', newValue: '10:05:00' },
    { at: APPLIED_AT, field: 'luggage', oldValue: null, newValue: '2' },
    { at: APPLIED_AT, field: 'fleet_release', oldValue: 'assigned', newValue: 'Driver and vehicle removed' },
    { at: REFUSED_AT, field: 'partner_request:passengers', oldValue: '2', newValue: '4' },
    { at: CANCELLED_AT, field: 'partner_cancel', oldValue: 'confirmed', newValue: 'cancelled' },
  ],
  ...over,
})

const respond = (body: unknown, ok = true) => async () => ({ ok, status: ok ? 200 : 500, json: async () => body })
const loaded = () => waitFor(() => expect(screen.queryByText('Loading...')).toBeNull())

async function openWith(body: unknown = evidence(), bk: AdminBooking = booking()) {
  fetchMock.mockImplementation(respond(body))
  render(<GnetEvidenceSection booking={bk} />)
  open()
  await loaded()
}

const eventRows = (n: number) =>
  [...item(n).querySelectorAll(':scope > ol > li')].map((li) => [...li.children].map((c) => c.textContent))

describe('GnetEvidenceSection: one request', () => {
  it('asks once on opening, shows the loading line in items 6 to 8, then the eight items in order (T16)', async () => {
    let answer: (value: unknown) => void = () => {}
    fetchMock.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]).toEqual([EVIDENCE_URL])
    for (const n of [6, 7, 8]) expect(itemText(n)).toContain('Loading...')

    await act(async () => answer({ ok: true, json: async () => evidence() }))
    await loaded()

    const headings = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => item(n).querySelector('h4')?.textContent)
    expect(headings.slice(5)).toEqual(['Partner changes FI-20', 'Partner cancel FI-23', 'Exchange'])
    for (let n = 1; n < 8; n++) {
      expect(item(n).compareDocumentPosition(item(n + 1)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('item 6 lists every update oldest first with the values of its own instant', async () => {
    await openWith()
    expect(eventRows(6)).toEqual([
      ['Applied22 Dec 2026, 14:30:00', 'Pickup time: 10:00:00 → 10:05:00', 'Luggage: - → 2'],
      ['Refused23 Dec 2026, 09:00:00', 'Reason sent to the partner:', UPDATE_REASON, 'Passenger count: 2 → 4'],
    ])
    expect(item(6).querySelector('time')?.getAttribute('dateTime')).toBe(APPLIED_AT)
    expect(itemText(6)).not.toContain(VALUES_UNREADABLE)
    expect(itemText(6)).not.toContain('Driver and vehicle removed')
  })

  it('item 6 shows the field names alone when no value row shares the instant, and says so once', async () => {
    await openWith(evidence({ partnerValues: [{ at: '2026-12-01T00:00:00+00:00', field: 'pickup_time', oldValue: 'a', newValue: 'b' }] }))
    expect(eventRows(6)[0]).toEqual(['Applied22 Dec 2026, 14:30:00', 'Pickup time', 'Luggage'])
    expect(screen.getAllByText(VALUES_UNREADABLE)).toHaveLength(1)
  })

  it('item 6 shows the field names when the values could not be read', async () => {
    await openWith(evidence({ partnerValues: null }))
    expect(eventRows(6)[1]).toEqual(['Refused23 Dec 2026, 09:00:00', 'Reason sent to the partner:', UPDATE_REASON, 'Passenger count'])
    expect(itemText(6)).toContain(VALUES_UNREADABLE)
  })

  it('item 1 says the partner changed the reservation after an applied change only', async () => {
    await openWith()
    expect(itemText(1)).toContain(CHANGED_HELPER)
    cleanup()
    await openWith(evidence({ partnerEvents: [partnerEvent({ outcome: 'refused', reasonCode: 'too_close', reasonText: UPDATE_REASON })] }))
    expect(itemText(1)).not.toContain(CHANGED_HELPER)
  })

  it('item 7 lists every cancel oldest first with its outcome and the reason', async () => {
    await openWith()
    expect(eventRows(7)).toEqual([
      ['Refused24 Dec 2026, 10:00:00', 'Reason sent to the partner:', CANCEL_REASON],
      ['Cancelled25 Dec 2026, 11:00:00', 'We answered: cancelled.', 'Status before the cancel: Confirmed.'],
    ])
    expect(itemText(7)).toContain(POINTER)
  })

  it('item 7 points at no exchange when there is no row, and omits a status it does not know', async () => {
    await openWith(evidence({ exchanges: [], partnerValues: [] }))
    expect(eventRows(7)[1]).toEqual(['Cancelled25 Dec 2026, 11:00:00', 'We answered: cancelled.'])
    expect(itemText(7)).not.toContain(POINTER)
  })

  it('item 8 mounts the exchange list with the rows', async () => {
    await openWith()
    const list = within(item(8)).getByTestId('gnet-exchange-list-b1')
    expect(list.querySelectorAll(':scope > li')).toHaveLength(2)
    expect(within(list).getByTestId('gnet-exchange-x1')).toBeDefined()
  })

  it('item 8 hands the list the log start day and the day the booking was made', async () => {
    await openWith(evidence({ exchanges: [], logStartsOn: '2026-12-23' }))
    expect(itemText(8)).toContain('The log starts on 23 Dec 2026; this booking is older.')
    cleanup()
    await openWith(evidence({ exchanges: [], logStartsOn: '2026-12-01' }))
    expect(itemText(8)).toContain('No exchange recorded for this booking.')
  })

  it('shows the empty sentence of each part', async () => {
    await openWith(evidence({ exchanges: [], partnerEvents: [], partnerValues: [] }))
    expect(itemText(6)).toContain('The partner has not sent a change for this reservation.')
    expect(itemText(7)).toContain('The partner has not asked to cancel this reservation.')
    expect(itemText(7)).not.toContain(POINTER)
    expect(itemText(8)).toContain('No exchange recorded for this booking.')
  })

  it('shows its own line in the items of a part that could not be read', async () => {
    await openWith(evidence({ partnerEvents: null }))
    expect(itemText(6)).toContain('Could not read the partner requests.')
    expect(itemText(7)).toContain('Could not read the partner requests.')
    expect(within(item(8)).getByTestId('gnet-exchange-list-b1')).toBeDefined()
    cleanup()

    await openWith(evidence({ exchanges: null }))
    expect(itemText(8)).toContain('Could not read the exchange log.')
    expect(eventRows(6)).toHaveLength(2)
    expect(itemText(7)).not.toContain(POINTER)
  })

  it('treats a part of the wrong shape as not read and does not throw', async () => {
    await openWith({ logStartsOn: 5, exchanges: 'x', partnerValues: {} })
    expect(itemText(6)).toContain('Could not read the partner requests.')
    expect(itemText(8)).toContain('Could not read the exchange log.')
  })

  it.each([
    ['a 500', respond({ error: 'DB read failed' }, false)],
    ['a lost connection', () => Promise.reject(new Error('offline'))],
    ['a body that is not an object', respond(null)],
  ])('keeps items 1 to 5 and offers Try again after %s (T19)', async (_name, failure) => {
    fetchMock.mockImplementationOnce(failure)
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain(LOAD_ERROR)
    for (const n of [1, 2, 3, 4, 5]) expect(item(n)).toBeDefined()
    for (const n of [6, 7, 8]) expect(screen.queryByTestId(`gnet-evidence-item-${n}-b1`)).toBeNull()

    fetchMock.mockImplementation(respond(evidence()))
    const retry = within(alert).getByRole('button', { name: 'Try again' })
    expect(retry.style.minHeight).toBe('44px')
    fireEvent.click(retry)
    await loaded()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(eventRows(6)).toHaveLength(2)
  })

  it('Reload evidence asks again without closing', async () => {
    await openWith()
    const reload = screen.getByRole('button', { name: 'Reload evidence' })
    expect(reload.style.minHeight).toBe('44px')
    fetchMock.mockImplementation(respond(evidence({ partnerEvents: [] })))
    fireEvent.click(reload)
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    await loaded()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(itemText(6)).toContain('The partner has not sent a change for this reservation.')
  })

  it('asks again on every opening', async () => {
    await openWith()
    open()
    open()
    await loaded()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sends nothing while a request runs', () => {
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    fireEvent.click(screen.getByRole('button', { name: 'Reload evidence' }))
    open()
    open()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(itemText(6)).toContain('Loading...')
  })

  it('renders partner values, field names and reasons as text only', async () => {
    const attack = '<img src=x onerror=alert(1)><script>alert(2)</script>'
    await openWith(
      evidence({
        partnerEvents: [
          partnerEvent({ fields: [attack] }),
          partnerEvent({ id: 'e2', at: CANCEL_REFUSED_AT, kind: 'cancel', outcome: 'refused', reasonCode: 'too_close', reasonText: attack }),
        ],
        partnerValues: [{ at: APPLIED_AT, field: attack, oldValue: attack, newValue: attack }],
        exchanges: [exchange({ message: attack })],
      }),
    )
    const section = screen.getByTestId('gnet-evidence-b1')
    expect(section.querySelector('img')).toBeNull()
    expect(section.querySelector('script')).toBeNull()
    expect(itemText(6)).toContain(`${attack}: ${attack} → ${attack}`)
    expect(itemText(7)).toContain(attack)
  })

  it('stays quiet and read only with the evidence loaded (T17, T18)', async () => {
    await openWith()
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(0)
    const ids = [...document.querySelectorAll('[id]')].map((el) => el.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(screen.getByTestId('gnet-evidence-b1').querySelector('input, select, textarea')).toBeNull()
  })
})

// == UWR-02 and UIN-03: items 6 to 8 are dated, and a reload keeps what is on screen ===================================

describe('GnetEvidenceSection: the load time and the reload', () => {
  const loadedAt = (time: string) =>
    `Partner changes, partner cancel and the exchange were loaded at ${time}. The fields above follow the booking.`
  const reloadFailed = (time: string) => `Could not reload. The answer below is from ${time}.`
  // 13:30 and 13:45 UTC on 22 December are 14:30 and 14:45 in Prague.
  const FIRST = '22 Dec 2026, 14:30:00'
  const SECOND = '22 Dec 2026, 14:45:00'
  const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
  const reloadButton = () => screen.getByRole('button', { name: 'Reload evidence' }) as HTMLButtonElement

  // Only the clock is faked, so that waitFor and the promises run as usual.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-22T13:30:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** The next request stays open until the case answers it. */
  function holdAnswer() {
    const held = { resolve: (_: unknown) => {}, reject: (_: unknown) => {} }
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          held.resolve = resolve
          held.reject = reject
        }),
    )
    return held
  }
  const ok = (body: unknown) => ({ ok: true, json: async () => body })

  it('dates the answer between the live fields and items 6 to 8, only once there is one', async () => {
    const first = holdAnswer()
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    expect(screen.queryByText(/were loaded at/)).toBeNull()

    await act(async () => first.resolve(ok(evidence())))
    const line = screen.getByText(loadedAt(FIRST))
    expect(follows(item(5), line)).toBe(true)
    expect(follows(line, item(6))).toBe(true)
  })

  it('keeps the previous answer and an opened JSON box while a reload runs', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === EVIDENCE_URL
        ? ok(evidence())
        : ok({ request: { state: 'json', value: { transactionId: 'T-1' } }, answer: { state: 'none' } }),
    )
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    await loaded()
    const entry = screen.getByTestId('gnet-exchange-x1')
    fireEvent.click(within(entry).getAllByRole('button', { name: /^Show JSON/ })[0])
    const box = await within(entry).findByRole('group', { name: /^JSON:/ })
    const ids = () => [...document.querySelectorAll('[id]')].map((el) => el.id)
    const idsBefore = ids()
    const statusBefore = document.querySelectorAll('[role="status"]').length
    const calls = fetchMock.mock.calls.length

    vi.setSystemTime(new Date('2026-12-22T13:45:00Z'))
    const second = holdAnswer()
    expect(reloadButton().disabled).toBe(false)
    fireEvent.click(reloadButton())

    expect(reloadButton().disabled).toBe(true)
    fireEvent.click(reloadButton())
    expect(fetchMock).toHaveBeenCalledTimes(calls + 1)
    expect(screen.queryByText('Loading...')).toBeNull()
    expect(box.isConnected).toBe(true)
    expect(eventRows(6)).toHaveLength(2)
    expect(screen.getByText(loadedAt(FIRST))).toBeDefined()

    await act(async () => second.resolve(ok(evidence({ partnerEvents: [] }))))
    expect(itemText(6)).toContain('The partner has not sent a change for this reservation.')
    expect(screen.getByText(loadedAt(SECOND))).toBeDefined()
    expect(screen.queryByText(loadedAt(FIRST))).toBeNull()
    expect(reloadButton().disabled).toBe(false)
    expect(box.isConnected).toBe(true)
    // T17: a reload adds no status region and no id.
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(statusBefore)
    expect(ids()).toEqual(idsBefore)
  })

  it('keeps the previous answer with its time when a reload fails', async () => {
    await openWith()
    vi.setSystemTime(new Date('2026-12-22T13:45:00Z'))
    fetchMock.mockImplementationOnce(respond({ error: 'DB read failed' }, false))
    await act(async () => void fireEvent.click(reloadButton()))

    expect(screen.getByText(reloadFailed(FIRST))).toBeDefined()
    expect(screen.getByText(loadedAt(FIRST))).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(eventRows(6)).toHaveLength(2)
    expect(reloadButton().disabled).toBe(false)

    await act(async () => void fireEvent.click(reloadButton()))
    expect(screen.queryByText(/^Could not reload/)).toBeNull()
    expect(screen.getByText(loadedAt(SECOND))).toBeDefined()
  })

  it('a first load that fails has the error block and no time', async () => {
    fetchMock.mockImplementation(respond({}, false))
    render(<GnetEvidenceSection booking={booking()} />)
    open()
    await screen.findByRole('alert')
    expect(screen.queryByText(/were loaded at/)).toBeNull()
    expect(screen.queryByText(/^Could not reload/)).toBeNull()

    // With no answer yet, asking again shows the three loading lines.
    fetchMock.mockImplementation(() => new Promise(() => {}))
    open()
    open()
    for (const n of [6, 7, 8]) expect(itemText(n)).toContain('Loading...')
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('shows the earlier answer, not the loading lines, when it is opened again', async () => {
    await openWith()
    open()
    vi.setSystemTime(new Date('2026-12-22T13:45:00Z'))
    const again = holdAnswer()
    open()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Loading...')).toBeNull()
    expect(screen.getByText(loadedAt(FIRST))).toBeDefined()

    await act(async () => again.resolve(ok(evidence())))
    expect(screen.getByText(loadedAt(SECOND))).toBeDefined()
  })

  it('a change of the booking moves items 1 to 5 only, and sends nothing', async () => {
    fetchMock.mockImplementation(respond(evidence()))
    const view = render(<GnetEvidenceSection booking={booking()} />)
    open()
    await loaded()
    const lower = () => [6, 7, 8].map(itemText)
    const before = lower()

    vi.setSystemTime(new Date('2026-12-22T13:45:00Z'))
    view.rerender(<GnetEvidenceSection booking={booking({ status: 'cancelled', pickup_time: '11:00:00' })} />)

    expect(itemText(1)).toContain('2026-12-30 · 11:00:00')
    expect(lower()).toEqual(before)
    expect(screen.getByText(loadedAt(FIRST))).toBeDefined()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

// == UWR-03, UIN-01, UIN-02: checked lists, the chip colours and the pointer to the exchange ============================

describe('GnetEvidenceSection: a list with one bad element reads as not read (UWR-03)', () => {
  const EXCHANGE_UNREADABLE = 'Could not read the exchange log.'
  const EVENTS_UNREADABLE = 'Could not read the partner requests.'
  const good = () => evidence()
  const withBad = (part: 'exchanges' | 'partnerEvents' | 'partnerValues', bad: unknown) => ({
    ...good(),
    [part]: [...(good()[part] as unknown[]), bad],
  })

  it.each([
    ['null', null],
    ['a row without a direction', { ...exchange({ id: 'x9' }), direction: undefined }],
    ['a row with an object for a message', { ...exchange({ id: 'x9' }), message: { text: 'x' } }],
  ])('exchanges with %s', async (_name, bad) => {
    await openWith(withBad('exchanges', bad))
    expect(itemText(8)).toContain(EXCHANGE_UNREADABLE)
    expect(eventRows(6)).toHaveLength(2)
    expect(eventRows(7)).toHaveLength(2)
    expect(itemText(7)).not.toContain(POINTER)
  })

  it.each([
    ['null', null],
    ['an event without a fields list', { ...partnerEvent({ id: 'e9' }), fields: undefined }],
    ['a field name that is not a text', { ...partnerEvent({ id: 'e9' }), fields: [null] }],
    ['a kind that is not a text', { ...partnerEvent({ id: 'e9' }), kind: 7 }],
    ['a reason that is not a text', { ...partnerEvent({ id: 'e9', outcome: 'refused' }), reasonText: { a: 1 } }],
  ])('partner events with %s', async (_name, bad) => {
    await openWith(withBad('partnerEvents', bad))
    expect(itemText(6)).toContain(EVENTS_UNREADABLE)
    expect(itemText(7)).toContain(EVENTS_UNREADABLE)
    expect(within(item(8)).getByTestId('gnet-exchange-list-b1')).toBeDefined()
  })

  it.each([
    ['null', null],
    ['a row without a time', { field: 'pickup_time', oldValue: 'a', newValue: 'b' }],
    ['an object for a value', { at: APPLIED_AT, field: 'pickup_time', oldValue: {}, newValue: 'b' }],
  ])('partner values with %s: the events stay, without values', async (_name, bad) => {
    await openWith({ ...good(), partnerValues: [bad, ...good().partnerValues!] })
    expect(eventRows(6)[0]).toEqual(['Applied22 Dec 2026, 14:30:00', 'Pickup time', 'Luggage'])
    expect(itemText(6)).toContain(VALUES_UNREADABLE)
    expect(eventRows(7)[1]).toEqual(['Cancelled25 Dec 2026, 11:00:00', 'We answered: cancelled.'])
  })
})

describe('GnetEvidenceSection: the chips and the pointer', () => {
  const chipColour = (n: number, label: string) =>
    (within(item(n)).getAllByText(label)[0].parentElement as HTMLElement).style.color

  it('a refused change and a refused cancel are danger; a refused exchange stays amber (UIN-01)', async () => {
    await openWith(evidence({ exchanges: [exchange({ success: false, httpStatus: 409 })] }))
    expect(chipColour(6, 'Refused')).toBe('var(--status-danger-fg)')
    expect(chipColour(7, 'Refused')).toBe('var(--status-danger-fg)')
    expect(chipColour(6, 'Applied')).toBe('var(--status-ok-fg)')
    expect(chipColour(7, 'Cancelled')).toBe('var(--status-danger-fg)')
    expect(chipColour(8, 'Refused')).toBe('var(--status-amber-fg)')
  })

  it('points at the exchange when it holds an inbound cancel (UIN-02)', async () => {
    await openWith(evidence({ exchanges: [exchange({ kind: 'cancel' })] }))
    expect(itemText(7)).toContain(POINTER)
  })

  it.each([
    ['only status rows', [exchange({ direction: 'out', kind: 'status' })]],
    ['only other inbound kinds', [exchange(), exchange({ id: 'x2', kind: 'quote' })]],
    ['only an outbound cancel', [exchange({ direction: 'out', kind: 'cancel' })]],
  ])('does not point at the exchange with %s (UIN-02)', async (_name, exchanges) => {
    await openWith(evidence({ exchanges }))
    expect(eventRows(7)).toHaveLength(2)
    expect(itemText(7)).not.toContain(POINTER)
  })
})
