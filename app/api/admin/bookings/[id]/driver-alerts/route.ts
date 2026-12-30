import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAdminUser } from '@/lib/supabase/server'
import { createSupabaseServiceClient } from '@/lib/supabase'
import type { AlertKind } from '@/shared/driver-api'

// Phase 106 plan 106-05 (PUSH-04, PUSH-05): what became of the alerts about one booking, for the office.
// "Could not be read" is a 503 and never an empty list. Only a table that is not there yet (before migration 127) is one.

export interface BookingAlert {
  id: string
  kind: AlertKind
  driverName: string | null
  channel: 'app' | 'web' | 'none' | null
  createdAt: string
  sentAt: string | null
  /** Apple, Google or the browser's service took it. It does not say that the phone showed it. */
  acceptedAt: string | null
  failedAt: string | null
  seenAt: string | null
  warnedAt: string | null
  /** The time to see it has passed: the driver is to be called. */
  notSeen: boolean
}

const LIMIT = 50
/** The two codes of "the table is not there": Postgres and PostgREST. */
const NO_TABLE_CODES = ['42P01', 'PGRST205']
const NO_STORE = { 'Cache-Control': 'no-store' }
const idSchema = z.string().uuid()

interface Row {
  id: string
  kind: AlertKind
  channel: BookingAlert['channel']
  created_at: string
  sent_at: string | null
  accepted_at: string | null
  failed_at: string | null
  seen_at: string | null
  warn_due_at: string | null
  warned_at: string | null
  drivers: { name: string | null } | Array<{ name: string | null }> | null
}

function toAlert(row: Row, nowMs: number): BookingAlert {
  const driver = Array.isArray(row.drivers) ? row.drivers[0] : row.drivers
  const due = row.warn_due_at !== null && Date.parse(row.warn_due_at) <= nowMs
  return {
    id: row.id,
    kind: row.kind,
    driverName: driver?.name ?? null,
    channel: row.channel,
    createdAt: row.created_at,
    sentAt: row.sent_at,
    acceptedAt: row.accepted_at,
    failedAt: row.failed_at,
    seenAt: row.seen_at,
    warnedAt: row.warned_at,
    notSeen: row.seen_at === null && (row.warned_at !== null || due),
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error: denied } = await getAdminUser()
  if (denied === '401') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (denied === '403') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const { id: bookingId } = await params
  if (!idSchema.safeParse(bookingId).success) return NextResponse.json({ error: 'Invalid id' }, { status: 400 })

  let code = 'exception'
  try {
    const { data, error } = await createSupabaseServiceClient()
      .from('driver_alerts')
      .select(
        'id, kind, channel, created_at, sent_at, accepted_at, failed_at, seen_at, warn_due_at, warned_at, driver_id, drivers(name)',
      )
      .eq('booking_id', bookingId)
      .order('created_at', { ascending: false })
      .limit(LIMIT)
    if (!error) {
      const now = Date.now()
      const alerts = ((data ?? []) as unknown as Row[]).map((row) => toAlert(row, now))
      return NextResponse.json({ alerts }, { headers: NO_STORE })
    }
    code = error.code ?? 'unknown'
  } catch {
    // Answered below.
  }
  console.error(`[driver-alerts] admin read failed booking=${bookingId} code=${code}`)
  if (NO_TABLE_CODES.includes(code)) return NextResponse.json({ alerts: [] }, { headers: NO_STORE })
  return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: NO_STORE })
}
