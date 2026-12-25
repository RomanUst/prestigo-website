// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { GnetPayloadSchema, stripUnsafeText } from '@/lib/gnet-farmin-schema'
import {
  CONTENT_LIMITS,
  NOTE_SCOPES,
  bookedMinutesOf,
  noteScopeOf,
  GNET_CLIENT_PLACEHOLDERS,
  buildReservationContent,
  clampText,
  leadPassengerColumns,
  meetAndGreetLine,
  nameSignUrlLine,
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

  // IN-01 (T-96-67): a '__proto__' key must never move values onto a prototype of the copy.
  it('stripUnsafeText drops an own __proto__ key; the copy keeps Object.prototype and no inherited value', () => {
    const out = stripUnsafeText(JSON.parse('{"__proto__":{"transactionId":"T1"},"a":1}')) as Record<string, unknown>
    expect(Object.keys(out)).toEqual(['a'])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(out.transactionId).toBeUndefined()
  })

  it('stripUnsafeText drops __proto__, constructor and prototype keys at every depth, also inside arrays', () => {
    const input = JSON.parse(
      '{"x":{"__proto__":{"p":1},"constructor":{"c":1},"prototype":{"q":1},"keep":"v"},' +
        '"list":[{"__proto__":{"z":1},"ok":2}]}',
    )
    const out = stripUnsafeText(input) as { x: Record<string, unknown>; list: Array<Record<string, unknown>> }
    expect(out.x).toEqual({ keep: 'v' })
    expect(Object.keys(out.x)).toEqual(['keep'])
    expect(Object.getPrototypeOf(out.x)).toBe(Object.prototype)
    expect(out.list).toEqual([{ ok: 2 }])
    expect(Object.getPrototypeOf(out.list[0])).toBe(Object.prototype)
    expect(JSON.stringify(out)).toBe('{"x":{"keep":"v"},"list":[{"ok":2}]}')
  })

  it('stripUnsafeText drops a prototype key hidden by a NUL character (the check runs on the cleaned key)', () => {
    // JSON text with the escape sequence \u0000, so the parsed key really contains a NUL
    const input = JSON.parse('{"__pro\\u0000to__":{"transactionId":"T1"},"b":2}')
    expect(Object.keys(input)[0]).toContain('\u0000')
    const out = stripUnsafeText(input) as Record<string, unknown>
    expect(Object.keys(out)).toEqual(['b'])
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype)
    expect(out.transactionId).toBeUndefined()
  })

  it('stripUnsafeText still copies other keys such as __proto__x or protos unchanged', () => {
    expect(stripUnsafeText({ __proto__x: 1, constructors: 2, prototypes: 3 })).toEqual({
      __proto__x: 1,
      constructors: 2,
      prototypes: 3,
    })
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

  it('keeps the single-line checks on the other passenger texts; a bad email is dropped, never stored', () => {
    // A blank or invalid passenger email no longer refuses the reservation: the value is dropped (SEC-09 holds,
    // because only a valid one-line address ever survives the schema).
    for (const email of ['not-an-email', '', 'a@b.com\r\nBcc: x@y.com']) {
      const result = parse({ passengers: [{ email }] })
      expect(result.success).toBe(true)
      if (result.success) expect(result.data.passengers?.[0]?.email).toBeUndefined()
    }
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

describe('meet and greet and the name sign link (GNet FI-31, FI-32)', () => {
  type Loose = {
    namesignURL?: unknown
    namesignInstructions?: string
    locations: { pickup: Record<string, unknown>; dropOff: Record<string, unknown> }
  }
  const bare = (mutate: (p: Loose) => void) =>
    buildReservationContent(
      payloadWith((p) => {
        p.specialInstructions = undefined
        p.locations.pickup.specialInstructions = undefined
        p.locations.dropOff.specialInstructions = undefined
        p.locations.stops = []
        p.notes = []
        p.namesignInstructions = undefined
        p.passengers = []
        mutate(p as unknown as Loose)
      }),
    ).notes

  it('meetAndGreetLine reads True, False and nothing else', () => {
    expect(meetAndGreetLine('True', 'pickup')).toMatch(/^Meet & greet: yes\. Meet the passenger inside/)
    expect(meetAndGreetLine(' true ', 'pickup')).toMatch(/^Meet & greet: yes/)
    expect(meetAndGreetLine(true, 'pickup')).toMatch(/^Meet & greet: yes/)
    expect(meetAndGreetLine('False', 'pickup')).toBe('Meet & greet: no. Curbside pickup, wait with the car.')
    expect(meetAndGreetLine(false, 'dropoff')).toBe('Meet & greet: no. Curbside drop-off.')
    for (const value of [undefined, null, '', ' ', 'yes', '1', 1, {}, []]) {
      expect(meetAndGreetLine(value, 'pickup')).toBeNull()
    }
  })

  it('nameSignUrlLine keeps one http(s) address and refuses anything else', () => {
    expect(nameSignUrlLine(' https://partner.example/sign.html ')).toBe(
      'Name sign file from the partner: https://partner.example/sign.html',
    )
    for (const value of [undefined, 42, '', 'javascript:alert(1)', 'ftp://x.example/a', 'https://a.example/x y',
      'https://a.example/x\nBcc: z', 'https://a.example/<b>', `https://a.example/${'x'.repeat(500)}`]) {
      expect(nameSignUrlLine(value)).toBeNull()
    }
  })

  it('True on the pickup becomes the first line of the driver-visible pickup note', () => {
    const notes = bare((p) => {
      p.locations.pickup.meetAndGreet = 'True'
      p.locations.pickup.specialInstructions = 'Door 4'
    })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ scope: 'pickup', visible_to_driver: true })
    expect(notes[0].body.split('\n')).toEqual([meetAndGreetLine('True', 'pickup'), 'Door 4'])
  })

  it('False on the pickup says curbside; False on the drop-off goes to the drop-off note', () => {
    expect(bare((p) => { p.locations.pickup.meetAndGreet = 'False' }).map((n) => [n.scope, n.body])).toEqual([
      ['pickup', 'Meet & greet: no. Curbside pickup, wait with the car.'],
    ])
    expect(bare((p) => { p.locations.dropOff.meetAndGreet = 'False' }).map((n) => [n.scope, n.body])).toEqual([
      ['dropoff', 'Meet & greet: no. Curbside drop-off.'],
    ])
  })

  it('no meetAndGreet and no link leave the notes as they were', () => {
    expect(bare(() => {})).toEqual([])
  })

  it('namesignURL lands in the pickup note and leaves the name sign text alone', () => {
    const notes = bare((p) => {
      p.namesignURL = 'https://partner.example/sign.html'
      p.namesignInstructions = 'Mr Novak'
      p.locations.pickup.meetAndGreet = 'True'
    })
    expect(notes.map((n) => n.scope)).toEqual(['pickup', 'name_sign'])
    expect(notes[0].body.split('\n')).toEqual([
      meetAndGreetLine('True', 'pickup'),
      'Name sign file from the partner: https://partner.example/sign.html',
    ])
    expect(notes[1].body).toBe('Mr Novak')
  })

  it('a long partner text never pushes the fixed lines out of the note', () => {
    const notes = bare((p) => {
      p.locations.pickup.meetAndGreet = 'False'
      p.locations.pickup.specialInstructions = 's'.repeat(5000)
    })
    expect(notes[0].body.startsWith('Meet & greet: no.')).toBe(true)
    expect(Array.from(notes[0].body).length).toBe(CONTENT_LIMITS.noteBody)
  })
})

describe('address parts (RECV-05)', () => {
  const partOf = (payload: ReturnType<typeof reservationPayload>, role: string) =>
    buildReservationContent(payload).parts.find((p) => p.role === role)

  it('fixture pickup: airport code, airline and flight number, no street line', () => {
    expect(partOf(reservationPayload(), 'pickup')).toEqual({
      role: 'pickup',
      line: null,
      city: null,
      state: null,
      postcode: null,
      country: null,
      airport_iata: 'PRG',
      airline_code: 'LH',
      flight_number: '1234',
      landmark: null,
    })
  })

  it('fixture drop-off: line is address1 plus address2, with city, state, postcode, country', () => {
    expect(partOf(reservationPayload(), 'dropoff')).toEqual({
      role: 'dropoff',
      line: 'Na Prikope 1, Floor 3',
      city: 'Prague',
      state: 'Praha',
      postcode: '11000',
      country: 'CZ',
      airport_iata: null,
      airline_code: null,
      flight_number: null,
      landmark: null,
    })
  })

  it('airport_iata needs three letters after trim and upper-casing', () => {
    const iata = (address: string) =>
      partOf(
        payloadWith((p) => {
          p.locations.pickup = { locationType: 'AIRPORT', address, city: 'Prague' }
        }),
        'pickup',
      )?.airport_iata
    expect(iata('prgx')).toBeNull()
    expect(iata('PR')).toBeNull()
    expect(iata('prg ')).toBe('PRG')
    expect(iata('P1G')).toBeNull()
  })

  it('an address leg with only an address takes the line from it; an airport leg never does', () => {
    const only = payloadWith((p) => {
      p.locations.dropOff = { locationType: 'address', address: 'Somewhere 5' }
      p.locations.pickup = { locationType: 'airport', address: 'Vaclav Havel Airport' }
    })
    expect(partOf(only, 'dropoff')?.line).toBe('Somewhere 5')
    expect(partOf(only, 'pickup')).toBeUndefined()
  })

  it('a leg with nothing produces no parts entry', () => {
    const empty = payloadWith((p) => {
      p.locations.pickup = {}
      p.locations.dropOff = { address: '  ' }
    })
    expect(buildReservationContent(empty).parts).toEqual([])
  })

  it('keeps airline code 00 and clamps flight data without stripping characters', () => {
    const fbo = payloadWith((p) => {
      p.locations.pickup = { locationType: 'AIRPORT', address: 'PRG', flightInfo: { airlineCode: '00', flightNumber: 'N 12-AB' } }
    })
    expect(partOf(fbo, 'pickup')).toMatchObject({ airline_code: '00', flight_number: 'N 12-AB' })
    const long = payloadWith((p) => {
      p.locations.pickup = { address: 'x', flightInfo: { airlineCode: 'A'.repeat(40), flightNumber: '9'.repeat(40) } }
    })
    const part = partOf(long, 'pickup')
    expect(part?.airline_code).toHaveLength(CONTENT_LIMITS.airlineCode)
    expect(part?.flight_number).toHaveLength(CONTENT_LIMITS.flightNumber)
  })

  it('every part respects the database limits', () => {
    const huge = payloadWith((p) => {
      const big = (n: number) => '\u{1F600}'.repeat(n + 50)
      p.locations.dropOff = {
        address1: big(500), address2: big(500), city: big(200), state: big(200), zipCode: big(40), country: big(100), landmark: big(500),
      }
    })
    const part = partOf(huge, 'dropoff')
    expect(Array.from(part?.line ?? '').length).toBeLessThanOrEqual(500)
    expect(Array.from(part?.city ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.city)
    expect(Array.from(part?.postcode ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.postcode)
    expect(Array.from(part?.country ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.country)
    expect(Array.from(part?.landmark ?? '').length).toBeLessThanOrEqual(CONTENT_LIMITS.landmark)
  })
})

describe('stops (RECV-05, D-12)', () => {
  it('keeps the two fixture stops in array order with numeric coordinates and parts', () => {
    const { stops } = buildReservationContent(reservationPayload())
    expect(stops).toHaveLength(2)
    expect(stops[0]).toMatchObject({
      address: 'Vaclavske namesti 10, Prague',
      lat: 50.081,
      lng: 14.428,
      line: 'Vaclavske namesti 10',
      city: 'Prague',
      postcode: '11000',
      country: 'CZ',
    })
    expect(stops[1]).toMatchObject({ address: 'Charles Bridge', landmark: 'Charles Bridge', lat: 50.0865, lng: 14.4114 })
  })

  it('a stop at (0,0), out of range or without coordinates has null lat and lng', () => {
    const payload = payloadWith((p) => {
      p.locations.stops = [
        { address: 'a', lat: '0', lon: '0' },
        { address: 'b', lat: '91', lon: '10' },
        { address: 'c', lat: '10', lon: '181' },
        { address: 'd' },
        { address: 'e', lat: 'abc', lon: '1' },
      ]
    })
    for (const stop of buildReservationContent(payload).stops) {
      expect(stop.lat).toBeNull()
      expect(stop.lng).toBeNull()
    }
  })

  it('does not round coordinates', () => {
    const payload = payloadWith((p) => {
      p.locations.stops = [{ address: 'a', lat: '50.123456789', lon: '-14.987654321' }]
    })
    expect(buildReservationContent(payload).stops[0]).toMatchObject({ lat: 50.123456789, lng: -14.987654321 })
  })

  it('stopNumber values in reverse do not reorder the stops', () => {
    const payload = payloadWith((p) => {
      p.locations.stops = [
        { address: 'first sent', stopNumber: '2' },
        { address: 'second sent', stopNumber: '1' },
      ]
    })
    expect(buildReservationContent(payload).stops.map((s) => s.address)).toEqual(['first sent', 'second sent'])
  })

  it('maps at most 20 stops', () => {
    const payload = payloadWith((p) => {
      p.locations.stops = Array.from({ length: 21 }, (_, i) => ({ address: `stop ${i + 1}` }))
    })
    const { stops } = buildReservationContent(payload)
    expect(stops).toHaveLength(CONTENT_LIMITS.stops)
    expect(stops[19].address).toBe('stop 20')
  })

  it('no stops gives an empty list', () => {
    expect(buildReservationContent(payloadWith((p) => { delete p.locations.stops })).stops).toEqual([])
  })
})

describe('booked minutes (RECV-07, D-14)', () => {
  const minutes = (runType: string | undefined, duration: unknown) =>
    bookedMinutesOf(
      payloadWith((p) => {
        p.runType = runType
        p.totalTripDuration = duration
      }),
    )

  it('HOURLY with totalTripDuration 150 gives 150 minutes (also through the content object)', () => {
    expect(minutes('HOURLY', '150')).toBe(150)
    expect(buildReservationContent(reservationPayload()).booked_minutes).toBe(150)
  })

  it('truncates toward zero, accepts numbers, is case-insensitive on runType', () => {
    expect(minutes('HOURLY', '150.9')).toBe(150)
    expect(minutes('hourly', 90)).toBe(90)
  })

  it('caps at 10080', () => {
    expect(minutes('HOURLY', '20000')).toBe(10080)
    expect(minutes('HOURLY', '10080')).toBe(10080)
  })

  it('zero, negative, fractional below one and non-numeric give null', () => {
    for (const value of ['0', '-30', '0.5', 'abc', '', undefined, null]) {
      expect(minutes('HOURLY', value)).toBeNull()
    }
  })

  it('only HOURLY has booked minutes', () => {
    expect(minutes('TRANSFER', '150')).toBeNull()
    expect(minutes(undefined, '150')).toBeNull()
  })
})

describe('whole content object', () => {
  it('has exactly the five keys of the 96-01 contract', () => {
    expect(Object.keys(buildReservationContent(reservationPayload())).sort()).toEqual(
      ['booked_minutes', 'notes', 'parts', 'passengers', 'stops'],
    )
  })

  it('is pure: the same payload gives the same content and the input is not changed', () => {
    const payload = reservationPayload()
    const before = JSON.stringify(payload)
    const a = buildReservationContent(payload)
    const b = buildReservationContent(payload)
    expect(a).toEqual(b)
    expect(JSON.stringify(payload)).toBe(before)
  })

  it('every emitted text fits the database limits for a hostile payload', () => {
    const big = '\u{1F600}'.repeat(3000)
    const payload = payloadWith((p) => {
      p.passengers = Array.from({ length: 60 }, () => ({
        firstName: big, middleName: big, lastName: big, email: big, phoneNumber: big, commentsForDriver: big,
        phones: Array.from({ length: 12 }, () => ({ number: big })),
      }))
      p.namesignInstructions = big
      p.specialInstructions = big
    })
    const content = buildReservationContent(payload)
    const len = (text: string | null) => Array.from(text ?? '').length
    expect(content.passengers).toHaveLength(50)
    for (const passenger of content.passengers) {
      expect(len(passenger.first_name)).toBeLessThanOrEqual(100)
      expect(len(passenger.email)).toBeLessThanOrEqual(200)
      expect(passenger.phones.length).toBeLessThanOrEqual(10)
      for (const phone of passenger.phones) expect(len(phone)).toBeLessThanOrEqual(50)
    }
    for (const note of content.notes) expect(len(note.body)).toBeLessThanOrEqual(2000)
  })
})

describe('the name sign link on the screens (lib/note-link)', () => {
  it('turns only the name sign line into a link part and keeps the body text', async () => {
    const { noteParts, NAME_SIGN_LINK_PREFIX } = await import('@/lib/note-link')
    const body = `Meet & greet: yes.\n${NAME_SIGN_LINK_PREFIX}https://example.com/sign.html\nSee https://evil.example/x`
    const parts = noteParts(body)
    expect(parts.map((p) => p.text).join('')).toBe(body)
    expect(parts.filter((p) => p.href)).toEqual([{ text: 'https://example.com/sign.html', href: 'https://example.com/sign.html' }])
  })

  it('makes no link from a bad address or from other text', async () => {
    const { noteParts, NAME_SIGN_LINK_PREFIX } = await import('@/lib/note-link')
    for (const body of [
      `${NAME_SIGN_LINK_PREFIX}javascript:alert(1)`,
      `${NAME_SIGN_LINK_PREFIX}https://a.example/x y`,
      `note ${NAME_SIGN_LINK_PREFIX}https://a.example/x`,
      'plain https://a.example/x',
    ]) {
      expect(noteParts(body)).toEqual([{ text: body }])
    }
  })
})
