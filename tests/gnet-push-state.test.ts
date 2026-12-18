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
