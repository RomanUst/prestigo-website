// The app without screens: every part of src/core put together. The phone's own
// parts come in through the ports, so the tests run the same wiring.
import type {
  ActionResponse,
  AlertData,
  ClientInfo,
  MeResponse,
  Offer,
  PositionRequest,
  RidesPastResponse,
  RidesUpcomingResponse,
  TripResponse,
} from '../../../../shared/driver-api'
import {
  TAP_WAIT_MS,
  alertTarget,
  createRegistration,
  createSeen,
  readAlert,
  type AlertTarget,
  type AlertsPhone,
} from './alerts'
import { createApi } from './api'
import { createFeed, type Feed } from './feed'
import type { HelpChat } from './help-chat'
import { createOfferAnswers } from './offer-answer'
import { createOutbox, type Entry } from './outbox'
import { pragueDay } from './prague'
import { createBox, type FetchPort, type ListedTextStore, type TextStore } from './ports'
import type { ApiResult } from './result'
import { createRidesStore } from './rides-store'
import { createSession } from './session'
import { createSignInForm } from './sign-in-form'
import { withAnswer } from './trip-actions'
import { createVersionGate } from './version'

export interface DriverAppPorts {
  fetch: FetchPort
  baseUrl: string
  client: ClientInfo | null
  /** The protected store of the phone. */
  secure: TextStore
  /** The normal store: goes with the app. */
  plain: TextStore
  /** The store of the rides: goes with the app and into no backup. */
  rides: ListedTextStore
  /** The part of the phone that shows alerts. */
  alerts: AlertsPhone
  newId(): string
  now(): number
  /** Milliseconds that only grow, whatever happens to the time of the phone. */
  clock(): number
}

export type DriverApp = ReturnType<typeof createDriverApp>

/** What the trip screen shows after the server took a tap, before the next answer comes. */
function afterTap(shown: TripResponse, entry: Entry, answer: ActionResponse, now: number): TripResponse {
  if (shown.trip) return { ...shown, trip: withAnswer(shown.trip, entry.tap, answer, now) }
  if (shown.closed?.cash && entry.tap.type === 'confirm_cash') {
    return { ...shown, closed: { ...shown.closed, cash: { ...shown.closed.cash, state: 'settled' } } }
  }
  return shown
}

const LAST_TAP_KEY = 'last-alert-tap'

