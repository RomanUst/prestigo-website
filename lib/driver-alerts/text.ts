// Phase 106 (PUSH-07): what an alert may say on a locked screen. Never a passenger name or a phone number.

import { placeLabel } from '@/lib/driver-cabinet/format'

const PLACE_MAX = 28

/** An address is free text. Whatever looks like a phone number is left out. */
function withoutPhone(text: string): string {
  return text
    .replace(/(?:\+|\b)\d[\d ().\-\u00a0]{6,}\d/g, (run) => {
      const digits = run.replace(/\D/g, '').length
      return digits >= 9 || (run.startsWith('+') && digits >= 7) ? '' : run
    })
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** A short place name out of an address. */
export function alertPlace(address: string | null | undefined): string {
  return placeLabel(typeof address === 'string' ? withoutPhone(address) : null, PLACE_MAX)
}

/** 'Airport to Hotel Aria', or 'Airport, as directed' without a drop-off. */
export function alertRoute(origin: string | null | undefined, destination: string | null | undefined): string {
  const from = alertPlace(origin)
  const to = alertPlace(destination)
  return to === '' ? `${from}, as directed` : `${from} to ${to}`
}
