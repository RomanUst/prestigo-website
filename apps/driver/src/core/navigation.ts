// Links that leave the app: only a destination or a number goes with them
// (D-06). The same addresses as the site's lib/driver-nav-url.ts; a test holds
// them equal.
export interface Place {
  address: string
  lat: number | null
  lng: number | null
}

const point = (place: Place) => (place.lat === null || place.lng === null ? null : `${place.lat},${place.lng}`)

export function googleMapsUrl(place: Place): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${point(place) ?? encodeURIComponent(place.address)}`
}

export function wazeUrl(place: Place): string {
  const at = point(place)
  return `https://waze.com/ul?${at === null ? `q=${encodeURIComponent(place.address)}` : `ll=${at}`}&navigate=yes`
}

/** Digits and a plus only; '' when nothing is left to dial. */
export function dialable(phone: string): string {
  return phone.replace(/[^\d+]/g, '')
}
