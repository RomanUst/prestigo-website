// @vitest-environment node
/**
 * Phase 99 follow-up (CR-01): the send of a partner notice e-mail (lib/partner-notice-email.ts). logEmail writes its row
 * before the send and suppresses the same booking, type and recipient for 10 minutes, so a send that failed must not
 * keep that row, and a suppressed send counts only when the earlier one was accepted. The real logEmail runs over an
 * in-memory email_log; no network, no database and no real mail.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { emailLogDouble } from './helpers/email-log-double'

const { mockFrom } = vi.hoisted(() => ({ mockFrom: vi.fn() }))

vi.mock('@/lib/supabase', () => ({ createSupabaseServiceClient: () => ({ from: mockFrom }) }))

import { sendPartnerNoticeEmail } from '@/lib/partner-notice-email'

const KEY = { bookingId: 'b-1', emailType: 'partner_changed:ev-1', recipient: 'office@example.com' }

let log: ReturnType<typeof emailLogDouble>
let errSpy: ReturnType<typeof vi.spyOn>

const types = () => log.rows.map((row) => row.email_type)
const logged = () => JSON.stringify(errSpy.mock.calls)

beforeEach(() => {
  log = emailLogDouble()
  mockFrom.mockReset()
  mockFrom.mockImplementation(() => log.table())
  errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  errSpy.mockRestore()
  vi.useRealTimers()
})

describe('sendPartnerNoticeEmail: the send decides what the log keeps', () => {
  it('an accepted send keeps the attempt and records that it was accepted; the repeat sends nothing and is done', async () => {
    const send = vi.fn().mockResolvedValue(true)
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(true)
    expect(types()).toEqual(['partner_changed:ev-1', 'partner_changed:ev-1:accepted'])
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('a send the sender did not accept leaves no row, so a repeat inside 10 minutes sends again', async () => {
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(false)
    expect(log.rows).toEqual([])
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('a send that throws leaves no row and the error reaches the caller', async () => {
    const send = vi.fn().mockRejectedValue(new Error('boom'))
    await expect(sendPartnerNoticeEmail(KEY, send)).rejects.toThrow('boom')
    expect(log.rows).toEqual([])
  })

  it('removes its own row only: another recipient, type and booking keep theirs', async () => {
    const ok = vi.fn().mockResolvedValue(true)
    const others = [
      { ...KEY, recipient: 'other@example.com' },
      { ...KEY, emailType: 'partner_changed:ev-2' },
      { ...KEY, bookingId: 'b-2' },
    ]
    for (const key of others) await sendPartnerNoticeEmail(key, ok)
    const before = log.rows.map((row) => row.id)
    await sendPartnerNoticeEmail(KEY, vi.fn().mockResolvedValue(false))
    expect(log.rows.map((row) => row.id)).toEqual(before)
  })

  it('a send suppressed while the first one is still on its way is not done', async () => {
    let finish: (accepted: boolean) => void = () => {}
    const first = sendPartnerNoticeEmail(KEY, () => new Promise<boolean>((resolve) => (finish = resolve)))
    await vi.waitFor(() => expect(log.rows).toHaveLength(1))
    const second = vi.fn().mockResolvedValue(true)
    await expect(sendPartnerNoticeEmail(KEY, second)).resolves.toBe(false)
    expect(second).not.toHaveBeenCalled()
    finish(false)
    await expect(first).resolves.toBe(false)
    await expect(sendPartnerNoticeEmail(KEY, second)).resolves.toBe(true)
  })

  it('the 10 minutes end as before: a later call sends again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2099-05-10T10:00:00Z'))
    const send = vi.fn().mockResolvedValue(true)
    await sendPartnerNoticeEmail(KEY, send)
    vi.setSystemTime(new Date('2099-05-10T10:11:00Z'))
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(true)
    expect(send).toHaveBeenCalledTimes(2)
  })
})

describe('sendPartnerNoticeEmail: a database error never throws and is logged with a code only', () => {
  it.each([
    ['answer', 'XX200'],
    ['throw', 'thrown'],
  ] as const)('the row of a failed send cannot be removed (%s): the repeat is not done', async (failing, code) => {
    log.failing.delete = failing
    const send = vi.fn().mockResolvedValue(false)
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(false)
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    expect(logged()).toContain(`code=${code}`)
    expect(logged()).not.toContain('secret')
    expect(logged()).not.toContain('office@example.com')
  })

  it.each(['answer', 'throw'] as const)('the acceptance cannot be recorded (%s): sent, and the repeat is not done', async (failing) => {
    const send = vi.fn(async () => {
      log.failing.insert = failing
      return true
    })
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(true)
    log.failing = {}
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    expect(logged()).not.toContain('secret')
    expect(logged()).not.toContain('office@example.com')
  })

  it.each(['answer', 'throw'] as const)('the acceptance cannot be read (%s): a suppressed send is not done', async (failing) => {
    const send = vi.fn().mockResolvedValue(true)
    await sendPartnerNoticeEmail(KEY, send)
    // logEmail itself ignores a failed read and sends; only the acceptance read is broken here.
    let reads = 0
    mockFrom.mockImplementation(() => {
      reads += 1
      log.failing.select = reads > 1 ? failing : undefined
      return log.table()
    })
    await expect(sendPartnerNoticeEmail(KEY, send)).resolves.toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
    expect(logged()).not.toContain('secret')
  })
})
