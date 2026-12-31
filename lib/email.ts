import { Resend } from 'resend'
import { czkToEur, formatCZK, formatEUR } from '@/lib/currency'
import { EXTRAS_CONFIG } from '@/lib/extras'
import { BUSINESS_PHONE_DISPLAY, BUSINESS_TEL_URL, TRIPADVISOR_URL, TRUSTPILOT_URL } from '@/lib/contact-channels'
import { loadStopsSafe } from '@/lib/booking-stops'
import { waitingTotalEur } from '@/lib/stops'
import { pickupFromLanding } from '@/lib/airport-pickup'
import { PARTNER_REFUSAL_REASON_LABELS, type PartnerRefusalReason } from '@/lib/gnet-partner-change'
import { testSubject } from '@/lib/gnet-test-flag'
import type { ReleaseReason } from '@/lib/fleet-release-notify'
import { withEmailLayout } from '@/lib/email-layout'

// D-11 (Phase 77-02): every customer-facing transactional email replies to the
// bookings@ Chatwoot inbox, so a customer reply becomes an operator-visible
// conversation. roman@rideprestigo.com stays the sales mailbox, reserved for
// EspoCRM (Phase 80) — never set as replyTo on a customer-facing email.
export const CUSTOMER_REPLY_TO = 'bookings@rideprestigo.com'

// Footer contact pair shared by the transactional email templates (Phase 78 D-21):
// the phone follows the single business-number constant.
// HTML: explicit gold links, otherwise mail apps auto-link the address and the phone in dark blue on the navy background.
const EMAIL_LINK_STYLE = 'color: #16202A; text-decoration: underline;'
export const EMAIL_CONTACT_LINE = `<a href="mailto:info@rideprestigo.com" style="${EMAIL_LINK_STYLE}">info@rideprestigo.com</a> or <a href="${BUSINESS_TEL_URL}" style="${EMAIL_LINK_STYLE}">${BUSINESS_PHONE_DISPLAY}</a>`

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com'
// Wordmark as a static raster image — letter-spaced inline spans render
// inconsistently (overlapping/garbled) across email clients (Outlook, some
// webmail preview panes), so transactional emails use this fixed asset instead.
// The host is read at call time (not frozen at module load) so the address is
// always the one configured for the running environment.
export function emailLogoImg(heightPx: number): string {
  // The wordmark as letter-spaced text in ink on the light panel (the look of "Your chauffeur is assigned").
  const size = Math.max(12, Math.round(heightPx * 0.78))
  const gap = Math.round(size * 0.3)
  return `<div style="font-family: 'Fraunces', Georgia, 'Times New Roman', serif; font-size: ${size}px; line-height: 1; letter-spacing: ${gap}px; padding-left: ${gap}px; color: #16202A; text-align: center;">PRESTIGO</div>`
}


// Lazy initialisation — avoids module-load crash when RESEND_API_KEY is absent
// (e.g. Preview environment where email sending is not needed)
let _resend: Resend | null = null
function getResend(): Resend {
  if (!_resend) {
    if (!process.env.RESEND_API_KEY) {
      throw new Error('RESEND_API_KEY environment variable is not configured')
    }
    _resend = withEmailLayout(new Resend(process.env.RESEND_API_KEY))
  }
  return _resend
}

export interface BookingEmailData {
  bookingReference: string
  tripType: string
  originAddress: string
  destinationAddress: string
  pickupDate: string        // 'YYYY-MM-DD'
  pickupTime: string        // 'HH:MM'
  returnDate?: string
  vehicleClass: string
  passengers: number
  luggage: number
  hours?: number
  distanceKm?: number
  amountCzk: number
  extraChildSeat: boolean
  extraMeetGreet: boolean
  extraLuggage: boolean
  firstName: string
  lastName: string
  email: string
  phone: string
  flightNumber?: string
  terminal?: string
  specialRequests?: string
  /**
   * Cancellation box and Manage booking button in the booking language (Phase 89, CANC-02), built by
   * lib/payments/emails/policy-block.ts; shown below the journey table. Absent for a booking that stored no policy,
   * and then the email is byte-identical to the one sent before Phase 89.
   */
  policyBlockHtml?: string
  /**
   * Phase 91 (STOP-04, STOP-05): the booking id lets the send functions read the stored stops, and the landing fields
   * add the airport landing and pickup rows. All optional: without them the email is byte-identical to the one sent
   * before Phase 91.
   */
  bookingId?: string
  landingDate?: string
  landingTime?: string
  pickupOffsetMin?: number
  /**
   * The currency the client paid in (IN-08): the waiting total of the client email is printed in it. Absent = unknown, and
   * then the client email shows no waiting amount rather than a wrong currency.
   */
  currency?: 'eur' | 'czk'
  /**
   * Phase 93 (TRIP-04, D-11): a tour booking (tripType 'tour') carries its title (the English snapshot stored on the
   * booking) and the extra hours the client added; `hours` is then the whole time at the destination (included + extra).
   * Both are optional: every other booking is byte-identical to the email sent before Phase 93.
   */
  tourTitle?: string | null
  tourExtraHours?: number | null
  /**
   * Set only for a price request (app/api/submit-quote): the office email then says that a price is needed and lists what
   * only the request carries. Absent for every booking, whose email stays byte-identical.
   */
  quoteRequest?: {
    returnTime?: string
    infantSeat?: boolean
    boosterSeat?: boolean
    stops?: ReadonlyArray<{ address: string; waitMinutes: number }>
  }
}

/** Escape user-supplied strings before embedding in HTML */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function formatVehicleLabel(vehicleClass: string): string {
  if (vehicleClass === 'first_class') return 'First Class'
  if (vehicleClass === 'business_van') return 'Business Van'
  return vehicleClass.charAt(0).toUpperCase() + vehicleClass.slice(1)
}

function formatPickupDate(dateStr: string): string {
  // dateStr is 'YYYY-MM-DD'
  const [year, month, day] = dateStr.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

// ── Tour rows (Phase 93, TRIP-04, D-11 / D-12) ──────────────────────────────
// A tour booking reads as a day trip: its title, the time at the destination (hours included + extra) and the address the
// car picks the client up from and brings them back to. English, like the shell these emails are built in.

export interface EmailTourFacts {
  title: string
  /** The whole time at the destination (included + extra hours). */
  hours: number | undefined
  extraHours: number
  pickupAddress: string
  /** Migration 096: the itinerary of a tour sold through a quote (operator plain text); absent when there is none. */
  description?: string
}

const plural = (n: number, one: string, other: string): string => `${n} ${n === 1 ? one : other}`

/** 'Time at the destination' value: '5 hours included' and, with extra hours, ', +1 hour extra'. */
export function tourTimeAtDestinationText(hours: number | undefined, extraHours: number): string {
  const total = hours ?? 0
  const extra = Math.max(0, Math.min(extraHours, total))
  const included = total - extra
  const base = `${plural(included, 'hour', 'hours')} included`
  return extra > 0 ? `${base}, +${plural(extra, 'hour', 'hours')} extra` : base
}

/** The tour facts of a booking, or null when it is not a tour (or has no title to show). */
function tourFactsOf(
  tripType: string,
  title: string | null | undefined,
  hours: number | undefined,
  extraHours: number | null | undefined,
  pickupAddress: string,
  description?: string | null,
): EmailTourFacts | null {
  if (tripType !== 'tour' || !title) return null
  const text = description?.trim()
  return { title, hours, extraHours: extraHours && extraHours > 0 ? extraHours : 0, pickupAddress, ...(text ? { description: text } : {}) }
}

function emailLabelValueRow(label: string, valueHtml: string): string {
  return `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">${label}</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${valueHtml}</td>
          </tr>`
}

/** The table row 'Day trip' (replaces the Route row of a tour). Every operator-authored string is escaped (T-93-53). */
function tourDayTripRowHtml(t: EmailTourFacts): string {
  return emailLabelValueRow('Day trip', escapeHtml(t.title))
}

/** The rows 'Time at the destination' and 'Pickup and return' of a tour. */
function tourDetailRowsHtml(t: EmailTourFacts): string {
  return (
    emailLabelValueRow('Time at the destination', escapeHtml(tourTimeAtDestinationText(t.hours, t.extraHours))) +
    emailLabelValueRow('Pickup and return', escapeHtml(t.pickupAddress)) +
    (t.description ? emailLabelValueRow('About the trip', multilineHtml(t.description)) : '')
  )
}

/** Operator plain text with its line breaks: every line escaped, joined with <br>. */
function multilineHtml(text: string): string {
  return text
    .split(/\r\n|\r|\n/)
    .map((part) => escapeHtml(part))
    .join('<br>')
}

/** The same three facts as plain lines for the manager alert. */
function tourTextLines(t: EmailTourFacts): string {
  return `Day trip: ${t.title}
Time at the destination: ${tourTimeAtDestinationText(t.hours, t.extraHours)}
Pickup and return: ${t.pickupAddress}${t.description ? `\nAbout the trip:\n${t.description}` : ''}`
}

// ── Trip route rows (Phase 91, STOP-04 / STOP-05) ───────────────────────────
// The stops of a booking, their waiting and the airport landing / pickup, rendered the same way in the client
// confirmation, the status email, the driver emails and (as plain lines) the manager alert.

export interface EmailTripRoute {
  landing: { date: string; time: string; offsetMin: number } | null
  stops: Array<{ position: number; address: string | null; waitMinutes: number; feeEur: number }>
  /** The booking's own currency, for the waiting total of the client variant (IN-08). Absent / null = unknown: no amount. */
  currency?: 'eur' | 'czk' | null
}

const LANDING_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const LANDING_TIME_RE = /^\d{2}:\d{2}$/

/** What a send function needs to find the route of a booking: the id for the stops, the three landing values. */
interface EmailRouteSource {
  bookingId?: string | null
  landingDate?: string | null
  landingTime?: string | null
  pickupOffsetMin?: number | null
  currency?: string | null
}

/**
 * The route of a booking for an email: the stored stops (read through loadStopsSafe, so a failed read gives no stops
 * and never blocks the message) plus the landing when all three landing values are present and well formed.
 */
async function loadEmailTripRoute(source: EmailRouteSource): Promise<EmailTripRoute> {
  let stops: EmailTripRoute['stops'] = []
  if (source.bookingId) {
    try {
      stops = (await loadStopsSafe(source.bookingId)).map((s) => ({
        position: s.position,
        address: s.address,
        waitMinutes: s.waitMinutes,
        feeEur: s.feeEur,
      }))
    } catch {
      stops = []
    }
  }
  const { landingDate, landingTime, pickupOffsetMin } = source
  const landing =
    landingDate &&
    landingTime &&
    LANDING_DATE_RE.test(landingDate) &&
    LANDING_TIME_RE.test(landingTime) &&
    typeof pickupOffsetMin === 'number' &&
    Number.isFinite(pickupOffsetMin)
      ? { date: landingDate, time: landingTime, offsetMin: pickupOffsetMin }
      : null
  return { landing, stops, currency: source.currency === 'czk' || source.currency === 'eur' ? source.currency : null }
}

/** "Landing" / "Pickup" values for a route with a landing; the pickup is null when the landing does not parse. */
function landingPickupText(landing: NonNullable<EmailTripRoute['landing']>): { landing: string; pickup: string | null } {
  const derived = pickupFromLanding(landing.date, landing.time, landing.offsetMin)
  const pickup = derived
    ? derived.pickupDate === landing.date
      ? derived.pickupTime
      : `${formatPickupDate(derived.pickupDate)} at ${derived.pickupTime}`
    : null
  return { landing: `${formatPickupDate(landing.date)} at ${landing.time}`, pickup }
}

function stopWaitText(waitMinutes: number): string {
  return waitMinutes > 0 ? ` (wait ${waitMinutes} min)` : ''
}

/**
 * Table rows for the landing, the pickup after landing and each stop with its wait. '' when there is no landing and no
 * stop, so a booking without them renders exactly as before. Every user value is HTML-escaped. No variant shows a
 * waiting amount: the client sees one total (owner decision 2026-11-12) and the driver never sees money.
 */
export function tripRouteRowsHtml(route: EmailTripRoute, _variant: 'client' | 'driver'): string {
  const rows: string[] = []
  if (route.landing) {
    const text = landingPickupText(route.landing)
    rows.push(driverTripRow('Landing', escapeHtml(text.landing)))
    if (text.pickup) rows.push(driverTripRow('Pickup', escapeHtml(text.pickup)))
  }
  for (const stop of route.stops) {
    const where = stop.address ? escapeHtml(stop.address) : 'Pinned on the map'
    rows.push(driverTripRow(`Stop ${stop.position}`, `${where}${escapeHtml(stopWaitText(stop.waitMinutes))}`))
  }
  return rows.join('\n          ')
}

/** The same landing / pickup / stop / waiting information as plain lines for the manager alert ('' when empty). */
function tripRouteTextLines(route: EmailTripRoute): string {
  const lines: string[] = []
  if (route.landing) {
    const text = landingPickupText(route.landing)
    lines.push(`Landing: ${text.landing}`)
    if (text.pickup) lines.push(`Landing pickup: ${text.pickup} (+${route.landing.offsetMin} min)`)
  }
  for (const stop of route.stops) {
    lines.push(`Stop ${stop.position}: ${stop.address ?? 'pinned on the map'}${stopWaitText(stop.waitMinutes)}`)
  }
  const waiting = waitingTotalEur(route.stops)
  if (waiting > 0) lines.push(`Waiting at stops: ${formatEUR(waiting)}`)
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}

export function buildGoogleCalendarUrl(data: BookingEmailData): string {
  // Phase 93: a tour is a day trip; its event runs for the hours at the destination (the drive is not known here), not 1 hour.
  const tour = tourFactsOf(data.tripType, data.tourTitle, data.hours, data.tourExtraHours, data.originAddress)
  const title = tour ? `${tour.title} — Prestigo` : `PRESTIGO Transfer — ${data.bookingReference}`
  const details = tour
    ? `Booking ${data.bookingReference}. Day trip: ${tour.title}. Pickup and return: ${tour.pickupAddress}. Vehicle: ${data.vehicleClass}.`
    : `Booking ${data.bookingReference}. ${data.originAddress} to ${data.destinationAddress}. Vehicle: ${data.vehicleClass}.`
  const location = data.originAddress
  const durationMs = tour && tour.hours && tour.hours > 0 ? tour.hours * 60 * 60 * 1000 : 60 * 60 * 1000

  // Convert 'YYYY-MM-DD' + 'HH:MM' to 'YYYYMMDDTHHMMSS'
  const [year, month, day] = data.pickupDate.split('-')
  const [hour, minute] = data.pickupTime.split(':')
  const start = `${year}${month}${day}T${hour}${minute}00`

  // End = start + 1 hour (a tour: its hours) — use Date arithmetic to handle midnight rollover correctly
  const startDate = new Date(`${year}-${month}-${day}T${hour}:${minute}:00`)
  const endDate = new Date(startDate.getTime() + durationMs)
  const endYear = String(endDate.getFullYear())
  const endMonth = String(endDate.getMonth() + 1).padStart(2, '0')
  const endDay = String(endDate.getDate()).padStart(2, '0')
  const endHour = String(endDate.getHours()).padStart(2, '0')
  const endMin = String(endDate.getMinutes()).padStart(2, '0')
  const end = `${endYear}${endMonth}${endDay}T${endHour}${endMin}00`

  const enc = encodeURIComponent
  return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${enc(title)}&dates=${start}/${end}&details=${enc(details)}&location=${enc(location)}`
}

function buildExtrasRows(data: BookingEmailData): string {
  const selected = EXTRAS_CONFIG.filter((extra) => {
    if (extra.key === 'childSeat') return data.extraChildSeat
    if (extra.key === 'meetAndGreet') return data.extraMeetGreet
    if (extra.key === 'extraLuggage') return data.extraLuggage
    return false
  })

  if (selected.length === 0) return ''

  const items = selected
    .map(
      (extra) =>
        `<li style="margin: 4px 0; font-size: 14px; color: #16202A; font-family: 'Inter', Arial, sans-serif;">
          ${extra.label} — CZK ${extra.price}
        </li>`
    )
    .join('')

  return `
    <div style="padding: 0 32px 24px;">
      <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">RIDE DETAILS</div>
      <ul style="list-style: disc; padding-left: 18px; margin: 0;">
        ${items}
      </ul>
    </div>
  `
}

function buildConfirmationHtml(data: BookingEmailData, routeRowsHtml = ''): string {
  const calendarUrl = buildGoogleCalendarUrl(data)
  const extrasRows = buildExtrasRows(data)
  const formattedDate = formatPickupDate(data.pickupDate)
  // Phase 93: a tour shows its title in place of the Route row, and its hours and pickup address after the date.
  const tour = tourFactsOf(data.tripType, data.tourTitle, data.hours, data.tourExtraHours, data.originAddress)
  const routeRowHtml = tour
    ? tourDayTripRowHtml(tour)
    : `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Route</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(data.originAddress)} &rarr; ${escapeHtml(data.destinationAddress)}</td>
          </tr>`

  const rideDetailsRows: string[] = []

  if (data.tripType === 'hourly' && data.hours) {
    rideDetailsRows.push(`
      <tr>
        <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Duration</td>
        <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${data.hours} hour${data.hours !== 1 ? 's' : ''}</td>
      </tr>
    `)
  }

  if (data.tripType === 'daily' && data.returnDate) {
    rideDetailsRows.push(`
      <tr>
        <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Return Date</td>
        <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatPickupDate(data.returnDate)}</td>
      </tr>
    `)
  }

  if (data.flightNumber) {
    rideDetailsRows.push(`
      <tr>
        <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Flight Number</td>
        <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(data.flightNumber)}</td>
      </tr>
    `)
  }

  if (data.terminal) {
    rideDetailsRows.push(`
      <tr>
        <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Terminal</td>
        <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(data.terminal)}</td>
      </tr>
    `)
  }

  if (data.specialRequests) {
    rideDetailsRows.push(`
      <tr>
        <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Special Requests</td>
        <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(data.specialRequests)}</td>
      </tr>
    `)
  }

  const rideDetailsSection =
    rideDetailsRows.length > 0
      ? `
    <div style="padding: 0 32px 24px;">
      <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">RIDE DETAILS</div>
      <table style="width: 100%; border-collapse: collapse;">
        ${rideDetailsRows.join('')}
      </table>
    </div>
  `
      : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your PRESTIGO Booking Confirmation</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Confirmed heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 28px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">Your booking is confirmed.</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${data.bookingReference}</div>
      </div>

      <!-- YOUR JOURNEY section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR JOURNEY</div>
        <table style="width: 100%; border-collapse: collapse;">${routeRowHtml}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formattedDate} at ${data.pickupTime}</td>
          </tr>${tour ? tourDetailRowsHtml(tour) : ''}${routeRowsHtml ? `\n          ${routeRowsHtml}` : ''}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatVehicleLabel(data.vehicleClass)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Passengers</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${data.passengers}</td>
          </tr>
        </table>
      </div>

      <!-- RIDE DETAILS section (optional fields) -->
      ${data.policyBlockHtml ?? ''}${rideDetailsSection}

      <!-- Extras section (omitted entirely if no extras selected) -->
      ${extrasRows}

      <!-- Total paid line -->
      <div style="border-top: 1px solid #D6CAB4; padding: 16px 32px; margin-top: 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">TOTAL PAID</div>
        <div style="font-size: 14px; font-weight: 600; color: #16202A;">${formatCZK(data.amountCzk)} (${formatEUR(czkToEur(data.amountCzk))})</div>
      </div>

      <!-- Add to Calendar button -->
      <div style="text-align: center; padding: 24px 32px;">
        <a href="${calendarUrl}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 12px 24px; text-decoration: none; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">ADD TO CALENDAR</a>
      </div>

      <!-- Support contact -->
      <div style="padding: 24px 32px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">For any queries, contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

export async function sendClientConfirmation(data: BookingEmailData): Promise<void> {
  // Phase 91: stops, waiting and landing / pickup; no rows (a byte-identical email) for a booking without them.
  const route = await loadEmailTripRoute(data)
  const html = buildConfirmationHtml(data, tripRouteRowsHtml(route, 'client'))
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your PRESTIGO booking is confirmed — ${data.bookingReference}`,
      html,
    })
    if (error) console.error('Resend client email error:', error)
  } catch (err) {
    console.error('Resend client email exception:', err)
    // Non-fatal — do not throw
  }
}

