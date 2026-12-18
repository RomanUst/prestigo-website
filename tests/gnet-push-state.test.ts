// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  GNET_CHAIN_CODES,
  GNET_PUSH_CODES,
  GNET_TERMINAL_CODES,
  GNET_PUSH_MAX_AUTO_RETRIES,
  GNET_PUSH_RETRY_SECONDS,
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
} from '@/lib/gnet-push-state'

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
