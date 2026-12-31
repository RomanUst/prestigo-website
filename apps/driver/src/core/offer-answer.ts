// Accepting and declining an offer (APP-02). An answer is not queued (D-10):
// the dialog stays open and the driver tries again. The repeat keeps its id,
// so the server runs it once.
import type { ActionResponse, Offer, OfferRespond } from '../../../../shared/driver-api'
import { S } from '../strings'
import { createBox, type Watched } from './ports'
import { isSessionEnd, type ApiResult } from './result'

type Answer = OfferRespond['action']

export interface OfferAnswerState {
  dialog: { offer: Offer; answer: Answer } | null
  sending: boolean
  error: string | null
  banner: { tone: 'ok' | 'info' | 'warn'; text: string; openRideId: string | null } | null
  /** Answered here or changed by the office: hidden before the next list comes. */
  gone: readonly string[]
}

export interface OfferAnswers extends Watched<OfferAnswerState> {
  ask(offer: Offer, answer: Answer): void
  cancel(): void
  confirm(): Promise<void>
  clearBanner(): void
  /** The session is over: nothing of it stays, and a late answer changes nothing. */
  reset(): void
}

const EMPTY: OfferAnswerState = { dialog: null, sending: false, error: null, banner: null, gone: [] }

export function createOfferAnswers(ports: {
  respond(assignmentId: string, body: OfferRespond): Promise<ApiResult<ActionResponse>>
  newId(): string
  now(): number
  /** The server's lists have changed. */
  onChanged(): void
}): OfferAnswers {
  const box = createBox<OfferAnswerState>(EMPTY)
  const taps = new Map<string, { id: string; at: number }>()
  let turn = 0
  const change = (patch: Partial<OfferAnswerState>) => box.set({ ...box.get(), ...patch })

  return {
    get: box.get,
    subscribe: box.subscribe,
    ask(offer, answer) {
      if (!box.get().sending) change({ dialog: { offer, answer }, error: null, banner: null })
    },
    cancel() {
      if (!box.get().sending) change({ dialog: null, error: null })
    },
    async confirm() {
      const { dialog, sending } = box.get()
      if (dialog === null || sending) return
      const { offer, answer } = dialog
      const key = `${offer.assignmentId} ${answer}`
      const tap = taps.get(key) ?? { id: ports.newId(), at: ports.now() }
      taps.set(key, tap)
      const mine = turn
      change({ sending: true, error: null })
      const result = await ports.respond(offer.assignmentId, {
        action: answer,
        actionId: tap.id,
        tapAgeMs: Math.max(0, ports.now() - tap.at),
      })
      if (mine !== turn) return

      if (result.kind === 'offline' || (result.kind === 'busy' && !result.limited)) {
        return change({ sending: false, error: S.offers.failed })
      }
      if (result.kind === 'busy') {
        return change({
          sending: false, dialog: null, banner: { tone: 'warn', text: S.common.tooManyTaps, openRideId: null },
        })
      }
      // Final for this id: another tap is a new answer.
      taps.delete(key)
      if (isSessionEnd(result)) return change({ sending: false, dialog: null })
      const gone = [...box.get().gone, offer.assignmentId]
      if (result.kind === 'ok') {
        const accepted = answer === 'accepted'
        change({
          sending: false,
          dialog: null,
          gone,
          banner: accepted
            ? { tone: 'ok', text: S.offers.accepted, openRideId: offer.assignmentId }
            : { tone: 'info', text: S.offers.declined, openRideId: null },
        })
      } else if (result.status === 409 || result.status === 404) {
        change({ sending: false, dialog: null, gone, banner: { tone: 'info', text: S.offers.gone, openRideId: null } })
      } else {
        return change({ sending: false, error: S.offers.failed })
      }
      ports.onChanged()
    },
    clearBanner: () => change({ banner: null }),
    reset() {
      turn += 1
      taps.clear()
      box.set(EMPTY)
    },
  }
}
