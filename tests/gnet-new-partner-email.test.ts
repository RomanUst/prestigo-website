import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const { sendStub } = vi.hoisted(() => ({ sendStub: vi.fn() }))

vi.mock('resend', () => ({
  Resend: function MockResend() {
    return { emails: { send: sendStub } }
  },
}))

process.env.RESEND_API_KEY = 're_test_key'

import { sendGnetNewPartnerAlert } from '@/lib/email'

const savedManager = process.env.MANAGER_EMAIL
const savedSite = process.env.NEXT_PUBLIC_SITE_URL

beforeEach(() => {
  sendStub.mockReset()
  sendStub.mockResolvedValue({ data: { id: 'e1' }, error: null })
  process.env.MANAGER_EMAIL = 'office@example.com'
  delete process.env.NEXT_PUBLIC_SITE_URL
})

afterEach(() => {
  if (savedManager === undefined) delete process.env.MANAGER_EMAIL
  else process.env.MANAGER_EMAIL = savedManager
  if (savedSite === undefined) delete process.env.NEXT_PUBLIC_SITE_URL
  else process.env.NEXT_PUBLIC_SITE_URL = savedSite
})

describe('sendGnetNewPartnerAlert (D-03)', () => {
  it('sends nothing when MANAGER_EMAIL is not set', async () => {
    delete process.env.MANAGER_EMAIL
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1', accountName: 'Acme', bookingReference: 'PRG-1' })
    expect(sendStub).not.toHaveBeenCalled()
  })

  it('sends one plain-text mail with the fixed subject and the UI-SPEC body', async () => {
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1', accountName: 'Acme Travel', bookingReference: 'PRG-20990510-AAAAAA' })
    expect(sendStub).toHaveBeenCalledTimes(1)
    const mail = sendStub.mock.calls[0][0] as Record<string, unknown>
    expect(mail.subject).toBe('New GNet partner account')
    expect(mail.to).toEqual(['office@example.com'])
    expect(mail.replyTo).toBe('office@example.com')
    expect(mail.from).toBe('PRESTIGO System <bookings@rideprestigo.com>')
    expect(mail).not.toHaveProperty('html')
    const text = mail.text as string
    expect(text).toContain('A reservation from a new GNet partner account was accepted.')
    expect(text).toContain('Account number: ACC-1')
    expect(text).toContain('Account name: Acme Travel')
    expect(text).toContain('First booking: PRG-20990510-AAAAAA')
    expect(text).toContain('Nothing is blocked')
    expect(text).toContain('Review it here: https://rideprestigo.com/admin/gnet/partners')
  })

  it('says "not sent" when the partner gave no account name', async () => {
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1', accountName: null, bookingReference: 'PRG-1' })
    expect((sendStub.mock.calls[0][0] as { text: string }).text).toContain('Account name: not sent')
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1', accountName: '   ', bookingReference: 'PRG-1' })
    expect((sendStub.mock.calls[1][0] as { text: string }).text).toContain('Account name: not sent')
  })

  it('uses the site URL from the environment, trimmed', async () => {
    process.env.NEXT_PUBLIC_SITE_URL = ' https://example.test\n'
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1', accountName: 'Acme', bookingReference: 'PRG-1' })
    expect((sendStub.mock.calls[0][0] as { text: string }).text).toContain('Review it here: https://example.test/admin/gnet/partners')
  })

  it('keeps partner values on one line each, so a hostile value cannot add a line or a header', async () => {
    await sendGnetNewPartnerAlert({ accountNumber: 'ACC-1\r\nBcc: evil@example.com', accountName: 'Acme\nInjected: yes', bookingReference: 'PRG-1' })
    const mail = sendStub.mock.calls[0][0] as { text: string; subject: string }
    expect(mail.subject).toBe('New GNet partner account')
    const lines = mail.text.split('\n')
    expect(lines.filter((l) => l.startsWith('Bcc:') || l.startsWith('Injected:'))).toEqual([])
  })

  it('resolves without throwing when Resend throws or answers an error', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    sendStub.mockRejectedValueOnce(new Error('resend down for ACC-SECRET'))
    await expect(sendGnetNewPartnerAlert({ accountNumber: 'ACC-SECRET', accountName: 'Secret Ltd', bookingReference: 'PRG-1' })).resolves.toBeUndefined()
    sendStub.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'bad' } })
    await expect(sendGnetNewPartnerAlert({ accountNumber: 'ACC-SECRET', accountName: 'Secret Ltd', bookingReference: 'PRG-1' })).resolves.toBeUndefined()
    const logged = spy.mock.calls.map((c) => JSON.stringify(c)).join('\n')
    expect(logged).not.toContain('ACC-SECRET')
    expect(logged).not.toContain('Secret Ltd')
    spy.mockRestore()
  })
})
