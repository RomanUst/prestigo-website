// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { stripUnsafeText } from '@/lib/gnet-farmin-schema'
import {
  CONTENT_LIMITS,
  GNET_CLIENT_PLACEHOLDERS,
  buildReservationContent,
  clampText,
  leadPassengerColumns,
} from '@/lib/gnet-reservation-content'
import { payloadWith, reservationPayload } from './helpers/gnet-reservation-payload'

describe('passengers (RECV-04)', () => {
  it('maps the three fixture passengers in order with names and two phones each', () => {
    const { passengers } = buildReservationContent(reservationPayload())
    expect(passengers).toHaveLength(3)
    expect(passengers.map((p) => p.first_name)).toEqual(['Anna', 'Boris', 'Clara'])
    expect(passengers[0]).toMatchObject({ first_name: 'Anna', middle_name: 'Maria', last_name: 'Novak' })
    for (const passenger of passengers) expect(passenger.phones).toHaveLength(2)
  })

  it('phoneNumber first, then phones[], exact duplicates dropped, first occurrence kept', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ phoneNumber: '+420 111', phones: [{ number: '+420 111' }, { number: '+420 222' }] }]
    })
    const [passenger] = buildReservationContent(payload).passengers
    expect(passenger.phones).toEqual(['+420 111', '+420 222'])
    expect(passenger.phone).toBe('+420 111')
  })

  it('the same number on two passengers stays on both', () => {
    const { passengers } = buildReservationContent(reservationPayload())
    expect(passengers[0].phones).toContain('+420 222 222 222')
    expect(passengers[2].phones).toContain('+420 222 222 222')
  })

  it('keeps phone text as sent apart from trimming: no case change, no normalisation', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ firstName: '  jOsé  ', phoneNumber: '  +420 (0) 111  ' }]
    })
    const [passenger] = buildReservationContent(payload).passengers
    expect(passenger.first_name).toBe('jOsé')
    expect(passenger.phone).toBe('+420 (0) 111')
  })

  it('slices to 50 passengers and 10 phones per passenger', () => {
    const payload = payloadWith((p) => {
      p.passengers = Array.from({ length: 60 }, (_, i) => ({
        firstName: `P${i}`,
        phones: Array.from({ length: 15 }, (_, j) => ({ number: `+4201${i}${j}` })),
      }))
    })
    const { passengers } = buildReservationContent(payload)
    expect(passengers).toHaveLength(CONTENT_LIMITS.passengers)
    expect(passengers[0].first_name).toBe('P0')
    expect(passengers[0].phones).toHaveLength(CONTENT_LIMITS.phonesPerPassenger)
  })

  it('zero passengers gives [] and the storage placeholders for the lead columns', () => {
    for (const edit of [(p: Record<string, unknown>) => delete p.passengers, (p: Record<string, unknown>) => { p.passengers = [] }]) {
      const content = buildReservationContent(payloadWith(edit))
      expect(content.passengers).toEqual([])
      expect(leadPassengerColumns(content)).toEqual({
        client_first_name: 'GNet',
        client_last_name: 'Partner',
        client_email: 'noreply@gnet.local',
        client_phone: 'unknown',
      })
    }
    expect(GNET_CLIENT_PLACEHOLDERS.email).toBe('noreply@gnet.local')
  })

  it('one passenger gives one row whose values are also the lead columns', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ firstName: 'Solo', lastName: 'Rider', email: 'solo@example.com', phoneNumber: '+49123' }]
    })
    const content = buildReservationContent(payload)
    expect(content.passengers).toHaveLength(1)
    expect(leadPassengerColumns(content)).toEqual({
      client_first_name: 'Solo',
      client_last_name: 'Rider',
      client_email: 'solo@example.com',
      client_phone: '+49123',
    })
  })

  it('a missing lead value falls back to its own placeholder only', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ firstName: 'Solo' }]
    })
    expect(leadPassengerColumns(buildReservationContent(payload))).toEqual({
      client_first_name: 'Solo',
      client_last_name: 'Partner',
      client_email: 'noreply@gnet.local',
      client_phone: 'unknown',
    })
  })

  it('clamps an overlong phone to 50 characters instead of failing', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ phoneNumber: '1'.repeat(120) }]
    })
    expect(buildReservationContent(payload).passengers[0].phone).toHaveLength(CONTENT_LIMITS.phone)
  })
})

describe('text safety (T-96-05)', () => {
  it('stripUnsafeText removes NUL and lone surrogates from nested strings and keeps a valid emoji pair', () => {
    const dirty = {
      a: 'x\u0000y',
      b: ['ok\uD800', { c: '\uDC00z' }],
      d: 'pair \u{1F600} kept',
      n: 5,
      t: true,
      nil: null,
    }
    expect(stripUnsafeText(dirty)).toEqual({
      a: 'xy',
      b: ['ok', { c: 'z' }],
      d: 'pair \u{1F600} kept',
      n: 5,
      t: true,
      nil: null,
    })
  })

  it('stripUnsafeText returns a copy and leaves the input untouched', () => {
    const input = { a: 'x\u0000' }
    const out = stripUnsafeText(input)
    expect(out).not.toBe(input)
    expect(input.a).toBe('x\u0000')
  })

  it('clampText clamps 120 emoji to 100 code points without a lone surrogate', () => {
    const clamped = clampText('\u{1F600}'.repeat(120), 100) as string
    expect(Array.from(clamped)).toHaveLength(100)
    expect(clamped.length).toBe(200)
    expect(stripUnsafeText(clamped)).toBe(clamped)
  })

  it('clampText: non-strings and blanks are null, CRLF becomes LF, ends are trimmed, inner spaces kept', () => {
    expect(clampText(undefined, 10)).toBeNull()
    expect(clampText(5, 10)).toBeNull()
    expect(clampText('  \n ', 10)).toBeNull()
    expect(clampText('  a\r\nb  c\r d  ', 20)).toBe('a\nb  c\n d')
  })

  it('a payload carrying NUL and a lone surrogate is mapped without them', () => {
    const payload = payloadWith((p) => {
      p.passengers = [{ firstName: 'An\u0000na\uD83D', lastName: 'No\uDE00vak' }]
    })
    const [passenger] = buildReservationContent(payload).passengers
    expect(passenger.first_name).toBe('Anna')
    expect(passenger.last_name).toBe('Novak')
  })
})
