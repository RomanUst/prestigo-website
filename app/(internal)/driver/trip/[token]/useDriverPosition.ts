'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  POSITION_ANSWERS,
  POSITION_FRESH_FIX_AGE_MS,
  POSITION_MAX_FIX_AGE_MS,
  POSITION_SEND_INTERVAL_MS,
  POSITION_SEND_JITTER_MS,
  isPositionWindowStatus,
  isUsableFix,
  type PositionAnswer,
  type PositionBody,
  type PositionOffState,
} from '@/lib/gnet-position-rules'

/**
 * The phone side of the position feed (Phase 101): the only code of the app that watches the phone's position. It
 * does nothing at all unless it is enabled and the trip is on its way. It keeps the newest fix only, in memory, and
 * drops it on every stop. No coordinate goes into state or into a console line.
 *
 * Foreground only. While the page is shown it sends the newest fix at once and then every 30 seconds plus a random
 * part, one request at a time. A browser reports a new position only after a significant move, so a car that stands
 * gets one fresh fix whenever the stored one is older than 20 seconds.
 *
 * It makes its own requests to the position path only and shares nothing with the trip's steps.
 *
 * The hook gives up, and tells dispatch why without a place, on a refusal of Location, on two errors in a row, after a
 * minute without a usable fix (from the start, and again from every return to the screen) and when the held fix has
 * grown too old to send. After a refusal that minute ends in `unavailable` only if the new watch gave a fix, however
 * coarse; a silent one leaves `denied`. Only shown time counts against the phone: errors a hidden page gets are not
 * counted, the minute does not run while the page is hidden, a fix too old to send on a return is dropped without
 * giving up, and while the minute runs neither the age of the held fix nor the cap on a fresh read gives up. A report
 * is repeated at the pace of the send loop until the route answers `accepted`, the phone has a usable fix again, or the
 * hook stops; a repeat reads nothing from the phone.
 *
 * What the state says. `off`: not enabled, outside the window, or stopped. `starting`: no position accepted yet and
 * nothing known to be wrong. `sharing`: the server accepts the positions. `waiting`: the phone has a position and the
 * server does not pass it on yet. `denied`, `unavailable`: the phone refused Location, or has no usable position.
 * `paused`: the screen came back after sharing. `offline`: the server gave no usable answer, or refuses the sends.
 *
 * Two counts run since the last accepted position, and only an accepted position resets them: the `wait` answers and
 * the refused sends (a lost answer changes neither). One refused send leaves the state, the second gives `offline`. A
 * `wait` sets the state whatever it was: `starting` while a short retry follows, `sharing` for the first one after an
 * accepted position (the server's pacing), else `waiting`. The first usable fix after a give-up is sent at once.
 */

export type DriverPositionState =
  | 'off'
  | 'starting'
  | 'sharing'
  | 'waiting'
  | 'denied'
  | 'unavailable'
  | 'paused'
  | 'offline'

/** How many answers in a row without an accepted position it takes before the line stops reading as before. */
const RUN_LIMIT = 2
const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 }
const FRESH_FIX_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 8_000, maximumAge: 0 }
/** The browser's own timeout starts only after a permission prompt is answered, so the one-shot has its own cap. */
const FRESH_FIX_CAP_MS = 12_000
const REQUEST_CAP_MS = 10_000
/** A cold receiver refines its first coarse fix within seconds; a minute without a usable one is a phone that cannot share. */
const FIRST_FIX_LIMIT_MS = 60_000
/** "On my way" usually reaches the partner a few seconds after the tap: the first position does not wait 30 s. */
const WAIT_RETRY_MS = 5_000
const WAIT_RETRIES = 6
/** GeolocationPositionError codes. */
const PERMISSION_DENIED = 1
const POSITION_UNAVAILABLE = 2
const TIMEOUT = 3

/** The route's word, or what happened instead of one: `skipped` is a refused send, `lost` is no usable answer. */
type Answer = PositionAnswer | 'invalid_token' | 'skipped' | 'lost'

interface Sample {
  lat: number
  lng: number
  accuracy: number
  /** The phone's own clock when the fix arrived. Only an age is ever sent. */
  at: number
}

/** A browser call that fails or is missing must never break the screen. */
function quietly(call: () => unknown): void {
  try {
    void Promise.resolve(call()).catch(() => {})
  } catch {
    // nothing to do
  }
}