/** Lines that only a price request has: trip type, hours, return, stops and terminal, each only when the client gave it. */
function quoteRequestTextLines(data: BookingEmailData, quote: NonNullable<BookingEmailData['quoteRequest']>): string {
  const lines = [`Trip type: ${data.tripType.replace('_', ' ')}`]
  if (data.hours) lines.push(`Hours: ${data.hours}`)
  if (data.returnDate) lines.push(`Return: ${data.returnDate}${quote.returnTime ? ` at ${quote.returnTime}` : ''}`)
  quote.stops?.forEach((stop, i) =>
    lines.push(`Stop ${i + 1}: ${stop.address || 'Pinned on the map'}${stopWaitText(stop.waitMinutes)}`),
  )
  if (data.terminal) lines.push(`Terminal: ${data.terminal}`)
  return lines.map((line) => `${line}\n`).join('')
}

export async function sendManagerAlert(data: BookingEmailData): Promise<void> {
  const selectedExtras = EXTRAS_CONFIG
    .filter((extra) => {
      if (extra.key === 'childSeat') return data.extraChildSeat
      if (extra.key === 'meetAndGreet') return data.extraMeetGreet
      if (extra.key === 'extraLuggage') return data.extraLuggage
      if (extra.key === 'infantSeat') return data.quoteRequest?.infantSeat === true
      if (extra.key === 'boosterSeat') return data.quoteRequest?.boosterSeat === true
      return false
    })
    .map((extra) => extra.label)

  const extrasText = selectedExtras.length > 0 ? selectedExtras.join(', ') : 'None'
  // Phase 91: landing, stops and waiting of the booking (nothing added for a booking without them).
  const routeLines = tripRouteTextLines(await loadEmailTripRoute(data))
  // Phase 93: a tour reads as a day trip (title, hours at the destination, pickup and return) in place of the Route line.
  const tour = tourFactsOf(data.tripType, data.tourTitle, data.hours, data.tourExtraHours, data.originAddress)
  const quote = data.quoteRequest
  const routeText = tour
    ? tourTextLines(tour)
    : quote && !data.destinationAddress
      ? `Pickup address: ${data.originAddress}`
      : `Route: ${data.originAddress} → ${data.destinationAddress}`
  const quoteLines = quote ? quoteRequestTextLines(data, quote) : ''
  const totalText = quote
    ? 'Price on request'
    : `€${czkToEur(data.amountCzk)} (${data.amountCzk.toLocaleString('cs-CZ')} Kč)`

  const text = `${quote ? 'New price request. The client is waiting for a fixed price.' : 'New booking received.'} Details below.

Booking Reference: ${data.bookingReference}
Client: ${data.firstName} ${data.lastName}
Email: ${data.email}
Phone: ${data.phone}
${routeText}
Vehicle: ${formatVehicleLabel(data.vehicleClass)}
Pickup: ${data.pickupDate} at ${data.pickupTime}
${routeLines}${quoteLines}Passengers: ${data.passengers}
Luggage: ${data.luggage}
Flight Number: ${data.flightNumber || 'N/A'}
Extras: ${extrasText}
Special Requests: ${data.specialRequests || 'None'}
Total: ${totalText}`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      replyTo: 'roman@rideprestigo.com',
      subject: `${quote ? 'New price request' : 'New booking'}: ${data.bookingReference} — ${data.firstName} ${data.lastName}`,
      text,
    })
    if (error) console.error('Resend manager alert error:', error)
  } catch (err) {
    console.error('Resend manager alert exception:', err)
    // Non-fatal — do not throw
  }
}

// ── Group payment link (one Stripe link settling several manual bookings) ──
// Per-row amounts are 0 on these bookings (the price is a group total), so the
// single-booking template would print "0 Kč" — this one lists every leg and
// shows the total actually captured by Stripe.

export interface GroupPaymentLeg {
  bookingReference: string
  pickupDate: string        // 'YYYY-MM-DD'
  pickupTime: string        // 'HH:MM'
  originAddress: string
  destinationAddress: string
  vehicleClass: string
  passengers: number
  flightNumber?: string
  specialRequests?: string
}

export interface GroupPaymentEmailData {
  clientName: string
  clientEmail: string
  clientPhone: string
  amountEur: number
  legs: GroupPaymentLeg[]
  /** Cancellation box and one Manage booking button per booking row (Phase 89, CANC-02); see BookingEmailData. */
  policyBlockHtml?: string
}

export function buildGroupConfirmationHtml(data: GroupPaymentEmailData): string {
  const legRows = data.legs
    .map((leg, i) => {
      const route = leg.destinationAddress
        ? `${escapeHtml(leg.originAddress)} &rarr; ${escapeHtml(leg.destinationAddress)}`
        : escapeHtml(leg.originAddress)
      const flight = leg.flightNumber
        ? `<div style="font-size: 12px; color: #4F5B64; margin-top: 6px;">Flight ${escapeHtml(leg.flightNumber)}</div>`
        : ''
      return `
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 20px 24px; margin: 0 32px 12px;">
        <div style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #6F5224;">TRANSFER ${i + 1} OF ${data.legs.length} &middot; ${escapeHtml(leg.bookingReference)}</div>
        <div style="font-size: 15px; font-weight: 600; color: #16202A; margin-top: 8px;">${formatPickupDate(leg.pickupDate)} at ${escapeHtml(leg.pickupTime)}</div>
        <div style="font-size: 14px; color: #16202A; margin-top: 6px;">${route}</div>
        <div style="font-size: 12px; color: #4F5B64; margin-top: 6px;">${formatVehicleLabel(leg.vehicleClass)} &middot; ${leg.passengers} passenger${leg.passengers !== 1 ? 's' : ''}</div>
        ${flight}
      </div>`
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your PRESTIGO Booking Confirmation</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 28px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 12px;">Your bookings are confirmed.</h1>
      <p style="font-size: 14px; color: #4F5B64; text-align: center; margin: 0 32px 32px;">Payment received for ${data.legs.length} transfer${data.legs.length !== 1 ? 's' : ''}. Driver details will follow before each pickup.</p>

      ${legRows}${data.policyBlockHtml ?? ''}

      <div style="border-top: 1px solid #D6CAB4; padding: 16px 32px; margin-top: 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">TOTAL PAID</div>
        <div style="font-size: 14px; font-weight: 600; color: #16202A;">${formatEUR(data.amountEur)}</div>
      </div>

      <div style="padding: 24px 32px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">For any queries, contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

export async function sendGroupClientConfirmation(data: GroupPaymentEmailData): Promise<void> {
  const refs = data.legs.map((l) => l.bookingReference)
  const subjectRef = refs.length > 1 ? `${refs[0]} + ${refs.length - 1} more` : refs[0]
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.clientEmail],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your PRESTIGO bookings are confirmed — ${subjectRef}`,
      html: buildGroupConfirmationHtml(data),
    })
    if (error) console.error('Resend group client email error:', error)
  } catch (err) {
    console.error('Resend group client email exception:', err)
    // Non-fatal — do not throw
  }
}

export async function sendGroupManagerAlert(data: GroupPaymentEmailData): Promise<void> {
  const legsText = data.legs
    .map(
      (l, i) => `${i + 1}. ${l.bookingReference} — ${l.pickupDate} at ${l.pickupTime}
   ${l.originAddress} → ${l.destinationAddress}
   ${formatVehicleLabel(l.vehicleClass)}, ${l.passengers} pax, flight: ${l.flightNumber || 'N/A'}
   Notes: ${l.specialRequests || 'None'}`
    )
    .join('\n')

  const text = `Group payment received — ${data.legs.length} bookings confirmed.

Client: ${data.clientName}
Email: ${data.clientEmail}
Phone: ${data.clientPhone || 'N/A'}
Total paid: ${formatEUR(data.amountEur)}

${legsText}`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      replyTo: 'roman@rideprestigo.com',
      subject: `Group payment: ${data.legs.length} bookings — ${data.clientName}`,
      text,
    })
    if (error) console.error('Resend group manager alert error:', error)
  } catch (err) {
    console.error('Resend group manager alert exception:', err)
    // Non-fatal — do not throw
  }
}

export interface ContactInquiryData {
  name: string
  email: string
  phone?: string
  service?: string
  message: string
}

export async function sendContactInquiry(data: ContactInquiryData): Promise<void> {
  const text = `New contact inquiry from the website.

Name: ${data.name}
Email: ${data.email}
Phone: ${data.phone || '—'}
Service: ${data.service || '—'}

Message:
${data.message}`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Website <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      replyTo: data.email,
      subject: `New inquiry: ${data.name} — ${data.service || 'General'}`,
      text,
    })
    if (error) console.error('Resend contact inquiry error:', error)
  } catch (err) {
    console.error('Resend contact inquiry exception:', err)
  }
}

export async function sendEmergencyAlert(
  bookingReference: string,
  bookingRow: Record<string, unknown>
): Promise<void> {
  // Only include non-PII fields in the alert — client email/phone/name stay out of email.
  const safeSummary = {
    booking_reference: bookingRow.booking_reference,
    trip_type: bookingRow.trip_type,
    vehicle_class: bookingRow.vehicle_class,
    pickup_date: bookingRow.pickup_date,
    pickup_time: bookingRow.pickup_time,
    origin_address: bookingRow.origin_address,
    destination_address: bookingRow.destination_address,
    amount_eur: bookingRow.amount_eur,
    amount_czk: bookingRow.amount_czk,
    stripe_payment_intent_id: bookingRow.stripe_payment_intent_id,
  }
  const text = `Supabase save failed after 3 retries.\nClient confirmation email has been sent.\nRetrieve full booking details from Stripe dashboard using the payment intent ID below.\n\n${JSON.stringify(safeSummary, null, 2)}`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      replyTo: process.env.MANAGER_EMAIL!,
      subject: `ALERT: Supabase save failed — ${bookingReference}`,
      text,
    })
    if (error) console.error('Resend emergency alert error:', error)
  } catch (err) {
    console.error('Resend emergency alert exception:', err)
    // Non-fatal — do not throw
  }
}

/**
 * Phase 87 D-16(b): operator email when a driver requests a no-show. Goes to MANAGER_EMAIL only
 * and carries no client name, email, phone or amount. Plain text, UTF-8. Never throws.
 */
export async function sendNoShowRequestAlert(data: {
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string | null
  driverName: string | null
  requestedAt: string
}): Promise<void> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) return

  let requestedHm = data.requestedAt
  try {
    requestedHm = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Prague',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(data.requestedAt))
  } catch {
    // keep the raw ISO value
  }

  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()
  const text = [
    `No-show requested for ${data.bookingReference}.`,
    '',
    `Driver: ${data.driverName ?? 'unknown'}`,
    `Booking: ${data.bookingReference}`,
    `Pickup: ${data.pickupDate} ${data.pickupTime}`,
    `Address: ${data.originAddress ?? 'n/a'}`,
    `Requested at: ${requestedHm} (Prague time)`,
    '',
    'Try to reach the passenger, then confirm the no-show or press Client found in admin.',
    `${base}/admin/bookings`,
  ].join('\n')

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      subject: `No-show requested — ${data.bookingReference}`,
      text,
    })
    if (error) console.error('Resend no-show request alert error:', error)
  } catch (err) {
    console.error('Resend no-show request alert exception:', err)
    // Non-fatal — do not throw
  }
}

/**
 * Phase 95 (D-03): operator email when a GNet reservation creates a NEW partner account record. Goes to
 * MANAGER_EMAIL only, plain text, fixed subject (no partner data in the subject). Each partner value is
 * flattened to one line, so a value cannot add a line or a header. Never throws and logs no partner value.
 */
export async function sendGnetNewPartnerAlert(data: {
  accountNumber: string
  accountName: string | null
  bookingReference: string
}): Promise<void> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) return

  const oneLine = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()
  const name = oneLine(data.accountName)
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()
  const text = [
    'A reservation from a new GNet partner account was accepted.',
    '',
    `Account number: ${oneLine(data.accountNumber)}`,
    `Account name: ${name || 'not sent'}`,
    `First booking: ${oneLine(data.bookingReference)}`,
    '',
    'The partner is flagged "New partner" in the admin. Nothing is blocked: you can confirm and assign its bookings as usual.',
    '',
    `Review it here: ${base}/admin/gnet/partners`,
  ].join('\n')

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      // Never "[TEST] " (Phase 100, D-11), on purpose: this mail goes out on the first reservation of an account nobody
      // has seen, so its partner record cannot be a test sender yet and the reservation is not a test one.
      subject: 'New GNet partner account',
      text,
    })
    if (error) console.error('Resend GNet new partner alert error:', error.name ?? 'unknown')
  } catch {
    console.error('Resend GNet new partner alert exception')
    // Non-fatal — do not throw
  }
}

/**
 * Phase 97 (D-11): the operator alerts of the GNet push engine. Goes to MANAGER_EMAIL only, plain text.
 *  - 'exhausted': the automatic retries of one code for one booking stopped (the sixth failed attempt).
 *  - 'signin': GNet refused our sign-in, or a setting the sign-in needs is missing (`cause`: 'refused' by default,
 *    'credentials_missing', 'griddid_missing'); the caller throttles this to one per hour.
 *  - 'not_queued' (plan 97-16, WR-05): the plan failed and the re-plan row could not be written either, so GNet
 *    was not told and nothing will retry; `code` is the GNet status code, or 'UPDATE' for a driver or price change.
 * Every interpolated value is flattened to one line (also in the subject), so a value cannot add a line or a
 * header. The sign-in detail is the error class and code only, never a token, password or env value.
 * Never throws; the log carries the error name only. Resolves true only when Resend accepted the mail (plan 97-17,
 * review WR-09): a missing MANAGER_EMAIL (logged as an error), a Resend error and an exception all resolve false,
 * so the caller can tell a mail that never left from one that did.
 * Phase 100 (D-11): isTest puts "[TEST] " at the start of the subject, nothing else changes.
 */
export async function sendGnetPushAlert(
  data: { isTest?: boolean } & (
    | { kind: 'signin'; detail: string; cause?: 'refused' | 'credentials_missing' | 'griddid_missing' }
    | { kind: 'exhausted'; bookingReference: string; code: string; lastError: string | null; attempts: number }
    | { kind: 'not_queued'; bookingReference: string; code: string }
  ),
): Promise<boolean> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    console.error(`[email] MANAGER_EMAIL not set, GNet push alert not sent kind=${data.kind}`)
    return false
  }

  const oneLine = (v: string | null | undefined) => (v ?? '').replace(/[\r\n]+/g, ' ').trim()
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()

  let subject: string
  let text: string
  if (data.kind === 'exhausted') {
    const reference = oneLine(data.bookingReference)
    subject = `GNet status not delivered: ${reference}`
    text = [
      `GNet did not accept the ${oneLine(data.code)} status for booking ${reference} after ${Number(data.attempts)} attempts. Automatic retries have stopped.`,
      '',
      `Last error: ${oneLine(data.lastError) || 'none recorded'}`,
      '',
      'Open the booking and press Send again once GNet is reachable.',
      '',
      `${base}/admin/bookings?search=${encodeURIComponent(reference)}`,
    ].join('\n')
  } else if (data.kind === 'not_queued') {
    const reference = oneLine(data.bookingReference)
    const code = oneLine(data.code)
    subject = `GNet status not queued: ${reference}`
    const what =
      code === 'UPDATE'
        ? `The driver or price change of booking ${reference}`
        : `The ${code} status of booking ${reference}`
    text = [
      `${what} could not be queued for GNet because the database did not answer. GNet has not been told and nothing will retry it.`,
      '',
      'Tell the partner on GNet directly. A driver or price change can also be saved again in the admin once it works.',
      '',
      `${base}/admin/bookings?search=${encodeURIComponent(reference)}`,
    ].join('\n')
  } else {
    const retried = 'status updates to partners are not being delivered. They are retried automatically for a few minutes and stay on the booking with Send again.'
    let lead: string
    let advice: string
    if (data.cause === 'credentials_missing') {
      subject = 'GNet login settings missing'
      lead = `GNET_UID or GNET_PW is not set, so ${retried}`
      advice = 'Set GNET_UID and GNET_PW in the Vercel environment and redeploy.'
    } else if (data.cause === 'griddid_missing') {
      subject = 'GNet settings missing: GNET_GRIDDID'
      lead = `GNET_GRIDDID is not set, so ${retried}`
      advice = 'Set GNET_GRIDDID in the Vercel environment and redeploy.'
    } else {
      subject = 'GNet sign-in refused'
      lead = `GNet refused our sign-in, so ${retried}`
      advice = 'Check the GNet login in the Vercel environment (GNET_UID / GNET_PW). A second-factor prompt on that login breaks it.'
    }
    text = [lead, '', `Detail: ${oneLine(data.detail)}`, '', advice, '', `${base}/admin/bookings`].join('\n')
  }

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      subject: testSubject(subject, data.isTest === true),
      text,
    })
    if (error) {
      console.error('Resend GNet push alert error:', error.name ?? 'unknown')
      return false
    }
    return true
  } catch {
    console.error('Resend GNet push alert exception')
    // Non-fatal — do not throw
    return false
  }
}

/** One changed field of a partner request, already labelled by the caller (officeFieldLabel). */
interface GnetPartnerAlertChange {
  label: string
  old: string | null
  new: string | null
}

export type GnetPartnerChangeAlert = {
  /** A test reservation (Phase 100, D-11): "[TEST] " starts the subject. */
  isTest?: boolean
} & (
  | {
      kind: 'cancel_refused'
      bookingReference: string
      reason: PartnerRefusalReason
      bookingStatus: string
      pickupDate: string
      pickupTime: string
    }
  | {
      kind: 'cancelled'
      bookingReference: string
      driverName: string | null
      previousStatus: string
      pickupDate: string
      pickupTime: string
    }
  | {
      kind: 'update_refused'
      bookingReference: string
      reason: PartnerRefusalReason
      bookingStatus: string
      changes: GnetPartnerAlertChange[]
    }
  | {
      kind: 'updated'
      bookingReference: string
      changes: GnetPartnerAlertChange[]
      driverName: string | null
      /** The accepted driver was sent the change notice (D-12). */
      driverNotified: boolean
      /** A notice for the driver was held back: a test reservation and not a test driver (Phase 100, D-09). */
      driverHeldAsTest?: boolean
      assignmentRemoved: boolean
      priceCheck: boolean
      pickupMovedInsideHour: boolean
    }
)

const PARTNER_ALERT_VALUE_MAX = 200
const PARTNER_ALERT_CHANGES_MAX = 40
/** What lib/gnet-partner-notify.ts sends instead of a changed phone number or e-mail (D-14). */
const PARTNER_ALERT_MASKED_VALUE = 'changed (open the booking)'

/** One line, at most 200 characters (counted in code points, so no character is cut in half). */
function partnerAlertValue(v: string | null | undefined): string {
  const flat = (v ?? '').replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ').trim()
  return Array.from(flat).slice(0, PARTNER_ALERT_VALUE_MAX).join('')
}

function partnerAlertChangeLines(
  changes: GnetPartnerAlertChange[],
  line: (label: string, before: string, after: string) => string,
): string[] {
  const lines = changes.slice(0, PARTNER_ALERT_CHANGES_MAX).map((c) => {
    // A masked change has no values to set side by side.
    if (c.old === null && c.new === PARTNER_ALERT_MASKED_VALUE) return `${partnerAlertValue(c.label)}: ${c.new}`
    return line(partnerAlertValue(c.label), partnerAlertValue(c.old) || '—', partnerAlertValue(c.new) || '—')
  })
  const rest = changes.length - PARTNER_ALERT_CHANGES_MAX
  if (rest > 0) lines.push(`… and ${rest} more`)
  return lines
}

function partnerAlertMessage(data: GnetPartnerChangeAlert, reference: string): { subject: string; body: string[] } {
  const driverLine = (name: string | null) =>
    name ? `Assigned driver: ${partnerAlertValue(name)}` : 'No driver was assigned.'

  if (data.kind === 'cancel_refused') {
    return {
      subject: `URGENT: partner asked to cancel, refused — ${reference}`,
      body: [
        `The partner asked to cancel booking ${reference} and was refused: ${PARTNER_REFUSAL_REASON_LABELS[data.reason]}.`,
        '',
        'Nothing was changed. The trip stays live on both sides: we are still expected to run it.',
        `Booking status: ${partnerAlertValue(data.bookingStatus)}`,
        `Pickup: ${partnerAlertValue(data.pickupDate)} at ${partnerAlertValue(data.pickupTime)}`,
        '',
        'Decide by hand:',
        '1. Run the trip.',
        '2. Cancel it on our side. Cancel booking sends CANCEL to GNet.',
        '3. Mark a no-show.',
      ],
    }
  }
  if (data.kind === 'cancelled') {
    return {
      subject: `Cancelled by partner — ${reference}`,
      body: [
        `The partner cancelled booking ${reference}. The cancellation was accepted.`,
        '',
        `Previous status: ${partnerAlertValue(data.previousStatus)}`,
        `Pickup: ${partnerAlertValue(data.pickupDate)} at ${partnerAlertValue(data.pickupTime)}`,
        driverLine(data.driverName),
        '',
        'The calendar event is removed automatically. Nothing more is sent to GNet for this booking.',
      ],
    }
  }
  if (data.kind === 'update_refused') {
    return {
      subject: `Partner asked for a change, refused — ${reference}`,
      body: [
        `The partner asked to change booking ${reference} and was refused: ${PARTNER_REFUSAL_REASON_LABELS[data.reason]}.`,
        '',
        'Nothing was changed. To apply any of it, agree it with the partner and enter it by hand.',
        `Booking status: ${partnerAlertValue(data.bookingStatus)}`,
        '',
        ...partnerAlertChangeLines(data.changes, (label, before, after) => `${label}: was ${before} -> asked for ${after}`),
      ],
    }
  }
  return {
    subject: `Changed by partner — ${reference}`,
    body: [
      `The partner changed booking ${reference}. The changes are applied.`,
      '',
      ...partnerAlertChangeLines(data.changes, (label, before, after) => `${label}: ${before} -> ${after}`),
      '',
      driverLine(data.driverName),
      ...(data.driverName && !data.assignmentRemoved
        ? [
            data.driverHeldAsTest
              ? 'Driver told about the change: no (this is a test reservation and he is not a test driver)'
              : data.driverNotified
                ? 'Driver told about the change: yes'
                : 'Driver told about the change: no (nothing he sees changed, or he has not accepted the trip)',
          ]
        : []),
      ...(data.assignmentRemoved
        ? [
            'The driver and vehicle were removed: the assigned vehicle no longer fits the class. Assign the trip again.',
            ...(data.driverName
              ? [
                  data.driverHeldAsTest
                    ? 'The removed driver is not told: this is a test reservation and he is not a test driver.'
                    : 'The removed driver is told that the trip was taken off his list.',
                ]
              : []),
          ]
        : []),
      ...(data.priceCheck
        ? ['Check the price: the trip changed after a price was agreed. The agreed price was not changed.']
        : []),
      ...(data.pickupMovedInsideHour ? ['The new pickup time is less than 1 hour from now.'] : []),
    ],
  }
}

/**
 * Phase 99 (D-05, D-07, D-09, D-16, D-17, D-18): the office mail about a partner CANCEL or UPDATE. Goes to
 * MANAGER_EMAIL only, plain text, fixed subject plus our own reference. Every interpolated value is flattened to one
 * line and clamped, also in the subject, so partner text cannot add a line or a header. Never throws; the log carries
 * the error name only. Resolves true only when Resend accepted the mail.
 */
export async function sendGnetPartnerChangeAlert(data: GnetPartnerChangeAlert): Promise<boolean> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    console.error(`[email] MANAGER_EMAIL not set, partner alert not sent kind=${data.kind}`)
    return false
  }

  try {
    const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()
    const reference = partnerAlertValue(data.bookingReference)
    const { subject, body } = partnerAlertMessage(data, reference)
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      subject: testSubject(subject, data.isTest === true),
      text: [...body, '', `${base}/admin/bookings?search=${encodeURIComponent(reference)}`].join('\n'),
    })
    if (error) {
      console.error('Resend GNet partner alert error:', error.name ?? 'unknown')
      return false
    }
    return true
  } catch {
    console.error('Resend GNet partner alert exception')
    return false
  }
}

export interface AlertNotSeenEmail {
  kind: string
  driverName: string | null
  bookingReference: string
  pickupDate: string
  pickupTime: string
  minutesAgo: number
  /** How far the alert got: taken by Apple or Google, taken by the push service only, or by nobody. */
  state: 'accepted' | 'sent' | 'not_sent'
  channel: 'app' | 'web'
  isTest: boolean
}

const ALERT_NOT_SEEN_WHAT: Record<string, string> = {
  offer: 'a new offer',
  trip_changed: 'a changed trip',
  vehicle_changed: 'a changed vehicle',
}

/**
 * Phase 106 (PUSH-05, D-01): the office hears that a driver has not seen an offer or a change in time. MANAGER_EMAIL
 * only, plain text, nothing about the passenger. Every value is flattened to one line and clamped. Never throws;
 * resolves true only when Resend accepted the mail.
 */
export async function sendAlertNotSeenEmail(data: AlertNotSeenEmail): Promise<boolean> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    console.error('[email] MANAGER_EMAIL not set, "not seen" warning not sent')
    return false
  }
  try {
    const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
    const reference = partnerAlertValue(data.bookingReference)
    const what = ALERT_NOT_SEEN_WHAT[data.kind] ?? 'an alert'
    const where = data.channel === 'app' ? 'the driver app' : 'the browser'
    const state = {
      accepted: `Apple, Google or the browser's service took the alert for ${where}. It is not known whether the phone showed it.`,
      sent: `The alert was sent to ${where}. Apple or Google has not confirmed it yet.`,
      not_sent: `The alert could NOT be sent to ${where}.`,
    }[data.state]
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      subject: testSubject(`Driver has not seen ${what} — ${reference}`, data.isTest),
      text: [
        `${partnerAlertValue(data.driverName ?? 'The driver')} has not seen ${what} for ${data.minutesAgo} minutes.`,
        '',
        `Booking: ${reference}`,
        `Pickup: ${partnerAlertValue(data.pickupDate)} at ${partnerAlertValue(data.pickupTime)}`,
        state,
        '',
        'Call the driver.',
        '',
        `${base}/admin/bookings?search=${encodeURIComponent(reference)}`,
      ].join('\n'),
    })
    if (error) {
      console.error('Resend alert not seen error:', error.name ?? 'unknown')
      return false
    }
    return true
  } catch {
    console.error('Resend alert not seen exception')
    return false
  }
}

