'use client'

import Script from 'next/script'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import { isPrivateLinkPath } from '@/lib/private-link-path'
import { normalizeOpenAiPixelId } from '@/lib/openai-pixel-id'

// Keep the literal static property access — Next.js only inlines that form.
const PIXEL_ID = normalizeOpenAiPixelId(process.env.NEXT_PUBLIC_OPENAI_ADS_PIXEL_ID)
const LEGACY_CONSENT_KEY = 'prestigo_cookie_consent'
const CONSENT_V2_KEY = 'prestigo_consent_v2'

declare global {
  interface Window {
    oaiq?: (...args: unknown[]) => void
  }
}

type OpenAiEventData =
  | { type: 'contents'; amount?: number; currency?: string }
  | { type: 'customer_action' }

/** Major currency units (120.5 EUR) to the integer minor units the pixel expects (12050). */
export function toMinorUnits(amount: number): number {
  return Math.round(amount * 100)
}

/**
 * Fire a ChatGPT Ads Measurement Pixel event from any client component.
 * No-op until the pixel has loaded, which happens only after marketing consent.
 * Pass eventId so a later server-side Conversions API event can deduplicate.
 *
 *   trackOpenAiEvent('order_created', { type: 'contents', amount: toMinorUnits(120), currency: 'EUR' }, bookingRef)
 *   trackOpenAiEvent('lead_created', { type: 'customer_action' })
 */
export function trackOpenAiEvent(
  eventName: 'order_created' | 'checkout_started' | 'lead_created',
  data: OpenAiEventData,
  eventId?: string,
) {
  if (typeof window === 'undefined' || typeof window.oaiq !== 'function') return
  if (eventId) {
    window.oaiq('measure', eventName, data, { event_id: eventId })
  } else {
    window.oaiq('measure', eventName, data)
  }
}

/**
 * ChatGPT Ads Measurement Pixel — consent-gated, same contract as MetaPixel:
 * renders nothing until marketing consent, never mounts on private link paths.
 * The SDK reads the `oppref` click ID from the landing URL on init and keeps
 * it in a first-party cookie, so attribution survives later navigation.
 */
export default function OpenAiAdsPixel() {
  const pathname = usePathname()
  if (isPrivateLinkPath(pathname)) return null
  return <OpenAiAdsPixelInner />
}

function OpenAiAdsPixelInner() {
  const [consented, setConsented] = useState(false)

  useEffect(() => {
    try {
      const v2 = localStorage.getItem(CONSENT_V2_KEY)
      if (v2) {
        const parsed = JSON.parse(v2) as { marketing?: boolean }
        if (parsed?.marketing) setConsented(true)
      } else if (localStorage.getItem(LEGACY_CONSENT_KEY) === 'granted') {
        setConsented(true)
      }
    } catch {}

    const handler = () => setConsented(true)
    window.addEventListener('prestigo:consent-granted', handler)
    return () => window.removeEventListener('prestigo:consent-granted', handler)
  }, [])

  if (!PIXEL_ID || !consented) return null

  return (
    <Script
      id="openai-ads-pixel"
      strategy="afterInteractive"
      dangerouslySetInnerHTML={{
        __html: `(function(w,d,s,u){if(w.oaiq)return;var q=function(){q.q.push(arguments)};q.q=[];w.oaiq=q;var js=d.createElement(s);js.async=true;js.src=u;var f=d.getElementsByTagName(s)[0];f.parentNode.insertBefore(js,f)})(window,document,"script","https://bzrcdn.openai.com/sdk/oaiq.min.js");oaiq("init",{pixelId:"${PIXEL_ID}"});`,
      }}
    />
  )
}
