import { describe, expect, it, vi } from 'vitest'

import type { ActionResponse, OfferRespond } from '@/shared/driver-api'
import { offerRespondSchema } from '@/shared/driver-api'
import { createOfferAnswers } from '@/apps/driver/src/core/offer-answer'
import type { ApiResult } from '@/apps/driver/src/core/result'
import { S } from '@/apps/driver/src/strings'

const OFFER = {
  assignmentId: 'offer-1', pickupDate: '2027-01-10', dayLabel: 'Sun 10 Jan', time: '10:00', pickup: 'A', dropoff: 'B',
  firstName: 'Testa', vehicleLabel: 'First Class', feeLabel: '900 Kč', isTest: true,
}
const OK = { kind: 'ok', data: { ok: true } } as const
const OFFLINE = { kind: 'offline' } as const

function setup() {
  let ids = 0
  const clock = { now: 1_000 }
  const respond = vi.fn(async (_id: string, _body: OfferRespond): Promise<ApiResult<ActionResponse>> => OK)
  const onChanged = vi.fn()
  const answers = createOfferAnswers({
    respond,
    newId: () => `${++ids}1111111-1111-4111-8111-111111111111`,
    now: () => clock.now,
    onChanged,
  })
  return { answers, respond, onChanged, clock }
}

describe('answering an offer', () => {
  it('sends nothing before the question is confirmed', () => {
    const { answers, respond } = setup()
    answers.ask(OFFER, 'accepted')
    answers.cancel()
    expect(answers.get().dialog).toBeNull()
    expect(respond).not.toHaveBeenCalled()
  })

  it.each([
    ['accepted', 'ok', S.offers.accepted, OFFER.assignmentId],
    ['declined', 'info', S.offers.declined, null],
  ] as const)('%s: banner, card gone, lists read again', async (answer, tone, text, openRideId) => {
    const { answers, respond, onChanged } = setup()
    answers.ask(OFFER, answer)
    await answers.confirm()
    expect(offerRespondSchema.safeParse(respond.mock.calls[0][1]).success).toBe(true)
    expect(answers.get()).toMatchObject({ dialog: null, sending: false, gone: [OFFER.assignmentId], banner: { tone, text, openRideId } })
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it.each([409, 404])('%i: the offer is no longer there', async status => {
    const { answers, respond, onChanged } = setup()
    respond.mockResolvedValueOnce({ kind: 'refused', status, code: 'not_available', body: null })
    answers.ask(OFFER, 'accepted')
    await answers.confirm()
    expect(answers.get()).toMatchObject({ dialog: null, gone: [OFFER.assignmentId], banner: { tone: 'info', text: S.offers.gone } })
    expect(onChanged).toHaveBeenCalled()
  })

  it('too many taps: the question closes and the offer stays', async () => {
    const { answers, respond } = setup()
    respond.mockResolvedValueOnce({ kind: 'busy', limited: true, retryAfterMs: 1_000 })
    answers.ask(OFFER, 'accepted')
    await answers.confirm()
    expect(answers.get()).toMatchObject({ dialog: null, gone: [], banner: { tone: 'warn', text: S.common.tooManyTaps } })
  })

  it('no connection: the question stays, and the repeat keeps its id and gets older', async () => {
    const { answers, respond, clock } = setup()
    respond.mockResolvedValueOnce(OFFLINE)
    answers.ask(OFFER, 'accepted')
    await answers.confirm()
    expect(answers.get()).toMatchObject({ sending: false, error: S.offers.failed, dialog: { answer: 'accepted' } })
    clock.now += 4_000
    await answers.confirm()
    const [first, second] = respond.mock.calls.map(call => call[1])
    expect(second.actionId).toBe(first.actionId)
    expect([first.tapAgeMs, second.tapAgeMs]).toEqual([0, 4_000])
  })

  it('the other answer has another id', async () => {
    const { answers, respond } = setup()
    respond.mockResolvedValueOnce(OFFLINE)
    answers.ask(OFFER, 'accepted')
    await answers.confirm()
    answers.cancel()
    answers.ask(OFFER, 'declined')
    await answers.confirm()
    const [first, second] = respond.mock.calls.map(call => call[1])
    expect(second.actionId).not.toBe(first.actionId)
  })

  it('a double tap sends once, and the question cannot be closed meanwhile', async () => {
    const { answers, respond } = setup()
    answers.ask(OFFER, 'accepted')
    const both = [answers.confirm(), answers.confirm()]
    answers.cancel()
    expect(answers.get().dialog).not.toBeNull()
    await Promise.all(both)
    expect(respond).toHaveBeenCalledTimes(1)
  })

  it('after the sign-out a late answer changes nothing', async () => {
    const { answers, respond, onChanged } = setup()
    let finish = (_result: ApiResult<ActionResponse>) => undefined as void
    respond.mockReturnValueOnce(new Promise(resolve => (finish = resolve)))
    answers.ask(OFFER, 'accepted')
    const sent = answers.confirm()
    answers.reset()
    finish(OK)
    await sent
    expect(answers.get()).toEqual({ dialog: null, sending: false, error: null, banner: null, gone: [] })
    expect(onChanged).not.toHaveBeenCalled()
  })
})
