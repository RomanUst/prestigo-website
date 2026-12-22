import React from 'react'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import { GnetEvidenceSection } from '@/components/admin/gnet/GnetEvidenceSection'
import type { AdminBooking, AdminLocationParts, AdminReservationContent } from '@/components/admin/bookingTypes'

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
    render(<GnetEvidenceSection booking={booking({ gnet: null, trip_vehicle: null })} />)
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
