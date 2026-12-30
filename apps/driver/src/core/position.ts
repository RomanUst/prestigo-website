// The position of the car during a partner trip (APP-08). The rules are those of
// the web trip screen (useDriverPosition.ts).
//
// Only while the trip screen is shown and the trip is on the way or at the
// pickup. One fix is held, in memory, and dropped on every stop. No place goes
// into the state, to the phone's storage or into a log.
import {
  POSITION_ANSWER_WORDS,
  POSITION_INTERVAL_MS,
  POSITION_MAX_FIX_AGE_MS,
  positionRequestSchema,
  type ActiveTrip,
  type PositionRequest,
  type PositionResponse,
} from '../../../../shared/driver-api'
import { createBox, type Watched } from './ports'
import { isGone, isSessionEnd, type ApiResult } from './result'

/** 'off': nothing to say. The other words are the lines of the trip screen. */
export type PositionState =
  | 'off'
  | 'starting'
  | 'sharing'
  | 'waiting'
  | 'denied'
  | 'unavailable'
  | 'paused'
  | 'offline'

export interface Fix {
  lat: number
  lng: number
  accuracy: number | null
  /** How old the fix is when it arrives. */
  ageMs: number
}

export type PhoneFault = 'denied' | 'failed'

export interface PositionPorts {
  /** Reports every new fix until the returned function is called. */
  watch(onFix: (fix: Fix) => void, onFault: (fault: PhoneFault) => void): () => void
  /** One fresh fix. May take any time and may fail. */
  freshFix(): Promise<Fix | PhoneFault>
  send(body: PositionRequest): Promise<ApiResult<PositionResponse>>
  now(): number
  /** 0 to 1. */
  random(): number
  /** The server ended the sharing. closed: not at this stage. unavailable: not on this trip. gone: the ride is not the driver's. */
  onEnd(reason: 'closed' | 'unavailable' | 'gone'): void
}

export interface PositionEngine extends Watched<PositionState> {
  /** The trip screen is in front and the app is open, or not. Nothing is read or sent before the first `true`. */
  setShown(shown: boolean): void
  /** For good: the last fix and every timer are gone. */
  stop(): void
}

export const JITTER_MS = 3_000
export const FRESH_AGE_MS = 20_000
export const FRESH_FIX_CAP_MS = 12_000
export const FIRST_FIX_LIMIT_MS = 60_000
export const WAIT_RETRY_MS = 5_000
export const WAIT_RETRIES = 6
/** Answers in a row without an accepted position before the line changes. */
const RUN_LIMIT = 2

/** Whether the app may ask for and send the position now. */
export function sharesPosition(trip: Pick<ActiveTrip, 'positionSharing' | 'status'>): boolean {
  return trip.positionSharing && (trip.status === 'en_route' || trip.status === 'on_location')
}

type Off = 'denied' | 'unavailable'
type Answer = (typeof POSITION_ANSWER_WORDS)[number] | 'gone' | 'session' | 'skipped' | 'lost'

function readAnswer(result: ApiResult<PositionResponse>): Answer {
  if (result.kind === 'ok') return POSITION_ANSWER_WORDS.find(word => word === result.data.status) ?? 'lost'
  if (isSessionEnd(result)) return 'session'
  if (isGone(result)) return 'gone'
  if (result.kind === 'refused' || (result.kind === 'busy' && result.limited)) return 'skipped'
  return 'lost'
}

interface Sample {
  lat: number
  lng: number
  accuracy: number
  at: number
}

