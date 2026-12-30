// Phase 106 (D-14): the two pages of the signed-in cabinet that show an offer or a trip say that it was seen.
//
// Only a real page view counts. A browser's own prefetch is recognised by its header. Next hides the header of its router
// prefetch from the page, so no link to these two pages may ask for a full prefetch (prefetch={true}). The page behind an emailed link
// (/driver/trip/<token>) must NOT use this: it has no sign-in, and mail scanners open it too.

import { after } from 'next/server'
import { headers } from 'next/headers'
import { createSupabaseServiceClient } from '@/lib/supabase'
import { markTripsSeen } from './seen'

/** The moment before a page reads its data. */
export const readingFrom = (): number => Date.now()

/** `loadedAtMs` is taken before the page reads its data. Never throws and never delays the page. */
export async function noteSeenOnWeb(driverId: string, assignmentIds: string[], loadedAtMs: number): Promise<void> {
  if (assignmentIds.length === 0) return
  try {
    const sent = await headers()
    const purpose = `${sent.get('sec-purpose') ?? ''} ${sent.get('purpose') ?? ''}`
    if (purpose.includes('prefetch')) return
    after(() => markTripsSeen(createSupabaseServiceClient(), driverId, assignmentIds, loadedAtMs))
  } catch {
    console.error('[driver-alerts] web seen failed')
  }
}
