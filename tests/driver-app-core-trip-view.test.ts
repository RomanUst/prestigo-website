import { describe, expect, it } from 'vitest'

import { googleMapsDirectionsUrl, wazeNavigationUrl } from '@/lib/driver-nav-url'
import { formatPickupDate } from '@/lib/driver-trip-format'
import { activeTripSchema } from '@/shared/driver-api'
import { dialable, googleMapsUrl, wazeUrl } from '@/apps/driver/src/core/navigation'
import { closedView, dateText, signFontSize, tripView } from '@/apps/driver/src/core/trip-view'

import { activeTrip } from './fixtures/driver-app/core'

const row = (view: ReturnType<typeof tripView>, caption: string) => view.details.find(item => item.caption === caption)?.lines

describe('links out of the app', () => {
  const point = { address: 'Example Street 1, Praha', lat: 50.1, lng: 14.4 }
  const address = { address: 'Letiště & Terminal 2', lat: null, lng: null }

  it('are the ones of the web cabinet', () => {
    expect(googleMapsUrl(point)).toBe(googleMapsDirectionsUrl({ lat: 50.1, lng: 14.4 }))
    expect(googleMapsUrl(address)).toBe(googleMapsDirectionsUrl({ address: address.address }))
    expect(wazeUrl(point)).toBe(wazeNavigationUrl({ lat: 50.1, lng: 14.4 }))
    expect(wazeUrl(address)).toBe(wazeNavigationUrl({ address: address.address }))
  })

  it('carry the destination and nothing about the ride', () => {
    const trip = activeTrip()
    for (const place of tripView(trip).route.map(item => item.place)) {
      const links = decodeURIComponent(googleMapsUrl(place) + wazeUrl(place))
      for (const secret of [trip.reference, trip.assignmentId, trip.passengerLabel]) expect(links).not.toContain(secret)
    }
  })

  it('dial digits and a plus only', () => {
    expect(dialable('+420 (601) 000-001')).toBe('+420601000001')
    expect(dialable('n/a')).toBe('')
  })
})

