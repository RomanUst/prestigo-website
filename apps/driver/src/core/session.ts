// Who is signed in on this phone (APP-01).
//
// The token and the driver's address are one record in the phone's protected
// store. Only the server ends a session (401 for the token in use) or the
// driver himself; no fault of a store or a network does.
import { createBox, type TextStore, type Watched } from './ports'

export type SessionState =
  | { phase: 'loading' }
  /** ended: the server closed the session, the driver did not sign out himself. */
  | { phase: 'signed_out'; ended: boolean }
  | { phase: 'signed_in'; email: string }

const SESSION_KEY = 'session'
const INSTALLED_KEY = 'installed'

interface SessionRecord {
  token: string
  email: string
}

export interface SessionPorts {
  /** The protected store. On an iPhone it survives the removal of the app. */
  secure: TextStore
  /** The normal store. It goes with the app, so it tells a fresh install. */
  plain: TextStore
  /** Tells the server. Its answer does not matter: the phone is cleared either way. */
  tellServer(token: string): Promise<unknown>
  /** Deletes the rides. Called before the state changes. */
  clearRides(): Promise<void>
  /** Deletes the unsent actions: only when the driver signs out himself or the app is new. */
  clearQueue(): Promise<void>
}

export interface Session extends Watched<SessionState> {
  token(): string | null
  restore(): Promise<void>
  signIn(token: string, email: string): Promise<void>
  signOut(): Promise<void>
  handleUnauthorized(token: string): Promise<void>
}

/** One address in one form, as the server compares it. */
export function sameAddress(email: string): string {
  return email.trim().toLowerCase()
}

function readRecord(text: string | null): SessionRecord | null {
  if (text === null) return null
  try {
    const value = JSON.parse(text) as Partial<SessionRecord> | null
    if (typeof value?.token !== 'string' || value.token === '' || typeof value.email !== 'string') return null
    return { token: value.token, email: value.email }
  } catch {
    return null
  }
}

async function quietly(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work()
    return true
  } catch {
    return false
  }
}

export function createSession(ports: SessionPorts): Session {
  const state = createBox<SessionState>({ phase: 'loading' })
  let current: SessionRecord | null = null
  let restoring: Promise<void> | null = null

  async function removeOldInstall(): Promise<void> {
    let marker: string | null
    try {
      marker = await ports.plain.get(INSTALLED_KEY)
    } catch {
      // A store that cannot be read says nothing about a fresh install.
      return
    }
    if (marker !== null) return
    const clean = (await quietly(() => ports.secure.remove(SESSION_KEY))) && (await quietly(ports.clearQueue))
    if (clean) await quietly(() => ports.plain.set(INSTALLED_KEY, '1'))
  }

  async function restore(): Promise<void> {
    await removeOldInstall()
    let record: SessionRecord | null = null
    try {
      record = readRecord(await ports.secure.get(SESSION_KEY))
    } catch {
      record = null
    }
    // A sign-in that was faster than the store wins.
    if (state.get().phase !== 'loading') return
    if (record === null) {
      state.set({ phase: 'signed_out', ended: false })
      return
    }
    current = record
    state.set({ phase: 'signed_in', email: record.email })
  }

  /** Forgets the session on the phone. The token is out of use from the first line on. */
  async function forget(ended: boolean): Promise<void> {
    current = null
    await quietly(() => ports.secure.remove(SESSION_KEY))
    await quietly(ports.clearRides)
    if (!ended) await quietly(ports.clearQueue)
    if (current === null) state.set({ phase: 'signed_out', ended })
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    token: () => current?.token ?? null,
    restore() {
      restoring ??= restore()
      return restoring
    },
    async signIn(token, email) {
      const record = { token, email: sameAddress(email) }
      current = record
      // When the store fails the driver still works, and signs in again after the next start.
      await quietly(() => ports.secure.set(SESSION_KEY, JSON.stringify(record)))
      if (current === record) state.set({ phase: 'signed_in', email: record.email })
    },
    async signOut() {
      const token = current?.token
      const told = token === undefined ? undefined : quietly(() => ports.tellServer(token))
      await forget(false)
      void told
    },
    async handleUnauthorized(token) {
      if (current?.token !== token) return
      await forget(true)
    },
  }
}
