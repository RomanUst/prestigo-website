'use client'

import { useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, Suspense } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useBookingStore } from '@/lib/booking-store'
import { computeExtrasTotal } from '@/lib/extras'
import { consumePurchaseSnapshot } from '@/lib/analytics-snapshot'
import { readConfirmationNotice, type ConfirmationNotice } from '@/lib/confirmation-notice'
import { Link } from '@/i18n/routing'
import { buildIcs, type IcsEvent } from '@/lib/ics'
import { trackMetaEvent } from '@/components/MetaPixel'
import { toMinorUnits, trackOpenAiEvent } from '@/components/OpenAiAdsPixel'
import { siteLocaleFromPathname } from '@/i18n/locales'
import { readTourConfirmation, type TourConfirmationSnapshot } from '@/lib/tours/confirmation-snapshot'
import { formatLocaleDate } from '@/lib/locale-date'
import { VEHICLE_CLASS_KEY } from '@/types/booking'

// English names for the analytics item (GA4 reports stay in one language); the page itself shows the localized label.
const VEHICLE_LABELS: Record<string, string> = {
  business: 'Business',
  first_class: 'First Class',
  business_van: 'Business Van',
}

/**
 * Pushes a GA4 event to gtag.js. Safe before gtag.js has loaded — entries
 * queued on dataLayer are replayed when the gtag.js library finishes loading.
 * No-op when cookie consent hasn't granted analytics and gtag isn't present.
 */
type GtagFn = (...args: unknown[]) => void
function pushGA4Event(eventName: string, params: Record<string, unknown>): void {
  if (typeof window === 'undefined') return
  const w = window as typeof window & {
    dataLayer?: unknown[]
    gtag?: GtagFn
  }
  // Prefer the gtag function defined by GoogleAnalytics.tsx (global inline
  // script scope) or by gtag.js itself after it loads.
  if (typeof w.gtag === 'function') {
    w.gtag('event', eventName, params)
    return
  }
  // Fallback: write directly to dataLayer in the gtag.js tuple format. If
  // gtag.js loads later, it will replay this entry. Forward-compatible with
  // GTM (which accepts { event, ... } objects) via a second push.
  w.dataLayer = w.dataLayer || []
  w.dataLayer.push(['event', eventName, params])
  w.dataLayer.push({ event: eventName, ...params })
}

/**
 * Client-side ICS content generator. EXTENDED in Phase 27 to support two legs
 * for round-trip bookings. Internally delegates to buildIcs from @/lib/ics
 * (the single source of truth shared with the server-side email attachment
 * path in lib/email.ts → sendRoundTripClientConfirmation).
 *
 * Phase 27 D-13: extend, not replace. The function name remains; the body
 * no longer uses toISOString().replace('Z') which caused a pre-existing
 * UTC-drift bug for Europe/Prague clients. buildIcs emits TZID=Europe/Prague
 * with a VTIMEZONE block so calendar apps honor wall-clock times correctly.
 */
function generateICSContent(
  outbound: {
    pickupDate: string
    pickupTime: string
    origin: string
    destination: string
    bookingReference: string
  },
  returnLeg?: {
    pickupDate: string
    pickupTime: string
    bookingReference: string
  }
): string {
  const events: IcsEvent[] = [
    {
      uid: `${outbound.bookingReference}-outbound@prestigo.cz`,
      date: outbound.pickupDate,
      time: outbound.pickupTime,
      durationMinutes: 60,
      summary: `PRESTIGO ${returnLeg ? 'Outbound' : 'Transfer'} — ${outbound.bookingReference}`,
      description: `Pickup: ${outbound.origin}\nDropoff: ${outbound.destination}\nRef: ${outbound.bookingReference}`,
      location: outbound.origin,
    },
  ]
  if (returnLeg) {
    // Return leg: route is swapped — pickup is the outbound destination,
    // dropoff is the outbound origin.
    events.push({
      uid: `${returnLeg.bookingReference}-return@prestigo.cz`,
      date: returnLeg.pickupDate,
      time: returnLeg.pickupTime,
      durationMinutes: 60,
      summary: `PRESTIGO Return — ${returnLeg.bookingReference}`,
      description: `Pickup: ${outbound.destination}\nDropoff: ${outbound.origin}\nRef: ${returnLeg.bookingReference}`,
      location: outbound.destination,
    })
  }
  return buildIcs(events)
}