/**
 * Phase 105 (plan 105-13): a driver asked in the app to have his account deleted. Goes to MANAGER_EMAIL only, plain
 * text, the name flattened to one line and kept out of the subject. Never throws; resolves true only when Resend
 * accepted the mail, so that the dispatcher can try again.
 */
export async function sendAccountDeletionAlert(data: { driverName: string; isTest: boolean }): Promise<boolean> {
  const manager = process.env.MANAGER_EMAIL
  if (!manager) {
    console.error('[email] MANAGER_EMAIL not set, driver deletion alert not sent')
    return false
  }

  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim()
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO System <bookings@rideprestigo.com>',
      to: [manager],
      replyTo: manager,
      subject: testSubject('Driver asks to delete the account', data.isTest),
      text: [
        `${partnerAlertValue(data.driverName) || 'A driver'} asked in the driver app to have the account deleted.`,
        '',
        'Nothing was deleted: the account stays open until the office acts.',
        'The request is marked at the driver in the admin:',
        `${base}/admin/drivers`,
      ].join('\n'),
    })
    if (error) {
      console.error('Resend driver deletion alert error:', error.name ?? 'unknown')
      return false
    }
    return true
  } catch {
    console.error('Resend driver deletion alert exception')
    return false
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// ROUND-TRIP (Phase 27) — additive, one-way helpers above remain unchanged
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Data shape for a round-trip confirmation email. The caller (Stripe webhook
 * in Plan 27-04) constructs this from PaymentIntent.metadata after
 * saveRoundTripBookings returns a fresh pair.
 *
 * Phase 27 D-05, D-06, D-07, D-08, D-09 locked decisions.
 */
export interface RoundTripEmailData {
  outboundBookingReference: string
  returnBookingReference: string
  tripType: 'round_trip'
  originAddress: string
  destinationAddress: string
  outboundPickupDate: string
  outboundPickupTime: string
  returnPickupDate: string
  returnPickupTime: string
  vehicleClass: string
  passengers: number
  luggage: number
  distanceKm?: number
  /** Pre-promo outbound amount in CZK (extras folded here) */
  outboundAmountCzk: number
  /** Pre-promo return amount in CZK */
  returnAmountCzk: number
  /** Post-promo combined amount — equals what Stripe actually charged */
  combinedAmountCzk: number
  /** Return discount percentage (e.g. 10 for 10%) */
  returnDiscountPct: number
  extraChildSeat: boolean
  extraMeetGreet: boolean
  extraLuggage: boolean
  promoCode?: string
  promoDiscountPct?: number
  firstName: string
  lastName: string
  email: string
  phone: string
  flightNumber?: string
  terminal?: string
  specialRequests?: string
  /** One cancellation box and one Manage booking button per leg (Phase 89, CANC-02); see BookingEmailData. */
  policyBlockHtml?: string
}

/**
 * Build one Google Calendar template URL per leg. Reuses the existing
 * buildGoogleCalendarUrl helper by constructing a minimal BookingEmailData
 * shim for each leg.
 */
function buildRoundTripCalendarUrls(data: RoundTripEmailData): {
  outbound: string
  return: string
} {
  const outboundShim: BookingEmailData = {
    bookingReference: `${data.outboundBookingReference} (Outbound)`,
    tripType: 'round_trip',
    originAddress: data.originAddress,
    destinationAddress: data.destinationAddress,
    pickupDate: data.outboundPickupDate,
    pickupTime: data.outboundPickupTime,
    vehicleClass: data.vehicleClass,
    passengers: data.passengers,
    luggage: data.luggage,
    amountCzk: data.outboundAmountCzk,
    extraChildSeat: data.extraChildSeat,
    extraMeetGreet: data.extraMeetGreet,
    extraLuggage: data.extraLuggage,
    firstName: data.firstName,
    lastName: data.lastName,
    email: data.email,
    phone: data.phone,
  }
  const returnShim: BookingEmailData = {
    ...outboundShim,
    bookingReference: `${data.returnBookingReference} (Return)`,
    // Return leg route is swapped
    originAddress: data.destinationAddress,
    destinationAddress: data.originAddress,
    pickupDate: data.returnPickupDate,
    pickupTime: data.returnPickupTime,
    amountCzk: data.returnAmountCzk,
    // Extras belong to outbound only
    extraChildSeat: false,
    extraMeetGreet: false,
    extraLuggage: false,
  }
  return {
    outbound: buildGoogleCalendarUrl(outboundShim),
    return: buildGoogleCalendarUrl(returnShim),
  }
}

/**
 * Build the round-trip confirmation HTML — ONE email with TWO journey blocks
 * stacked vertically (per D-05), TWO Google Calendar ghost buttons (per D-07),
 * per-leg prices with return-discount badge (per D-08), and a combined
 * TOTAL PAID line. All user fields HTML-escaped (T-27-05 mitigation).
 *
 * Exported so downstream tests can inspect the rendered output directly.
 */
export function buildRoundTripConfirmationHtml(data: RoundTripEmailData): string {
  const outboundRefSafe = escapeHtml(data.outboundBookingReference)
  const returnRefSafe = escapeHtml(data.returnBookingReference)
  const originSafe = escapeHtml(data.originAddress)
  const destSafe = escapeHtml(data.destinationAddress)
  const firstNameSafe = escapeHtml(data.firstName)
  const flightSafe = data.flightNumber ? escapeHtml(data.flightNumber) : ''
  const terminalSafe = data.terminal ? escapeHtml(data.terminal) : ''
  const specialSafe = data.specialRequests ? escapeHtml(data.specialRequests) : ''

  const vehicleLabel = escapeHtml(formatVehicleLabel(data.vehicleClass))
  const outboundDateFmt = escapeHtml(formatPickupDate(data.outboundPickupDate))
  const returnDateFmt = escapeHtml(formatPickupDate(data.returnPickupDate))
  const outboundTimeSafe = escapeHtml(data.outboundPickupTime)
  const returnTimeSafe = escapeHtml(data.returnPickupTime)

  const outboundPriceCzk = formatCZK(data.outboundAmountCzk)
  const returnPriceCzk = formatCZK(data.returnAmountCzk)
  const combinedPriceCzk = formatCZK(data.combinedAmountCzk)
  const combinedPriceEur = formatEUR(czkToEur(data.combinedAmountCzk))

  // Two Google Calendar URLs — one per leg (D-07 hybrid CTA)
  const calUrls = buildRoundTripCalendarUrls(data)

  // Extras block — outbound only per RTPR-03
  const selectedExtras = EXTRAS_CONFIG.filter((extra) => {
    if (extra.key === 'childSeat') return data.extraChildSeat
    if (extra.key === 'meetAndGreet') return data.extraMeetGreet
    if (extra.key === 'extraLuggage') return data.extraLuggage
    return false
  })
  const extrasHtml = selectedExtras.length === 0
    ? ''
    : `
          <div style="padding: 0 32px 24px;">
            <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">EXTRAS (OUTBOUND)</div>
            <ul style="list-style: disc; padding-left: 18px; margin: 0;">
              ${selectedExtras.map((e) => `<li style="margin: 4px 0; font-size: 14px; color: #16202A; font-family: 'Inter', Arial, sans-serif;">${escapeHtml(e.label)} — CZK ${e.price}</li>`).join('')}
            </ul>
          </div>
        `

  // Ride details (flight / terminal / special) — shared, shown once
  const rideDetailsRows: string[] = []
  if (flightSafe) rideDetailsRows.push(`<tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Flight number</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${flightSafe}</td></tr>`)
  if (terminalSafe) rideDetailsRows.push(`<tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Terminal</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${terminalSafe}</td></tr>`)
  if (specialSafe) rideDetailsRows.push(`<tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Special requests</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${specialSafe}</td></tr>`)
  const rideDetailsHtml = rideDetailsRows.length === 0
    ? ''
    : `
          <div style="padding: 0 32px 24px;">
            <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">RIDE DETAILS</div>
            <table style="width: 100%; border-collapse: collapse;">
              ${rideDetailsRows.join('')}
            </table>
          </div>
        `

  // Promo line (only when applied)
  const promoHtml = (data.promoCode && data.promoDiscountPct && data.promoDiscountPct > 0)
    ? `
          <div style="padding: 0 32px 8px; text-align: right;">
            <span style="font-size: 12px; color: #6F5224; font-family: 'Inter', Arial, sans-serif;">Promo ${escapeHtml(data.promoCode)} applied (−${data.promoDiscountPct}%)</span>
          </div>
        `
    : ''

  // Full HTML body — matches the PRESTIGO design tokens (#6F5224 champagne gold,
  // #16202A offwhite, #EFE8DA card background, Inter + Fraunces,
  // 9px/3px letter-spacing labels)
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PRESTIGO Round-Trip Confirmation</title>
</head>
<body style="margin: 0; padding: 0; background: #EFE8DA; font-family: 'Inter', Arial, sans-serif;">
  <div style="max-width: 640px; margin: 24px auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px; padding: 36px 0 24px;">
    <div style="padding: 0 32px 20px; text-align: center;">
      ${emailLogoImg(28)}
    </div>

    <div style="padding: 0 32px 24px;">
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-weight: 500; font-size: 24px; color: #16202A; text-align: center; margin: 0 0 16px;">Your round-trip booking is confirmed.</h1>
      <p style="font-size: 14px; color: #4F5B64; margin: 0;">Thank you, ${firstNameSafe}. Both legs are booked and paid.</p>
    </div>

    <!-- Two booking reference boxes -->
    <div style="padding: 0 32px 24px;">
      <table style="width: 100%; border-collapse: separate; border-spacing: 12px 0;">
        <tr>
          <td style="width: 50%; padding: 16px; background: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px;">
            <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">OUTBOUND</div>
            <div style="font-size: 18px; font-weight: 600; color: #16202A;">${outboundRefSafe}</div>
          </td>
          <td style="width: 50%; padding: 16px; background: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px;">
            <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">RETURN</div>
            <div style="font-size: 18px; font-weight: 600; color: #16202A;">${returnRefSafe}</div>
          </td>
        </tr>
      </table>
    </div>

    <!-- YOUR OUTBOUND JOURNEY (stacked section 1) -->
    <div style="padding: 0 32px 24px;">
      <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR OUTBOUND JOURNEY</div>
      <table style="width: 100%; border-collapse: collapse;">
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Route</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${originSafe} → ${destSafe}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Date</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${outboundDateFmt} at ${outboundTimeSafe}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Vehicle</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${vehicleLabel}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Passengers</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${data.passengers}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Leg price</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${outboundPriceCzk}</td></tr>
      </table>
    </div>

    <!-- YOUR RETURN JOURNEY (stacked section 2 — swapped route) -->
    <div style="padding: 0 32px 24px;">
      <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR RETURN JOURNEY</div>
      <table style="width: 100%; border-collapse: collapse;">
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Route</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${destSafe} → ${originSafe}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Date</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${returnDateFmt} at ${returnTimeSafe}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Vehicle</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${vehicleLabel}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Passengers</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${data.passengers}</td></tr>
        <tr><td style="padding: 4px 0; color: #4F5B64; font-size: 12px;">Leg price</td><td style="padding: 4px 0; color: #16202A; font-size: 14px; text-align: right;">${returnPriceCzk} <span style="color: #6F5224;">(−${data.returnDiscountPct}%)</span></td></tr>
      </table>
    </div>

    ${data.policyBlockHtml ?? ''}${rideDetailsHtml}
    ${extrasHtml}
    ${promoHtml}

    <!-- TOTAL PAID -->
    <div style="padding: 16px 32px; border-top: 1px solid #D6CAB4; border-bottom: 1px solid #D6CAB4; margin-bottom: 24px;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="color: #16202A; font-size: 14px; font-weight: 500; letter-spacing: 2px; text-transform: uppercase;">TOTAL PAID</td>
          <td style="color: #16202A; font-size: 18px; font-weight: 500; text-align: right;">${combinedPriceCzk} <span style="color: #4F5B64; font-size: 13px;">(${combinedPriceEur})</span></td>
        </tr>
      </table>
    </div>

    <!-- TWO Google Calendar ghost buttons (D-07 hybrid CTA: buttons + attached ICS) -->
    <div style="padding: 0 32px 24px; text-align: center;">
      <table style="width: 100%; border-collapse: separate; border-spacing: 12px 0;">
        <tr>
          <td style="width: 50%; text-align: center;">
            <a href="${calUrls.outbound}" style="display: inline-block; padding: 12px 24px; border: 1px solid #16202A; color: #16202A; font-family: 'Inter', Arial, sans-serif; font-size: 11px; font-weight: 500; letter-spacing: 3px; text-transform: uppercase; text-decoration: none;">ADD OUTBOUND</a>
          </td>
          <td style="width: 50%; text-align: center;">
            <a href="${calUrls.return}" style="display: inline-block; padding: 12px 24px; border: 1px solid #16202A; color: #16202A; font-family: 'Inter', Arial, sans-serif; font-size: 11px; font-weight: 500; letter-spacing: 3px; text-transform: uppercase; text-decoration: none;">ADD RETURN</a>
          </td>
        </tr>
      </table>
      <p style="color: #4F5B64; font-size: 11px; margin: 16px 0 0;">A calendar file with both trips is also attached to this email.</p>
    </div>

    <div style="padding: 24px 32px; border-top: 1px solid #D6CAB4;">
      <p style="color: #4F5B64; font-size: 12px; margin: 0 0 4px;">Questions? Reply to this email or contact ${CUSTOMER_REPLY_TO}.</p>
      <p style="color: #4F5B64; font-size: 11px; margin: 0;">PRESTIGO Chauffeur Service · Prague</p>
    </div>
  </div>
</body>
</html>`
}

/**
 * Send the round-trip confirmation email to the client with the multi-event
 * ICS attached. The `ics` string is produced by buildIcs in @/lib/ics
 * (Plan 27-01) — this helper is oblivious to how it was generated.
 *
 * D-06 subject line: `Your PRESTIGO round-trip booking is confirmed — ${outboundRef}`
 * D-07 attachment filename: `prestigo-round-trip-${outboundRef}.ics`
 *
 * Idempotency: NOT enforced here. Caller (Plan 27-04) MUST only call this
 * after saveRoundTripBookings returns a non-null pair. Calling it twice
 * WILL send two emails.
 */
export async function sendRoundTripClientConfirmation(
  data: RoundTripEmailData,
  ics: string
): Promise<void> {
  const html = buildRoundTripConfirmationHtml(data)
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your PRESTIGO round-trip booking is confirmed — ${data.outboundBookingReference}`,
      html,
      attachments: [
        {
          filename: `prestigo-round-trip-${data.outboundBookingReference}.ics`,
          content: ics,
        },
      ],
    })
    if (error) console.error('Resend round-trip client email error:', error)
  } catch (err) {
    console.error('Resend round-trip client email exception:', err)
    // Non-fatal — do not throw
  }
}

