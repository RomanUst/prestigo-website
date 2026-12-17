// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { GnetPayloadSchema, stripUnsafeText } from '@/lib/gnet-farmin-schema'
import {
  CONTENT_LIMITS,
  NOTE_SCOPES,
  noteScopeOf,
  GNET_CLIENT_PLACEHOLDERS,
  buildReservationContent,
  clampText,
  leadPassengerColumns,
} from '@/lib/gnet-reservation-content'
import {
  FIXTURE_ACCOUNT_NAME,
  FIXTURE_ACCOUNT_NUMBER,
  FIXTURE_VEHICLE_TYPE,
  payloadWith,
  reservationPayload,
} from './helpers/gnet-reservation-payload'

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

describe('schema widening (RECV-04, Pitfall 2)', () => {
  const minimal = () => ({
    transactionId: 'tx-1',
    preferredVehicleType: 'SEDAN',
    locations: { pickup: { address: 'PRG' }, dropOff: { address: 'Dresden' } },
  })
  const parse = (over: Record<string, unknown>) => GnetPayloadSchema.safeParse({ ...minimal(), ...over })

  it('accepts middleName, phones[] and both comments and keeps unknown passenger keys', () => {
    const result = parse({
      passengers: [
        {
          firstName: 'A',
          middleName: 'B',
          phones: [{ number: '+420 1', type: 'mobile', attributes: { sms: true } }],
          commentsForDriver: 'hi',
          commentsForDispatcher: 'office',
          loyaltyTier: 'gold',
        },
      ],
    })
    expect(result.success).toBe(true)
    if (!result.success) return
    const passenger = result.data.passengers?.[0] as Record<string, unknown>
    expect(passenger.middleName).toBe('B')
    expect(passenger.commentsForDriver).toBe('hi')
    expect(passenger.loyaltyTier).toBe('gold')
    expect((passenger.phones as Array<Record<string, unknown>>)[0].attributes).toEqual({ sms: true })
  })

  it('accepts 10 phones and refuses 11', () => {
    const phones = (n: number) => Array.from({ length: n }, (_, i) => ({ number: `+42010${i}` }))
    expect(parse({ passengers: [{ phones: phones(10) }] }).success).toBe(true)
    expect(parse({ passengers: [{ phones: phones(11) }] }).success).toBe(false)
  })

  it('phoneNumber: 120 characters accepted, 201 refused, a line break refused', () => {
    expect(parse({ passengers: [{ phoneNumber: '1'.repeat(120) }] }).success).toBe(true)
    expect(parse({ passengers: [{ phoneNumber: '1'.repeat(200) }] }).success).toBe(true)
    expect(parse({ passengers: [{ phoneNumber: '1'.repeat(201) }] }).success).toBe(false)
    expect(parse({ passengers: [{ phoneNumber: '+420\nX-Injected: 1' }] }).success).toBe(false)
    expect(parse({ passengers: [{ phones: [{ number: '+420\r\nBcc: x' }] }] }).success).toBe(false)
  })

  it('keeps the single-line and email checks on the other passenger texts', () => {
    expect(parse({ passengers: [{ email: 'not-an-email' }] }).success).toBe(false)
    expect(parse({ passengers: [{ firstName: 'A\nB' }] }).success).toBe(false)
    expect(parse({ passengers: [{ middleName: 'A\nB' }] }).success).toBe(false)
  })

  it('namesignInstructions and specialInstructions of 5000 characters pass the schema and are clamped to 2000', () => {
    const result = parse({ namesignInstructions: 'n'.repeat(5000), specialInstructions: 's'.repeat(5000) })
    expect(result.success).toBe(true)
    if (!result.success) return
    const notes = buildReservationContent(result.data).notes
    expect(notes.find((n) => n.scope === 'name_sign')?.body).toHaveLength(2000)
    expect(notes.find((n) => n.scope === 'trip')?.body).toHaveLength(2000)
    expect(parse({ namesignInstructions: 'n'.repeat(10001) }).success).toBe(false)
  })

  it('flightInfo keeps unknown keys and is bounded', () => {
    const ok = parse({
      locations: { pickup: { address: 'PRG', flightInfo: { airlineCode: 'LH', flightNumber: '1', gate: 'A1' } }, dropOff: {} },
    })
    expect(ok.success).toBe(true)
    if (ok.success) {
      expect((ok.data.locations.pickup.flightInfo as Record<string, unknown>).gate).toBe('A1')
    }
    const bad = parse({ locations: { pickup: { flightInfo: { flightNumber: 'x'.repeat(51) } }, dropOff: {} } })
    expect(bad.success).toBe(false)
  })

  it('notes: message up to 10000 and context up to 200 are accepted', () => {
    expect(parse({ notes: [{ context: 'c'.repeat(200), message: 'm'.repeat(10000) }] }).success).toBe(true)
    expect(parse({ notes: [{ context: 'c'.repeat(201), message: 'm' }] }).success).toBe(false)
  })
})

