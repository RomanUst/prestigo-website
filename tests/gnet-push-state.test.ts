// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  GNET_CHAIN_CODES,
  GNET_PUSH_CODES,
  GNET_TERMINAL_CODES,
  GNET_PUSH_MAX_AUTO_RETRIES,
  GNET_PUSH_RETRY_SECONDS,
  GNET_PUSH_LEASE_SECONDS,
  GNET_PUSH_WATCHDOG_SECONDS,
  GNET_PRICE_CURRENCY,
  gnetChainRank,
  isGnetChainCode,
  isGnetTerminalCode,
  isGnetPriceBearing,
  DECLINE_REASON_CODES,
  DECLINE_REASONS,
  DECLINE_REASON_LABELS,
  DECLINE_COMMENT_MAX,
  sanitizeDeclineComment,
  declineProviderNote,
  partnerVersusOursLine,
  exchangeClosedLine,
  REFUSED_CANCEL_TEXT,
  gnetPushMarkers,
  GNET_PUSH_MARKER_LABELS,
  type GnetPushSummary,
} from '@/lib/gnet-push-state'
import { GNET_HTTP_TIMEOUT_MS, GNET_STATUS_PUSH_MAX_MS } from '@/lib/gnet-client'
import { GNET_TOKEN_TIMEOUT_MS, GNET_UPSTASH_TIMEOUT_MS } from '@/lib/gnet-token'

describe('push codes and ranks', () => {
  it('lists ten push codes in the documented order', () => {
    expect([...GNET_PUSH_CODES]).toEqual([
      'CONFIRMED', 'ASSIGNED', 'EN_ROUTE', 'ON_LOCATION', 'PASSENGER_ON_BOARD', 'COMPLETE', 'CLOSE',
      'CANCEL', 'REJECT', 'NO_SHOW',
    ])
    expect(GNET_PUSH_CODES).toHaveLength(10)
    expect([...GNET_CHAIN_CODES]).toHaveLength(7)
    expect([...GNET_TERMINAL_CODES]).toEqual(['CANCEL', 'REJECT', 'NO_SHOW', 'CLOSE'])
  })

  it('ranks the chain 1..7 and gives null off the chain', () => {
    expect(gnetChainRank('CONFIRMED')).toBe(1)
    expect(gnetChainRank('CLOSE')).toBe(7)
    expect(gnetChainRank('CANCEL')).toBeNull()
    expect(gnetChainRank('REJECT')).toBeNull()
    expect(gnetChainRank('garbage')).toBeNull()
  })

  it('classifies chain, terminal and price-bearing codes', () => {
    expect(isGnetChainCode('ASSIGNED')).toBe(true)
    expect(isGnetChainCode('CANCEL')).toBe(false)
    expect(isGnetChainCode(7)).toBe(false)
    expect(isGnetTerminalCode('CLOSE')).toBe(true)
    expect(isGnetTerminalCode('REJECT')).toBe(true)
    expect(isGnetTerminalCode('ASSIGNED')).toBe(false)
    expect(isGnetPriceBearing('CLOSE')).toBe(true)
    expect(isGnetPriceBearing('CONFIRMED')).toBe(true)
    expect(isGnetPriceBearing('NO_SHOW')).toBe(false)
    expect(isGnetPriceBearing('CANCEL')).toBe(false)
    expect(isGnetPriceBearing('REJECT')).toBe(false)
  })

  it('exports the retry constants and the price currency', () => {
    expect(GNET_PUSH_MAX_AUTO_RETRIES).toBe(5)
    expect(GNET_PUSH_RETRY_SECONDS).toBe(60)
    expect(GNET_PRICE_CURRENCY).toBe('EUR')
  })
})

describe('the lease covers the worst-case send (WR-03)', () => {
  it('keeps the retry cadence: first attempt plus five retries, one minute apart (D-10, D-20)', () => {
    expect(GNET_PUSH_RETRY_SECONDS).toBe(60)
    expect(GNET_PUSH_MAX_AUTO_RETRIES).toBe(5)
    expect(GNET_PUSH_WATCHDOG_SECONDS).toBe(60)
  })

  it('is 150 seconds', () => {
    expect(GNET_PUSH_LEASE_SECONDS).toBe(150)
  })

  it('one pushGnetStatus call is bounded: 3 POSTs, 3 token fetches (Gateway then Core, each written to Upstash), 1 cache read', () => {
    expect(GNET_STATUS_PUSH_MAX_MS).toBe(
      3 * GNET_HTTP_TIMEOUT_MS + 3 * (2 * GNET_TOKEN_TIMEOUT_MS + GNET_UPSTASH_TIMEOUT_MS) + GNET_UPSTASH_TIMEOUT_MS,
    )
    expect(GNET_STATUS_PUSH_MAX_MS).toBe(102_000)
  })

  it('is longer than the worst case plus 30 seconds for the Supabase reads of the send context', () => {
    expect(GNET_PUSH_LEASE_SECONDS * 1000).toBeGreaterThanOrEqual(GNET_STATUS_PUSH_MAX_MS + 30_000)
  })
})

