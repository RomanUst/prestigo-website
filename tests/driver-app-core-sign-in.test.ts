import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiResult } from '@/apps/driver/src/core/result'
import { AUTO_SEND_MS, RESEND_MS, canVerify, createSignInForm, resendClock } from '@/apps/driver/src/core/sign-in-form'
import { S } from '@/apps/driver/src/strings'

const OK = { kind: 'ok', data: { ok: true } } as const
const SIGNED_IN = { kind: 'ok', data: { token: 'example-token', expiresAt: '2027-01-01T00:00:00Z' } } as const
const refused = (code: string) => ({ kind: 'refused', status: 400, code, body: null }) as const
const LIMITED = { kind: 'busy', limited: true, retryAfterMs: null } as const
const FAULT = { kind: 'busy', limited: false, retryAfterMs: null } as const
const OFFLINE = { kind: 'offline' } as const

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2027-01-10T08:00:00Z') }))
afterEach(() => void vi.useRealTimers())

function setup() {
  const ports = {
    requestCode: vi.fn(async (): Promise<ApiResult<{ ok: boolean }>> => OK),
    verifyCode: vi.fn(async (): Promise<ApiResult<{ token: string; expiresAt: string }>> => SIGNED_IN),
    onSignedIn: vi.fn(async () => undefined),
    now: Date.now,
  }
  const form = createSignInForm(ports)
  const toCode = async () => {
    form.setEmail(' driver@example.com ')
    await form.send()
  }
  return { ports, form, toCode }
}

describe('the e-mail step', () => {
  it('asks for an address before anything is sent', async () => {
    const { form, ports } = setup()
    form.setEmail('nobody')
    await form.send()
    expect(form.get().error).toBe(S.signIn.badEmail)
    expect(ports.requestCode).not.toHaveBeenCalled()
  })

  it('goes on to the code, with the address trimmed', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    expect(ports.requestCode).toHaveBeenCalledWith('driver@example.com')
    expect(form.get()).toMatchObject({ step: 'code', busy: null, error: null, resent: false })
  })

  it.each([
    ['refused', refused('invalid_email'), S.signIn.badEmail],
    ['too many', LIMITED, S.signIn.limited],
    ['fault', FAULT, S.signIn.sendFailed],
    ['no connection', OFFLINE, S.signIn.sendFailed],
  ])('%s: stays and says why', async (_name, answer, text) => {
    const { form, ports, toCode } = setup()
    ports.requestCode.mockResolvedValueOnce(answer)
    await toCode()
    expect(form.get()).toMatchObject({ step: 'email', error: text, busy: null })
  })

  it('two taps make one request', async () => {
    const { form, ports } = setup()
    form.setEmail('driver@example.com')
    await Promise.all([form.send(), form.send()])
    expect(ports.requestCode).toHaveBeenCalledTimes(1)
  })
})

describe('the code step', () => {
  it('six digits send themselves', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    form.setCode('12 34-56')
    expect(ports.verifyCode).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(AUTO_SEND_MS)
    expect(ports.verifyCode).toHaveBeenCalledWith('driver@example.com', '123456')
    expect(ports.onSignedIn).toHaveBeenCalledWith('example-token', 'driver@example.com')
  })

  it('a pasted longer code waits for the button, and its first six digits are never sent', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    form.setCode('12345678')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(ports.verifyCode).not.toHaveBeenCalled()
    await form.verify()
    expect(ports.verifyCode.mock.calls).toEqual([['driver@example.com', '12345678']])
  })

  it('a longer code typed digit by digit is not sent at the sixth', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    for (let length = 1; length <= 8; length += 1) {
      form.setCode('12345678'.slice(0, length))
      await vi.advanceTimersByTimeAsync(400)
    }
    await vi.advanceTimersByTimeAsync(5_000)
    expect(ports.verifyCode).not.toHaveBeenCalled()
  })

  it('the button waits for six digits', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    form.setCode('12345')
    expect(canVerify(form.get())).toBe(false)
    await form.verify()
    expect(ports.verifyCode).not.toHaveBeenCalled()
  })

  it.each([
    ['wrong', refused('wrong_code'), S.signIn.wrong],
    ['expired', refused('code_expired'), S.signIn.expired],
    ['too many', LIMITED, S.signIn.limited],
    ['fault', FAULT, S.signIn.verifyFailed],
    ['no connection', OFFLINE, S.signIn.verifyFailed],
  ])('%s: says why, keeps the digits and does not send them again by itself', async (_name, answer, text) => {
    const { form, ports, toCode } = setup()
    await toCode()
    ports.verifyCode.mockResolvedValueOnce(answer)
    form.setCode('123456')
    await vi.advanceTimersByTimeAsync(AUTO_SEND_MS)
    expect(form.get()).toMatchObject({ error: text, code: '123456', busy: null })
    form.setCode('123456')
    await vi.advanceTimersByTimeAsync(AUTO_SEND_MS)
    expect(ports.verifyCode).toHaveBeenCalledTimes(1)
    expect(ports.onSignedIn).not.toHaveBeenCalled()
  })

  it('a new code can be asked for after 30 seconds', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    expect(resendClock(form.get(), Date.now())).toBe('0:30')
    await form.resend()
    expect(ports.requestCode).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(RESEND_MS)
    expect(resendClock(form.get(), Date.now())).toBeNull()
    await form.resend()
    expect(ports.requestCode).toHaveBeenCalledTimes(2)
    expect(form.get()).toMatchObject({ step: 'code', resent: true })
  })

  it('a clock that was set back does not lengthen the wait', async () => {
    const { form, toCode } = setup()
    await toCode()
    expect(resendClock(form.get(), Date.now() - 3_600_000)).toBe('0:30')
  })

  it('leaving the step or the screen stops the sending', async () => {
    const { form, ports, toCode } = setup()
    await toCode()
    form.setCode('123456')
    form.otherEmail()
    expect(form.get()).toMatchObject({ step: 'email', code: '' })
    await toCode()
    form.setCode('123456')
    form.close()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(ports.verifyCode).not.toHaveBeenCalled()
  })
})
