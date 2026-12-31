/** Phase 105 plan 02 (APP-01, APP-10): the session on the phone and the supported version. */
import { describe, expect, it, vi } from 'vitest'
import { createSession } from '@/apps/driver/src/core/session'
import { createVersionGate } from '@/apps/driver/src/core/version'
import { fakeStore } from './fixtures/driver-app/core'

const KEPT = JSON.stringify({ token: 'old', email: 'driver@example.com' })

function setup(secureData: Record<string, string> = {}, plainData: Record<string, string> = { installed: '1' }) {
  const secure = fakeStore(secureData)
  const plain = fakeStore(plainData)
  const tellServer = vi.fn(async () => undefined as unknown)
  const clearRides = vi.fn(async () => undefined)
  const clearQueue = vi.fn(async () => undefined)
  const session = createSession({ secure, plain, tellServer, clearRides, clearQueue })
  return { session, secure, plain, tellServer, clearRides, clearQueue }
}

describe('restore', () => {
  it('starts in loading and finds the kept session', async () => {
    const { session, clearQueue } = setup({ session: KEPT })
    expect(session.get()).toEqual({ phase: 'loading' })
    await session.restore()
    expect(session.get()).toEqual({ phase: 'signed_in', email: 'driver@example.com' })
    expect(session.token()).toBe('old')
    expect(clearQueue).not.toHaveBeenCalled()
  })

  it.each([
    ['nothing kept', {}],
    ['not JSON', { session: '{' }],
    ['another form', { session: '{"token":5}' }],
    ['null', { session: 'null' }],
  ])('%s: signed out', async (_name, data) => {
    const { session } = setup(data as Record<string, string>)
    await session.restore()
    expect(session.get()).toEqual({ phase: 'signed_out', ended: false })
  })

  it('a fresh install removes the token and the actions an iPhone kept', async () => {
    const { session, secure, plain, clearQueue } = setup({ session: KEPT }, {})
    await session.restore()
    expect(session.get()).toEqual({ phase: 'signed_out', ended: false })
    expect(secure.data.size).toBe(0)
    expect(clearQueue).toHaveBeenCalledOnce()
    expect(plain.data.get('installed')).toBe('1')
  })

  it('a broken protected store leaves the driver signed out, not waiting', async () => {
    const { session, secure } = setup({ session: KEPT })
    secure.broken = true
    await session.restore()
    expect(session.get().phase).toBe('signed_out')
  })

  it('a broken normal store does not sign out', async () => {
    const { session, plain } = setup({ session: KEPT })
    plain.broken = true
    await session.restore()
    expect(session.get().phase).toBe('signed_in')
  })
})

describe('sign in and out', () => {
  it('keeps the token and one form of the address', async () => {
    const { session, secure } = setup()
    await session.restore()
    await session.signIn('new', ' Driver@Example.com ')
    expect(session.get()).toEqual({ phase: 'signed_in', email: 'driver@example.com' })
    expect(JSON.parse(secure.data.get('session')!)).toEqual({ token: 'new', email: 'driver@example.com' })
  })

  it('works for this start when the token cannot be kept', async () => {
    const { session, secure } = setup()
    await session.restore()
    secure.broken = true
    await session.signIn('new', 'driver@example.com')
    expect(session.token()).toBe('new')
  })

  it('of two sign-ins at once the last wins', async () => {
    const { session, secure } = setup()
    await session.restore()
    await Promise.all([session.signIn('one', 'one@example.com'), session.signIn('two', 'two@example.com')])
    expect(session.token()).toBe('two')
    expect(session.get()).toEqual({ phase: 'signed_in', email: 'two@example.com' })
    expect(secure.data.get('session')).toContain('two')
  })

  it('signs out without a connection and clears the phone first', async () => {
    const { session, secure, tellServer, clearRides, clearQueue } = setup({ session: KEPT })
    await session.restore()
    tellServer.mockImplementation(() => new Promise(() => undefined))
    const cleared: string[] = []
    session.subscribe(() => cleared.push(`${session.get().phase} ${clearRides.mock.calls.length}`))
    await session.signOut()
    expect(tellServer).toHaveBeenCalledExactlyOnceWith('old')
    expect(cleared).toEqual(['signed_out 1'])
    expect(clearQueue).toHaveBeenCalledOnce()
    expect(secure.data.size).toBe(0)
    expect(session.token()).toBeNull()
  })
})

describe('401', () => {
  it('ends the session, deletes the rides and keeps the unsent actions', async () => {
    const { session, clearRides, clearQueue } = setup({ session: KEPT })
    await session.restore()
    await session.handleUnauthorized('old')
    expect(session.get()).toEqual({ phase: 'signed_out', ended: true })
    expect(clearRides).toHaveBeenCalledOnce()
    expect(clearQueue).not.toHaveBeenCalled()
  })

  it('for an older token changes nothing', async () => {
    const { session, clearRides } = setup({ session: KEPT })
    await session.restore()
    await session.signIn('new', 'driver@example.com')
    await session.handleUnauthorized('old')
    expect(session.token()).toBe('new')
    expect(clearRides).not.toHaveBeenCalled()
  })
})

describe('version', () => {
  it('asks for an update below the minimum, and takes it back', () => {
    const gate = createVersionGate('1.9.0')
    gate.note('1.10.0')
    expect(gate.outdated.get()).toBe(true)
    gate.note('1.9.0')
    expect(gate.outdated.get()).toBe(false)
  })

  it.each([['1.0.0', 'soon'], [null, '9.0.0']])('never locks on what cannot be read (%s, %s)', (installed, minimum) => {
    const gate = createVersionGate(installed)
    gate.note(minimum)
    expect(gate.outdated.get()).toBe(false)
  })
})