async function readAnswer(response: Response): Promise<Answer> {
  if (response.status >= 500) return 'lost'
  if (response.status === 200) {
    const { status } = (await response.json()) as { status?: unknown }
    return POSITION_ANSWERS.find((word) => word === status) ?? 'lost'
  }
  if (response.status !== 400) return 'skipped'
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  return body?.error === 'invalid_token' ? 'invalid_token' : 'skipped'
}

export function useDriverPosition({
  token,
  enabled,
  status,
}: {
  token: string
  enabled: boolean
  status: string | null | undefined
}): { state: DriverPositionState } {
  const router = useRouter()
  const active = enabled && isPositionWindowStatus(status)
  const [state, setState] = useState<DriverPositionState>('off')
  const sampleRef = useRef<Sample | null>(null)
  /** The token `unavailable` or `invalid_token` was given for: no new attempt for it while the component lives. */
  const stoppedTokenRef = useRef<string | null>(null)

  // One effect owns the whole life of an activation; its cleanup is the stop.
  useEffect(() => {
    if (!active || stoppedTokenRef.current === token) return
    let stopped = false
    let watchId: number | null = null
    let lock: WakeLockSentinel | null = null
    /** A fix has started the send loop; a refusal of Location ends it. */
    let looping = false
    /** Location is refused, as far as the phone has told us. */
    let denied = false
    let busy = false
    let timer: ReturnType<typeof setTimeout> | null = null
    /** Runs after the watch is registered, until a usable fix or a refusal of Location. */
    let startTimer: ReturnType<typeof setTimeout> | null = null
    /** The watch registered last has delivered a fix, usable or not. */
    let watchGaveFix = false
    let abortRequest: (() => void) | null = null
    let endFreshFix: (() => void) | null = null
    let errorsInRow = 0
    /** How often the phone has given up: an answer to a request sent before that must not overwrite the state. */
    let gaveUp = 0
    /** The phone state dispatch already knows about; forgotten once a position is accepted. */
    let reported: PositionOffState | null = null
    let toReport: PositionOffState | null = null
    /** A report on its way, and one the route has not taken: once more after the send interval, or on an event. */
    let sending: PositionOffState | null = null
    let unsent: PositionOffState | null = null
    let accepted = false
    /** `wait` answers and refused sends since the last accepted position, which alone resets both. */
    let waits = 0
    let refused = 0
    let waitRetries = 0
    /** The phone gave up and has given no usable fix since. */
    let noPosition = false
    /** The first fix after a give-up is due at once, after the request on its way if there is one. */
    let sendNow = false

    const hidden = () => document.visibilityState === 'hidden'
    /** What a hidden page gets says nothing about the phone; a refusal of Location is true whenever it comes. */
    const tellsAboutPhone = (code: number) => code === PERMISSION_DENIED || !hidden()

    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer)
      timer = null
    }

    const clearStartTimer = () => {
      if (startTimer !== null) clearTimeout(startTimer)
      startTimer = null
    }

    const releaseLock = () => {
      const held = lock
      lock = null
      if (held) quietly(() => held.release())
    }

    // The browser releases the lock whenever the page is hidden, so it is asked for again on every return.
    const askLock = () => {
      quietly(() =>
        navigator.wakeLock?.request('screen').then((granted) => {
          if (stopped) return granted.release()
          lock = granted
        }),
      )
    }

    const stopWatch = () => {
      const id = watchId
      watchId = null
      if (id !== null) quietly(() => navigator.geolocation.clearWatch(id))
    }

    const halt = () => {
      if (stopped) return
      stopped = true
      clearTimer()
      clearStartTimer()
      stopWatch()
      releaseLock()
      abortRequest?.()
      endFreshFix?.()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      sampleRef.current = null
    }

    /** The answers that end the sharing; true when this was one of them. */
    const stopOn = (answer: Answer) => {
      if (answer !== 'closed' && answer !== 'unavailable' && answer !== 'invalid_token') return false
      if (answer !== 'closed') stoppedTokenRef.current = token
      halt()
      setState('off')
      if (answer === 'invalid_token') router.refresh()
      return true
    }

    const phoneGaveUp = (off: PositionOffState) => {
      gaveUp += 1
      denied = off === 'denied'
      noPosition = true
      sendNow = false
      sampleRef.current = null
      setState(off)
      if (reported === off) return
      reported = off
      toReport = off
      unsent = null
      void run(false)
    }

    const phoneError = (code: number) => {
      if (stopped) return
      if (code === PERMISSION_DENIED) {
        // The send loop's timer ends with the loop. With the loop off the only timer is the repeat of a report the route
        // has not taken: a further refusal reports nothing new, so it must neither end that repeat nor put it off.
        if (looping) clearTimer()
        looping = false
        clearStartTimer()
        phoneGaveUp('denied')
        return
      }
      errorsInRow += 1
      if (errorsInRow >= 2) phoneGaveUp('unavailable')
    }

    const keep = ({ coords }: GeolocationPosition) => {
      const { latitude: lat, longitude: lng, accuracy } = coords
      if (stopped || !isUsableFix({ lat, lng, accuracy })) return false
      clearStartTimer()
      sampleRef.current = { lat, lng, accuracy, at: Date.now() }
      errorsInRow = 0
      denied = false
      noPosition = false
      // A report the route has not taken is out of date now; dispatch may not know it, so a later failure is new.
      if (reported === (toReport ?? unsent ?? sending)) reported = null
      toReport = null
      unsent = null
      return true
    }

    const onFix = (position: GeolocationPosition) => {
      // Read before `keep`, which changes both. With nothing held (a give-up, or a fix too old to use after a pause) the
      // first usable fix is due at once.
      const due = noPosition || sampleRef.current === null
      if (!keep(position) || (looping && !due)) return
      looping = true
      sendNow = due
      void run(true)
    }

    const startWatch = () => {
      stopWatch()
      errorsInRow = 0
      watchGaveFix = false
      try {
        if (!navigator.geolocation) return phoneGaveUp('unavailable')
        watchId = navigator.geolocation.watchPosition(
          (position) => {
            watchGaveFix = true
            onFix(position)
          },
          (error) => {
            if (tellsAboutPhone(error.code)) phoneError(error.code)
          },
          WATCH_OPTIONS,
        )
      } catch {
        phoneGaveUp('unavailable')
      }
    }

    // A phone that only ever gives approximate positions raises no error: time is what tells it apart. Only shown time
    // counts: no minute runs while the page is hidden, and every return starts a whole one.
    const awaitFirstFix = () => {
      clearStartTimer()
      if (hidden()) return
      startTimer = setTimeout(() => {
        startTimer = null
        // After a refusal a silent watch proves nothing, the permission question may still be open: only a fix, however
        // coarse, shows that Location is allowed again and that the refusal is no longer the reason.
        if (!hidden() && (!denied || watchGaveFix)) phoneGaveUp('unavailable')
      }, FIRST_FIX_LIMIT_MS)
    }

    /** One fresh fix. Never rejects; a failed or silent one counts like a watch error. */
    const freshFix = () =>
      new Promise<void>((resolve) => {
        let settled = false
        const done = (errorCode?: number) => {
          if (settled) return
          settled = true
          clearTimeout(cap)
          endFreshFix = null
          if (errorCode !== undefined) phoneError(errorCode)
          resolve()
        }
        // Silence while the page is hidden says nothing about the phone: no position is given to a hidden page. And while
        // the minute runs, the minute decides: the cap only ends this read.
        const cap = setTimeout(() => done(hidden() || startTimer !== null ? undefined : TIMEOUT), FRESH_FIX_CAP_MS)
        endFreshFix = () => done()
        try {
          navigator.geolocation.getCurrentPosition(
            (position) => {
              if (!settled) keep(position)
              done()
            },
            (error) => done(tellsAboutPhone(error.code) ? error.code : undefined),
            FRESH_FIX_OPTIONS,
          )
        } catch {
          done(POSITION_UNAVAILABLE)
        }
      })

    const post = async (body: PositionBody): Promise<Answer> => {
      const controller = new AbortController()
      const cap = setTimeout(() => controller.abort(), REQUEST_CAP_MS)
      abortRequest = () => {
        clearTimeout(cap)
        controller.abort()
      }
      try {
        const response = await fetch(`/api/driver/trip/${token}/position`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        })
        return await readAnswer(response)
      } catch {
        return 'lost'
      } finally {
        clearTimeout(cap)
        abortRequest = null
      }
    }

    // The answer to a report never changes the state, except to stop. Only `accepted` takes it: anything else, also
    // `wait` (the report was not stored), keeps it for the next try.
    const sendReport = async (off: PositionOffState) => {
      toReport = null
      sending = off
      const answer = await post({ state: off })
      sending = null
      if (stopped || stopOn(answer) || answer === 'accepted') return
      // Not when the phone has meanwhile recovered or failed in another way.
      if (reported === off && toReport === null) unsent = off
    }

    /** Sends the newest fix. Returns the delay to the next send when it is not the normal one. */
    const sendPosition = async (): Promise<number | undefined> => {
      const stored = sampleRef.current
      if (!stored || Date.now() - stored.at > POSITION_FRESH_FIX_AGE_MS) await freshFix()
      const sample = sampleRef.current
      if (stopped || !looping || hidden() || !sample) return
      const { lat, lng, accuracy, at } = sample
      const ageMs = Math.max(0, Date.now() - at)
      // The phone answers but has given nothing the route would take for too long: it has no position. While the minute
      // runs, part of that age is time the page was hidden: the fix is only dropped and the minute decides.
      if (ageMs > POSITION_MAX_FIX_AGE_MS) {
        if (startTimer === null) phoneGaveUp('unavailable')
        else sampleRef.current = null
        return
      }

      const gaveUpBefore = gaveUp
      // The newest fix goes now, also one that arrived while the fresh one was awaited.
      sendNow = false
      const answer = await post({ lat, lng, accuracy, ageMs })
      if (stopped || stopOn(answer) || gaveUp !== gaveUpBefore) return
      // The server may have taken this position: what it holds is unknown, so the same failure later is reported again.
      if (answer === 'lost') {
        reported = null
        setState('offline')
      }
      // One refused send is skipped; a run of them means the office is not taking positions.
      if (answer === 'skipped') {
        refused += 1
        if (refused >= RUN_LIMIT) setState('offline')
      }
      if (answer === 'accepted') {
        accepted = true
        waits = 0
        refused = 0
        reported = null
        unsent = null
        setState('sharing')
      }
      // The phone has a position and our server does not pass it on yet. Whatever the line said before is out of date.
      if (answer === 'wait') {
        waits += 1
        const retry = !accepted && waitRetries < WAIT_RETRIES
        // One wait after an accepted position is the server's own pacing: a position passed moments ago. Not so after
        // a run of refused sends, when nothing has passed for a while.
        const paced = accepted && waits < RUN_LIMIT && refused < RUN_LIMIT
        setState(retry ? 'starting' : paced ? 'sharing' : 'waiting')
        if (retry) {
          waitRetries += 1
          return WAIT_RETRY_MS
        }
      }
    }

    // A chain of single timers, not an interval: the random part is drawn again every time, so two trips that started
    // in the same second do not keep meeting at the partner.
    const schedule = (delay = POSITION_SEND_INTERVAL_MS + Math.random() * POSITION_SEND_JITTER_MS) => {
      clearTimer()
      if (stopped) return
      timer = setTimeout(() => {
        timer = null
        if (hidden()) schedule()
        else void run(true)
      }, delay)
    }

    /** The one place requests are made from, so there is never more than one on its way. Nothing while hidden. */
    const run = async (positionDue: boolean) => {
      if (stopped || busy || hidden()) return
      busy = true
      if (positionDue && unsent) {
        toReport ??= unsent
        unsent = null
      }
      let sent = false
      let reportSent = false
      let delay: number | undefined
      try {
        while (!stopped && !hidden()) {
          if (toReport) {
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
        // The next run belongs to the position loop or, while that is off, to a report the route has not taken.
        if (looping ? sent || timer === null : unsent !== null && (reportSent || timer === null)) schedule(delay)
      }
    }

    const onVisibility = () => {
      // Hidden time is not the phone's: the minute stops and starts again on the return.
      if (hidden()) return clearStartTimer()
      askLock()
      errorsInRow = 0
      if (denied) {
        // The driver may be back from the phone settings. The only moment the watch is registered again: a timer
        // would show the permission prompt over and over on a phone set to ask every time. Location may now be allowed
        // and still give only approximate positions, which raise no error: the minute runs again.
        awaitFirstFix()
        startWatch()
      } else {
        // A fix from before the pause that is too old to send is dropped; it says nothing about the phone now.
        const held = sampleRef.current
        if (held && Date.now() - held.at > POSITION_MAX_FIX_AGE_MS) sampleRef.current = null
        // A phone that has not given up gets a whole shown minute, also for a held fix that grows too old within it.
        if (!noPosition) awaitFirstFix()
        // Only what was being shared can have been paused.
        setState((now) => (now === 'sharing' || now === 'offline' ? 'paused' : now))
      }
      void run(true)
    }
    const onOnline = () => void run(true)

    setState('starting')
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)
    askLock()
    awaitFirstFix()
    startWatch()

    return () => {
      halt()
      setState('off')
    }
  }, [token, active, router])

  return { state: active ? state : 'off' }
}
