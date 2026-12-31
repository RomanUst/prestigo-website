'use client'

// Last step for a trip without an automatic price ("Price on request"): nothing is paid here, the client sends the
// request to the office. The confirmation page opens only after the server returned a reference; every refusal and
// network error stays on this step, so the client can correct the trip or send again.

import { useRef, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useRouter } from '@/i18n/routing'
import { useBookingStore } from '@/lib/booking-store'
import BookingSummaryBlock from '../BookingSummaryBlock'
import { buildQuoteRequestBody } from './quoteRequestApi'

const QUOTE_REFERENCE = /^QR-\d{8}-[A-F0-9]{6}$/

export default function Step6QuoteRequest() {
  const t = useTranslations('Booking')
  const locale = useLocale()
  const router = useRouter()
  const prevStep = useBookingStore((s) => s.prevStep)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // State updates only on the next render; the ref stops the second click of a double click.
  const sendingRef = useRef(false)

  const fail = (message: string) => {
    sendingRef.current = false
    setSending(false)
    setError(message)
  }

  const send = async () => {
    if (sendingRef.current) return
    sendingRef.current = true
    setSending(true)
    setError(null)

    let res: Response
    try {
      res = await fetch('/api/submit-quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildQuoteRequestBody(useBookingStore.getState(), locale)),
      })
    } catch {
      return fail(t('multiDayForm.networkError'))
    }

    const data = (await res.json().catch(() => null)) as { quoteReference?: unknown; code?: unknown } | null
    if (!res.ok) {
      if (data?.code === 'LEAD_TIME') return fail(t('step6.errors.LEAD_TIME'))
      if (res.status === 429) return fail(t('multiDayForm.tooManyRequests'))
      return fail(t('multiDayForm.submitError'))
    }
    const reference = data?.quoteReference
    if (typeof reference !== 'string' || !QUOTE_REFERENCE.test(reference)) {
      return fail(t('multiDayForm.submitError'))
    }
    // The button stays locked: the request is in, and the page is about to change.
    router.push(`/book/confirmation?type=quote&ref=${reference}`)
  }

  return (
    <div className="max-w-[560px] mx-auto">
      <BookingSummaryBlock priceOnRequest />
      <p
        style={{
          marginTop: 24,
          fontSize: 14,
          fontWeight: 300,
          lineHeight: 1.5,
          color: 'var(--warmgrey)',
          fontFamily: 'var(--font-montserrat)',
        }}
      >
        {t('stickyPanel.onRequestNote')}
      </p>
      {error && (
        <p
          role="alert"
          style={{
            marginTop: 16,
            fontSize: 14,
            fontWeight: 400,
            lineHeight: 1.5,
            color: '#C0392B',
            fontFamily: 'var(--font-montserrat)',
          }}
        >
          {error}
        </p>
      )}
      <div className="flex flex-col-reverse md:flex-row md:justify-end gap-4 mt-8">
        <button
          type="button"
          className="btn-ghost"
          onClick={prevStep}
          disabled={sending}
          style={sending ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
        >
          {t('bookingWizard.back')}
        </button>
        <button
          type="button"
          className="btn-primary"
          onClick={send}
          disabled={sending}
          style={sending ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
        >
          {sending ? t('multiDayForm.sending') : t('multiDayForm.requestQuote')}
        </button>
      </div>
    </div>
  )
}
