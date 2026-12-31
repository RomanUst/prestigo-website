// What the trip screen says, worked out from the server's answer and the clock
// (APP-04, APP-06, APP-07). Plain data: the screen only draws it.
import type { ActiveTrip, ClosedRide } from '../../../../shared/driver-api'
import { S } from '../strings'
import { dialable, type Place } from './navigation'

// Joined to the address of the site and handed to other apps: nothing but the sign page gets through.
const SIGN_PATH = /^\/driver\/sign\/[0-9a-f-]{36}$/

export interface DetailRow {
  caption: string
  lines: string[]
}

export interface RoutePoint {
  key: string
  caption: string
  address: string
  airport: string | null
  /** 'wait 10 min'; null when the server gives no waiting text. */
  waiting: string | null
  place: Place
  navigateTitle: string
}

export interface PhoneLine {
  shown: string
  /** '' when there is nothing to dial. */
  dial: string
  who: string
}

export interface TripView {
  when: string
  status: string | null
  isTest: boolean
  headline: string[]
  route: RoutePoint[]
  passengers: {
    count: string | null
    list: { name: string; phones: PhoneLine[]; hint: string | null }[]
    hint: string | null
  }
  nameSign: string | null
  /** The page of the site that shows the sign on another screen. */
  signPath: string | null
  details: DetailRow[]
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** 'Wed 4 Nov 2026' from YYYY-MM-DD. */
export function dateText(date: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return date
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return `${DAYS[day.getUTCDay()]} ${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]} ${day.getUTCFullYear()}`
}

/** The word for a status, or null for one this version does not know. */
export function statusLabel(status: string): string | null {
  return Object.hasOwn(S.trip.status, status) ? S.trip.status[status] : null
}

export function bookingText(reference: string, isTest: boolean): string {
  return isTest ? reference + S.dot + S.test : reference
}

/** 'PRG · LH 1234' ends in a flight number, 'PRG · FBO' does not. */
function carriesFlight(line: string | null): boolean {
  return /^\d{1,5}$/.test(line?.trim().split(/\s+/).pop() ?? '')
}

function noteCaption(note: ActiveTrip['notes'][number]): string {
  if (note.scope === 'stop' && note.stopPosition !== null) return S.trip.noteStop(note.stopPosition)
  return Object.hasOwn(S.trip.noteCaption, note.scope) ? S.trip.noteCaption[note.scope] : S.trip.noteOther
}

function route(trip: ActiveTrip): RoutePoint[] {
  return [
    {
      key: 'pickup', caption: S.trip.pickup, address: trip.pickup.address, airport: trip.airport.pickup,
      waiting: null, place: trip.pickup, navigateTitle: S.trip.navigatePickup,
    },
    ...trip.stops.map(stop => ({
      key: `stop-${stop.position}`, caption: S.trip.stop(stop.position), address: stop.address, airport: stop.airport,
      waiting: stop.waitMinutes === null ? null : S.trip.waiting(stop.waitMinutes),
      place: stop, navigateTitle: S.trip.navigateStop(stop.position),
    })),
    {
      key: 'dropoff', caption: S.trip.dropoff, address: trip.dropoff.address, airport: trip.airport.dropoff,
      waiting: null, place: trip.dropoff, navigateTitle: S.trip.navigateDropoff,
    },
  ]
}

function passengers(trip: ActiveTrip): TripView['passengers'] {
  if (trip.contentFailed) {
    return { count: null, list: [{ name: trip.passengerLabel, phones: [], hint: null }], hint: S.trip.contentFailed }
  }
  const list = trip.passengers.map(passenger => {
    const phones = passenger.phones?.map(phone => {
      const shown = phone.trim()
      return { shown, dial: dialable(phone), who: passenger.name === null ? shown : `${passenger.name}, ${shown}` }
    })
    return {
      name: passenger.name ?? S.trip.nameNotGiven,
      phones: phones ?? [],
      hint: phones?.length === 0 ? S.trip.phoneNotGiven : null,
    }
  })
  const shown = trip.passengers.some(passenger => passenger.phones !== undefined)
  const hint = !trip.hasPhones
    ? S.trip.noPhone
    : trip.phonesUnlockAt !== null && !shown
      ? S.trip.phoneAppears(trip.phonesUnlockAt)
      : null
  return { count: S.trip.passengerCount(trip.passengerCount), list, hint }
}

function details(trip: ActiveTrip): DetailRow[] {
  const rows: (DetailRow | null)[] = [
    { caption: S.trip.booking, lines: [bookingText(trip.reference, trip.isTest)] },
    trip.driverFee ? { caption: S.trip.fee, lines: [trip.driverFee] } : null,
    // On the way only the word: the amount comes with the last step.
    trip.cash === null ? null : { caption: S.trip.payment, lines: [S.trip.cashPayment] },
    trip.driverName ? { caption: S.trip.driver, lines: [trip.driverName] } : null,
    { caption: S.trip.vehicleClass, lines: [trip.vehicleLabel] },
    {
      caption: S.trip.vehicle,
      lines:
        trip.vehicle === null
          ? [S.trip.vehicleUnknown]
          : [
              [`${trip.vehicle.make} ${trip.vehicle.model}`.trim(), trip.vehicle.colour?.trim()].filter(Boolean).join(', '),
              trip.vehicle.plate.trim(),
            ].filter(Boolean),
    },
    trip.flight && !carriesFlight(trip.airport.pickup) && !carriesFlight(trip.airport.dropoff)
      ? { caption: S.trip.flight, lines: [trip.flight] }
      : null,
    trip.landing === null
      ? null
      : { caption: S.trip.arrival, lines: [S.trip.landing(trip.landing.time), S.trip.pickupAt(trip.pickupTime)] },
    trip.freeWaitUntil === null
      ? null
      : { caption: S.trip.freeWaiting, lines: [S.trip.freeWaitingUntil(trip.freeWaitUntil)] },
    ...trip.notes.map(note => ({ caption: noteCaption(note), lines: [note.body] })),
  ]
  return rows.filter(row => row !== null)
}

export function tripView(trip: ActiveTrip): TripView {
  const headline: string[] = []
  if (trip.tour !== null) {
    headline.push(trip.tour.title)
    if (trip.tour.hoursText) headline.push(S.trip.tourHours(trip.tour.hoursText))
    if (trip.tour.description) headline.push(trip.tour.description)
  } else if (trip.hourly !== null) {
    headline.push(S.trip.hourly(trip.hourly.duration))
  }
  return {
    when: `${dateText(trip.pickupDate)}, ${trip.pickupTime}`,
    status: statusLabel(trip.status),
    isTest: trip.isTest,
    headline,
    route: route(trip),
    passengers: passengers(trip),
    nameSign: trip.nameSign?.trim() ? trip.nameSign : null,
    signPath: SIGN_PATH.test(trip.signPath ?? '') ? trip.signPath : null,
    details: details(trip),
  }
}

export interface ClosedView {
  heading: string
  body: string
  completed: boolean
  rows: DetailRow[]
}

export function closedView(closed: ClosedRide): ClosedView {
  const { completed, cancelled, no_show, other } = S.closed
  const text = new Map([['completed', completed], ['cancelled', cancelled], ['no_show', no_show]]).get(closed.state) ?? other
  const done = closed.state === 'completed'
  const rows: DetailRow[] = [
    { caption: S.trip.booking, lines: [bookingText(closed.reference, closed.isTest)] },
    { caption: S.closed.date, lines: [closed.dateLabel] },
    { caption: S.closed.pickupTime, lines: [closed.pickupTime] },
    { caption: S.trip.pickup, lines: [closed.pickup] },
    { caption: S.trip.dropoff, lines: [closed.dropoff] },
    { caption: S.trip.vehicleClass, lines: [closed.vehicleLabel] },
  ]
  if (done && closed.feeLabel) rows.push({ caption: S.trip.fee, lines: [closed.feeLabel] })
  return { ...text, completed: done, rows }
}

/** The letters of the name sign fill the long side of the screen (turned by 90 degrees). */
export function signFontSize(text: string, long: number, short: number): number {
  const words = text.trim().split(/\s+/)
  const longest = Math.max(1, ...words.map(word => word.length))
  // A letter is about 0.62 of its height wide; up to three lines of 1.15 share the short side.
  const byWord = long / (longest * 0.62)
  for (const lines of [1, 2, 3, 4, 6]) {
    const size = Math.min(byWord, short / (lines * 1.15))
    if (text.length * size * 0.62 <= long * lines * (lines === 1 ? 1 : 0.8)) return Math.floor(Math.min(size, 220))
  }
  return Math.max(24, Math.floor(Math.min(byWord, short / (8 * 1.15))))
}