export function createDriverApp(ports: DriverAppPorts) {
  const { now } = ports
  const version = createVersionGate(ports.client?.appVersion ?? null)
  const rides = createRidesStore({ store: ports.rides, now })

  const api = createApi({
    fetch: ports.fetch,
    baseUrl: ports.baseUrl,
    client: ports.client,
    token: () => session.token(),
    onUnauthorized: token => void session.handleUnauthorized(token),
    onMinimumVersion: version.note,
  })

  const outbox = createOutbox({
    store: ports.secure,
    send: api.tripAction,
    newId: ports.newId,
    now,
    onTaken: (entry, answer) => void taken(entry, answer),
    onRefused: entry => changed(entry.assignmentId),
  })

  const session = createSession({
    secure: ports.secure,
    plain: ports.plain,
    tellServer: api.signOut,
    clearRides: rides.clear,
    clearQueue: outbox.clear,
  })

  // --- Alerts --------------------------------------------------------------------

  const registration = createRegistration({
    phone: ports.alerts,
    now,
    signedIn: () => session.get().phase === 'signed_in',
    // Without the details of the build there is nothing to register.
    send: async pushToken =>
      ports.client === null ? { kind: 'offline' } : api.registerDevice({ ...ports.client, pushToken }),
  })
  const seen = createSeen({ send: api.alertSeen, clock: ports.clock, now })

  /** The alert the driver tapped, until its screen is open. `late`: nobody was signed in at that moment. */
  const tap = createBox<{ alert: AlertData | null; late: boolean } | null>(null)

  // --- What the screens show ---------------------------------------------------

  let ahead = false
  /** Loads the next trips before the driver opens them, so that they open without a connection. */
  async function loadAhead(mark: number, data: RidesUpcomingResponse): Promise<void> {
    if (ahead) return
    ahead = true
    try {
      for (const id of await rides.tripsToLoad(data)) {
        if (mark !== rides.mark()) return
        const answer = await api.trip(id)
        if (answer.kind === 'busy' || answer.kind === 'offline') return
        await rides.takeTripAnswer(mark, id, answer)
      }
    } catch {
      // The store said no: the trips open with a connection only.
    } finally {
      ahead = false
    }
  }

  const upcoming = createFeed<RidesUpcomingResponse>({
    now,
    saved: rides.readUpcoming,
    async load() {
      const mark = rides.mark()
      const answer = await api.ridesUpcoming()
      if (answer.kind === 'ok') {
        await rides.saveUpcoming(mark, answer.data).catch(() => undefined)
        void loadAhead(mark, answer.data)
      }
      return answer
    },
  })

  const offers = createFeed<Offer[]>({
    now,
    load: seen.timed(async () => {
      const answer = await api.offers()
      return answer.kind === 'ok' ? { kind: 'ok', data: answer.data.offers } : answer
    }),
  })

  const me = createFeed<MeResponse>({ now, load: api.me })

  const months = new Map<string, Feed<RidesPastResponse>>()
  /** Past rides of one month ('YYYY-MM'), or of the current one. In memory only. */
  function past(month: string | null): Feed<RidesPastResponse> {
    const key = month ?? ''
    const known = months.get(key)
    if (known) return known
    const feed = createFeed<RidesPastResponse>({ now, load: () => api.ridesPast(month) })
    months.set(key, feed)
    return feed
  }

  const trips = new Map<string, Feed<TripResponse>>()
  function trip(assignmentId: string): Feed<TripResponse> {
    const known = trips.get(assignmentId)
    if (known) return known
    const feed = createFeed<TripResponse>({
      now,
      async saved() {
        const kept = await rides.readTrip(assignmentId)
        return kept && { savedAt: kept.savedAt, data: { kind: 'active', trip: kept.data } }
      },
      load: seen.timed(async () => {
        const mark = rides.mark()
        const answer = await api.trip(assignmentId)
        await rides.takeTripAnswer(mark, assignmentId, answer).catch(() => undefined)
        return answer
      }),
    })
    trips.set(assignmentId, feed)
    return feed
  }

  // --- After an answer ---------------------------------------------------------

  function changed(assignmentId: string): void {
    void trips.get(assignmentId)?.refresh(true)
    void upcoming.refresh(true)
  }

  /** The saved copy follows too: without a connection the trip never shows a step that was already taken. */
  async function taken(entry: Entry, answer: ActionResponse): Promise<void> {
    const { assignmentId, tap } = entry
    trips.get(assignmentId)?.update(shown => afterTap(shown, entry, answer, now()))
    try {
      const mark = rides.mark()
      const kept = await rides.readTrip(assignmentId)
      if (kept !== null) {
        const over = tap.type === 'step' && tap.step === 'completed'
        const data: TripResponse = over ? { kind: 'closed' } : { kind: 'active', trip: withAnswer(kept.data, tap, answer, now()) }
        await rides.takeTripAnswer(mark, assignmentId, { kind: 'ok', data })
      }
    } catch {
      // The next answer of the server is written instead.
    }
    changed(assignmentId)
  }

  const answers = createOfferAnswers({
    respond: api.respond,
    newId: ports.newId,
    now,
    onChanged() {
      void offers.refresh(true)
      void upcoming.refresh(true)
    },
  })

  // --- Life of the app -----------------------------------------------------------

  async function refresh(): Promise<void> {
    if (session.get().phase !== 'signed_in') return
    registration.retry()
    void seen.flush()
    await Promise.all([offers.refresh(), upcoming.refresh()])
  }

  function forgetScreens(): void {
    for (const feed of [upcoming, offers, me, ...months.values(), ...trips.values()]) feed.reset()
    months.clear()
    trips.clear()
    answers.reset()
    registration.reset()
    seen.reset()
  }

  /**
   * Opens what the driver tapped, once he is signed in. What it opens is asked from the server, and a connection that
   * is too slow does not hold him up.
   */
  async function openTapped(go: (target: AlertTarget) => void): Promise<void> {
    const mine = tap.get()
    if (mine === null || session.get().phase !== 'signed_in') return
    const { alert } = mine
    if (alert !== null && alert.alertId !== null) seen.opened(alert.alertId)
    let target: AlertTarget = { to: 'rides' }
    if (alert !== null && alert.assignmentId !== null) {
      const feed = trip(alert.assignmentId)
      await Promise.race([feed.refresh(true), new Promise(resolve => setTimeout(resolve, TAP_WAIT_MS))])
      target = alertTarget(alert, feed.get(), mine.late)
    }
    // Another tap, or a sign-out, came in between. When the server has just ended the session, the tap waits for the
    // next sign-in.
    if (tap.get() !== mine || session.token() === null) return
    tap.set(null)
    go(target)
  }

  let signedInAs: string | null = null
  session.subscribe(() => {
    const state = session.get()
    if (state.phase === 'signed_in') {
      if (signedInAs !== null && signedInAs !== state.email) forgetScreens()
      signedInAs = state.email
      void outbox.start(state.email)
      void registration.sync(true)
      void refresh()
    } else if (state.phase === 'signed_out') {
      // Also at a start without a session: nothing of an earlier one may stay.
      void rides.clear().catch(() => undefined)
      signedInAs = null
      outbox.pause()
      forgetScreens()
      const waiting = tap.get()
      if (waiting !== null && !waiting.late) tap.set({ ...waiting, late: true })
    }
  })

  return {
    session,
    outbox,
    outdated: version.outdated,
    upcoming,
    offers,
    answers,
    me,
    past,
    trip,
    refresh,
    alerts: {
      /** Whether this phone gets alerts. */
      state: registration as Pick<typeof registration, 'get' | 'subscribe'>,
      turnOn: registration.turnOn,
      /** The phone got another push token. */
      tokenChanged: () => void registration.sync(true),
      shown: seen.shown,
      /** An alert came while the app is open: what it is about is read again. */
      arrived(data: unknown): void {
        if (session.get().phase !== 'signed_in') return
        void offers.refresh(true)
        const id = readAlert(data)?.assignmentId
        if (id) changed(id)
        else void upcoming.refresh(true)
      },
      tap: tap as Pick<typeof tap, 'get' | 'subscribe'>,
      /** `key`: this one alert on this phone. Android hands over an old tap again when it starts the app anew. */
      async tapped(data: unknown, key: string): Promise<void> {
        const signedOut = () => session.get().phase === 'signed_out'
        const before = signedOut()
        if ((await ports.plain.get(LAST_TAP_KEY).catch(() => null)) === key) return
        await ports.plain.set(LAST_TAP_KEY, key).catch(() => undefined)
        tap.set({ alert: readAlert(data), late: before || signedOut() })
      },
      openTapped,
    },
    signInForm: () =>
      createSignInForm({
        requestCode: api.requestCode,
        verifyCode: api.verifyCode,
        onSignedIn: session.signIn,
        now,
      }),
    /**
     * Asks the office to delete the account. The day on which the office got the request, or null when it did not go
     * through: it is not kept and sent later, so the driver has to know.
     */
    async askDeletion(): Promise<string | null> {
      const answer = await api.askDeletion()
      return answer.kind === 'ok' && answer.data.ok ? pragueDay(answer.data.requestedAt) : null
    },
    /**
     * The chat with the office, about a ride when one is given. A ride that is no longer the driver's is left out: the
     * driver may ask about just that. null: there is no chat now.
     */
    async helpChat(assignmentId: string | null): Promise<HelpChat | null> {
      let answer = await api.help(assignmentId)
      if (assignmentId !== null && answer.kind === 'refused' && answer.code === 'not_available') answer = await api.help(null)
      return answer.kind === 'ok' && answer.data.enabled ? answer.data : null
    },
    sendPosition: (assignmentId: string, body: PositionRequest): Promise<ApiResult<{ status: string }>> =>
      api.position(assignmentId, body),
    /** Once, when the app starts. Rides that are too old go before anything can be read. */
    async start(): Promise<void> {
      await rides.purge().catch(() => undefined)
      void api.meta()
      await session.restore()
    },
    /** The app came back to the front. */
    async returned(): Promise<void> {
      await rides.purge().catch(() => undefined)
      void api.meta()
      outbox.retry()
      // The driver may come from the settings of the phone.
      void registration.sync()
      await refresh()
    },
  }
}