export function createPositionEngine(ports: PositionPorts): PositionEngine {
  const state = createBox<PositionState>('off')
  let stopped = false
  let shown = false
  let started = false
  let sample: Sample | null = null

  let endWatch: (() => void) | null = null
  /** Raised with every watch: a late call of an old one changes nothing. */
  let watchTurn = 0
  let watchGaveFix = false
  let endFresh: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  /** The minute in which a first usable fix has to come. */
  let minute: ReturnType<typeof setTimeout> | null = null

  /** A fix has started the send loop; a refusal of Location ends it. */
  let looping = false
  let denied = false
  let busy = false
  let errorsInRow = 0
  /** An answer to a request from before a give-up must not overwrite the state. */
  let gaveUp = 0
  let noPosition = false
  let sendNow = false

  /** The phone's state the office knows about; forgotten once a position is accepted. */
  let reported: Off | null = null
  let toReport: Off | null = null
  let sending: Off | null = null
  let unsent: Off | null = null

  let accepted = false
  let waits = 0
  let refused = 0
  let waitRetries = 0

  function clearTimer(): void {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  function clearMinute(): void {
    if (minute !== null) clearTimeout(minute)
    minute = null
  }

  function stopWatch(): void {
    watchTurn += 1
    const end = endWatch
    endWatch = null
    end?.()
  }

  function halt(): void {
    if (stopped) return
    stopped = true
    clearTimer()
    clearMinute()
    stopWatch()
    endFresh?.()
    sample = null
    state.set('off')
  }

  /** The answers that end the sharing; true when this was one of them. */
  function endsOn(answer: Answer): boolean {
    if (answer === 'session') {
      halt()
      return true
    }
    if (answer !== 'closed' && answer !== 'unavailable' && answer !== 'gone') return false
    halt()
    ports.onEnd(answer)
    return true
  }

  function giveUp(off: Off): void {
    gaveUp += 1
    denied = off === 'denied'
    noPosition = true
    sendNow = false
    sample = null
    state.set(off)
    if (reported === off) return
    reported = off
    toReport = off
    unsent = null
    void run(false)
  }

  function fault(kind: PhoneFault): void {
    if (stopped) return
    if (kind === 'denied') {
      // With the loop off the only timer is the repeat of a report: it goes on.
      if (looping) clearTimer()
      looping = false
      clearMinute()
      giveUp('denied')
      return
    }
    errorsInRow += 1
    if (errorsInRow >= RUN_LIMIT) giveUp('unavailable')
  }

  function keep(fix: Fix): boolean {
    const { lat, lng, accuracy } = fix
    const age = Math.max(0, Math.round(fix.ageMs))
    if (stopped || accuracy === null) return false
    if (!positionRequestSchema.safeParse({ lat, lng, accuracy, ageMs: age }).success) return false
    clearMinute()
    sample = { lat, lng, accuracy, at: ports.now() - age }
    errorsInRow = 0
    denied = false
    noPosition = false
    // A report that the office has not taken is out of date now; a later failure is told again.
    if (reported === (toReport ?? unsent ?? sending)) reported = null
    toReport = null
    unsent = null
    return true
  }

  function onFix(fix: Fix): void {
    // With nothing held the first usable fix goes at once.
    const due = noPosition || sample === null
    if (!keep(fix) || (looping && !due)) return
    looping = true
    sendNow = due
    void run(true)
  }

  function startWatch(): void {
    stopWatch()
    errorsInRow = 0
    watchGaveFix = false
    const mine = watchTurn
    endWatch = ports.watch(
      fix => {
        if (mine !== watchTurn) return
        watchGaveFix = true
        onFix(fix)
      },
      kind => {
        if (mine === watchTurn) fault(kind)
      },
    )
    // Answered at once with a fault that ended everything.
    if (mine !== watchTurn) stopWatch()
  }

  // Approximate positions raise no fault: time is what tells them apart. Only shown time counts.
  function awaitFirstFix(): void {
    clearMinute()
    minute = setTimeout(() => {
      minute = null
      // After a refusal a silent watch proves nothing.
      if (!denied || watchGaveFix) giveUp('unavailable')
    }, FIRST_FIX_LIMIT_MS)
  }

  /** One fresh fix. Never rejects; a failed or silent one counts like a fault of the watch. */
  function readFresh(): Promise<void> {
    return new Promise(resolve => {
      let settled = false
      const done = (kind?: PhoneFault) => {
        if (settled) return
        settled = true
        clearTimeout(cap)
        endFresh = null
        if (kind !== undefined) fault(kind)
        resolve()
      }
      // While the minute runs, the minute decides: the cap only ends this read.
      const cap = setTimeout(() => done(minute === null ? 'failed' : undefined), FRESH_FIX_CAP_MS)
      endFresh = () => done()
      ports.freshFix().then(
        answer => {
          if (settled) return
          if (typeof answer === 'string') return done(answer)
          keep(answer)
          done()
        },
        () => done('failed'),
      )
    })
  }

  async function ask(body: PositionRequest): Promise<Answer> {
    try {
      return readAnswer(await ports.send(body))
    } catch {
      return 'lost'
    }
  }

  /** Only `accepted` takes a report; anything else keeps it for the next try. The line stays as it is. */
  async function sendReport(off: Off): Promise<void> {
    toReport = null
    sending = off
    const answer = await ask({ state: off })
    sending = null
    if (stopped || endsOn(answer) || answer === 'accepted') return
    if (reported === off && toReport === null) unsent = off
  }

  /** Sends the newest fix. Returns the time to the next one when it is not the normal one. */
  async function sendPosition(): Promise<number | undefined> {
    if (sample === null || ports.now() - sample.at > FRESH_AGE_MS) await readFresh()
    const current = sample as Sample | null
    if (stopped || !looping || !shown || current === null) return undefined
    const ageMs = Math.max(0, ports.now() - current.at)
    if (ageMs > POSITION_MAX_FIX_AGE_MS) {
      if (minute === null) giveUp('unavailable')
      else sample = null
      return undefined
    }

    const before = gaveUp
    sendNow = false
    const answer = await ask({ lat: current.lat, lng: current.lng, accuracy: current.accuracy, ageMs })
    if (stopped || endsOn(answer) || gaveUp !== before) return undefined
    if (answer === 'lost') {
      // The office may have taken it: a later failure of the phone is told again.
      reported = null
      state.set('offline')
    } else if (answer === 'skipped') {
      refused += 1
      if (refused >= RUN_LIMIT) state.set('offline')
    } else if (answer === 'accepted') {
      accepted = true
      waits = 0
      refused = 0
      reported = null
      unsent = null
      state.set('sharing')
    } else if (answer === 'wait') {
      waits += 1
      const retry = !accepted && waitRetries < WAIT_RETRIES
      // One wait after an accepted position is the server's own pacing.
      const paced = accepted && waits < RUN_LIMIT && refused < RUN_LIMIT
      state.set(retry ? 'starting' : paced ? 'sharing' : 'waiting')
      if (retry) {
        waitRetries += 1
        return WAIT_RETRY_MS
      }
    }
    return undefined
  }

  function schedule(delay = POSITION_INTERVAL_MS + ports.random() * JITTER_MS): void {
    clearTimer()
    if (stopped || !shown) return
    timer = setTimeout(() => {
      timer = null
      void run(true)
    }, delay)
  }

  /** The one place where requests are made, so there is never more than one on its way. */
  async function run(positionDue: boolean): Promise<void> {
    if (stopped || busy || !shown) return
    busy = true
    if (positionDue && unsent !== null) {
      toReport ??= unsent
      unsent = null
    }
    let sent = false
    let reportSent = false
    let delay: number | undefined
    try {
      while (!stopped && shown) {
        if (toReport !== null) {
          reportSent = true
          await sendReport(toReport)
        } else if (looping && (sendNow || (!sent && (positionDue || timer === null)))) {
          sendNow = false
          sent = true
          clearTimer()
          delay = await sendPosition()
        } else {
          break
        }
      }
    } finally {
      busy = false
      if (looping ? sent || timer === null : unsent !== null && (reportSent || timer === null)) schedule(delay)
    }
  }

  function show(): void {
    if (!started) {
      started = true
      state.set('starting')
      awaitFirstFix()
    } else {
      // A fix from before the pause that is too old says nothing about the phone now.
      if (sample !== null && ports.now() - sample.at > POSITION_MAX_FIX_AGE_MS) sample = null
      if (denied || !noPosition) awaitFirstFix()
      const line = state.get()
      if (line === 'sharing' || line === 'offline') state.set('paused')
    }
    startWatch()
    void run(true)
  }

  function hide(): void {
    clearMinute()
    clearTimer()
    stopWatch()
    endFresh?.()
  }

  return {
    get: state.get,
    subscribe: state.subscribe,
    setShown(next) {
      if (stopped || next === shown) return
      shown = next
      if (next) show()
      else hide()
    },
    stop: halt,
  }
}