/**
 * Send the manager alert for a round-trip booking as ONE plain-text email
 * listing both legs + combined total. D-10 — parallel to sendManagerAlert,
 * but consolidated (NOT two emails, anti-Pitfall-8).
 */
export async function sendRoundTripManagerAlert(data: RoundTripEmailData): Promise<void> {
  const selectedExtras = EXTRAS_CONFIG
    .filter((extra) => {
      if (extra.key === 'childSeat') return data.extraChildSeat
      if (extra.key === 'meetAndGreet') return data.extraMeetGreet
      if (extra.key === 'extraLuggage') return data.extraLuggage
      return false
    })
    .map((extra) => extra.label)
  const extrasText = selectedExtras.length > 0 ? selectedExtras.join(', ') : 'None'

  const promoText = (data.promoCode && data.promoDiscountPct && data.promoDiscountPct > 0)
    ? `Promo: ${data.promoCode} (−${data.promoDiscountPct}%)`
    : 'Promo: None'

  const text = `New ROUND-TRIP booking received. Both legs confirmed & paid.

─── OUTBOUND ───
Booking Reference: ${data.outboundBookingReference}
Route: ${data.originAddress} → ${data.destinationAddress}
Pickup: ${data.outboundPickupDate} at ${data.outboundPickupTime}
Leg price: ${formatCZK(data.outboundAmountCzk)}

─── RETURN ───
Booking Reference: ${data.returnBookingReference}
Route: ${data.destinationAddress} → ${data.originAddress}
Pickup: ${data.returnPickupDate} at ${data.returnPickupTime}
Leg price: ${formatCZK(data.returnAmountCzk)} (−${data.returnDiscountPct}% discount)

─── CLIENT ───
Name: ${data.firstName} ${data.lastName}
Email: ${data.email}
Phone: ${data.phone}
Vehicle: ${formatVehicleLabel(data.vehicleClass)}
Passengers: ${data.passengers}
Luggage: ${data.luggage}
Flight: ${data.flightNumber || 'N/A'}
Terminal: ${data.terminal || 'N/A'}
Extras (outbound only): ${extrasText}
Special Requests: ${data.specialRequests || 'None'}
${promoText}

─── TOTAL PAID ───
${formatCZK(data.combinedAmountCzk)} (${formatEUR(czkToEur(data.combinedAmountCzk))})`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      replyTo: 'roman@rideprestigo.com',
      subject: `New round-trip booking: ${data.outboundBookingReference} — ${data.firstName} ${data.lastName}`,
      text,
    })
    if (error) console.error('Resend round-trip manager alert error:', error)
  } catch (err) {
    console.error('Resend round-trip manager alert exception:', err)
    // Non-fatal
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Multi-day quote emails (Phase 31 — MULTIDAY-05)
// Quotes are NOT persisted to Supabase — email is the sole record (D-11).
// ─────────────────────────────────────────────────────────────────────────────

export interface MultidayDaySummary {
  index: number                           // 1-based day number for display
  type: 'transfer' | 'hourly'
  date?: string                           // 'YYYY-MM-DD' or undefined
  time?: string                           // 'HH:MM', default '09:00'
  // Transfer fields
  from?: string
  to?: string
  stops?: string[]                        // addresses only; []-safe
  // Hourly fields
  city?: string
  hours?: number
}

export interface MultidayEmailData {
  quoteReference: string                  // e.g. 'MQ-20260411-ABC123'
  days: MultidayDaySummary[]
  startDate?: string                      // 'YYYY-MM-DD' or undefined
  firstName: string
  lastName: string
  email: string
  phone: string
  specialRequests?: string
}

function formatMultidayStartDate(iso?: string): string {
  if (!iso) return 'Flexible — to be confirmed'
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return iso
  const [, y, m, d] = match
  const date = new Date(Number(y), Number(m) - 1, Number(d))
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
}

function formatDayDateTime(date?: string, time?: string): string {
  const timePart = time || '09:00'
  if (!date) return timePart
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!match) return `${date} ${timePart}`
  const [, y, m, d] = match
  const dateObj = new Date(Number(y), Number(m) - 1, Number(d))
  const dateStr = dateObj.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return `${dateStr} · ${timePart}`
}

function buildMultidayDayRowHtml(day: MultidayDaySummary): string {
  const dayLabel = `Day ${day.index}`
  const datetime = escapeHtml(formatDayDateTime(day.date, day.time))
  if (day.type === 'transfer') {
    const from = escapeHtml(day.from ?? '')
    const to = escapeHtml(day.to ?? '')
    const stopCount = day.stops?.length ?? 0
    const stopsHtml =
      stopCount > 0
        ? `<div style="color:#4F5B64;font-size:12px;margin-top:4px;">Stops: ${day.stops!
            .map((s) => escapeHtml(s))
            .join(' · ')}</div>`
        : ''
    return `
      <tr>
        <td style="padding:12px 16px;border-bottom:1px solid #D6CAB4;vertical-align:top;width:72px;">
          <div style="font-family:'Inter',sans-serif;font-size:10px;letter-spacing:0.2em;color:#6F5224;text-transform:uppercase;">${dayLabel}</div>
          <div style="font-family:'Inter',sans-serif;font-size:11px;color:#4F5B64;margin-top:4px;">${datetime}</div>
        </td>
        <td style="padding:12px 16px;border-bottom:1px solid #D6CAB4;color:#16202A;">
          <div style="font-family:'Inter',sans-serif;font-size:11px;letter-spacing:0.16em;color:#16202A;text-transform:uppercase;margin-bottom:4px;">Transfer</div>
          <div style="font-size:14px;line-height:1.5;">${from} → ${to}</div>
          ${stopsHtml}
        </td>
      </tr>
    `
  }
  const city = escapeHtml(day.city ?? '')
  const hours = Number.isFinite(day.hours) ? day.hours : 0
  return `
    <tr>
      <td style="padding:12px 16px;border-bottom:1px solid #D6CAB4;vertical-align:top;width:72px;">
        <div style="font-family:'Inter',sans-serif;font-size:10px;letter-spacing:0.2em;color:#6F5224;text-transform:uppercase;">${dayLabel}</div>
        <div style="font-family:'Inter',sans-serif;font-size:11px;color:#4F5B64;margin-top:4px;">${datetime}</div>
      </td>
      <td style="padding:12px 16px;border-bottom:1px solid #D6CAB4;color:#16202A;">
        <div style="font-family:'Inter',sans-serif;font-size:11px;letter-spacing:0.16em;color:#16202A;text-transform:uppercase;margin-bottom:4px;">Hourly hire</div>
        <div style="font-size:14px;line-height:1.5;">${city} — ${hours} ${hours === 1 ? 'hour' : 'hours'}</div>
      </td>
    </tr>
  `
}

function buildMultidayOperatorHtml(data: MultidayEmailData): string {
  const first = escapeHtml(data.firstName)
  const last = escapeHtml(data.lastName)
  const email = escapeHtml(data.email)
  const phone = escapeHtml(data.phone)
  const reference = escapeHtml(data.quoteReference)
  const startDate = escapeHtml(formatMultidayStartDate(data.startDate))
  const specialRequests = data.specialRequests ? escapeHtml(data.specialRequests) : ''
  const rowsHtml = data.days.map(buildMultidayDayRowHtml).join('')

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#EFE8DA;font-family:'Inter',Helvetica,Arial,sans-serif;color:#16202A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFE8DA;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#F7F4EF;border:1px solid #D6CAB4;border-radius:12px;border-collapse:separate;overflow:hidden;word-break:break-word;">
        <tr><td style="padding:32px 24px;border-bottom:1px solid #D6CAB4;">
          ${emailLogoImg(28)}
          <h1 style="margin:16px 0 0;font-family:'Inter',Arial,sans-serif;font-size:24px;font-weight:400;color:#16202A;text-align:center;">New multi-day quote</h1>
          <div style="margin-top:8px;font-size:12px;color:#4F5B64;text-align:center;">Reference ${reference}</div>
        </td></tr>

        <tr><td style="padding:24px;">
          <div style="font-size:10px;letter-spacing:0.32em;color:#6F5224;text-transform:uppercase;margin-bottom:12px;">Client</div>
          <div style="font-size:14px;line-height:1.6;">${first} ${last}</div>
          <div style="font-size:13px;color:#4F5B64;line-height:1.6;">${email} · ${phone}</div>
          <div style="font-size:13px;color:#4F5B64;margin-top:8px;">Start date: ${startDate}</div>
        </td></tr>

        <tr><td style="padding:0 24px 24px;">
          <div style="font-size:10px;letter-spacing:0.32em;color:#6F5224;text-transform:uppercase;margin:16px 0 12px;">Itinerary (${data.days.length} ${data.days.length === 1 ? 'day' : 'days'})</div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #D6CAB4;">
            ${rowsHtml}
          </table>
        </td></tr>

        ${
          specialRequests
            ? `<tr><td style="padding:0 24px 24px;">
                 <div style="font-size:10px;letter-spacing:0.32em;color:#6F5224;text-transform:uppercase;margin-bottom:8px;">Special requests</div>
                 <div style="font-size:13px;color:#16202A;line-height:1.6;white-space:pre-wrap;">${specialRequests}</div>
               </td></tr>`
            : ''
        }

        <tr><td style="padding:20px 24px;border-top:1px solid #D6CAB4;font-size:11px;color:#4F5B64;">
          Respond within 24 hours · Reference ${reference}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

function buildMultidayClientAckHtml(data: MultidayEmailData): string {
  const first = escapeHtml(data.firstName)
  const reference = escapeHtml(data.quoteReference)
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#EFE8DA;font-family:'Inter',Helvetica,Arial,sans-serif;color:#16202A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFE8DA;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#F7F4EF;border:1px solid #D6CAB4;border-radius:12px;border-collapse:separate;overflow:hidden;word-break:break-word;">
        <tr><td style="padding:40px 32px;text-align:center;border-bottom:1px solid #D6CAB4;">
          ${emailLogoImg(28)}
          <h1 style="margin:16px 0 0;font-family:'Inter',Arial,sans-serif;font-size:24px;font-weight:400;color:#16202A;text-align:center;">Your request is in our hands.</h1>
        </td></tr>
        <tr><td style="padding:32px;">
          <p style="font-size:14px;line-height:1.7;color:#16202A;margin:0 0 16px;">Dear ${first},</p>
          <p style="font-size:14px;line-height:1.7;color:#16202A;margin:0 0 16px;">Thank you for your multi-day chauffeur request. We have received your itinerary and our team will review it personally.</p>
          <p style="font-size:14px;line-height:1.7;color:#16202A;margin:0 0 16px;">You can expect a tailored quote by email <strong style="color:#16202A;">within 24 hours</strong>. If anything is urgent, please reply to this email and we&rsquo;ll respond immediately.</p>
          <div style="margin:24px 0;padding:16px;border:1px solid #D6CAB4;background:#EFE8DA;text-align:center;">
            <div style="font-size:10px;letter-spacing:0.2em;color:#4F5B64;text-transform:uppercase;">Reference</div>
            <div style="font-size:18px;color:#16202A;margin-top:4px;font-family:'Fraunces',Georgia,serif;">${reference}</div>
          </div>
          <p style="font-size:13px;line-height:1.6;color:#4F5B64;margin:0;">— The PRESTIGO team</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

export async function sendMultidayOperatorAlert(data: MultidayEmailData): Promise<void> {
  const to = process.env.MANAGER_EMAIL
  if (!to) {
    console.warn('[email] MANAGER_EMAIL not set — skipping multi-day operator alert')
    return
  }
  try {
    await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [to],
      subject: `New multi-day quote: ${data.quoteReference} — ${data.firstName} ${data.lastName}`,
      html: buildMultidayOperatorHtml(data),
      replyTo: data.email,
    })
  } catch (err) {
    console.warn('[email] sendMultidayOperatorAlert failed (non-fatal)', err)
  }
}

