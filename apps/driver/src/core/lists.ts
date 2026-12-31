// The small rules of the three tabs (APP-02, APP-03).
import type { MeResponse, Offer, RideRow } from '../../../../shared/driver-api'
import { S } from '../strings'
import { pragueDate, pragueDay, pragueTime } from './prague'

/** The number on the Offers tab, or null for none. */
export function offersBadge(count: number): string | null {
  if (count <= 0) return null
  return count > 9 ? '9+' : String(count)
}

/** 'No connection. Saved at 14:32.' */
export function savedLine(savedAt: number, now: number): string {
  const time = pragueTime(savedAt) ?? ''
  return pragueDate(savedAt) === pragueDate(now)
    ? S.common.savedToday(time)
    : S.common.savedEarlier(pragueDay(savedAt) ?? '', time)
}

export interface RideRowText {
  name: string
  badges: { label: string; tone: 'info' | 'ok' | 'neutral' }[]
  meta: string
}

/** A badge this version does not know is left out. */
export function rideRowText(row: RideRow): RideRowText {
  const label = row.badge === null || !Object.hasOwn(S.rides.badge, row.badge) ? undefined : S.rides.badge[row.badge]
  const badges: RideRowText['badges'] = []
  if (label !== undefined) {
    const over = row.badge === 'cancelled' || row.badge === 'no_show'
    badges.push({ label, tone: row.badge === 'completed' ? 'ok' : over ? 'neutral' : 'info' })
  }
  if (row.isTest) badges.push({ label: S.test, tone: 'neutral' })
  return {
    name: (row.isTest ? S.rides.testRide : '') + row.accessibleName,
    badges,
    meta: [row.firstName, row.plate ?? S.rides.platePending, row.vehicleLabel].filter(Boolean).join(S.dot),
  }
}

export function offerPassengerLine(offer: Offer): string {
  return [offer.firstName === '' ? '' : S.offers.passenger(offer.firstName), offer.vehicleLabel].filter(Boolean).join(S.dot)
}

/** The month before or after 'YYYY-MM'. */
export function shiftMonth(month: string, by: 1 | -1): string {
  const [year, number] = month.split('-').map(Number)
  const index = year * 12 + number - 1 + by
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

export function profileRows(me: MeResponse): { label: string; value: string }[] {
  return [
    { label: S.you.phone, value: me.phone || S.none },
    { label: S.you.email, value: me.email || S.none },
    { label: S.you.vehicle, value: me.vehicle || S.none },
    { label: S.you.plate, value: me.plate || S.you.platePending },
  ]
}

export function profileCounts(me: MeResponse): { label: string; value: string }[] {
  return [
    { label: S.you.ridesCompleted, value: String(me.ridesCompleted) },
    { label: S.you.offersAccepted, value: me.offersAcceptedPercent === null ? S.none : `${me.offersAcceptedPercent}%` },
  ]
}