describe('the trip screen', () => {
  it('offers the sign page for a tablet, and nothing else that comes as a path', () => {
    const path = '/driver/sign/33333333-3333-4333-8333-333333333333'
    expect(tripView(activeTrip({ signPath: path })).signPath).toBe(path)
    for (const signPath of [null, '', '.example.com/x', '@example.com/', `${path}/x`, '/driver/trip/33333333-3333-4333-8333-333333333333']) {
      expect(tripView(activeTrip({ signPath })).signPath).toBeNull()
    }
  })

  it('reads the answer of a server that does not send the sign page yet', () => {
    const { signPath: _none, ...old } = activeTrip()
    expect(activeTripSchema.parse(old).signPath).toBeNull()
  })

  it('has date, status and route in order', () => {
    const view = tripView(
      activeTrip({
        status: 'on_location',
        airport: { pickup: null, dropoff: 'PRG · LH 1234' },
        stops: [
          { position: 1, address: 'Stop A', waitMinutes: 10, lat: null, lng: null, airport: null },
          { position: 2, address: 'Stop B', waitMinutes: 0, lat: null, lng: null, airport: null },
          { position: 3, address: 'Stop C', waitMinutes: null, lat: null, lng: null, airport: null },
        ],
      }),
    )
    expect(view).toMatchObject({ when: 'Sun 10 Jan 2027, 10:00', status: 'On site', isTest: true })
    expect(view.route.map(item => [item.caption, item.airport, item.waiting])).toEqual([
      ['Pickup', null, null],
      ['Stop 1', null, 'wait 10 min'],
      ['Stop 2', null, 'no waiting'],
      ['Stop 3', null, null],
      ['Drop-off', 'PRG · LH 1234', null],
    ])
  })

  it('writes dates as the cabinet does', () => {
    for (const date of ['2027-01-10', '2027-03-28', '2028-02-29', '2027-10-31']) expect(dateText(date)).toBe(formatPickupDate(date))
  })

  it.each(['new_status', 'constructor'])('shows no word for the unknown status %s', status => {
    expect(tripView(activeTrip({ status })).status).toBeNull()
  })

  it('shows names before the phones, and says when the phones come', () => {
    const view = tripView(activeTrip({ phonesUnlockAt: '09:00', passengers: [{ name: 'Testa Example' }, { name: null }], passengerCount: 2 }))
    expect(view.passengers).toEqual({
      count: '2 passengers',
      list: [
        { name: 'Testa Example', phones: [], hint: null },
        { name: 'Name not given', phones: [], hint: null },
      ],
      hint: 'Phone appears at 09:00, one hour before pickup.',
    })
  })

  it('shows the phones the server gave', () => {
    const view = tripView(
      activeTrip({ passengers: [{ name: 'Testa', phones: [' +420 601 000 001 '] }, { name: null, phones: ['601 000 002'] }, { name: 'Testo', phones: [] }] }),
    )
    expect(view.passengers.list.map(item => item.phones)).toEqual([
      [{ shown: '+420 601 000 001', dial: '+420601000001', who: 'Testa, +420 601 000 001' }],
      [{ shown: '601 000 002', dial: '601000002', who: '601 000 002' }],
      [],
    ])
    expect(view.passengers.list[2].hint).toBe('Phone not given')
    expect(view.passengers.hint).toBeNull()
  })

  it('says when there is no phone, and when nothing could be loaded', () => {
    expect(tripView(activeTrip({ hasPhones: false })).passengers.hint).toBe('No phone number was given. Contact the office.')
    expect(tripView(activeTrip({ contentFailed: true, passengers: [] })).passengers).toEqual({
      count: null,
      list: [{ name: 'Testa Example', phones: [], hint: null }],
      hint: 'Passenger details could not be loaded. Contact the office.',
    })
  })

  it('lists the details in the order of the cabinet', () => {
    const view = tripView(
      activeTrip({
        driverFee: '900 Kč',
        cash: { amountLabel: '2 000 Kč', state: 'due' },
        flight: 'LH 1234',
        landing: { date: '2027-01-10', time: '09:30', offsetMin: 30 },
        freeWaitUntil: '11:00',
        notes: [
          { scope: 'stop', stopPosition: 2, body: 'Ring twice' },
          { scope: 'driver', stopPosition: null, body: 'Water' },
          { scope: 'brand_new', stopPosition: null, body: 'Something' },
        ],
      }),
    )
    expect(view.details).toEqual([
      { caption: 'Booking', lines: ['TEST-1 · TEST'] },
      { caption: 'Your fee', lines: ['900 Kč'] },
      { caption: 'Payment', lines: ['Cash payment'] },
      { caption: 'Driver', lines: ['Example Driver'] },
      { caption: 'Vehicle class', lines: ['Business Class'] },
      { caption: 'Vehicle', lines: ['Mercedes-Benz E-Class, Black', 'TEST 123'] },
      { caption: 'Flight', lines: ['LH 1234'] },
      { caption: 'Arrival', lines: ['Landing 09:30', 'Pickup 10:00'] },
      { caption: 'Waiting', lines: ['Free waiting until 11:00'] },
      { caption: 'Stop 2 note', lines: ['Ring twice'] },
      { caption: 'Driver note', lines: ['Water'] },
      { caption: 'Other note', lines: ['Something'] },
    ])
    // The amount to collect comes with the last step only.
    expect(JSON.stringify(view)).not.toContain('2 000')
  })

  it('does not repeat a flight that the airport line has', () => {
    const flight = 'LH 1234'
    expect(row(tripView(activeTrip({ flight, airport: { pickup: 'PRG · LH 1234', dropoff: null } })), 'Flight')).toBeUndefined()
    expect(row(tripView(activeTrip({ flight, airport: { pickup: 'PRG · FBO', dropoff: null } })), 'Flight')).toEqual([flight])
  })

  it('says when no car is chosen', () => {
    expect(row(tripView(activeTrip({ vehicle: null })), 'Vehicle')).toEqual(['Not chosen yet. Ask the office.'])
  })

  it('has a line for an hourly trip and lines for a tour', () => {
    expect(tripView(activeTrip({ hourly: { duration: '3 hours' } })).headline).toEqual(['Hourly trip · 3 hours'])
    expect(tripView(activeTrip({ hourly: { duration: null } })).headline).toEqual(['Hourly trip'])
    expect(
      tripView(activeTrip({ hourly: { duration: '8 hours' }, tour: { title: 'Example Tour', hoursText: '8 hours', description: null } })).headline,
    ).toEqual(['Example Tour', '8 hours. Return to the pickup address.'])
  })
})

describe('a closed ride', () => {
  const closed = {
    state: 'completed', reference: 'TEST-1', dateLabel: 'Sun 10 Jan 2027', pickupTime: '10:00', pickup: 'A', dropoff: 'B',
    vehicleLabel: 'First Class', feeLabel: '900 Kč', isTest: false, cash: null,
  }

  it.each([
    ['completed', 'Trip completed', true],
    ['cancelled', 'Ride cancelled', false],
    ['no_show', 'Marked as no-show', false],
    ['brand_new', 'Ride closed', false],
  ])('%s', (state, heading, fee) => {
    const view = closedView({ ...closed, state })
    expect(view.heading).toBe(heading)
    expect(view.rows.some(item => item.caption === 'Your fee')).toBe(fee)
  })
})

describe('the name sign', () => {
  it.each(['Li', 'Testa Example', 'Example Conference Delegation Prague 2027', 'Wolfeschlegelsteinhausenbergerdorff', 'A'.repeat(120)])(
    'fits: %s',
    text => {
      const [long, short] = [700, 260]
      const size = signFontSize(text, long, short)
      expect(size).toBeGreaterThanOrEqual(text.length > 100 ? 9 : 24)
      expect(size).toBeLessThanOrEqual(220)
      const longest = Math.max(...text.split(' ').map(word => word.length))
      if (text.length < 100) expect(longest * size * 0.62).toBeLessThanOrEqual(long + 1)
    },
  )
})