/**
 * Phase 93 (plan 93-19; TRIP-04): the calendar file of a tour booking. One event from the pickup time to pickup + the
 * whole trip: the drive there and back (2 x the tour's one-way minutes, carried in the snapshot; 0 for a snapshot
 * without it) plus the hours at the destination (included + extra). Location is the pickup address.
 */
function buildTourIcs(snap: TourConfirmationSnapshot, summary: string, description: string): string {
  const totalMinutes = 2 * (snap.driveMinutes ?? 0) + 60 * (snap.hoursIncluded + snap.extraHours)
  return buildIcs([
    {
      uid: `${snap.ref}-tour@prestigo.cz`,
      date: snap.date,
      time: snap.time,
      durationMinutes: totalMinutes,
      summary,
      description,
      location: snap.pickupAddress,
    },
  ])
}

/**
 * Phase 93 (plan 93-19; UI-SPEC Surface 5): the tour variant of the confirmation. Fed only by the snapshot the tour
 * checkout wrote (display only); it never reads the wizard store.
 */
function TourConfirmation({ snap }: { snap: TourConfirmationSnapshot }) {
  const t = useTranslations('Booking.confirmation')
  const tt = useTranslations('Tours.confirmation')
  const tc = useTranslations('Tours.checkout')
  const tv = useTranslations('Booking')
  const locale = useLocale()

  const totalHours = snap.hoursIncluded + snap.extraHours
  const carLabel = tv(`vehicleClasses.${VEHICLE_CLASS_KEY[snap.carLabelKey]}.label`)
  const dateLabel = formatLocaleDate(snap.date, locale)

  const handleDownloadICS = () => {
    const ics = buildTourIcs(
      snap,
      tt('icsTitle', { title: snap.title }),
      `${tc('pickupReturn')}: ${snap.pickupAddress}\nRef: ${snap.ref}`,
    )
    const blob = new Blob([ics], { type: 'text/calendar' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${snap.ref}.ics`
    a.click()
    URL.revokeObjectURL(url)
  }

  const labelClass = 'label'
  const valueClass = 'mt-1 text-[14px] font-light leading-[1.5] text-offwhite'
  const steps = [
    tt('step1'),
    tt('step2', { date: dateLabel, time: snap.time }),
    tt('step3', { hours: totalHours }),
  ]
  const bdi = (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>

  return (
    <div style={{ minHeight: '100vh', background: 'var(--anthracite)', padding: '64px 0' }}>
      <div className="max-w-[640px] mx-auto px-4" data-testid="tour-confirmation">
        <span className="copper-line" style={{ display: 'block', marginBottom: 24 }} />
        <Link
          href="/"
          className="wordmark"
          style={{ display: 'block', marginBottom: 32, textDecoration: 'none' }}
          aria-label={t('homeAria')}
        >
          <span className="wordmark-presti">PRESTI</span>
          <span className="wordmark-go">GO</span>
        </Link>

        <p className="label" style={{ display: 'block', marginBottom: 16 }}>
          {t('headingBooking')}
        </p>
        <h1 className="display" style={{ fontSize: 'clamp(28px, 7vw, 40px)', lineHeight: 1.1, margin: '0 0 16px' }}>
          {tt('title')}
        </h1>
        <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, marginBottom: 32 }}>
          {tt('intro')}
        </p>

        <section
          aria-labelledby="tour-ref-label"
          style={{
            padding: 16,
            marginBottom: 32,
            background: 'var(--anthracite-mid)',
            borderRadius: 4,
            borderInlineStart: '3px solid var(--copper)',
          }}
        >
          <span id="tour-ref-label" className="label" style={{ display: 'block', marginBottom: 8, color: 'var(--warmgrey)' }}>
            {t('refBooking')}
          </span>
          <p style={{ fontFamily: 'var(--font-display, var(--font-cormorant))', fontSize: 24, color: 'var(--offwhite)', margin: 0 }}>
            <bdi dir="ltr">{snap.ref}</bdi>
          </p>
        </section>

        <div style={{ background: 'var(--anthracite-mid)', borderRadius: 4, padding: 24, marginBottom: 32 }}>
          <h2 className="label" style={{ display: 'block', marginBottom: 16 }}>
            {snap.title}
          </h2>
          <dl style={{ display: 'flex', flexDirection: 'column', gap: 16, margin: 0 }}>
            <div>
              <dt className={labelClass}>{tc('date')}</dt>
              <dd className={valueClass} style={{ margin: 0 }}>{dateLabel}</dd>
            </div>
            <div>
              <dt className={labelClass}>{tc('start')}</dt>
              <dd className={valueClass} style={{ margin: 0 }}>{tc('startValue', { time: snap.time })}</dd>
            </div>
            {snap.passengers !== undefined && (
              <div>
                <dt className={labelClass}>{tc('passengers')}</dt>
                <dd className={valueClass} style={{ margin: 0 }}>{snap.passengers}</dd>
              </div>
            )}
            <div>
              <dt className={labelClass}>{tc('car')}</dt>
              <dd className={valueClass} style={{ margin: 0 }}>{carLabel}</dd>
            </div>
            <div>
              <dt className={labelClass}>{tc('timeAtDest')}</dt>
              <dd className={valueClass} style={{ margin: 0 }}>
                {tc('included', { hours: snap.hoursIncluded })}
                {snap.extraHours > 0 ? <span> {tc('extra', { count: snap.extraHours })}</span> : null}
              </dd>
            </div>
            <div>
              <dt className={labelClass}>{tc('pickupReturn')}</dt>
              <dd className={valueClass} style={{ margin: 0 }}>
                <bdi dir="auto">{snap.pickupAddress}</bdi>
              </dd>
            </div>
          </dl>
          <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, margin: '24px 0 0' }}>
            {snap.payment === 'cash'
              ? t.rich('payCash', { amount: snap.amountLabel, bdi })
              : tt.rich('payCard', { amount: snap.amountLabel, bdi })}
          </p>
        </div>

        <section aria-labelledby="tour-next-label" style={{ marginBottom: 32 }}>
          <h2 id="tour-next-label" className="label" style={{ display: 'block', marginBottom: 16 }}>
            {tt('next')}
          </h2>
          <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {steps.map((text, index) => (
              <li key={index} style={{ display: 'flex', gap: 16, alignItems: 'baseline' }}>
                <span
                  aria-hidden="true"
                  style={{ fontFamily: 'var(--font-display, var(--font-cormorant))', fontSize: 24, color: 'var(--copper)', minWidth: 36 }}
                >
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span style={{ fontSize: 14, fontWeight: 300, color: 'var(--offwhite)', lineHeight: 1.5 }}>{text}</span>
              </li>
            ))}
          </ol>
        </section>

        <div style={{ height: 1, background: 'var(--anthracite-light)', margin: '24px 0' }} role="separator" />

        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <button type="button" className="btn-ghost" onClick={handleDownloadICS} aria-label={t('calendarAria')}>
            {tt('addToCalendar')}
          </button>
          <Link href="/services/day-trips-from-prague" className="btn-secondary" style={{ textDecoration: 'none' }}>
            {tt('seeOther')}
          </Link>
        </div>

        <span className="copper-line" style={{ display: 'block', marginTop: 48 }} />
      </div>
    </div>
  )
}

/**
 * Validates a booking/quote reference against the expected format.
 * Accepts both the current hex suffix (PRG-YYYYMMDD-AB12CD) and the
 * legacy numeric suffix (PRG-YYYYMMDD-1234) for backward compatibility.
 */
function isValidRef(ref: string | null): ref is string {
  if (!ref) return false
  return /^(PRG|QR)-\d{8}-([A-F0-9]{6}|\d{4})$/.test(ref)
}

const snakeToCamel = (value: string): string => value.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase())

function ConfirmationContent() {
  const t = useTranslations('Booking.confirmation')
  const tv = useTranslations('Booking.vehicleClasses')
  const searchParams = useSearchParams()
  const type = searchParams.get('type')
  const rawRef = searchParams.get('ref')
  // D-11: param name is `returnRef` (NOT `ref2`)
  const rawReturnRef = searchParams.get('returnRef')
  // Reject refs that don't match the expected format — prevents crafted URLs
  const ref = isValidRef(rawRef) ? rawRef : null
  const returnRef = isValidRef(rawReturnRef) ? rawReturnRef : null
  const isRoundTrip = Boolean(ref && returnRef)
  const isQuote = type === 'quote'

  const storeRef = useRef(useBookingStore.getState())
  const resetBooking = useBookingStore((s) => s.resetBooking)
  // Guard against StrictMode double-invocation and hydration re-runs — we
  // must only fire the analytics event once per confirmation page view.
  const analyticsFiredRef = useRef(false)

  // Phase 89 (CANC-02): the two sentences that only a booking with stored terms shows. The checkout step wrote the
  // notice to sessionStorage before the redirect; reading it clears it, so a reload or a new tab shows neither. The
  // guard keeps StrictMode's second effect run from replacing the notice with the empty read.
  const [notice, setNotice] = useState<ConfirmationNotice | null>(null)
  const noticeReadRef = useRef(false)
  useEffect(() => {
    if (noticeReadRef.current || !ref || isQuote) return
    noticeReadRef.current = true
    setNotice(readConfirmationNotice(ref))
  }, [ref, isQuote])

  // Phase 93 (TRIP-04): a booking made through the tour checkout leaves a display snapshot (sessionStorage, not one-shot).
  // It is read after mount (storage is client-only); until it has been looked up the analytics / reset effect waits.
  const [tour, setTour] = useState<TourConfirmationSnapshot | null>(null)
  const [tourChecked, setTourChecked] = useState(false)
  useEffect(() => {
    setTour(ref && !isQuote ? readTourConfirmation(ref) : null)
    setTourChecked(true)
  }, [ref, isQuote])

  useEffect(() => {
    if (!tourChecked) return
    // Capture the latest state before we reset the store. A tour booking never uses it (it may hold an earlier visitor's
    // wizard data): its purchase comes from the snapshot the payment stage wrote and no wizard contact data is sent.
    const isTour = tour !== null
    const snap = useBookingStore.getState()
    storeRef.current = snap

    if (!analyticsFiredRef.current && ref) {
      analyticsFiredRef.current = true

      // For the PAID booking flow, read the authoritative snapshot that
      // Step6Payment wrote to sessionStorage right before the Stripe redirect.
      // This is the only reliable source for `value`, because priceBreakdown
      // is not persisted by Zustand and the redirect wipes in-memory state.
      // For the QUOTE flow, navigation is client-side (router.push), so the
      // in-memory store still has priceBreakdown — fall back to computing it.
      const purchaseSnapshot = !isQuote ? consumePurchaseSnapshot(ref) : null

      let totalEur: number
      let currency: string
      let items: Array<{
        item_id: string
        item_name: string
        item_category: string
        item_variant: string
        price: number
        quantity: number
      }>

      if (purchaseSnapshot) {
        totalEur = purchaseSnapshot.value
        currency = purchaseSnapshot.currency
        items = purchaseSnapshot.items
      } else if (isTour) {
        totalEur = 0
        currency = 'EUR'
        items = [{ item_id: 'tour', item_name: 'Day trip', item_category: 'tour', item_variant: 'tour', price: 0, quantity: 1 }]
      } else {
        // Fallback: reconstruct from the Zustand store (used for the quote
        // flow and as a safety net if sessionStorage is unavailable).
        const selectedPrice =
          snap.vehicleClass && snap.priceBreakdown
            ? snap.priceBreakdown[snap.vehicleClass]
            : null
        const extrasTotal = computeExtrasTotal(snap.extras)
        const baseTotal = selectedPrice ? selectedPrice.base + extrasTotal : 0
        totalEur =
          snap.promoDiscount > 0
            ? Math.round(baseTotal * (1 - snap.promoDiscount / 100))
            : baseTotal
        currency = selectedPrice?.currency ?? 'EUR'

        const itemName =
          snap.vehicleClass && VEHICLE_LABELS[snap.vehicleClass]
            ? VEHICLE_LABELS[snap.vehicleClass]
            : 'Chauffeur Transfer'

        items = [
          {
            item_id: snap.vehicleClass ?? 'transfer',
            item_name: itemName,
            item_category: snap.tripType ?? 'transfer',
            item_variant: snap.tripType ?? 'transfer',
            price: totalEur,
            quantity: 1,
          },
        ]
      }

      if (isQuote) {
        // Unpriced quote leads — send generate_lead with the quoted amount
        // (may be 0 if the route is priced by agent).
        pushGA4Event('generate_lead', {
          currency,
          value: totalEur,
          transaction_id: ref,
          lead_type: 'quote_request',
        })
        // ChatGPT Ads pixel — quote request is a lead, not an order
        trackOpenAiEvent('lead_created', { type: 'customer_action' }, ref)
      } else {
        // Paid booking — GA4 recommended ecommerce purchase event.
        pushGA4Event('purchase', {
          transaction_id: ref,
          value: totalEur,
          currency,
          items,
          affiliation: 'PRESTIGO',
        })

        // Meta Pixel — client-side Purchase (fires only if user consented)
        trackMetaEvent(
          'Purchase',
          {
            value: totalEur,
            currency,
            content_type: 'product',
            content_ids: [ref],
            content_name: items[0]?.item_name ?? 'Chauffeur Transfer',
          },
          ref, // eventId — matched server-side for deduplication
        )

        // ChatGPT Ads pixel — paid booking (fires only if user consented)
        trackOpenAiEvent(
          'order_created',
          { type: 'contents', amount: toMinorUnits(totalEur), currency },
          ref,
        )

        // ChatGPT Ads Conversions API — server-side purchase with the same
        // event ID as the pixel call above (deduplicated). The route forwards
        // it only for visitors who carry a consent-gated pixel cookie.
        void fetch('/api/openai-capi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_id: ref,
            amount: totalEur,
            currency,
            url: window.location.href,
            email: isTour ? undefined : snap.passengerDetails?.email,
            first_name: isTour ? undefined : snap.passengerDetails?.firstName,
            last_name: isTour ? undefined : snap.passengerDetails?.lastName,
            phone: isTour ? undefined : snap.passengerDetails?.phone,
          }),
        }).catch(() => {})

        // Meta CAPI — server-side Purchase (non-blocking, hashes PII server-side)
        void fetch('/api/meta-capi', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event_name: 'Purchase',
            event_id: ref,
            url: window.location.href,
            email: isTour ? undefined : snap.passengerDetails?.email,
            first_name: isTour ? undefined : snap.passengerDetails?.firstName,
            last_name: isTour ? undefined : snap.passengerDetails?.lastName,
            phone: isTour ? undefined : snap.passengerDetails?.phone,
            custom_data: {
              value: totalEur,
              currency,
              content_type: 'product',
              content_ids: [ref],
              // D-12: same derivation trackMetaEvent uses for the paired
              // Pixel Purchase above, so both carry an identical value.
              site_locale: siteLocaleFromPathname(window.location.pathname),
            },
          }),
        })
      }
    }

    resetBooking()
  }, [resetBooking, ref, isQuote, tourChecked, tour])

  const { origin, destination, pickupDate, pickupTime, vehicleClass, passengers, hours, tripType, returnDate, returnTime } =
    storeRef.current
  // Phase 91 (STOP-04): the stops the client booked, in driving order (transfers only; a stop without an address is skipped).
  const bookedStops = (tripType === 'transfer' ? storeRef.current.stops ?? [] : []).filter((stop) => stop.place !== null)

  const handleDownloadICS = () => {
    if (!ref || !pickupDate || !pickupTime) return
    const originAddr = origin?.address ?? ''
    const destAddr = destination?.address ?? ''
    const icsContent = generateICSContent(
      {
        pickupDate,
        pickupTime,
        origin: originAddr,
        destination: destAddr,
        bookingReference: ref,
      },
      isRoundTrip && returnRef && returnDate && returnTime
        ? {
            pickupDate: returnDate,
            pickupTime: returnTime,
            bookingReference: returnRef,
          }
        : undefined
    )
    const blob = new Blob([icsContent], { type: 'text/calendar' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${ref}.ics`
    a.click()
    URL.revokeObjectURL(url)
  }

  const handlePrint = () => window.print()

  const vehicleKey = vehicleClass ? `${snakeToCamel(vehicleClass)}.label` : null
  const vehicleLabel = vehicleClass ? (vehicleKey && tv.has(vehicleKey) ? tv(vehicleKey) : vehicleClass) : null
  const passengersLabel = t('passengers', { count: passengers, n: String(passengers) })
  const dateTimeLine = (date: string | null, time: string | null): string =>
    date && time ? t('dateTime', { date, time }) : date ? date : time ? t('atTime', { time }) : ''
  const vehicleLine = vehicleLabel ? `${vehicleLabel} \u00b7 ${passengersLabel}` : ''

  // The manage link itself is never on this page (a token in browser history would widen exposure): email and My trips only.
  const noticeBlock = notice ? (
    <div style={{ marginBottom: 32 }}>
      <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, margin: 0 }}>
        {t('manageSentence')}
      </p>
      {notice.cash && (
        <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, margin: '8px 0 0' }}>
          {t.rich('payCash', {
            amount: notice.cash,
            bdi: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
          })}
        </p>
      )}
    </div>
  ) : null

  if (ref && tour) return <TourConfirmation snap={tour} />

  if (!ref) {
    return (
      <div style={{ minHeight: '100vh', background: 'var(--anthracite)', padding: '64px 0' }}>
        <div className="max-w-[640px] mx-auto px-4">
          <span className="copper-line" style={{ display: 'block', marginBottom: 24 }} />
          <span
            className="wordmark"
            style={{ display: 'block', marginBottom: 32 }}
          >
            <span className="wordmark-presti">PRESTI</span>
            <span className="wordmark-go">GO</span>
          </span>
          <p
            style={{
              color: 'var(--warmgrey)',
              fontSize: 14,
              fontWeight: 300,
              lineHeight: 1.5,
              marginBottom: 24,
            }}
          >
            {t('sessionExpired')}
          </p>
          <Link
            href="/book"
            className="btn-primary"
            style={{ display: 'inline-block' }}
          >
            {t('bookNow')}
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', background: 'var(--anthracite)', padding: '64px 0' }}>
      <div className="max-w-[640px] mx-auto px-4">
        {/* Top copper accent line */}
        <span className="copper-line" style={{ display: 'block', marginBottom: 24 }} />

        {/* PRESTIGO wordmark */}
        <Link
          href="/"
          className="wordmark"
          style={{ display: 'block', marginBottom: 32, textDecoration: 'none' }}
          aria-label={t('homeAria')}
        >
          <span className="wordmark-presti">PRESTI</span>
          <span className="wordmark-go">GO</span>
        </Link>

        {/* Confirmation status — D-14: single h1 on the page */}
        <h1 className="label" style={{ display: 'block', marginBottom: 16, fontFamily: 'inherit', fontWeight: 'inherit', fontSize: 'inherit', letterSpacing: 'inherit' }}>
          {isQuote ? t('headingQuote') : t('headingBooking')}
        </h1>

        {/* Reference display — D-14: h1 stays BOOKING CONFIRMED above; refs use h2 inside sections */}
        {!isRoundTrip && (
          <section aria-labelledby="booking-ref-label">
            <span
              id="booking-ref-label"
              className="label"
              style={{ display: 'block', marginBottom: 8, color: 'var(--warmgrey)' }}
            >
              {isQuote ? t('refQuote') : t('refBooking')}
            </span>
            <h2
              style={{
                fontFamily: 'var(--font-cormorant)',
                fontWeight: 300,
                fontSize: 32,
                lineHeight: 1.1,
                color: 'var(--offwhite)',
                marginBottom: 32,
              }}
            >
              {ref}
            </h2>
          </section>
        )}

        {isRoundTrip && (
          <div style={{ marginBottom: 32, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <section
              aria-labelledby="outbound-ref-label"
              style={{
                flex: '1 1 240px',
                padding: 16,
                background: 'var(--anthracite-mid)',
                borderLeft: '3px solid #BFA06A',
              }}
            >
              <span
                id="outbound-ref-label"
                className="label"
                style={{ display: 'block', marginBottom: 8, color: 'var(--warmgrey)' }}
              >
                {t('outbound')}
              </span>
              <h2
                style={{
                  fontFamily: 'var(--font-cormorant)',
                  fontWeight: 300,
                  fontSize: 22,
                  color: 'var(--offwhite)',
                  margin: 0,
                }}
              >
                {ref}
              </h2>
            </section>
            <section
              aria-labelledby="return-ref-label"
              style={{
                flex: '1 1 240px',
                padding: 16,
                background: 'var(--anthracite-mid)',
                borderLeft: '3px solid #BFA06A',
              }}
            >
              <span
                id="return-ref-label"
                className="label"
                style={{ display: 'block', marginBottom: 8, color: 'var(--warmgrey)' }}
              >
                {t('return')}
              </span>
              <h2
                style={{
                  fontFamily: 'var(--font-cormorant)',
                  fontWeight: 300,
                  fontSize: 22,
                  color: 'var(--offwhite)',
                  margin: 0,
                }}
              >
                {returnRef}
              </h2>
            </section>
          </div>
        )}

        {noticeBlock}

        {/* Quote body copy — only for quote flow */}
        {isQuote && (
          <p
            style={{
              fontSize: 14,
              fontWeight: 300,
              color: 'var(--warmgrey)',
              lineHeight: 1.5,
              marginBottom: 32,
            }}
          >
            {t('quoteBody')}
          </p>
        )}

        {/* Journey details — one-way: single card; round-trip: two stacked cards (D-12) */}
        {!isRoundTrip && (
          <div
            style={{
              background: 'var(--anthracite-mid)',
              borderRadius: 4,
              padding: 24,
              marginBottom: 32,
            }}
          >
            <span className="label" style={{ display: 'block', marginBottom: 16 }}>
              {t('journeyDetails')}
            </span>

            {/* Route */}
            {(origin?.address || destination?.address) && (
              <p
                style={{
                  fontSize: 14,
                  fontWeight: 300,
                  color: 'var(--warmgrey)',
                  lineHeight: 1.5,
                  marginBottom: 8,
                }}
              >
                {tripType === 'hourly'
                  ? t('hoursLine', { hours: String(hours) })
                  : `${origin?.address ?? ''} \u2192 ${destination?.address ?? ''}`}
              </p>
            )}

            {/* Stops on the way, with the wait the client chose (no amounts) */}
            {bookedStops.map((stop, index) => (
              <p
                key={stop.id}
                data-testid={`confirmation-stop-${index + 1}`}
                style={{
                  fontSize: 14,
                  fontWeight: 300,
                  color: 'var(--warmgrey)',
                  lineHeight: 1.5,
                  marginBottom: 8,
                }}
              >
                {t('stopLine', { number: String(index + 1), address: stop.place?.address ?? '' })}
                {(stop.waitMinutes ?? 0) > 0 ? ` \u00b7 ${t('stopWait', { minutes: String(stop.waitMinutes) })}` : ''}
              </p>
            ))}

            {/* Date + time */}
            {(pickupDate || pickupTime) && (
              <p
                style={{
                  fontSize: 14,
                  fontWeight: 300,
                  color: 'var(--warmgrey)',
                  lineHeight: 1.5,
                  marginBottom: 8,
                }}
              >
                {dateTimeLine(pickupDate, pickupTime)}
              </p>
            )}

            {/* Vehicle + passengers */}
            {vehicleLabel && (
              <p
                style={{
                  fontSize: 14,
                  fontWeight: 300,
                  color: 'var(--warmgrey)',
                  lineHeight: 1.5,
                }}
              >
                {vehicleLine}
              </p>
            )}
          </div>
        )}

        {isRoundTrip && (
          <>
            <div
              style={{
                background: 'var(--anthracite-mid)',
                borderRadius: 4,
                padding: 24,
                marginBottom: 16,
              }}
            >
              <span className="label" style={{ display: 'block', marginBottom: 16 }}>
                {t('outboundJourney')}
              </span>
              {(origin?.address || destination?.address) && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, marginBottom: 8 }}>
                  {`${origin?.address ?? ''} \u2192 ${destination?.address ?? ''}`}
                </p>
              )}
              {(pickupDate || pickupTime) && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, marginBottom: 8 }}>
                  {dateTimeLine(pickupDate, pickupTime)}
                </p>
              )}
              {vehicleLabel && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5 }}>
                  {vehicleLine}
                </p>
              )}
            </div>

            <div
              style={{
                background: 'var(--anthracite-mid)',
                borderRadius: 4,
                padding: 24,
                marginBottom: 32,
              }}
            >
              <span className="label" style={{ display: 'block', marginBottom: 16 }}>
                {t('returnJourney')}
              </span>
              {(origin?.address || destination?.address) && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, marginBottom: 8 }}>
                  {`${destination?.address ?? ''} \u2192 ${origin?.address ?? ''}`}
                </p>
              )}
              {(returnDate || returnTime) && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5, marginBottom: 8 }}>
                  {dateTimeLine(returnDate, returnTime)}
                </p>
              )}
              {vehicleLabel && (
                <p style={{ fontSize: 14, fontWeight: 300, color: 'var(--warmgrey)', lineHeight: 1.5 }}>
                  {vehicleLine}
                </p>
              )}
            </div>
          </>
        )}

        {/* Divider */}
        <div
          style={{
            height: 1,
            background: 'var(--anthracite-light)',
            margin: '24px 0',
          }}
          role="separator"
        />

        {/* Action buttons row */}
        <div
          style={{
            display: 'flex',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <button
            type="button"
            className="btn-ghost"
            onClick={handlePrint}
            aria-label={t('printAria')}
          >
            {t('print')}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={handleDownloadICS}
            aria-label={t('calendarAria')}
          >
            {t('calendar')}
          </button>
          <a
            href="mailto:info@rideprestigo.com"
            className="btn-ghost"
            style={{ textDecoration: 'none' }}
            aria-label={t('contactAria')}
          >
            {t('contact')}
          </a>
          <Link href="/book" className="btn-ghost" style={{ textDecoration: 'none' }}>
            {t('bookAnother')}
          </Link>
          <Link href="/" className="btn-ghost" style={{ textDecoration: 'none' }}>
            {t('backHome')}
          </Link>
        </div>

        {/* Bottom copper accent line */}
        <span className="copper-line" style={{ display: 'block', marginTop: 48 }} />
      </div>
    </div>
  )
}

export default function ConfirmationPage() {
  return (
    <Suspense
      fallback={
        <div style={{ minHeight: '100vh', background: 'var(--anthracite)' }} />
      }
    >
      <ConfirmationContent />
    </Suspense>
  )
}