export async function sendMultidayClientAck(data: MultidayEmailData): Promise<void> {
  try {
    await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your PRESTIGO multi-day quote request — ${data.quoteReference}`,
      html: buildMultidayClientAckHtml(data),
    })
  } catch (err) {
    console.warn('[email] sendMultidayClientAck failed (non-fatal)', err)
  }
}

// ── Custom-tour request emails (Phase 93, plan 93-32; TRIP-06, D-17, D-18; UI-SPEC Surface 9) ─────────────────────────
// The operator alert is English; the client acknowledgement is localized from TourEmails.ack in the request locale.
// Both are non-fatal (the route answers { ok: true } whatever Resend does). Every visitor string is escaped.

export interface CustomTourAlertData {
  /** The stored inquiry id; null when the store failed (the alert then carries no admin link). */
  inquiryId: string | null
  /** Request locale, as stored. */
  locale: string
  /** Slug of the tour the visitor started from, or null. */
  tourSlug: string | null
  name: string
  email: string
  phone: string
  where: string
  date: string
  people: number
  wishes: string | null
  receivedAt?: Date
}

export interface CustomTourAckData {
  locale: string
  name: string
  email: string
  date: string
  people: number
  /** The visitor's own request text, echoed back capped (ACK_TEXT_MAX) so the client sees what was sent. */
  where?: string | null
  wishes?: string | null
}

const CUSTOM_TOUR_ALERT_SUBJECT = '[Custom tour] New request from the site'

function buildCustomTourOperatorHtml(data: CustomTourAlertData): string {
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
  const received = (data.receivedAt ?? new Date()).toLocaleString('en-GB', {
    timeZone: 'Europe/Prague',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  const label = (text: string) =>
    `<div style="font-size:10px;letter-spacing:0.32em;color:#6F5224;text-transform:uppercase;margin:0 0 8px;">${text}</div>`
  const line = (k: string, v: string) =>
    `<div style="font-size:13px;line-height:1.7;color:#16202A;"><span style="color:#4F5B64;">${k}:</span> ${v}</div>`

  const adminUrl = data.inquiryId ? `${base}/admin/custom-tours/${encodeURIComponent(data.inquiryId)}` : null
  const adminBlock = adminUrl
    ? `<div style="font-size:14px;line-height:1.7;"><a href="${escapeHtml(adminUrl)}" style="color:#16202A;">${escapeHtml(adminUrl)}</a></div>`
    : `<div style="font-size:13px;line-height:1.7;color:#4F5B64;">The request could not be saved to the admin. Reply to this email to reach the client.</div>`

  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#EFE8DA;font-family:'Inter',Helvetica,Arial,sans-serif;color:#16202A;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EFE8DA;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#F7F4EF;border:1px solid #D6CAB4;border-radius:12px;border-collapse:separate;overflow:hidden;word-break:break-word;">
        <tr><td style="padding:32px 24px;border-bottom:1px solid #D6CAB4;">
          ${emailLogoImg(28)}
          <h1 style="margin:16px 0 0;font-family:'Inter',Arial,sans-serif;font-size:24px;font-weight:400;color:#16202A;text-align:center;">New custom tour request</h1>
        </td></tr>
        <tr><td style="padding:24px;">
          ${line('Received', escapeHtml(received) + ' (Prague)')}
          ${line('Language', escapeHtml(data.locale))}
          ${line('Starting tour', data.tourSlug ? escapeHtml(data.tourSlug) : 'None')}
        </td></tr>
        <tr><td style="padding:0 24px 24px;">
          ${label('Admin')}
          ${adminBlock}
        </td></tr>
        <tr><td style="padding:0 24px 24px;">
          ${label('Request')}
          <div style="font-size:13px;line-height:1.7;color:#16202A;white-space:pre-wrap;"><span style="color:#4F5B64;">Where:</span> ${escapeHtml(data.where)}</div>
          ${line('Date', escapeHtml(data.date))}
          ${line('People', escapeHtml(String(data.people)))}
          ${data.wishes ? `<div style="font-size:13px;line-height:1.7;color:#16202A;white-space:pre-wrap;"><span style="color:#4F5B64;">Wishes:</span> ${escapeHtml(data.wishes)}</div>` : ''}
        </td></tr>
        <tr><td style="padding:0 24px 24px;">
          ${label('Client')}
          ${line('Name', escapeHtml(data.name))}
          ${line('Email', escapeHtml(data.email))}
          ${line('Phone', escapeHtml(data.phone))}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`
}

/** True when Resend accepted the alert; false when it was skipped (no MANAGER_EMAIL) or failed (WR-03). Never throws. */
export async function sendCustomTourOperatorAlert(data: CustomTourAlertData): Promise<boolean> {
  const to = process.env.MANAGER_EMAIL
  if (!to) {
    console.warn('[email] MANAGER_EMAIL not set — skipping custom tour operator alert')
    return false
  }
  try {
    const result = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [to],
      subject: CUSTOM_TOUR_ALERT_SUBJECT,
      html: buildCustomTourOperatorHtml(data),
      replyTo: data.email,
    })
    // The Resend SDK reports a rejected send as { error } instead of throwing.
    if (result && typeof result === 'object' && 'error' in result && result.error) {
      console.warn('[email] sendCustomTourOperatorAlert rejected (non-fatal)')
      return false
    }
    return true
  } catch {
    // No error object: Resend errors can echo the recipient address.
    console.warn('[email] sendCustomTourOperatorAlert failed (non-fatal)')
    return false
  }
}

/** Longest first name the acknowledgement greets (CR-01). */
const ACK_NAME_MAX = 40
/**
 * Longest piece of the visitor's own text (where, wishes) the acknowledgement echoes back. Owner decision 2026-11-23: the
 * client must see the request they sent. Abuse as a relay stays bounded by the cap, the per-recipient limit (3 acks per
 * address per 24 h) and the per-IP limit of the route; the text is always escaped plain text.
 */
export const ACK_TEXT_MAX = 300

/** The visitor's text for the acknowledgement: trimmed, capped at ACK_TEXT_MAX with an ellipsis, '' when empty. */
export function ackEchoText(text: string | null | undefined): string {
  const t = (text ?? '').trim()
  const chars = Array.from(t)
  return chars.length > ACK_TEXT_MAX ? `${chars.slice(0, ACK_TEXT_MAX).join('').trimEnd()}…` : t
}

/**
 * The greeting name of the client acknowledgement: the first word of the name, capped. Empty when it looks like a link
 * or an address, so the mail can never carry an attacker's URL in the heading.
 */
export function ackFirstName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? ''
  if (/[@/\\:]|www\.|\.[a-z]{2,}/i.test(first)) return ''
  return Array.from(first).slice(0, ACK_NAME_MAX).join('')
}

/** Renders the client acknowledgement (subject + HTML) in the request locale; English when the locale has no copy. */
export async function renderCustomTourClientAck(
  data: CustomTourAckData,
): Promise<{ subject: string; html: string; locale: string }> {
  // Dynamic import: lib/payments/emails/render.ts imports this module, a static import would be a cycle.
  const render = await import('@/lib/payments/emails/render')
  const { normalizeSiteLocale } = await import('@/i18n/locales')
  const { formatLocaleDate } = await import('@/lib/locale-date')

  let locale = normalizeSiteLocale(data.locale)
  let messages = await render.loadMessages(locale)
  if (locale !== 'en' && !(messages as Record<string, Record<string, unknown> | undefined>).TourEmails?.ack) {
    locale = 'en'
    messages = await render.loadMessages('en')
  }
  const t = render.makeTranslator(locale, messages, 'TourEmails.ack')
  const st = render.shellStyle(locale)

  const dateText = formatLocaleDate(data.date, locale)
  // CR-01: the address is never verified. The mail carries the validated date and head count, a short first name and
  // the visitor's own request text capped at ACK_TEXT_MAX (owner decision 2026-11-23), all escaped.
  const firstName = ackFirstName(data.name)
  const whereText = ackEchoText(data.where)
  const wishesText = ackEchoText(data.wishes)
  // Escape once, after the parameters are inserted: the visitor's name never becomes markup.
  const subject = t('subject')
  // Plain escaped text: a <bdi> inside the heading was pulled out of the h1 by some mail apps (iOS, 2026-11-23).
  const heading = firstName
    ? escapeHtml(t('heading', { name: firstName }))
    : escapeHtml(t('heading', { name: '' }).replace(/[\s,\u060C\uFF0C\u3001]+$/u, ''))
  const body = escapeHtml(t('body', { date: dateText }))

  const row = (k: string, v: string) => `
          <tr>
            <td style="${st.greyLabel} padding:8px 16px 8px 0;width:35%;vertical-align:top;text-align:${st.align};">${escapeHtml(k)}</td>
            <td style="font-size:14px;font-weight:400;color:#16202A;padding:8px 0;vertical-align:top;text-align:${st.align};word-break:break-word;overflow-wrap:anywhere;white-space:pre-wrap;">${v}</td>
          </tr>`
  const rows = [
    whereText ? row(t('where'), escapeHtml(whereText)) : '',
    row(t('date'), escapeHtml(dateText)),
    row(t('people'), escapeHtml(String(data.people))),
    wishesText ? row(t('wishes'), escapeHtml(wishesText)) : '',
  ]
  const summary = render.boxHtml(
    st,
    escapeHtml(t('summary')),
    `<table role="presentation" style="width:100%;border-collapse:collapse;">${rows.join('')}</table>`,
  )

  const html = `<!DOCTYPE html>
<html lang="${locale}"${st.dirAttr}>
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(subject)}</title>
</head>
<body${st.dirAttr} style="margin:0;padding:0;background-color:#EFE8DA;">
  <div style="background-color:#EFE8DA;padding:24px 12px;margin:0;font-family:'Inter',Arial,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background-color:#F7F4EF;border:1px solid #D6CAB4;border-radius:12px;">
      <div style="padding:32px 32px 16px;text-align:center;">${emailLogoImg(28)}</div>
      <h1 style="font-family:'Inter',Arial,sans-serif;font-size:28px;font-weight:400;color:#16202A;text-align:center;margin:0 0 16px;padding:0 32px;">${heading}</h1>
      <div style="font-size:14px;font-weight:400;color:#16202A;line-height:1.6;padding:0 32px;margin:0 0 24px;text-align:${st.align};">${body}</div>
${summary}
      <div style="padding-top:24px;padding-bottom:32px;">
        <div style="height:1px;background-color:#D6CAB4;margin:0 32px 24px;"></div>
        <div style="text-align:center;">${emailLogoImg(18)}</div>
      </div>
    </div>
  </div>
</body>
</html>`
  return { subject, html, locale }
}

export async function sendCustomTourClientAck(data: CustomTourAckData): Promise<void> {
  try {
    const { subject, html } = await renderCustomTourClientAck(data)
    await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.email],
      replyTo: CUSTOMER_REPLY_TO,
      subject,
      html,
    })
  } catch {
    console.warn('[email] sendCustomTourClientAck failed (non-fatal)')
  }
}

interface StatusEmailBooking {
  id: string
  booking_reference: string
  origin_address: string
  destination_address: string | null
  pickup_date: string
  pickup_time: string
  vehicle_class: string
  client_first_name: string
  client_last_name: string
  client_email: string
  amount_czk: number
  special_requests?: string | null
  /**
   * Cancellation box and Manage booking button for the "confirmed" email (Phase 89, CANC-02); built by
   * lib/payments/emails/policy-block.ts from the booking row. Read only by sendStatusConfirmedEmail.
   */
  policyBlockHtml?: string
  /** Phase 91 (STOP-05): the airport landing kept beside the pickup. Read only by sendStatusConfirmedEmail. */
  landing_date?: string | null
  landing_time?: string | null
  pickup_offset_min?: number | null
  /** The booking's payment currency: the waiting total of the confirmed email is printed in it (IN-08). */
  payment_currency?: string | null
}

function buildStatusEmailHtml(
  booking: StatusEmailBooking,
  heading: string,
  closingLine: string,
  policyBlockHtml = '',
  routeRowsHtml = '',
): string {
  const formattedDate = formatPickupDate(booking.pickup_date)
  const route = booking.destination_address
    ? `${escapeHtml(booking.origin_address)} &rarr; ${escapeHtml(booking.destination_address)}`
    : escapeHtml(booking.origin_address)

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(heading)} — Prestigo</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 28px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">${escapeHtml(heading)}</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(booking.booking_reference)}</div>
      </div>

      <!-- Greeting -->
      <div style="padding: 0 32px 16px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        Dear ${escapeHtml(booking.client_first_name)} ${escapeHtml(booking.client_last_name)},
      </div>

      <!-- Journey section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR JOURNEY</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Route</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${route}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formattedDate} at ${escapeHtml(booking.pickup_time)}</td>
          </tr>${routeRowsHtml ? `\n          ${routeRowsHtml}` : ''}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatVehicleLabel(booking.vehicle_class)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Total Price</td>
            <td style="font-size: 14px; font-weight: 600; color: #16202A; padding: 8px 0;">${formatCZK(booking.amount_czk)} (${formatEUR(czkToEur(booking.amount_czk))})</td>
          </tr>
          ${booking.special_requests ? `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Special Requests</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(booking.special_requests)}</td>
          </tr>` : ''}
        </table>
      </div>

      ${policyBlockHtml}<!-- Closing line -->
      <div style="padding: 0 32px 32px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        ${escapeHtml(closingLine)}
      </div>

      <!-- Support contact -->
      <div style="padding: 0 32px 24px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">Contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/** Returns whether Resend accepted the email (callers that report to the operator use it; others ignore it). */
