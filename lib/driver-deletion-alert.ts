import type { OutboxRow } from '@/lib/outbox-store'
import { OutboxStoreError } from '@/lib/outbox-store'
import { retryLater, skip, type DispatchResult, type OutcomeDeps } from '@/lib/dispatch-outcomes'
import { sendAccountDeletionAlert } from '@/lib/email'
import { createSupabaseServiceClient } from '@/lib/supabase'

/**
 * alert.driver_deletion handler (Phase 105, plan 105-13). Runs only inside the QStash-invoked outbox dispatcher: mails
 * the office that a driver asked for the deletion of his account. A mail that was not accepted is tried again, and after
 * the last try the row stays 'failed' on the Outbox page. Logs carry the key (ids only), outcome and code.
 */

export interface DriverDeletionAlertDeps {
  /** null when the driver no longer exists. Throws OutboxStoreError('db_error') on a database error. */
  load?: (driverId: string) => Promise<{ name: string; isTest: boolean } | null>
  send?: typeof sendAccountDeletionAlert
}

async function loadDriver(driverId: string): Promise<{ name: string; isTest: boolean } | null> {
  try {
    const { data, error } = await createSupabaseServiceClient()
      .from('drivers')
      .select('name, is_test, deleted_at')
      .eq('id', driverId)
      .maybeSingle()
    if (error) throw new Error('read')
    return data && !data.deleted_at ? { name: String(data.name ?? ''), isTest: data.is_test === true } : null
  } catch {
    throw new OutboxStoreError('db_error')
  }
}

export async function deliverDriverDeletionAlert(
  row: OutboxRow,
  d: OutcomeDeps,
  { load = loadDriver, send = sendAccountDeletionAlert }: DriverDeletionAlertDeps = {},
): Promise<DispatchResult> {
  const driver = await load(row.aggregate_id)
  if (!driver) return skip(row, d, 'driver_gone')

  const sent = await send({ driverName: driver.name, isTest: driver.isTest })
  if (!sent) return retryLater(row, 'mail_failed', d)

  await d.store.complete(row.idempotency_key, 'sent', null)
  return { outcome: 'sent' }
}
