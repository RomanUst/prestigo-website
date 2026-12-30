import { getPragueTodayISO } from '@/lib/prague-date'
import { isValidMonth, loadDriverRides, pastMonthView, upcomingGroups } from '@/lib/driver-cabinet/rides'
import { driverFeeLabel } from '@/lib/driver-cabinet/format'
import { requireAppDriver } from '@/lib/driver-api/guard'
import { apiError, apiJson } from '@/lib/driver-api/http'
import { toRideDayGroupDto } from '@/lib/driver-api/dto'
import { canReadAssignments } from '@/lib/driver-api/ownership'
import { ensureDemoRides } from '@/lib/driver-api/demo'

/**
 * Phase 104 plan 104-06 (API-03; O-5): the driver's rides, as the cabinet's Rides tab shows them.
 *
 * ?view=past&month=YYYY-MM is one Prague month of finished rides; anything else is Upcoming. The month rule is the
 * page's: only a well-formed month that is not in the future is used, anything else is the current month. The driver
 * comes from the session. A read that failed is 503, never an empty list: the app keeps the rides it already has.
 *
 * For the demo driver of the store reviewers, stale demo rides are renewed before the read (plan 104-11, O-3).
 */
export const dynamic = 'force-dynamic'

/** A repeated query key is malformed input: it counts as absent, as on the web page. */
function single(params: URLSearchParams, key: string): string | undefined {
  const values = params.getAll(key)
  return values.length === 1 ? values[0] : undefined
}

export async function GET(request: Request) {
  const gate = await requireAppDriver(request, '/api/driver/v1/read')
  if (!gate.ok) return gate.response

  const { driverId, isDemo } = gate.session
  const params = new URL(request.url).searchParams
  const todayIso = getPragueTodayISO()
  // Never throws: a failed renewal is logged and the list is read as it is.
  if (isDemo) await ensureDemoRides(gate.supabase, { full: false })

  try {
    const source = await loadDriverRides(gate.supabase, driverId)
    // Rows whose booking is missing from the newest-assignment map mean that read failed: every ride would drop out.
    const unreadable =
      source.rows.length === 0
        ? !(await canReadAssignments(gate.supabase, driverId))
        : (source.rows as Array<{ booking_id: string }>).some((row) => !source.newestByBooking.has(row.booking_id))
    if (unreadable) return apiError('unavailable', 503)

    if (single(params, 'view') !== 'past') {
      return apiJson({ groups: upcomingGroups(source, todayIso).map((group) => toRideDayGroupDto(group, { isDemo })) })
    }

    const currentMonth = todayIso.slice(0, 7)
    const requested = single(params, 'month')
    const month = isValidMonth(requested) && requested <= currentMonth ? requested : currentMonth
    const past = pastMonthView(source, month, todayIso)
    return apiJson({
      month: past.month,
      monthLabel: past.monthLabel,
      groups: past.groups.map((group) => toRideDayGroupDto(group, { isDemo })),
      // O-5: a demo ride shows no money.
      feeTotalLabel: isDemo ? null : driverFeeLabel(past.feeTotal),
      hasEarlier: past.hasEarlier,
      hasLater: past.hasLater,
    })
  } catch {
    console.error('[driver-api/rides] read failed reason=thrown')
    return apiError('unavailable', 503)
  }
}