export async function sendStatusConfirmedEmail(booking: StatusEmailBooking): Promise<boolean> {
  try {
    // Phase 91: stops, waiting and landing / pickup of the booking; no rows (and a byte-identical email) without them.
    const route = await loadEmailTripRoute({
      bookingId: booking.id,
      landingDate: booking.landing_date,
      landingTime: booking.landing_time,
      pickupOffsetMin: booking.pickup_offset_min,
      currency: booking.payment_currency,
    })
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.client_email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your booking ${booking.booking_reference} is confirmed — Prestigo`,
      html: buildStatusEmailHtml(
        booking,
        'Booking Confirmed',
        'We look forward to your trip.',
        booking.policyBlockHtml,
        tripRouteRowsHtml(route, 'client'),
      ),
    })
    if (error) {
      console.error('[booking-notify] confirmed email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[booking-notify] confirmed email failed:', err)
    return false
  }
}

/** What the admin cancel did with the client's money: the line the cancelled email adds. */
export type CancelMoneyOutcome = 'refund' | 'no_charge'

const CANCEL_MONEY_LINES: Record<CancelMoneyOutcome, string> = {
  refund: 'Your payment is being refunded to your card. It may take a few days to appear.',
  no_charge: 'Nothing has been charged to your card, and any hold on it has been released.',
}

export async function sendStatusCancelledEmail(
  booking: StatusEmailBooking,
  money: CancelMoneyOutcome | null = null,
): Promise<void> {
  const closingLine = 'If you have any questions, please contact us.'
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.client_email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Booking ${booking.booking_reference} cancelled — Prestigo`,
      html: buildStatusEmailHtml(booking, 'Booking Cancelled', money ? `${CANCEL_MONEY_LINES[money]} ${closingLine}` : closingLine),
    })
    if (error) console.error('[booking-notify] cancelled email error:', error)
  } catch (err) {
    console.error('[booking-notify] cancelled email failed:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// BOOKING CHANGE-NOTIFICATION EMAIL (Phase 63 — AEDIT-05, D-07/D-08/D-09)
// ═══════════════════════════════════════════════════════════════════════════
//
// Renders a changed-fields-only old -> new diff (D-07) — never a full trip
// snapshot. Reuses the buildStatusEmailHtml shell chrome (logo, brand
// colors, escapeHtml discipline) but replaces the YOUR JOURNEY snapshot
// table with a WHAT CHANGED diff table. Gated by the notify_client toggle +
// notification_flags.booking_changed AND-gate (wired in Plan 02).

/** One changed field, rendered as `label: oldValue -> newValue` in the change email. */
export interface BookingChangeEntry {
  field: string
  label: string
  oldValue: string
  newValue: string
}

export function buildChangeEmailHtml(booking: StatusEmailBooking, changes: BookingChangeEntry[]): string {
  const rows = changes
    .map(
      (change) => `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%; vertical-align: top;">${escapeHtml(change.label)}</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">
              <span style="color: #4F5B64; text-decoration: line-through;">${escapeHtml(change.oldValue)}</span>
              <span style="color: #4F5B64;"> &rarr; </span>
              <span style="color: #6F5224; font-weight: 600;">${escapeHtml(change.newValue)}</span>
            </td>
          </tr>`
    )
    .join('')

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Booking Updated — Prestigo</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 28px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">Your Booking Was Updated</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(booking.booking_reference)}</div>
      </div>

      <!-- Greeting -->
      <div style="padding: 0 32px 16px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        Dear ${escapeHtml(booking.client_first_name)} ${escapeHtml(booking.client_last_name)},
      </div>
      <div style="padding: 0 32px 16px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        Our team has updated your booking. Here is exactly what changed:
      </div>

      <!-- What changed section (D-07 — changed fields only, never a full snapshot) -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">WHAT CHANGED</div>
        <table style="width: 100%; border-collapse: collapse;">${rows}
        </table>
      </div>

      <!-- Closing line -->
      <div style="padding: 0 32px 32px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        If you have any questions about this change, please contact us.
      </div>

      <!-- Support contact -->
      <div style="padding: 0 32px 24px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">Contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

export async function sendBookingChangedEmail(booking: StatusEmailBooking, changes: BookingChangeEntry[]): Promise<void> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.client_email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your booking ${booking.booking_reference} was updated — Prestigo`,
      html: buildChangeEmailHtml(booking, changes),
    })
    if (error) console.error('[booking-notify] changed email error:', error)
  } catch (err) {
    console.error('[booking-notify] changed email failed:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// PAYMENT-REQUEST EMAIL (Phase 64 — ANEW-02/03, D-06, T-64-05/06)
// ═══════════════════════════════════════════════════════════════════════════
//
// Sent when an operator saves an admin booking with "collect payment"
// checked. Reuses the branded shell + booking-reference box + "TRIP DETAILS"
// section header conventions (buildStatusEmailHtml / buildDriverAssignmentHtml)
// and the single-CTA-button pattern (buildDriverAssignmentHtml's ACCEPT TRIP
// button) as a single "PAY NOW" button — no decline/second button. Never
// includes operator-only internals (operator_notes, override rationale,
// driver_price) per the phase prohibitions.

export interface PaymentRequestEmailData {
  bookingReference: string
  clientEmail: string
  clientFirstName: string
  clientLastName: string
  originAddress: string
  destinationAddress: string | null
  pickupDate: string
  pickupTime: string
  vehicleClass: string
  amountEur: number
  paymentLinkUrl: string
  flightNumber?: string | null
  /** Phase 64 Plan 02 (D-05 round-trip, UI-SPEC E4): true when this link was
   * generated for one leg of a round-trip pair and settles BOTH legs on one
   * payment — amountEur is already the combined total in that case. Renders
   * a "covers both legs" notice instead of a many-item list. */
  coversBothLegs?: boolean
}

export function buildPaymentRequestHtml(data: PaymentRequestEmailData): string {
  const formattedDate = formatPickupDate(data.pickupDate)
  const route = data.destinationAddress
    ? `${escapeHtml(data.originAddress)} &rarr; ${escapeHtml(data.destinationAddress)}`
    : escapeHtml(data.originAddress)

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Complete Your Payment — Prestigo</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 28px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">Complete Your Payment</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(data.bookingReference)}</div>
      </div>

      <!-- Greeting -->
      <div style="padding: 0 32px 16px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        Dear ${escapeHtml(data.clientFirstName)} ${escapeHtml(data.clientLastName)},
      </div>
      <div style="padding: 0 32px 16px; font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">
        Please complete your payment below to confirm your trip.
      </div>

      <!-- TRIP DETAILS section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">TRIP DETAILS</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Route</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${route}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatVehicleLabel(data.vehicleClass)}</td>
          </tr>
          ${data.flightNumber ? `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Flight</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(data.flightNumber)}</td>
          </tr>` : ''}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Amount Due</td>
            <td style="font-size: 14px; font-weight: 600; color: #16202A; padding: 8px 0;">${formatEUR(data.amountEur)}</td>
          </tr>
        </table>
      </div>

      ${data.coversBothLegs ? `
      <!-- Round-trip combined-payment notice (UI-SPEC E4 zero-one-many): ONE
           payment covers both legs — never a many-item list. -->
      <div style="padding: 0 32px 24px; font-size: 13px; font-style: italic; color: #6F5224;">
        This payment covers both legs of your round trip — one payment settles the outbound and return journey.
      </div>` : ''}

      <!-- CTA button -->
      <div style="text-align: center; padding: 8px 32px 24px;">
        <a href="${escapeHtml(data.paymentLinkUrl)}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">PAY NOW</a>
      </div>

      <!-- Support contact -->
      <div style="padding: 0 32px 24px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">Contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send the payment-request email with a "Pay Now" CTA. Non-fatal — catches
 * and logs errors, does not throw, so a booking's persisted payment_link_url
 * always survives an email-send failure (must_have truth: link-ok/email-fails).
 */
export async function sendPaymentRequestEmail(data: PaymentRequestEmailData): Promise<void> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.clientEmail],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Complete your payment for ${data.bookingReference} — Prestigo`,
      html: buildPaymentRequestHtml(data),
    })
    if (error) console.error('[payment-request] email error:', error)
  } catch (err) {
    console.error('[payment-request] email failed:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DRIVER ASSIGNMENT EMAILS (Phase 40)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Plan 96-05 (D-06, RECV-04): an email to a driver carries the reference, date and time, route (pickup, drop-off, stops,
 * landing) and the fee only. No client name, phone, notes, passenger or luggage count or flight, for any booking source:
 * an email cannot honour the one-hour phone window, so the client's data lives in the driver app. These types do not
 * carry those fields, so a later edit cannot re-add a row by accident.
 */
export interface DriverAssignmentEmailData {
  driverName: string
  driverEmail: string
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string
  driverPriceCzk: number | null
  acceptUrl: string
  declineUrl: string
  tripUrl: string
  /**
   * Phase 91 (STOP-04, STOP-05): the booking id lets the send function read the stored stops; the landing fields add
   * the landing and pickup rows. Optional: without them the email is byte-identical to the one sent before Phase 91.
   * The driver never sees a waiting amount.
   */
  bookingId?: string
  landingDate?: string | null
  landingTime?: string | null
  pickupOffsetMin?: number | null
}

function buildDriverAssignmentHtml(data: DriverAssignmentEmailData, route?: EmailTripRoute): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Trip Assignment — PRESTIGO</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">You have been assigned a trip.</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(data.bookingReference)}</div>
      </div>

      <!-- TRIP DETAILS section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">TRIP DETAILS</div>
        <table style="width: 100%; border-collapse: collapse;">
${driverTripDetailsRows({
  pickupDate: data.pickupDate,
  pickupTime: data.pickupTime,
  originAddress: data.originAddress,
  destinationAddress: data.destinationAddress,
  driverPriceCzk: data.driverPriceCzk,
  route,
})}
        </table>
        ${driverAppLineHtml()}
      </div>

      <!-- CTA buttons -->
      <div style="text-align: center; padding: 24px 32px; display: flex; gap: 16px; justify-content: center;">
        <a href="${escapeHtml(data.acceptUrl)}" style="display: inline-block; margin: 0 6px 12px; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif; margin-right: 12px;">ACCEPT TRIP</a>
        <a href="${escapeHtml(data.declineUrl)}" style="display: inline-block; margin: 0 6px 12px; border: 1px solid #CC3333; color: #CC3333; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">DECLINE TRIP</a>
      </div>

      <!-- View trip sheet link (permanent, DTRIP-01) -->
      <div style="text-align: center; padding: 0 32px 24px;">
        <a href="${escapeHtml(data.tripUrl)}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">VIEW TRIP SHEET</a>
      </div>

      <!-- Note about link expiry -->
      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 12px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 0;">These links are valid for 48 hours. Please respond as soon as possible.</p>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send driver assignment email with Accept/Decline CTA links.
 * Non-fatal — catches and logs errors, does not throw.
 */
export async function sendDriverAssignmentEmail(data: DriverAssignmentEmailData): Promise<void> {
  try {
    const formattedDate = formatPickupDate(data.pickupDate)
    const route = await loadEmailTripRoute(data)
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.driverEmail],
      subject: `Trip assignment: ${data.bookingReference} - ${formattedDate} at ${data.pickupTime}`,
      html: buildDriverAssignmentHtml(data, route),
    })
    if (error) console.error('[driver-assign] assignment email error:', error)
  } catch (err) {
    console.error('[driver-assign] assignment email exception:', err)
    // Non-fatal — do not throw
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DRIVER ACCEPTED EMAIL (Phase 87-15, 87-UAT gap 1)
// ═══════════════════════════════════════════════════════════════════════════

/** Fields the shared driver "TRIP DETAILS" table can show. Optional rows are omitted when null/undefined. No client data (D-06). */
interface DriverTripDetails {
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string | null
  vehicleClass?: string | null
  driverPriceCzk: number | null
  /** Phase 91: landing, pickup and stops; the rows follow the pickup row only when there is something to show. */
  route?: EmailTripRoute
}

/** The one line every driver email carries under the trip details (D-06, UI-SPEC E). Muted text style, no new colour or font. */
const DRIVER_APP_LINE = 'Passenger details are in the app. Phone numbers appear one hour before pickup.'

function driverAppLineHtml(): string {
  return `<p style="font-size: 12px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 12px 0 0;">${DRIVER_APP_LINE}</p>`
}

function driverTripRow(label: string, valueHtml: string, weight = 400): string {
  return `<tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">${label}</td>
            <td style="font-size: 14px; font-weight: ${weight}; color: #16202A; padding: 8px 0;">${valueHtml}</td>
          </tr>`
}

/**
 * Rows of the driver "TRIP DETAILS" table, shared by the assignment email and the accept email.
 * Every user-supplied value goes through escapeHtml. Returns the markup between the opening
 * <table> line and the closing </table> line.
 */
function driverTripDetailsRows(data: DriverTripDetails): string {
  const formattedDate = formatPickupDate(data.pickupDate)
  const routeRows = data.route ? tripRouteRowsHtml(data.route, 'driver') : ''
  const fixed = [
    driverTripRow('Pickup Date', `${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}`),
    ...(routeRows ? [routeRows] : []),
    driverTripRow('From', escapeHtml(data.originAddress)),
    driverTripRow('To', escapeHtml(data.destinationAddress ?? 'As directed')),
  ]
  const optional: string[] = []
  if (data.vehicleClass) optional.push(driverTripRow('Vehicle', escapeHtml(formatVehicleLabel(data.vehicleClass))))
  const feeRow = data.driverPriceCzk != null
    ? driverTripRow('Your Fee', `${formatCZK(data.driverPriceCzk)} (${formatEUR(czkToEur(data.driverPriceCzk))})`, 600)
    : ''
  return `          ${fixed.join('\n          ')}${optional.map((r) => `\n          ${r}`).join('')}
          ${feeRow ? `\n          ${feeRow}` : ''}`
}

// ═══════════════════════════════════════════════════════════════════════════
// DRIVER CABINET OFFER EMAIL (Phase 94-09, D-18, DCAB-11)
// ═══════════════════════════════════════════════════════════════════════════
// Sent instead of the token-link assignment email when the assigned driver has a cabinet. One button into the Offers
// tab (no token, no query string), no client name or contact data (96-05: not even the first name), no booking
// reference, driver fee only (no EUR, D-11).

export interface DriverCabinetOfferEmailData {
  to: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string | null
  vehicleClass: string
  driverPriceCzk: number | null
  /** Set only for a tour (trip_type 'tour'): the To row reads 'Day trip: <title>' (v5.0 audit W1). */
  tourTitle?: string | null
}

const OFFER_SUBJECT_DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})

/** 'Fri 27 Nov' for a YYYY-MM-DD calendar date (formatted at UTC noon in UTC: never shifts with the server zone). */
function shortPickupDay(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return isoDate
  const parts: Record<string, string> = {}
  for (const p of OFFER_SUBJECT_DAY.formatToParts(d)) {
    if (p.type !== 'literal') parts[p.type] = p.value
  }
  return `${parts.weekday} ${parts.day} ${parts.month}`
}

export function driverCabinetOfferSubject(data: Pick<DriverCabinetOfferEmailData, 'pickupDate' | 'pickupTime'>): string {
  return `New ride offer: ${shortPickupDay(data.pickupDate)} at ${data.pickupTime}`
}

export function buildDriverCabinetOfferHtml(data: DriverCabinetOfferEmailData): string {
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com'
  const cabinetUrl = `${siteUrl}/driver/offers`
  // The fee only for a positive integer, formatCZK alone (no EUR conversion, D-11).
  const fee =
    typeof data.driverPriceCzk === 'number' && Number.isInteger(data.driverPriceCzk) && data.driverPriceCzk > 0
      ? formatCZK(data.driverPriceCzk)
      : null
  const tourTitle = typeof data.tourTitle === 'string' ? data.tourTitle.trim() : null
  const destination =
    tourTitle !== null
      ? tourTitle === '' ? 'Day trip' : `Day trip: ${tourTitle}`
      : (data.destinationAddress ?? '').trim() === '' ? 'As directed' : (data.destinationAddress as string)
  const rows = [
    driverTripRow('Pickup Date', `${escapeHtml(formatPickupDate(data.pickupDate))} at ${escapeHtml(data.pickupTime)}`),
    driverTripRow('From', escapeHtml(data.originAddress)),
    driverTripRow('To', escapeHtml(destination)),
    ...(data.vehicleClass ? [driverTripRow('Vehicle', escapeHtml(formatVehicleLabel(data.vehicleClass)))] : []),
    ...(fee ? [driverTripRow('Your Fee', escapeHtml(fee), 600)] : []),
  ]
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New ride offer — PRESTIGO</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="display: none; max-height: 0; overflow: hidden; opacity: 0; font-size: 1px; line-height: 1px; color: #EFE8DA;">Open Prestigo to accept or decline this ride.</div>
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">You have a new ride offer</h1>

      <!-- Ride details -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">Ride details</div>
        <table style="width: 100%; border-collapse: collapse;">
          ${rows.join('\n          ')}
        </table>
        ${driverAppLineHtml()}
      </div>

      <!-- CTA -->
      <div style="text-align: center; padding: 8px 32px 16px;">
        <a href="${escapeHtml(cabinetUrl)}" style="display: inline-block; background-color: #16202A; color: #F7F4EF; padding: 16px 32px; min-height: 16px; text-decoration: none; font-size: 12px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">Open in cabinet</a>
      </div>

      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 12px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 0;">Accept or decline in the cabinet. If you are not signed in, we will ask for a code sent to this email.</p>
      </div>

      <div style="padding: 0 32px 24px; text-align: center;">
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">For any queries, contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/** Send the cabinet offer email. Returns false on a send error (logged without the address); never throws. */
export async function sendDriverCabinetOfferEmail(data: DriverCabinetOfferEmailData): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.to],
      subject: driverCabinetOfferSubject(data),
      html: buildDriverCabinetOfferHtml(data),
    })
    if (error) {
      console.error('[driver-cabinet] offer email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[driver-cabinet] offer email exception:', err)
    return false
  }
}

export interface DriverAcceptedEmailData {
  driverName: string
  driverEmail: string
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string | null
  vehicleClass: string | null
  driverPriceCzk: number | null
  tripUrl: string
  /** Phase 91 (STOP-04, STOP-05): same optional route inputs as the assignment email; no waiting amount for the driver. */
  bookingId?: string
  landingDate?: string | null
  landingTime?: string | null
  pickupOffsetMin?: number | null
}

export function buildDriverAcceptedEmailHtml(data: DriverAcceptedEmailData, route?: EmailTripRoute): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Trip Confirmed — PRESTIGO</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">Thank you. You accepted this trip.</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(data.bookingReference)}</div>
      </div>

      <!-- TRIP DETAILS section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">TRIP DETAILS</div>
        <table style="width: 100%; border-collapse: collapse;">
${driverTripDetailsRows({ ...data, route })}
        </table>
        ${driverAppLineHtml()}
      </div>

      <!-- Open trip (permanent trip link, DRV-01) -->
      <div style="text-align: center; padding: 8px 32px 24px;">
        <a href="${escapeHtml(data.tripUrl)}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">OPEN TRIP</a>
      </div>

      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 12px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 0;">Open this link on the day of the trip. It shows the route and one button for the next step: on my way, arrived, passenger on board, trip completed. The link stays the same for this trip.</p>
      </div>

      <!-- Help line -->
      <div style="padding: 0 32px 24px; text-align: center;">
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">For any queries, contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send the driver a copy of the order after Accept, with the permanent trip link.
 * Non-fatal — catches and logs errors, does not throw. No replyTo (driver/operator send).
 * Returns true when Resend accepted the message, so the caller can log a failed send.
 */
