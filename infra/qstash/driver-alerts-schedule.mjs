#!/usr/bin/env node
/**
 * infra/qstash/driver-alerts-schedule.mjs
 *
 * Creates or updates the QStash schedule of the driver alerts (Phase 106, D-21): every 5 minutes, reminders to drivers,
 * receipts and the "not seen" warning to the office. This is the switch that turns them on. OWNER-RUN: QStash writes
 * need the account token, which only the owner has.
 *
 *   node infra/qstash/driver-alerts-schedule.mjs             create, update in place, or leave unchanged
 *   node infra/qstash/driver-alerts-schedule.mjs --dry-run   say what would happen, write nothing
 *
 * Token: QSTASH_TOKEN from the environment, or a hidden prompt. Never argv. Region: QSTASH_URL.
 * To see all schedules: node infra/qstash/payment-tick-schedule.mjs list
 *
 * 288 messages a day of the 1,000 of the Free plan, beside the 96 of the payment tick. No retries: the next run comes
 * 5 minutes later. Exit codes: 0 ok, 1 refused, 2 API or config error.
 */

import { pathToFileURL } from 'node:url'
import { ARGV_SECRET_REFUSAL, argvCarriesSecret, createScrubber, resolveSecret, SecretInputError } from '../lib/secret-io.mjs'
import { FREE_PLAN_SCHEDULE_LIMIT } from './payment-tick-schedule.mjs'

export const DRIVER_ALERTS_SCHEDULE = {
  destination: 'https://rideprestigo.com/api/cron/driver-alerts',
  cron: '*/5 * * * *',
  scheduleId: 'prestigo-driver-alerts',
  retries: 0,
  method: 'POST',
}

/**
 * @param {{ argv: string[], client: any, knownSecrets?: string[],
 *           out?: (line: string) => void, err?: (line: string) => void }} deps
 * @returns {Promise<number>} exit code
 */
export async function runDriverAlertsSchedule({
  argv,
  client,
  knownSecrets = [],
  out = (line) => console.log(line),
  err = (line) => console.error(line),
}) {
  const { scrub } = createScrubber(knownSecrets)
  const want = DRIVER_ALERTS_SCHEDULE
  if (argvCarriesSecret(argv)) {
    err(ARGV_SECRET_REFUSAL)
    return 1
  }
  if (argv.some((arg) => arg !== '--dry-run')) {
    err('refused: unknown argument (use: --dry-run)')
    return 1
  }
  try {
    const schedules = await client.schedules.list()
    const existing = schedules.find((s) => s.scheduleId === want.scheduleId)
    if (!existing && schedules.length >= FREE_PLAN_SCHEDULE_LIMIT) {
      err(`FAIL schedule limit: the account already has ${schedules.length} schedules, nothing written`)
      return 1
    }
    const same =
      existing &&
      ['destination', 'cron', 'retries'].every((key) => existing[key] === want[key]) &&
      String(existing.method ?? want.method).toUpperCase() === want.method
    if (same) {
      if (existing.isPaused) out('WARN the schedule is paused; resume it in the Upstash console (QStash > Schedules)')
      out(`OK unchanged (${want.scheduleId}: ${want.cron} -> ${want.destination})`)
      return 0
    }
    if (argv.includes('--dry-run')) {
      out(`DRY-RUN would ${existing ? 'update' : 'create'} ${want.scheduleId}: ${want.cron} -> ${want.destination}`)
      return 0
    }
    await client.schedules.create({ ...want })
    out(`OK ${existing ? 'updated' : 'created'} (${want.scheduleId}: ${want.cron} -> ${want.destination})`)
    return 0
  } catch (error) {
    err(scrub(`FAIL ${error instanceof Error ? error.message : String(error)}`))
    return 2
  }
}

async function main(argv) {
  if (argvCarriesSecret(argv)) {
    console.error(ARGV_SECRET_REFUSAL)
    process.exitCode = 1
    return
  }
  let token
  try {
    token = await resolveSecret({ envName: 'QSTASH_TOKEN', label: 'QStash token (hidden)' })
  } catch (error) {
    console.error(`FAIL ${error instanceof SecretInputError ? error.message : 'could not read the QStash token'}`)
    process.exitCode = 2
    return
  }
  const { Client } = await import('@upstash/qstash')
  const client = new Client({ token, baseUrl: process.env.QSTASH_URL?.trim() || undefined })
  process.exitCode = await runDriverAlertsSchedule({ argv, client, knownSecrets: [token] })
}

const isMainModule = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMainModule) {
  await main(process.argv.slice(2))
}