describe('notes (NOTE-01, D-09, D-10)', () => {
  const noteOf = (scope: string, position: number | null = null) =>
    buildReservationContent(reservationPayload()).notes.find((n) => n.scope === scope && n.stop_position === position)

  it('NOTE_SCOPES is exactly the eight scopes in order', () => {
    expect([...NOTE_SCOPES]).toEqual(['trip', 'pickup', 'dropoff', 'stop', 'name_sign', 'driver', 'affiliate', 'other'])
  })

  it('noteScopeOf: trim and ASCII upper-casing; anything else is other and hidden', () => {
    expect(noteScopeOf(' driver ')).toEqual({ scope: 'driver', visible: true })
    expect(noteScopeOf('Driver')).toEqual({ scope: 'driver', visible: true })
    expect(noteScopeOf('affiliate')).toEqual({ scope: 'affiliate', visible: false })
    expect(noteScopeOf(undefined)).toEqual({ scope: 'other', visible: false })
    expect(noteScopeOf('')).toEqual({ scope: 'other', visible: false })
    expect(noteScopeOf('DISPATCH')).toEqual({ scope: 'other', visible: false })
    expect(noteScopeOf('DR\u0131VER')).toEqual({ scope: 'other', visible: false })
  })

  it('the fixture yields every scope with its default visibility', () => {
    const { notes } = buildReservationContent(reservationPayload())
    expect(notes.map((n) => [n.scope, n.stop_position])).toEqual([
      ['trip', null],
      ['pickup', null],
      ['dropoff', null],
      ['stop', 1],
      ['stop', 2],
      ['driver', null],
      ['affiliate', null],
      ['other', null],
      ['name_sign', null],
    ])
    expect(noteOf('trip')).toMatchObject({ body: 'Trip note: two large suitcases', visible_to_driver: true })
    expect(noteOf('pickup')).toMatchObject({ body: 'Meet at arrivals hall', visible_to_driver: true })
    expect(noteOf('dropoff')).toMatchObject({ body: 'Use the side door', visible_to_driver: true })
    expect(noteOf('stop', 1)).toMatchObject({ body: 'Wait five minutes', visible_to_driver: true })
    expect(noteOf('stop', 2)).toMatchObject({ body: 'Photo stop', visible_to_driver: true })
    expect(noteOf('affiliate')).toMatchObject({ body: 'Billing code 123', visible_to_driver: false, context: null })
    expect(noteOf('name_sign')).toMatchObject({ visible_to_driver: true, context: null })
  })

  it('driver note merges the two DRIVER messages and the passenger comment in order', () => {
    expect(noteOf('driver')).toMatchObject({
      body: 'Call on arrival\nBring a sign\nNeeds a child seat',
      visible_to_driver: true,
      context: null,
    })
  })

  it('other note joins the unknown contexts as sent and stays hidden', () => {
    expect(noteOf('other')).toMatchObject({
      body: 'Office only remark\nMessage without a context',
      visible_to_driver: false,
      context: 'DISPATCH, no context',
    })
  })

  it('name sign keeps inner double spaces', () => {
    expect(noteOf('name_sign')?.body).toBe('Mr  Novak  /  ACME')
  })

  it('stop notes carry stop_position i+1 and only the stop notes have a position or a context-free body', () => {
    const { notes } = buildReservationContent(reservationPayload())
    for (const note of notes) {
      expect(note.stop_position !== null).toBe(note.scope === 'stop')
      expect(note.context !== null).toBe(note.scope === 'other')
    }
  })

  it('the partner account and the requested vehicle type never appear in a note body (D-09)', () => {
    const { notes } = buildReservationContent(reservationPayload())
    for (const note of notes) {
      expect(note.body).not.toContain(FIXTURE_ACCOUNT_NAME)
      expect(note.body).not.toContain(FIXTURE_ACCOUNT_NUMBER)
      expect(note.body.toUpperCase()).not.toContain(FIXTURE_VEHICLE_TYPE)
      expect(note.context ?? '').not.toContain(FIXTURE_ACCOUNT_NUMBER)
    }
  })

  it('a whitespace-only message and an empty comment produce no note', () => {
    const payload = payloadWith((p) => {
      p.specialInstructions = '   \n '
      p.namesignInstructions = ''
      p.locations.pickup.specialInstructions = ' '
      p.locations.dropOff.specialInstructions = undefined
      p.locations.stops = []
      p.notes = [{ context: 'DRIVER', message: '  ' }, { context: 'AFFILIATE' }, { message: '\r\n' }]
      p.passengers = [{ commentsForDriver: ' ', commentsForDispatcher: '' }]
    })
    expect(buildReservationContent(payload).notes).toEqual([])
  })

  it('a trip note and a pickup note with identical text stay two notes', () => {
    const payload = payloadWith((p) => {
      p.specialInstructions = 'Same text'
      p.locations.pickup.specialInstructions = 'Same text'
      p.locations.dropOff.specialInstructions = undefined
      p.locations.stops = []
      p.notes = []
      p.namesignInstructions = undefined
      p.passengers = []
    })
    expect(buildReservationContent(payload).notes.map((n) => [n.scope, n.body])).toEqual([
      ['trip', 'Same text'],
      ['pickup', 'Same text'],
    ])
  })

  it('context matching ignores case and surrounding spaces; two notes of one scope merge in the order sent', () => {
    const payload = payloadWith((p) => {
      p.notes = [
        { context: ' affiliate', message: 'first' },
        { context: 'Affiliate ', message: 'second' },
      ]
    })
    const affiliate = buildReservationContent(payload).notes.find((n) => n.scope === 'affiliate')
    expect(affiliate?.body).toBe('first\nsecond')
  })

  it('passenger commentsForDispatcher joins the office-only other note without adding a context', () => {
    const payload = payloadWith((p) => {
      p.notes = []
      p.passengers = [{ firstName: 'A', commentsForDispatcher: 'VIP guest' }]
    })
    expect(buildReservationContent(payload).notes.find((n) => n.scope === 'other')).toMatchObject({
      body: 'VIP guest',
      visible_to_driver: false,
      context: null,
    })
  })

  it('an empty context is shown as no context and repeated contexts are listed once', () => {
    const payload = payloadWith((p) => {
      p.notes = [
        { context: '', message: 'a' },
        { message: 'b' },
        { context: 'X', message: 'c' },
        { context: 'X', message: 'd' },
      ]
    })
    expect(buildReservationContent(payload).notes.find((n) => n.scope === 'other')).toMatchObject({
      body: 'a\nb\nc\nd',
      context: 'no context, X',
    })
  })

  it('bodies are clamped to 2000 code points and the context to 200', () => {
    const payload = payloadWith((p) => {
      p.notes = [{ context: 'c'.repeat(200), message: '\u{1F600}'.repeat(3000) }, { context: 'd'.repeat(200), message: 'x' }]
    })
    const other = buildReservationContent(payload).notes.find((n) => n.scope === 'other')
    expect(Array.from(other?.body ?? '')).toHaveLength(2000)
    expect(Array.from(other?.context ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.context)
  })

  it('stop notes exist only for the first 20 stops', () => {
    const payload = payloadWith((p) => {
      p.locations.stops = Array.from({ length: 25 }, (_, i) => ({ specialInstructions: `note ${i + 1}` }))
    })
    const stopNotes = buildReservationContent(payload).notes.filter((n) => n.scope === 'stop')
    expect(stopNotes).toHaveLength(20)
    expect(stopNotes[19]).toMatchObject({ stop_position: 20, body: 'note 20' })
  })
})