export async function sendDriverAcceptedEmail(data: DriverAcceptedEmailData): Promise<boolean> {
  try {
    const formattedDate = formatPickupDate(data.pickupDate)
    const route = await loadEmailTripRoute(data)
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.driverEmail],
      subject: `Trip confirmed: ${data.bookingReference} - ${formattedDate} at ${data.pickupTime}`,
      html: buildDriverAcceptedEmailHtml(data, route),
    })
    if (error) {
      console.error('[driver-accept] accept email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[driver-accept] accept email exception:', err)
    // Non-fatal — do not throw
    return false
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DRIVER CABINET SIGN-IN CODE EMAIL (Phase 94-01, DCAB-01)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The 6-digit sign-in code email: one centered panel with the code, no link, no button, no passenger data.
 * The code is validated as exactly six digits before it is inlined.
 */
export function buildDriverLoginCodeHtml(code: string): string {
  if (!/^\d{6}$/.test(code)) throw new Error('login code must be 6 digits')
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your sign-in code — PRESTIGO</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">Your sign-in code</h1>

      <!-- Code panel -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px; text-align: center;">
        <div style="font-family: 'Inter', Arial, sans-serif; font-size: 32px; font-weight: 600; color: #16202A; letter-spacing: 8px; font-variant-numeric: tabular-nums;">${code}</div>
      </div>

      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 14px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 0;">This code works for 10 minutes. If you did not ask for it, you can ignore this email.</p>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send the cabinet sign-in code. Non-fatal: returns false on a Resend error or an exception, never throws.
 * Does not go through the email dedup log (lib/email-log.ts suppresses repeats for 10 minutes and would block
 * "Send a new code"; the rate limiter bounds repeats instead). Never logs the code or the address.
 */
export async function sendDriverLoginCodeEmail(data: { to: string; code: string }): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.to],
      subject: 'Your Prestigo sign-in code',
      html: buildDriverLoginCodeHtml(data.code),
    })
    if (error) {
      console.error('[driver-cabinet] code email error')
      return false
    }
    return true
  } catch {
    console.error('[driver-cabinet] code email exception')
    return false
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// DRIVER CABINET INVITE EMAIL (Phase 94-04, D-06, DCAB-03)
// ═══════════════════════════════════════════════════════════════════════════

/**
 * The "your cabinet is ready" email the operator sends from the admin drivers list. It carries no code and no
 * token: only the link to the sign-in page. The driver name is escaped before it is inlined.
 */
export function buildDriverCabinetInviteHtml(data: { driverName: string; loginUrl: string }): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your Prestigo driver cabinet is ready — PRESTIGO</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 24px;">Your driver cabinet is ready</h1>

      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 14px; color: #16202A; font-family: 'Inter', Arial, sans-serif; margin: 0 0 12px;">Hello ${escapeHtml(data.driverName)},</p>
        <p style="font-size: 14px; color: #16202A; font-family: 'Inter', Arial, sans-serif; margin: 0;">See your rides and new offers in one place. Sign in with this email address: we send you a 6-digit code, no password needed.</p>
      </div>

      <!-- Open the cabinet -->
      <div style="text-align: center; padding: 8px 32px 24px;">
        <a href="${escapeHtml(data.loginUrl)}" style="display: inline-block; background-color: #16202A; color: #F7F4EF; padding: 16px 32px; min-height: 16px; text-decoration: none; font-size: 12px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">Open the cabinet</a>
      </div>

      <div style="padding: 0 32px 24px; text-align: center;">
        <p style="font-size: 12px; color: #4F5B64; font-family: 'Inter', Arial, sans-serif; margin: 0;">Tip: add the page to your Home Screen to get notifications. On iPhone: tap Share, then Add to Home Screen.</p>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send the cabinet invite. Non-fatal: returns false on a Resend error or an exception, never throws. Not logged
 * through the dedup log, so "Resend invite" always sends. Never logs the address.
 */
export async function sendDriverCabinetInviteEmail(data: { to: string; driverName: string }): Promise<boolean> {
  try {
    const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.to],
      subject: 'Your Prestigo driver cabinet is ready',
      html: buildDriverCabinetInviteHtml({ driverName: data.driverName, loginUrl: `${base}/driver/login` }),
    })
    if (error) {
      console.error('[driver-cabinet] invite email error')
      return false
    }
    return true
  } catch {
    console.error('[driver-cabinet] invite email exception')
    return false
  }
}

export interface DriverDeclineNotificationData {
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string
  driverName: string
}

/**
 * Send decline notification to MANAGER_EMAIL when a driver declines a trip.
 * Non-fatal — catches and logs errors, does not throw.
 */
export async function sendDriverDeclineNotification(data: DriverDeclineNotificationData): Promise<void> {
  const formattedDate = formatPickupDate(data.pickupDate)
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Driver Declined — ${escapeHtml(data.bookingReference)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA; font-family: 'Inter', Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px; color: #16202A;">
    <div style="padding: 4px 0 20px; text-align: center;">${emailLogoImg(28)}</div>
    <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 24px;">Driver Declined Assignment</h1>
    <table style="width: 100%; border-collapse: collapse;">
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Booking Reference</td>
        <td style="font-size: 14px; color: #6F5224; padding: 8px 0; font-weight: 600;">${escapeHtml(data.bookingReference)}</td>
      </tr>
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Pickup Date</td>
        <td style="font-size: 14px; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}</td>
      </tr>
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Route</td>
        <td style="font-size: 14px; color: #16202A; padding: 8px 0;">${escapeHtml(data.originAddress)} &rarr; ${escapeHtml(data.destinationAddress)}</td>
      </tr>
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Declined By</td>
        <td style="font-size: 14px; color: #CC3333; padding: 8px 0; font-weight: 600;">${escapeHtml(data.driverName)}</td>
      </tr>
    </table>
    <p style="margin-top: 24px; font-size: 14px; color: #4F5B64;">Please assign a different driver as soon as possible.</p>
    <div style="height: 1px; background-color: #D6CAB4; margin: 32px 0 16px;"></div>
    <div style="text-align: center;">
      ${emailLogoImg(16)}
    </div>
  </div>
</body>
</html>`

  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [process.env.MANAGER_EMAIL!],
      subject: `Driver declined: ${data.bookingReference}`,
      html,
    })
    if (error) console.error('[driver-assign] decline notification error:', error)
  } catch (err) {
    console.error('[driver-assign] decline notification exception:', err)
    // Non-fatal — do not throw
  }
}

/**
 * What the driver of a cancelled trip is told (Phase 89, D-03, UI-SPEC 8.3). Reference, pickup time and the trip link
 * only: no amount, no fee, no client name, e-mail or phone (T-89-29).
 * The pickup is labelled "(Prague)" except on a partner cancel: a partner trip can be in another time zone, so its
 * pickup time is printed as the partner sent it, with no zone label (Phase 99).
 */
export interface DriverCancelledEmailData {
  driverEmail: string
  bookingReference: string
  pickupDate: string
  pickupTime: string
  /** The driver's permanent trip link; the button is left out when the assignment has none. */
  tripUrl?: string | null
  /** Who cancelled: the client, Prestigo itself, or the GNet partner (Phase 99, D-11). Decides the first sentence only. */
  cancelledBy: 'client' | 'prestigo' | 'partner'
}

const DRIVER_CANCELLED_LEADS: Record<DriverCancelledEmailData['cancelledBy'], string> = {
  client: 'The client cancelled this trip.',
  prestigo: 'Prestigo cancelled this trip.',
  partner: 'The partner cancelled this trip.',
}

export function buildDriverCancelledEmailHtml(data: DriverCancelledEmailData): string {
  const formattedDate = formatPickupDate(data.pickupDate)
  const lead = DRIVER_CANCELLED_LEADS[data.cancelledBy]
  const zoneLabel = data.cancelledBy === 'partner' ? '' : ' (Prague)'
  const tripLink =
    typeof data.tripUrl === 'string' && data.tripUrl.startsWith('https://')
      ? `<div style="text-align: center; margin: 24px 0;">
      <a href="${escapeHtml(data.tripUrl)}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">OPEN TRIP</a>
    </div>`
      : ''
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Trip Cancelled — ${escapeHtml(data.bookingReference)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA; font-family: 'Inter', Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px; color: #16202A;">
    <div style="padding: 4px 0 20px; text-align: center;">${emailLogoImg(28)}</div>
    <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 24px;">Trip Cancelled</h1>
    <p style="margin: 0 0 24px; font-size: 14px; color: #16202A;">${lead} You do not need to go.</p>
    <table style="width: 100%; border-collapse: collapse;">
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Booking Reference</td>
        <td style="font-size: 14px; color: #6F5224; padding: 8px 0; font-weight: 600;">${escapeHtml(data.bookingReference)}</td>
      </tr>
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Pickup</td>
        <td style="font-size: 14px; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}${zoneLabel}</td>
      </tr>
    </table>
    ${tripLink}
    <div style="height: 1px; background-color: #D6CAB4; margin: 32px 0 16px;"></div>
    <div style="text-align: center;">
      ${emailLogoImg(16)}
    </div>
  </div>
</body>
</html>`
}

/**
 * Tell the assigned driver at once that a trip is cancelled (Phase 89, D-03). Non-fatal — catches and logs errors,
 * does not throw. No replyTo (driver/operator send). Returns true when Resend accepted the message.
 */
export async function sendDriverCancelledEmail(data: DriverCancelledEmailData): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.driverEmail],
      subject: `Trip cancelled — ${data.bookingReference}`,
      html: buildDriverCancelledEmailHtml(data),
    })
    if (error) {
      console.error('[driver-cancel] cancelled email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[driver-cancel] cancelled email exception:', err)
    return false
  }
}

/**
 * What the driver of a trip taken off his list is told: after a vehicle switch-off (Phase 98, D-05, UI-SPEC S14) or a
 * partner change of the vehicle class (Phase 99, D-09), each with its own sentence. Reference, pickup date and time
 * only: no vehicle, no route, no passenger data, no amount (96 D-06).
 * After a class change the trip is a partner trip, which can be in another time zone, so its pickup time is printed as
 * the partner sent it, with no zone label.
 */
export interface DriverTripRemovedEmailData {
  driverEmail: string
  bookingReference: string
  pickupDate: string
  pickupTime: string
  /** Why the trip was taken off the list. Absent means the vehicle switch-off. */
  reason?: ReleaseReason
}

export function buildDriverTripRemovedEmailHtml(data: DriverTripRemovedEmailData): string {
  const formattedDate = formatPickupDate(data.pickupDate)
  const classChange = data.reason === 'partner_class_change'
  const why = classChange
    ? 'was taken off your list because the partner changed the vehicle class'
    : 'has been given to another driver'
  const zoneLabel = classChange ? '' : ' (Prague)'
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Trip removed — ${escapeHtml(data.bookingReference)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA; font-family: 'Inter', Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px; color: #16202A;">
    <div style="padding: 4px 0 20px; text-align: center;">${emailLogoImg(28)}</div>
    <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 24px;">Trip removed from your list</h1>
    <p style="margin: 0 0 24px; font-size: 14px; line-height: 1.6; color: #16202A; word-wrap: break-word; overflow-wrap: anywhere;">Booking ${escapeHtml(data.bookingReference)} on ${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)} ${why}. You do not need to do anything.</p>
    <table style="width: 100%; border-collapse: collapse;">
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Booking Reference</td>
        <td style="font-size: 14px; color: #6F5224; padding: 8px 0; font-weight: 600;">${escapeHtml(data.bookingReference)}</td>
      </tr>
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Pickup</td>
        <td style="font-size: 14px; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}${zoneLabel}</td>
      </tr>
    </table>
    <div style="height: 1px; background-color: #D6CAB4; margin: 32px 0 16px;"></div>
    <div style="text-align: center;">
      ${emailLogoImg(16)}
    </div>
  </div>
</body>
</html>`
}

/**
 * Tell the driver of a trip that it was taken off his list (Phase 98, D-05; Phase 99, D-09). Non-fatal: catches and
 * logs errors, does not throw. No replyTo (driver/operator send). Returns true when Resend accepted the message.
 */
export async function sendDriverTripRemovedEmail(data: DriverTripRemovedEmailData): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.driverEmail],
      subject: `Trip ${data.bookingReference} removed from your list`,
      html: buildDriverTripRemovedEmailHtml(data),
    })
    if (error) {
      console.error('[fleet-release] trip removed email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[fleet-release] trip removed email exception:', err)
    return false
  }
}

/**
 * What the assigned driver is told when the partner changed his trip (Phase 99, D-11): date, time, pickup, drop-off,
 * stops, the names of what changed and the trip link. There is deliberately no field for a passenger name, phone,
 * e-mail, note, vehicle class or amount (96 D-06).
 */
export interface DriverPartnerChangeEmailData {
  driverEmail: string
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  /** Null for a trip without a drop-off (hourly hire): the row is left out. */
  destinationAddress: string | null
  /** Stop addresses in trip order. */
  stops: string[]
  /** Driver labels of what changed (driverFieldLabels): names only, never values. */
  changed: string[]
  /** The driver's permanent trip link; the button is left out when the assignment has none. */
  tripUrl?: string | null
}

function driverChangeRow(label: string, valueHtml: string, color = '#16202A'): string {
  return `
      <tr>
        <td style="font-size: 9px; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%; vertical-align: top;">${label}</td>
        <td style="font-size: 14px; color: ${color}; padding: 8px 0; word-wrap: break-word; overflow-wrap: anywhere;">${valueHtml}</td>
      </tr>`
}

export function buildDriverPartnerChangeEmailHtml(data: DriverPartnerChangeEmailData): string {
  const formattedDate = formatPickupDate(data.pickupDate)
  const changed = escapeHtml(data.changed.join(', '))
  const rows = [
    driverChangeRow('Booking Reference', escapeHtml(data.bookingReference), '#6F5224'),
    driverChangeRow('Pickup', `${escapeHtml(formattedDate)} at ${escapeHtml(data.pickupTime)}`),
    driverChangeRow('From', escapeHtml(data.originAddress)),
    data.destinationAddress ? driverChangeRow('To', escapeHtml(data.destinationAddress)) : '',
    data.stops.length > 0 ? driverChangeRow('Stops', data.stops.map(escapeHtml).join('<br>')) : '',
  ].join('')
  const tripLink =
    typeof data.tripUrl === 'string' && data.tripUrl.startsWith('https://')
      ? `<div style="text-align: center; margin: 24px 0;">
      <a href="${escapeHtml(data.tripUrl)}" style="display: inline-block; border: 1px solid #16202A; color: #16202A; padding: 14px 28px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">OPEN TRIP</a>
    </div>`
      : ''
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Trip changed — ${escapeHtml(data.bookingReference)}</title>
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA; font-family: 'Inter', Arial, sans-serif;">
  <div style="max-width: 600px; margin: 0 auto; padding: 32px; color: #16202A;">
    <div style="padding: 4px 0 20px; text-align: center;">${emailLogoImg(28)}</div>
    <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 24px;">Trip changed</h1>
    <p style="margin: 0 0 24px; font-size: 14px; line-height: 1.6; color: #16202A;">The partner changed this trip: ${changed}. You still have this trip; the details below are the new ones.</p>
    <table style="width: 100%; border-collapse: collapse;">${rows}
    </table>
    ${tripLink}
    <div style="height: 1px; background-color: #D6CAB4; margin: 32px 0 16px;"></div>
    <div style="text-align: center;">
      ${emailLogoImg(16)}
    </div>
  </div>
</body>
</html>`
}

/**
 * Tell the assigned driver that the partner changed his trip (Phase 99, D-11). Non-fatal: never throws, logs the error
 * name only. No replyTo (driver/operator send). Returns true when Resend accepted the message.
 */
export async function sendDriverPartnerChangeEmail(data: DriverPartnerChangeEmailData): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.driverEmail],
      subject: `Trip changed — ${data.bookingReference}`,
      html: buildDriverPartnerChangeEmailHtml(data),
    })
    if (error) {
      console.error('[gnet-partner-notify] change email error:', error.name ?? 'unknown')
      return false
    }
    return true
  } catch {
    console.error('[gnet-partner-notify] change email exception')
    return false
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// REMINDER EMAILS (Phase 41)
// ═══════════════════════════════════════════════════════════════════════════

/** Shape of a driver record returned from a joined driver_assignments query. */
export interface DriverInfo {
  name: string
  email: string
}

/**
 * Extracts the accepted driver from a booking's driver_assignments array.
 * Returns undefined if no assignment with status='accepted' is found. A released row (released_at set: a vehicle switch-off
 * took the trip away from that driver, D-05) is skipped, so no reader can name a removed driver.
 */
export function getAcceptedDriver(
  driverAssignments: Array<{ status: string; released_at?: string | null; drivers?: unknown }> | null | undefined
): DriverInfo | undefined {
  const assignment = (driverAssignments ?? []).find(da => da.status === 'accepted' && !da.released_at)
  return assignment?.drivers as DriverInfo | undefined
}

export interface ReminderEmailBooking {
  booking_reference: string
  pickup_date: string        // 'YYYY-MM-DD'
  pickup_time: string        // 'HH:MM'
  origin_address: string
  destination_address: string | null
  vehicle_class: string
  client_email: string
  // Driver info (optional — only present if driver assigned+accepted)
  driver_name?: string
  driver_email?: string
  /**
   * Phase 98 (D-02, D-12): the full label `{Make} {Model}, {Colour}, {PLATE}` of the fleet vehicle on the booking's
   * current, accepted assignment. Client mail only; the driver reminder never prints a vehicle (96 D-06).
   */
  vehicle_label?: string
  // No client name or phone here (D-06): the driver reminder carries date, route and reference only.
  /** Cancellation box and Manage booking button in the booking language (Phase 89, CANC-02); client mail only. */
  policyBlockHtml?: string
  /** Phase 93 (TRIP-04): a tour booking (trip_type 'tour') with its title, extra hours and total hours at the destination. */
  trip_type?: string | null
  tour_title?: string | null
  tour_extra_hours?: number | null
  hours?: number | null
  /** Migration 096: the itinerary of a tour sold through a quote. */
  tour_description?: string | null
}

function buildClientReminderHtml(booking: ReminderEmailBooking, horizon: '24h' | '2h'): string {
  const formattedDate = formatPickupDate(booking.pickup_date)
  // Phase 93: a tour is a day trip (title, time at the destination, pickup and return) instead of a route.
  const tour = tourFactsOf(
    booking.trip_type ?? '',
    booking.tour_title,
    booking.hours ?? undefined,
    booking.tour_extra_hours,
    booking.origin_address,
    booking.tour_description,
  )
  const noun = tour ? 'Day Trip' : 'Transfer'
  const heading = horizon === '24h' ? `Your ${noun} Tomorrow` : `Your ${noun} in 2 Hours`
  const closingLine = horizon === '24h'
    ? 'We look forward to your trip.'
    : 'Your driver will be at the pickup point shortly.'
  const destination = booking.destination_address
    ? escapeHtml(booking.destination_address)
    : 'As directed'

  const driverSection = booking.driver_name
    ? `
      <!-- YOUR DRIVER section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR DRIVER</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Name</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(booking.driver_name)}</td>
          </tr>
          ${booking.vehicle_label ? `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(booking.vehicle_label)}</td>
          </tr>
          ` : ''}
        </table>
      </div>
    `
    : ''

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(heading)} — Prestigo</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">${escapeHtml(heading)}</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(booking.booking_reference)}</div>
      </div>

      <!-- YOUR JOURNEY section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR JOURNEY</div>
        <table style="width: 100%; border-collapse: collapse;">${tour ? tourDayTripRowHtml(tour) : `
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Route</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(booking.origin_address)} &rarr; ${destination}</td>
          </tr>`}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(booking.pickup_time)}</td>
          </tr>${tour ? tourDetailRowsHtml(tour) : ''}
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatVehicleLabel(booking.vehicle_class)}</td>
          </tr>
        </table>
      </div>

      ${driverSection}${booking.policyBlockHtml ?? ''}

      <!-- Closing message -->
      <div style="padding: 0 32px 24px;">
        <p style="font-size: 14px; color: #4F5B64; margin: 0;">${escapeHtml(closingLine)}</p>
      </div>

      <!-- Support contact -->
      <div style="padding: 24px 32px; color: #4F5B64; font-size: 14px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; font-weight: 400; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">For any queries, contact us at ${EMAIL_CONTACT_LINE}</div>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