describe('decline vocabulary', () => {
  it('has the same five keys in codes, phrases and labels', () => {
    const codes = [...DECLINE_REASON_CODES]
    expect(codes).toEqual(['no_vehicle', 'outside_area', 'class_unavailable', 'too_late', 'other'])
    expect(Object.keys(DECLINE_REASONS).sort()).toEqual([...codes].sort())
    expect(Object.keys(DECLINE_REASON_LABELS).sort()).toEqual([...codes].sort())
  })

  it('sanitizeDeclineComment collapses whitespace and trims', () => {
    expect(sanitizeDeclineComment('  a\r\nb\tc  ')).toBe('a b c')
  })

  it('sanitizeDeclineComment cuts to 300 characters', () => {
    const out = sanitizeDeclineComment('x'.repeat(400))
    expect(DECLINE_COMMENT_MAX).toBe(300)
    expect(out).toHaveLength(300)
  })

  it('sanitizeDeclineComment gives null for blank or non-string input', () => {
    expect(sanitizeDeclineComment('   ')).toBeNull()
    expect(sanitizeDeclineComment('')).toBeNull()
    expect(sanitizeDeclineComment(null)).toBeNull()
    expect(sanitizeDeclineComment(42)).toBeNull()
    expect(sanitizeDeclineComment({})).toBeNull()
  })

  it('sanitizeDeclineComment removes control characters', () => {
    expect(sanitizeDeclineComment('a\u0000b\u0007c\u007Fd\u001Fe')).toBe('abcde')
    expect(sanitizeDeclineComment('\u0000\u0001')).toBeNull()
  })

  it('declineProviderNote is the phrase alone without a comment', () => {
    expect(declineProviderNote('no_vehicle', null)).toBe('We have no vehicle available for the requested time.')
    expect(declineProviderNote('other', '   ')).toBe('We are unable to serve this reservation.')
  })

  it('declineProviderNote appends the comment after one space', () => {
    expect(declineProviderNote('too_late', 'Please rebook.')).toBe(
      'The reservation reached us too late to serve it. Please rebook.',
    )
  })
})

// == Phase 97 plan 08: display helpers ================================================================================

function summary(over: Partial<GnetPushSummary> = {}): GnetPushSummary {
  return {
    furthestDelivered: null,
    lastDelivered: null,
    failed: null,
    refusedCancel: null,
    waiting: 0,
    exchangeClosed: null,
    declined: null,
    awaitingClose: false,
    closeRequested: false,
    closePrefillEur: null,
    canResend: false,
    correctableUntil: null,
    correctionOpen: false,
    ...over,
  }
}

describe('partnerVersusOursLine (D-05)', () => {
  it('says what the partner has when it is ahead of the booking', () => {
    expect(partnerVersusOursLine('EN_ROUTE', 'assigned')).toBe('Partner has EN_ROUTE, we show Assigned')
    expect(partnerVersusOursLine('PASSENGER_ON_BOARD', 'confirmed')).toBe(
      'Partner has PASSENGER_ON_BOARD, we show Confirmed',
    )
  })

  it('is null when the partner is behind or level', () => {
    expect(partnerVersusOursLine('ASSIGNED', 'en_route')).toBeNull()
    expect(partnerVersusOursLine('ASSIGNED', 'assigned')).toBeNull()
  })

  it('is null for CLOSE (it is not a trip step) and for nothing delivered', () => {
    expect(partnerVersusOursLine('CLOSE', 'completed')).toBeNull()
    expect(partnerVersusOursLine(null, 'assigned')).toBeNull()
  })

  it('is null when the booking status is off the chain', () => {
    expect(partnerVersusOursLine('ASSIGNED', 'cancelled')).toBeNull()
    expect(partnerVersusOursLine('ASSIGNED', 'pending')).toBeNull()
  })
})

describe('exchangeClosedLine (D-17)', () => {
  it('names the last code and the date', () => {
    const line = exchangeClosedLine({ code: 'CLOSE', at: '2026-12-18T10:00:00Z' })
    expect(line.startsWith('Exchange with the partner is closed: last code CLOSE, ')).toBe(true)
    expect(line).toContain('2026-12-18')
  })

  it('a null code reads that no code was sent', () => {
    expect(exchangeClosedLine({ code: null, at: '2026-12-18T10:00:00Z' }).startsWith(
      'Exchange with the partner is closed: no code was sent, ',
    )).toBe(true)
  })

  it('formats the date with the caller formatter', () => {
    expect(exchangeClosedLine({ code: 'CLOSE', at: '2026-12-18T10:00:00Z' }, () => '18 Dec')).toBe(
      'Exchange with the partner is closed: last code CLOSE, 18 Dec',
    )
  })
})

describe('refused cancel text and list markers', () => {
  it('REFUSED_CANCEL_TEXT is the D-19 sentence', () => {
    expect(REFUSED_CANCEL_TEXT).toBe('GNet refused the cancel. The partner must cancel the trip on their side.')
  })

  it('markers come in the documented order', () => {
    const s = summary({
      failed: { code: 'ASSIGNED', at: null, error: null, nextAttemptAt: null, retriesLeft: 3, exhausted: false },
      refusedCancel: { at: null, error: null },
      awaitingClose: true,
      declined: { reasonCode: 'other', comment: null, at: '2026-12-18T10:00:00Z' },
    })
    expect(gnetPushMarkers(s)).toEqual(['push_failed', 'cancel_refused', 'awaiting_close', 'declined'])
  })

  it('no summary and an empty summary give no markers', () => {
    expect(gnetPushMarkers(null)).toEqual([])
    expect(gnetPushMarkers(undefined)).toEqual([])
    expect(gnetPushMarkers(summary())).toEqual([])
  })

  it('only the set conditions give markers', () => {
    expect(gnetPushMarkers(summary({ awaitingClose: true }))).toEqual(['awaiting_close'])
  })

  it('labels', () => {
    expect(GNET_PUSH_MARKER_LABELS).toEqual({
      push_failed: 'GNet push failed',
      cancel_refused: 'GNet refused cancel',
      awaiting_close: 'Awaiting close',
      declined: 'Declined by us',
    })
  })
})
