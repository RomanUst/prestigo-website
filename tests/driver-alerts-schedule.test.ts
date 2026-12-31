// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DRIVER_ALERTS_SCHEDULE, runDriverAlertsSchedule } from '../infra/qstash/driver-alerts-schedule.mjs'

// Phase 106 (D-21): the script the owner runs to turn the 5-minute job on. An in-memory stand-in for QStash.

type Schedule = Record<string, unknown>
async function run(argv: string[], existing: Schedule[] = [], failWith?: string) {
  const created: Schedule[] = []
  const lines: string[] = []
  const client = {
    schedules: {
      list: async () => {
        if (failWith) throw new Error(failWith)
        return existing
      },
      create: async (request: Schedule) => void created.push(request),
    },
  }
  const out = (line: string) => void lines.push(line)
  const code = await runDriverAlertsSchedule({ argv, client, knownSecrets: ['very-secret-token-value'], out, err: out })
  return { code, created, text: lines.join('\n') }
}

describe('driver alerts schedule', () => {
  it('creates it: every 5 minutes, no retries', async () => {
    const res = await run([])
    expect(res.code).toBe(0)
    expect(res.created).toEqual([
      {
        destination: 'https://rideprestigo.com/api/cron/driver-alerts', cron: '*/5 * * * *', scheduleId: 'prestigo-driver-alerts',
        retries: 0, method: 'POST',
      },
    ])
  })
  it('leaves an equal one alone and updates a different one', async () => {
    expect((await run([], [DRIVER_ALERTS_SCHEDULE])).created).toHaveLength(0)
    const res = await run([], [{ ...DRIVER_ALERTS_SCHEDULE, cron: '0 * * * *' }])
    expect(res.created).toHaveLength(1)
    expect(res.text).toContain('OK updated')
  })
  it('writes nothing in a dry run, over the limit, or with an unknown argument', async () => {
    expect(await run(['--dry-run'])).toMatchObject({ code: 0, created: [] })
    expect(await run([], Array.from({ length: 10 }, (_, i) => ({ scheduleId: `x${i}` })))).toMatchObject({ code: 1, created: [] })
    expect(await run(['--force'])).toMatchObject({ code: 1, created: [] })
  })
  it('never prints the token', async () => {
    const res = await run([], [], 'rejected very-secret-token-value')
    expect(res.code).toBe(2)
    expect(res.text).not.toContain('very-secret-token-value')
  })
})