function buildDriverReminderHtml(booking: ReminderEmailBooking, horizon: '24h' | '2h'): string {
  const formattedDate = formatPickupDate(booking.pickup_date)
  const heading = horizon === '24h' ? 'Trip Reminder — Tomorrow' : 'Trip Reminder — 2 Hours'
  const closingLine = horizon === '24h'
    ? 'Please ensure you are ready at the pickup location.'
    : 'Please head to the pickup location now.'
  const destination = booking.destination_address
    ? escapeHtml(booking.destination_address)
    : 'As directed'

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(heading)} — ${escapeHtml(booking.booking_reference)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 32px;">${escapeHtml(heading)}</h1>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(booking.booking_reference)}</div>
      </div>

      <!-- TRIP DETAILS section -->
      <div style="padding: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">TRIP DETAILS</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(formattedDate)} at ${escapeHtml(booking.pickup_time)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">From</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${escapeHtml(booking.origin_address)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">To</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${destination}</td>
          </tr>
        </table>
        ${driverAppLineHtml()}
      </div>

      <!-- Closing message -->
      <div style="padding: 0 32px 24px;">
        <p style="font-size: 14px; color: #4F5B64; margin: 0;">${escapeHtml(closingLine)}</p>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send client reminder email for 24h or 2h before pickup.
 * Non-fatal — catches and logs errors, does not throw.
 */
export async function sendClientReminderEmail(
  booking: ReminderEmailBooking,
  horizon: '24h' | '2h'
): Promise<void> {
  try {
    const noun = booking.trip_type === 'tour' && booking.tour_title ? 'day trip' : 'transfer'
    const subject = horizon === '24h'
      ? `Your ${noun} tomorrow — Prestigo`
      : `Your ${noun} in 2 hours — Prestigo`
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.client_email],
      replyTo: CUSTOMER_REPLY_TO,
      subject,
      html: buildClientReminderHtml(booking, horizon),
    })
    if (error) console.error('[reminder] client email error:', error)
  } catch (err) {
    console.error('[reminder] client email failed:', err)
  }
}

/**
 * Send driver reminder email for 24h or 2h before pickup.
 * Non-fatal — catches and logs errors, does not throw.
 * Silently skips if driver_email is not set.
 */
export async function sendDriverReminderEmail(
  booking: ReminderEmailBooking,
  horizon: '24h' | '2h'
): Promise<void> {
  if (!booking.driver_email) return
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.driver_email],
      subject: `Trip reminder — ${booking.booking_reference}`,
      html: buildDriverReminderHtml(booking, horizon),
    })
    if (error) console.error('[reminder] driver email error:', error)
  } catch (err) {
    console.error('[reminder] driver email failed:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// POST-TRIP THANK-YOU + REVIEW REQUEST EMAIL
// ═══════════════════════════════════════════════════════════════════════════

// Platform icon for the post-trip review buttons. PNG (not SVG) because Gmail
// and Outlook strip inline SVG; files live in public/brand/email-icon-*.png.
function reviewIcon(platform: 'google' | 'tripadvisor' | 'trustpilot'): string {
  const base = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com'
  return `<img src="${base}/brand/email-icon-${platform}.png" alt="" width="16" height="16" style="display: inline-block; vertical-align: middle; margin: -2px 10px 0 0; border: 0;" />`
}

function buildPostTripHtml(booking: StatusEmailBooking): string {
  const formattedDate = formatPickupDate(booking.pickup_date)
  const route = booking.destination_address
    ? `${escapeHtml(booking.origin_address)} &rarr; ${escapeHtml(booking.destination_address)}`
    : escapeHtml(booking.origin_address)
  const firstName = escapeHtml(booking.client_first_name)
  const reviewUrl = process.env.GOOGLE_REVIEW_URL ?? 'https://g.page/r/CdQIkiuHQ1UOEBM/review'

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Thank you for riding with Prestigo</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">

      <!-- Logo wordmark -->
      <div style="padding: 32px 32px 16px; text-align: center;">
        ${emailLogoImg(28)}
      </div>

      <!-- Heading -->
      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 26px; font-weight: 400; color: #16202A; text-align: center; margin: 0 0 8px;">Thank You, ${firstName}</h1>
      <p style="font-family: 'Inter', Arial, sans-serif; font-size: 14px; color: #4F5B64; text-align: center; margin: 0 32px 32px; line-height: 1.7;">It was a pleasure to have you on board. We hope your journey was everything you expected — and more.</p>

      <!-- Review request -->
      <div style="background-color: #EFE8DA; margin: 0 32px 32px; padding: 32px; text-align: center;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 16px;">SHARE YOUR EXPERIENCE</div>
        <p style="font-size: 14px; color: #4F5B64; margin: 0 0 24px; line-height: 1.7;">Your feedback means the world to us. If you enjoyed the service, a quick review on any of these sites helps other travellers discover Prestigo.</p>
        <a href="${escapeHtml(reviewUrl)}"
           style="display: block; max-width: 280px; margin: 0 auto 12px; background-color: #16202A; color: #F7F4EF; border: 1px solid #16202A; padding: 13px 20px; line-height: 16px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">
          ${reviewIcon('google')}REVIEW US ON GOOGLE
        </a>
        <a href="${escapeHtml(TRIPADVISOR_URL)}"
           style="display: block; max-width: 280px; margin: 0 auto 12px; background-color: transparent; color: #16202A; border: 1px solid #16202A; padding: 13px 20px; line-height: 16px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">
          ${reviewIcon('tripadvisor')}REVIEW US ON TRIPADVISOR
        </a>
        <a href="${escapeHtml(TRUSTPILOT_URL)}"
           style="display: block; max-width: 280px; margin: 0 auto 12px; background-color: transparent; color: #16202A; border: 1px solid #16202A; padding: 13px 20px; line-height: 16px; text-decoration: none; font-size: 9px; font-weight: 600; letter-spacing: 3px; text-transform: uppercase; font-family: 'Inter', Arial, sans-serif;">
          ${reviewIcon('trustpilot')}REVIEW US ON TRUSTPILOT
        </a>
      </div>

      <!-- Booking reference box -->
      <div style="background-color: #EFE8DA; border: 1px solid #D6CAB4; border-radius: 8px; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: #16202A;">${escapeHtml(booking.booking_reference)}</div>
      </div>

      <!-- Journey summary -->
      <div style="padding: 0 32px 32px;">
        <div style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #6F5224; margin-bottom: 12px;">YOUR JOURNEY</div>
        <table style="width: 100%; border-collapse: collapse;">
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0; width: 40%;">Route</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${route}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Date</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formattedDate} at ${escapeHtml(booking.pickup_time)}</td>
          </tr>
          <tr>
            <td style="font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; padding: 8px 16px 8px 0;">Vehicle</td>
            <td style="font-size: 14px; font-weight: 400; color: #16202A; padding: 8px 0;">${formatVehicleLabel(booking.vehicle_class)}</td>
          </tr>
        </table>
      </div>

      <!-- Book again hint -->
      <div style="padding: 0 32px 32px; text-align: center;">
        <p style="font-size: 14px; color: #4F5B64; margin: 0; line-height: 1.7;">
          Planning another trip? Book at
          <a href="https://rideprestigo.com" style="color: #6F5224; text-decoration: none;">rideprestigo.com</a>
          or contact us at
          <a href="mailto:info@rideprestigo.com" style="color: #6F5224; text-decoration: none;">info@rideprestigo.com</a>.
        </p>
      </div>

      <!-- Footer -->
      <div style="padding-top: 32px; padding-bottom: 32px;">
        <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
        <div style="text-align: center; margin-bottom: 8px;">
          ${emailLogoImg(18)}
        </div>
        <div style="text-align: center; font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase; color: #4F5B64; font-family: 'Inter', Arial, sans-serif;">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/**
 * Send post-trip thank-you + review request to the client.
 * Triggered when admin marks a booking as completed.
 * Non-fatal — catches and logs errors, does not throw.
 */
export async function sendPostTripEmail(booking: StatusEmailBooking): Promise<void> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [booking.client_email],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Thank you for riding with Prestigo — ${booking.booking_reference}`,
      html: buildPostTripHtml(booking),
    })
    if (error) console.error('[booking-notify] post-trip email error:', error)
  } catch (err) {
    console.error('[booking-notify] post-trip email failed:', err)
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// CLIENT: "YOUR CHAUFFEUR IS ASSIGNED" (Backlog 999.14)
// ═══════════════════════════════════════════════════════════════════════════
// Sent to the client of a site booking once the assigned driver accepts. The light look of the driver cabinet, the
// same letter the office used to send by hand (scripts/email-templates/driver-assigned.mjs). No price anywhere.

export interface ClientChauffeurAssignedEmailData {
  clientEmail: string
  clientFirstName: string | null
  bookingReference: string
  pickupDate: string
  pickupTime: string
  originAddress: string
  destinationAddress: string | null
  /** The class the client booked. */
  vehicleClass: string | null
  driverName: string
  driverPhone: string | null
  /** The car of the assignment from Fleet; null = only the booked class is known. */
  car: { make: string | null; model: string | null; plate: string | null; vehicleClass: string | null } | null
  passengers: number | null
  luggage: number | null
  meetAndGreet: boolean
  /** True for an airport pickup timed after the landing: the letter then names no waiting time. */
  pickupAfterLanding: boolean
}

const CHAUFFEUR_CAR_CLASSES: Record<string, { file: string; model: string }> = {
  business: { file: 'e-class', model: 'Mercedes-Benz E-Class' },
  first_class: { file: 's-class', model: 'Mercedes-Benz S-Class' },
  business_van: { file: 'v-class', model: 'Mercedes-Benz V-Class' },
}

export function buildClientChauffeurAssignedHtml(data: ClientChauffeurAssignedEmailData): string {
  const GOLD = '#6F5224', INK = '#16202A', MUTE = '#4F5B64', BG = '#EFE8DA', PANEL = '#F7F4EF', LINE = '#D6CAB4'
  const base = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://rideprestigo.com').trim().replace(/\/+$/, '')
  const label = 'font-size: 9px; font-weight: 400; letter-spacing: 3px; text-transform: uppercase;'
  const logo = (h: number) =>
    `<div style="font-family: 'Fraunces', Georgia, 'Times New Roman', serif; font-size: ${h}px; line-height: 1; letter-spacing: ${Math.round(h * 0.3)}px; padding-left: ${Math.round(h * 0.3)}px; color: ${INK}; text-align: center;">PRESTIGO</div>`
  const row = (k: string, v: string, bold = false) => `
          <tr>
            <td style="${label} color: ${MUTE}; padding: 8px 16px 8px 0; width: 38%; vertical-align: top;">${k}</td>
            <td style="font-size: 14px; font-weight: ${bold ? 600 : 400}; color: ${INK}; padding: 8px 0; line-height: 1.5;">${v}</td>
          </tr>`
  const section = (title: string, rows: string) => `
      <div style="padding: 20px 32px 24px; border-top: 1px solid ${LINE};">
        <div style="${label} color: ${GOLD}; margin-bottom: 12px;">${title}</div>
        <table role="presentation" style="width: 100%; border-collapse: collapse;">${rows}
        </table>
      </div>`

  // The picture and the model follow the car that really comes (its Fleet class), else the booked class.
  const carClass = CHAUFFEUR_CAR_CLASSES[data.car?.vehicleClass ?? ''] ?? CHAUFFEUR_CAR_CLASSES[data.vehicleClass ?? ''] ?? null
  const fleetModel = [data.car?.make, data.car?.model].map((s) => (s ?? '').trim()).filter(Boolean).join(' ')
  const model = fleetModel || carClass?.model || ''
  const booked = data.vehicleClass ? formatVehicleLabel(data.vehicleClass) : ''
  const plate = (data.car?.plate ?? '').trim()
  const date = formatPickupDate(data.pickupDate)
  const greeting = (data.clientFirstName ?? '').trim()
  const phone = (data.driverPhone ?? '').trim()
  const tel = phone.replace(/[^+\d]/g, '')
  const carRows =
    (booked ? row('Class booked', escapeHtml(booked), true) : '') +
    (model ? row('Model', escapeHtml(model), true) : '') +
    (plate ? row('Licence plate', escapeHtml(plate), true) : '')
  const carBlock = !carRows
    ? ''
    : `
      <div style="padding: 20px 32px 24px; border-top: 1px solid ${LINE};">
        <div style="${label} color: ${GOLD}; margin-bottom: 12px;">YOUR CAR</div>
        <table role="presentation" style="width: 100%; border-collapse: collapse;">
          <tr>${
            carClass
              ? `
            <td style="width: 112px; padding: 0 16px 0 0; vertical-align: middle;">
              <img src="${base}/email/${carClass.file}.png" alt="" width="112" style="display: block; width: 112px; height: auto; border: 0;" />
            </td>`
              : ''
          }
            <td style="vertical-align: middle;">
              <table role="presentation" style="width: 100%; border-collapse: collapse;">${carRows}
              </table>
            </td>
          </tr>
        </table>
      </div>`
  const waiting = data.pickupAfterLanding
    ? 'Your chauffeur follows your flight and will be waiting for you at the pickup point.'
    : `Your chauffeur will be waiting for you at the pickup point at ${escapeHtml(data.pickupTime)}.`

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Your chauffeur is assigned — Prestigo</title>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
</head>
<body style="margin: 0; padding: 0; background-color: ${BG};">
  <div style="background-color: ${BG}; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: ${PANEL}; border: 1px solid ${LINE}; border-radius: 12px;">

      <div style="padding: 36px 32px 20px; text-align: center;">${logo(22)}</div>

      <h1 style="font-family: 'Inter', Arial, sans-serif; font-size: 24px; font-weight: 500; color: ${INK}; text-align: center; margin: 0 0 24px; padding: 0 32px;">Your chauffeur is assigned</h1>

      <div style="padding: 0 32px 24px; color: ${MUTE}; font-size: 14px; line-height: 1.6;">
        <p style="margin: 0 0 12px;">${greeting ? `Dear ${escapeHtml(greeting)},` : 'Hello,'}</p>
        <p style="margin: 0;">Your chauffeur has been assigned for your journey on ${escapeHtml(date)}. Below you will find your chauffeur, the car, and the details of your booking.</p>
      </div>

      <div style="background-color: ${BG}; border: 1px solid ${LINE}; border-radius: 8px; padding: 20px 24px; margin: 0 32px 28px;">
        <div style="${label} color: ${GOLD}; margin-bottom: 8px;">BOOKING REFERENCE</div>
        <div style="font-size: 22px; font-weight: 600; color: ${INK};">${escapeHtml(data.bookingReference)}</div>
      </div>
${section(
  'YOUR CHAUFFEUR',
  row('Name', escapeHtml(data.driverName), true) +
    (phone && tel ? row('Mobile', `<a href="tel:${escapeHtml(tel)}" style="color: ${INK}; text-decoration: underline;">${escapeHtml(phone)}</a>`) : ''),
)}${carBlock}
${section(
  'YOUR JOURNEY',
  row('Date', escapeHtml(date)) +
    row('Pickup time', escapeHtml(data.pickupTime), true) +
    row('Pickup', escapeHtml(data.originAddress)) +
    (data.destinationAddress ? row('Destination', escapeHtml(data.destinationAddress)) : '') +
    (data.meetAndGreet ? row('Service', 'Meet &amp; Greet') : '') +
    (data.passengers && data.passengers > 0 ? row('Passengers', String(data.passengers)) : '') +
    (data.luggage && data.luggage > 0 ? row('Luggage', String(data.luggage)) : ''),
)}
      <div style="padding: 20px 32px 24px; border-top: 1px solid ${LINE};">
        <p style="font-size: 14px; color: ${MUTE}; margin: 0; line-height: 1.6;">${waiting} If your plans change, just reply to this email or call us.</p>
      </div>

      <div style="padding: 0 32px 28px; color: ${MUTE}; font-size: 14px;">
        <div style="${label} color: ${GOLD}; margin-bottom: 8px;">NEED ASSISTANCE?</div>
        <div style="font-size: 14px; color: ${MUTE};">For any queries, contact us at <a href="mailto:info@rideprestigo.com" style="color: ${INK};">info@rideprestigo.com</a> or <a href="${BUSINESS_TEL_URL}" style="color: ${INK};">${BUSINESS_PHONE_DISPLAY}</a></div>
      </div>

      <div style="padding: 24px 0 28px; border-top: 1px solid ${LINE};">
        <div style="text-align: center; margin-bottom: 10px;">${logo(14)}</div>
        <div style="text-align: center; ${label} color: ${MUTE};">PRESTIGE IN EVERY MILE</div>
      </div>

    </div>
  </div>
</body>
</html>`
}

/** Sends the client's "Your chauffeur is assigned" letter. Never throws; true when Resend accepted it. */
export async function sendClientChauffeurAssignedEmail(data: ClientChauffeurAssignedEmailData): Promise<boolean> {
  try {
    const { error } = await getResend().emails.send({
      from: 'PRESTIGO Bookings <bookings@rideprestigo.com>',
      to: [data.clientEmail],
      replyTo: CUSTOMER_REPLY_TO,
      subject: `Your chauffeur is assigned — ${data.bookingReference}`,
      html: buildClientChauffeurAssignedHtml(data),
    })
    if (error) {
      console.error('[client-chauffeur] email error:', error)
      return false
    }
    return true
  } catch (err) {
    console.error('[client-chauffeur] email exception:', err)
    return false
  }
}
