// The sign-in screen without the screen: e-mail, code, sign-in (APP-01).
import type { OkResponse, VerifyCodeResponse } from '../../../../shared/driver-api'
import { S } from '../strings'
import { createBox, type Watched } from './ports'
import type { ApiResult } from './result'

export const RESEND_MS = 30_000
/** Six digits send themselves after this pause. A longer code (the store reviewers' one) is typed past it. */
export const AUTO_SEND_MS = 700
const MAX_DIGITS = 10
const EMAIL = /^[^\s@]+@[^\s@]+$/

export interface SignInState {
  step: 'email' | 'code'
  email: string
  code: string
  busy: null | 'send' | 'resend' | 'verify'
  error: string | null
  resent: boolean
  /** Before this time no new code can be asked for. */
  resendAt: number
}

export interface SignInPorts {
  requestCode(email: string): Promise<ApiResult<OkResponse>>
  verifyCode(email: string, code: string): Promise<ApiResult<VerifyCodeResponse>>
  onSignedIn(token: string, email: string): Promise<void>
  now(): number
}

export interface SignInForm extends Watched<SignInState> {
  setEmail(value: string): void
  setCode(value: string): void
  send(): Promise<void>
  resend(): Promise<void>
  verify(): Promise<void>
  otherEmail(): void
  /** The screen is gone. */
  close(): void
}

export function canVerify(state: SignInState): boolean {
  return state.busy === null && state.code.length >= 6
}

/** '0:30', or null when a new code can be sent. */
export function resendClock(state: SignInState, now: number): string | null {
  // A clock that was set back does not make the driver wait longer.
  const left = Math.min(RESEND_MS, state.resendAt - now)
  if (left <= 0) return null
  const seconds = Math.ceil(left / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function createSignInForm(ports: SignInPorts): SignInForm {
  const box = createBox<SignInState>({
    step: 'email', email: '', code: '', busy: null, error: null, resent: false, resendAt: 0,
  })
  let auto: ReturnType<typeof setTimeout> | undefined
  let lastTried = ''
  const change = (patch: Partial<SignInState>) => box.set({ ...box.get(), ...patch })

  async function ask(kind: 'send' | 'resend'): Promise<void> {
    const { busy, email } = box.get()
    if (busy !== null || (kind === 'resend' && resendClock(box.get(), ports.now()) !== null)) return
    const address = email.trim()
    if (!EMAIL.test(address)) return change({ error: S.signIn.badEmail })
    clearTimeout(auto)
    change({ busy: kind, error: null, resent: false })
    const result = await ports.requestCode(address)
    if (result.kind === 'ok') {
      lastTried = ''
      change({ busy: null, step: 'code', code: '', resent: kind === 'resend', resendAt: ports.now() + RESEND_MS })
    } else {
      const error =
        result.kind === 'refused'
          ? S.signIn.badEmail
          : result.kind === 'busy' && result.limited
            ? S.signIn.limited
            : S.signIn.sendFailed
      change({ busy: null, error })
    }
  }

  async function verify(): Promise<void> {
    clearTimeout(auto)
    const state = box.get()
    if (state.step !== 'code' || !canVerify(state)) return
    lastTried = state.code
    const email = state.email.trim()
    change({ busy: 'verify', error: null, resent: false })
    const result = await ports.verifyCode(email, state.code)
    if (result.kind === 'ok') {
      await ports.onSignedIn(result.data.token, email)
      return change({ busy: null, code: '' })
    }
    // The digits stay: the driver can see and correct them.
    const error =
      result.kind === 'refused'
        ? result.code === 'code_expired'
          ? S.signIn.expired
          : S.signIn.wrong
        : result.kind === 'busy' && result.limited
          ? S.signIn.limited
          : S.signIn.verifyFailed
    change({ busy: null, error })
  }

  return {
    get: box.get,
    subscribe: box.subscribe,
    setEmail(email) {
      if (box.get().busy === null) change({ email, error: null })
    },
    setCode(value) {
      if (box.get().busy !== null) return
      clearTimeout(auto)
      const code = value.replace(/\D/g, '').slice(0, MAX_DIGITS)
      change({ code, error: null, resent: false })
      if (code.length === 6 && code !== lastTried) auto = setTimeout(() => void verify(), AUTO_SEND_MS)
    },
    send: () => ask('send'),
    resend: () => ask('resend'),
    verify,
    otherEmail() {
      if (box.get().busy !== null) return
      clearTimeout(auto)
      change({ step: 'email', code: '', error: null, resent: false })
    },
    close: () => clearTimeout(auto),
  }
}
