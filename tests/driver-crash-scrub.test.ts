// @vitest-environment node
import { describe, expect, it } from 'vitest'

import { scrubEvent } from '@/shared/crash-scrub'

/**
 * Phase 103 (FND-04): a crash report may tell the team the app version and the
 * phone model. It may not carry anything about a passenger. scrubEvent is the
 * last step before a JavaScript crash event leaves the phone.
 *
 * Every person, number and address below is invented.
 */

const NAME = 'Bohumila Testovaci'
const PHONE = '+420 000 111 222'
const STREET = 'Vymyslena 12, Praha 9'
const EMAIL = 'bohumila.testovaci@example.com'
const TOKEN = 'tok4f9a8b7c6d5e'
const LINK = `https://rideprestigo.com/driver/trip/${TOKEN}`

// All five kinds of passenger data in one text.
const ALL = `${NAME}, ${PHONE}, ${STREET}, ${EMAIL}, ${LINK}`
// What a pattern can recognise: a number, an e-mail address and a trip link.
const FINDABLE = `${PHONE} ${EMAIL} ${LINK}`

const REMOVED = '[removed]'
const EVENT_ID = '0123456789abcdef0123456789abcdef'
const RELEASE = 'com.rideprestigo.driver@1.0.0+42'

type Bag = Record<string, unknown>

function at(value: unknown, ...keys: (string | number)[]): unknown {
  return keys.reduce<unknown>((inner, key) => (inner as Record<string | number, unknown> | undefined)?.[key], value)
}

function digits(text: string): string {
  return text.replace(/\D/g, '')
}

// Fails with the name of whatever is still there.
function expectNoPassengerData(result: unknown): void {
  const json = JSON.stringify(result)
  const found = [
    ['first name', 'Bohumila'],
    ['family name', 'Testovaci'],
    ['street', 'Vymyslena'],
    ['city', 'Praha'],
    ['e-mail', EMAIL],
    ['e-mail domain', 'example.com'],
    ['trip token', TOKEN],
    ['phone', PHONE],
  ]
    .filter(([, text]) => json.includes(text))
    .map(([label]) => label)
  if (digits(json).includes(digits(PHONE))) found.push('phone digits')
  expect(found, `still in the event: ${found.join(', ')}`).toEqual([])
}

function frame(extra: Bag = {}): Bag {
  return { filename: 'app:///index.android.bundle', function: 'openTrip', lineno: 1, colno: 482113, in_app: true, ...extra }
}

function baseEvent(extra: Bag = {}): Bag {
  return {
    event_id: EVENT_ID,
    timestamp: 1798566728.25,
    level: 'fatal',
    platform: 'javascript',
    release: RELEASE,
    dist: '42',
    environment: 'production',
    exception: {
      values: [
        {
          type: 'Error',
          value: 'something went wrong',
          mechanism: { type: 'onerror', handled: false },
          stacktrace: { frames: [frame()] },
        },
      ],
    },
    contexts: {
      device: { model: 'Pixel 8', manufacturer: 'Google', family: 'Pixel', arch: 'arm64-v8a', simulator: false },
      os: { name: 'Android', version: '16', build: 'BP2A.250805.005' },
      app: { app_version: '1.0.0', app_build: '42', app_identifier: 'com.rideprestigo.driver' },
    },
    ...extra,
  }
}

function withException(type: string, value: unknown): Bag {
  return baseEvent({ exception: { values: [{ type, value, stacktrace: { frames: [frame()] } }] } })
}

function valueOf(result: unknown): unknown {
  return at(result, 'exception', 'values', 0, 'value')
}

describe('fields that never leave the phone', () => {
  const event = baseEvent({
    user: { id: '77', username: NAME, email: EMAIL, ip_address: '203.0.113.9' },
    request: { url: LINK, data: ALL, headers: { referer: LINK } },
    extra: { trip: { passenger: NAME, pickup: STREET, phone: PHONE } },
    breadcrumbs: [{ category: 'fetch', message: ALL, data: { url: LINK } }],
    server_name: NAME,
  })
  ;(event.contexts as Bag).device = { name: `${NAME} iPhone`, model: 'Pixel 8' }
  const result = scrubEvent(event)

  it.each(['user', 'request', 'extra', 'breadcrumbs', 'server_name'])('%s is gone', key => {
    expect(Object.keys(result)).not.toContain(key)
  })

  it('the name the owner gave the phone is gone', () => {
    expect(Object.keys(at(result, 'contexts', 'device') as Bag)).not.toContain('name')
  })

  it('app version, phone model, system and app details stay', () => {
    const kept = scrubEvent(baseEvent())
    expect(kept.release).toBe(RELEASE)
    expect(kept.dist).toBe('42')
    expect(at(kept, 'contexts', 'device', 'model')).toBe('Pixel 8')
    expect(at(kept, 'contexts', 'os')).toEqual({ name: 'Android', version: '16', build: 'BP2A.250805.005' })
    expect(at(kept, 'contexts', 'app')).toEqual({
      app_version: '1.0.0',
      app_build: '42',
      app_identifier: 'com.rideprestigo.driver',
    })
  })

  it('a phone model made of digits and letters stays whole', () => {
    // Some Android phones report a model code such as 22101316UG.
    const kept = scrubEvent(baseEvent({ contexts: { device: { model: '22101316UG' }, os: { name: 'Android' } } }))
    expect(at(kept, 'contexts', 'device', 'model')).toBe('22101316UG')
  })

  it('a context the app made up itself is gone', () => {
    const made = baseEvent()
    ;(made.contexts as Bag).trip = { passenger: NAME, pickup: STREET }
    ;(made.contexts as Bag).state = { value: ALL }
    const cleaned = scrubEvent(made)
    expect(Object.keys(cleaned.contexts as Bag).sort()).toEqual(['app', 'device', 'os'])
    expectNoPassengerData(cleaned)
  })

  it('an unknown key inside a kept context is gone', () => {
    const made = baseEvent()
    ;(made.contexts as Bag).app = { app_version: '1.0.0', view_names: [LINK], note: NAME }
    expect(at(scrubEvent(made), 'contexts', 'app')).toEqual({ app_version: '1.0.0' })
  })

  it('a top-level key nobody listed is gone', () => {
    const cleaned = scrubEvent(baseEvent({ passenger: NAME, fingerprint: [NAME], modules: { [NAME]: '1' } }))
    expect(Object.keys(cleaned)).not.toContain('passenger')
    expectNoPassengerData(cleaned)
  })
})

describe('tags', () => {
  it('only test_crash is kept', () => {
    const result = scrubEvent(baseEvent({ tags: { test_crash: 'js', passenger: NAME, phone: PHONE, trip: TOKEN } }))
    expect(result.tags).toEqual({ test_crash: 'js' })
  })

  it('test_crash is dropped when its value is not a short word', () => {
    const result = scrubEvent(baseEvent({ tags: { test_crash: PHONE } }))
    expect(at(result, 'tags', 'test_crash')).toBeUndefined()
  })
})

describe('error text', () => {
  it('the text of an ordinary error is removed', () => {
    expect(valueOf(scrubEvent(withException('Error', `Passenger ${NAME} not found`)))).toBe(REMOVED)
  })

  it.each(['TypeError', 'ReferenceError', 'RangeError'])('the text of a %s is kept', type => {
    const text = "Cannot read property 'pickup' of undefined"
    expect(valueOf(scrubEvent(withException(type, text)))).toBe(text)
  })

  it.each(['SyntaxError', 'AxiosError', 'TypeErrorLike', 'typeerror'])('the text of a %s is removed', type => {
    expect(valueOf(scrubEvent(withException(type, 'Unexpected token B in JSON')))).toBe(REMOVED)
  })

  it('the type of the error is kept', () => {
    expect(at(scrubEvent(withException('RangeError', 'x')), 'exception', 'values', 0, 'type')).toBe('RangeError')
  })

  it('a type that is not a plain class name is removed', () => {
    expect(at(scrubEvent(withException(`Error for ${NAME}`, 'x')), 'exception', 'values', 0, 'type')).toBe(REMOVED)
  })

  it.each(['PD-NET-01', 'PD-AUTH-EXPIRED', 'PD-7'])('the app code %s is kept as error text', code => {
    expect(valueOf(scrubEvent(withException('Error', code)))).toBe(code)
  })

  it.each(['PD-net-01', `PD-NET-01 ${NAME}`, ' PD-NET-01', 'XPD-NET-01', 'PD-'])('"%s" is not an app code', text => {
    expect(valueOf(scrubEvent(withException('Error', text)))).toBe(REMOVED)
  })

  it('error text that is not a text is removed', () => {
    expect(valueOf(scrubEvent(withException('TypeError', { passenger: NAME })))).toBe(REMOVED)
  })

  it('every error of a chain is treated', () => {
    const event = baseEvent({
      exception: {
        values: [
          { type: 'Error', value: ALL },
          { type: 'Error', value: 'PD-TRIP-404' },
          { type: 'TypeError', value: 'x is not a function' },
        ],
      },
    })
    const values = at(scrubEvent(event), 'exception', 'values') as Bag[]
    expect(values.map(entry => entry.value)).toEqual([REMOVED, 'PD-TRIP-404', 'x is not a function'])
  })

  it('event.message is removed', () => {
    expect(scrubEvent(baseEvent({ message: `Trip of ${NAME}` })).message).toBe(REMOVED)
  })

  it('event.message is removed even next to a TypeError', () => {
    const event = withException('TypeError', 'x is not a function')
    event.message = `Trip of ${NAME}`
    expect(scrubEvent(event).message).toBe(REMOVED)
  })

  it('event.message stays when it is only an app code', () => {
    expect(scrubEvent(baseEvent({ message: 'PD-SYNC-02' })).message).toBe('PD-SYNC-02')
  })

  it('the log entry form of a message is treated the same way', () => {
    const result = scrubEvent(baseEvent({ logentry: { message: 'Trip of %s', formatted: ALL, params: [NAME] } }))
    expect(result.logentry).toEqual({ message: REMOVED, formatted: REMOVED })
  })
})

describe('text that is kept is still cleaned', () => {
  it.each(['trip', 'sign', 'offer'])('the path after /driver/%s/ is removed', kind => {
    const text = `Cannot open https://rideprestigo.com/driver/${kind}/${TOKEN}?lang=en now`
    const value = valueOf(scrubEvent(withException('TypeError', text)))
    expect(value).toBe(`Cannot open https://rideprestigo.com/driver/${kind}/${REMOVED} now`)
  })

  it('a trip link written with %2F is cleaned too', () => {
    const value = String(valueOf(scrubEvent(withException('TypeError', `next=%2Fdriver%2Ftrip%2F${TOKEN}`))))
    expect(value).not.toContain(TOKEN)
  })

  it('an e-mail address is removed', () => {
    expect(valueOf(scrubEvent(withException('TypeError', `Cannot mail ${EMAIL} today`)))).toBe(
      `Cannot mail ${REMOVED} today`,
    )
  })

  it.each([
    '+420 000 111 222',
    '+420000111222',
    '00420 000 111 222',
    '(000) 111-2223',
    '000.111.2223',
    '000-11-22',
    '0001112',
  ])('the phone-like number %s is removed', number => {
    const value = String(valueOf(scrubEvent(withException('TypeError', `Cannot call ${number} now`))))
    expect(value).toBe(`Cannot call ${REMOVED} now`)
  })

  it.each(['123456', 'line 12, column 3456', 'index 0 of 250'])('the short number in "%s" stays', text => {
    expect(valueOf(scrubEvent(withException('RangeError', text)))).toBe(text)
  })

  it('an app code made of a long run of digits loses the digits', () => {
    expect(String(valueOf(scrubEvent(withException('Error', 'PD-420000111222'))))).not.toContain('420000111222')
  })

  it('the name of a stack frame file is cleaned', () => {
    const event = baseEvent({
      exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames: [frame({ filename: LINK })] } }] },
    })
    const filename = String(at(scrubEvent(event), 'exception', 'values', 0, 'stacktrace', 'frames', 0, 'filename'))
    expect(filename).toBe(`https://rideprestigo.com/driver/trip/${REMOVED}`)
  })

  it('a stack frame text with a blank in it is removed whole', () => {
    const event = baseEvent({
      exception: {
        values: [{ type: 'Error', value: 'x', stacktrace: { frames: [frame({ filename: ALL, function: NAME })] } }],
      },
    })
    const cleaned = at(scrubEvent(event), 'exception', 'values', 0, 'stacktrace', 'frames', 0) as Bag
    expect(cleaned.filename).toBe(REMOVED)
    expect(cleaned.function).toBe(REMOVED)
  })

  it('the variables and source lines of a stack frame are deleted', () => {
    const event = baseEvent({
      exception: {
        values: [
          {
            type: 'Error',
            value: 'x',
            stacktrace: {
              frames: [frame({ vars: { passenger: NAME, phone: PHONE }, context_line: ALL, pre_context: [ALL] })],
            },
          },
        ],
      },
    })
    const cleaned = at(scrubEvent(event), 'exception', 'values', 0, 'stacktrace', 'frames', 0) as Bag
    expect(Object.keys(cleaned).sort()).toEqual(['colno', 'filename', 'function', 'in_app', 'lineno'])
  })

  it('transaction is cleaned', () => {
    expect(scrubEvent(baseEvent({ transaction: `/driver/trip/${TOKEN}` })).transaction).toBe(`/driver/trip/${REMOVED}`)
    expect(scrubEvent(baseEvent({ transaction: 'diagnostics' })).transaction).toBe('diagnostics')
    expect(scrubEvent(baseEvent({ transaction: ALL })).transaction).toBe(REMOVED)
  })

  it('text inside the kept contexts is cleaned', () => {
    const event = baseEvent({
      contexts: {
        device: { model: FINDABLE, manufacturer: EMAIL },
        os: { name: 'Android', version: PHONE },
        app: { app_version: LINK },
      },
    })
    const cleaned = scrubEvent(event)
    expectNoPassengerData(cleaned)
    expect(at(cleaned, 'contexts', 'os', 'name')).toBe('Android')
  })

  it('release is cleaned', () => {
    expectNoPassengerData(scrubEvent(baseEvent({ release: FINDABLE, dist: PHONE })))
  })
})

describe('an event with passenger data in every field', () => {
  const loud = (): Bag => ({
    event_id: EVENT_ID,
    timestamp: 1798566728.25,
    level: 'fatal',
    platform: 'javascript',
    // Fields the phone or the build fills in: patterns are all that can be applied.
    release: FINDABLE,
    dist: PHONE,
    environment: ALL,
    sdk: { name: ALL, version: FINDABLE, packages: [{ name: ALL, version: ALL }], integrations: [ALL] },
    // Everything else gets all five kinds.
    user: { id: ALL, username: NAME, email: EMAIL, ip_address: '203.0.113.9', data: { phone: PHONE } },
    request: { url: LINK, query_string: ALL, data: ALL, headers: { cookie: ALL } },
    extra: { passenger: NAME, pickup: STREET, phone: PHONE, mail: EMAIL, link: LINK },
    breadcrumbs: [
      { category: 'console', message: ALL },
      { category: 'fetch', data: { url: LINK, body: ALL } },
    ],
    server_name: ALL,
    transaction: ALL,
    message: ALL,
    logentry: { message: ALL, formatted: ALL, params: [NAME, PHONE] },
    fingerprint: [ALL],
    modules: { [ALL]: ALL },
    tags: { test_crash: 'native', passenger: ALL, [NAME]: PHONE },
    threads: { values: [{ name: ALL, stacktrace: { frames: [{ filename: ALL, vars: { a: ALL } }] } }] },
    debug_meta: { images: [{ type: 'sourcemap', code_file: ALL, debug_id: ALL, note: ALL }] },
    contexts: {
      device: { name: ALL, model: FINDABLE, model_id: FINDABLE, manufacturer: FINDABLE, boot_time: ALL },
      os: { name: FINDABLE, version: FINDABLE, kernel_version: ALL },
      app: { app_name: FINDABLE, app_version: FINDABLE, view_names: [ALL] },
      trip: { passenger: NAME, pickup: STREET, phone: PHONE, mail: EMAIL, link: LINK },
    },
    exception: {
      values: [
        {
          type: 'Error',
          value: ALL,
          module: ALL,
          mechanism: { type: ALL, handled: false, data: { passenger: ALL } },
          stacktrace: {
            frames: [
              {
                filename: ALL,
                abs_path: ALL,
                function: ALL,
                module: ALL,
                lineno: 1,
                colno: 2,
                vars: { passenger: NAME, phone: PHONE, pickup: STREET, mail: EMAIL, link: LINK },
                context_line: ALL,
                pre_context: [ALL],
                post_context: [ALL],
              },
            ],
          },
        },
        { type: 'TypeError', value: `Cannot read ${FINDABLE}` },
        { type: ALL, value: ALL },
      ],
    },
    passenger: { name: NAME, phone: PHONE, pickup: STREET, mail: EMAIL, link: LINK },
  })

  it('serialises to JSON without the name, the phone, the address, the e-mail and the trip link', () => {
    expectNoPassengerData(scrubEvent(loud()))
  })

  it('still says which kind of test crash it was and that it was not handled', () => {
    const result = scrubEvent(loud())
    expect(result.tags).toEqual({ test_crash: 'native' })
    expect(at(result, 'exception', 'values', 0, 'mechanism', 'handled')).toBe(false)
    expect(result.event_id).toBe(EVENT_ID)
  })
})

describe('what the crash tool needs to make a report readable', () => {
  const event = baseEvent({
    sdk: { name: 'sentry.javascript.react-native', version: '8.28.1' },
    debug_meta: {
      images: [
        { type: 'sourcemap', code_file: 'app:///index.android.bundle', debug_id: '6f9a2b1c-3d4e-4f5a-8b6c-7d8e9f0a1b2c' },
      ],
    },
    exception: {
      values: [
        {
          type: 'Error',
          value: 'PD-NET-01',
          mechanism: { type: 'onerror', handled: false },
          stacktrace: {
            frames: [
              frame(),
              { instruction_addr: '0x00000001a2b3c4d8', package: 'libhermes.so', platform: 'native', in_app: false },
            ],
          },
        },
      ],
    },
  })
  const result = scrubEvent(event)

  it('keeps id, time, level, platform, release and build', () => {
    expect(result.event_id).toBe(EVENT_ID)
    expect(result.timestamp).toBe(1798566728.25)
    expect(result.level).toBe('fatal')
    expect(result.platform).toBe('javascript')
    expect(result.release).toBe(RELEASE)
    expect(result.dist).toBe('42')
    expect(result.environment).toBe('production')
    expect(result.sdk).toEqual({ name: 'sentry.javascript.react-native', version: '8.28.1' })
  })

  it('keeps the stack: file, function, line, column, native address', () => {
    expect(at(result, 'exception', 'values', 0, 'stacktrace', 'frames')).toEqual([
      frame(),
      { instruction_addr: '0x00000001a2b3c4d8', package: 'libhermes.so', platform: 'native', in_app: false },
    ])
    expect(at(result, 'exception', 'values', 0, 'mechanism')).toEqual({ type: 'onerror', handled: false })
  })

  it('keeps the link between the bundle and its source map', () => {
    expect(result.debug_meta).toEqual({
      images: [
        { type: 'sourcemap', code_file: 'app:///index.android.bundle', debug_id: '6f9a2b1c-3d4e-4f5a-8b6c-7d8e9f0a1b2c' },
      ],
    })
  })
})

describe('the input', () => {
  it('is not changed', () => {
    const event = baseEvent({
      user: { username: NAME },
      tags: { test_crash: 'js', passenger: NAME },
      message: ALL,
      extra: { phone: PHONE },
    })
    const before = structuredClone(event)
    const result = scrubEvent(event)
    expect(event).toEqual(before)
    expect(result).not.toBe(event)
    expect(result.exception).not.toBe(event.exception)
    expect(result.contexts).not.toBe(event.contexts)
  })

  it('may be frozen', () => {
    const event = baseEvent({ user: Object.freeze({ username: NAME }) })
    Object.freeze(event.exception)
    Object.freeze(event)
    expect(() => scrubEvent(event)).not.toThrow()
    expect(Object.keys(scrubEvent(event))).not.toContain('user')
  })
})

describe('input the filter cannot read', () => {
  const MINIMAL_KEYS = ['event_id', 'exception', 'level', 'platform', 'release']

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a text', ALL],
    ['a number', 42],
    ['a list', [ALL]],
    ['an empty object', {}],
  ])('%s gives an empty event and no error', (_name, input) => {
    let result: unknown
    expect(() => {
      result = scrubEvent(input)
    }).not.toThrow()
    expect(result).toEqual({})
  })

  it('circular data does not make it throw, and the answer can be sent', () => {
    const event = baseEvent({ extra: { passenger: NAME } })
    ;(event.extra as Bag).self = event
    ;(event.contexts as Bag).loop = event.contexts
    const frames = at(event, 'exception', 'values', 0, 'stacktrace', 'frames') as unknown[]
    frames.push(frames)
    let result: unknown
    expect(() => {
      result = scrubEvent(event)
    }).not.toThrow()
    expect(() => JSON.stringify(result)).not.toThrow()
    expectNoPassengerData(result)
    expect(at(result, 'release')).toBe(RELEASE)
  })

  it('a getter that throws gives the minimal event: id, level, platform, release and the type of the error', () => {
    const event = withException('TypeError', `Cannot read ${NAME}`)
    event.user = { username: NAME }
    event.message = ALL
    Object.defineProperty(event, 'contexts', {
      enumerable: true,
      get() {
        throw new Error(`broken ${NAME}`)
      },
    })
    let result: unknown
    expect(() => {
      result = scrubEvent(event)
    }).not.toThrow()
    expect(result).toEqual({
      event_id: EVENT_ID,
      level: 'fatal',
      platform: 'javascript',
      release: RELEASE,
      exception: { values: [{ type: 'TypeError' }] },
    })
  })

  it('a getter that throws deep inside gives the minimal event too', () => {
    const event = baseEvent({ user: { username: NAME } })
    const first = at(event, 'exception', 'values', 0) as Bag
    Object.defineProperty(first, 'stacktrace', {
      enumerable: true,
      get() {
        throw new Error('broken')
      },
    })
    const result = scrubEvent(event)
    expect(Object.keys(result).sort()).toEqual(MINIMAL_KEYS)
    expect(result.exception).toEqual({ values: [{ type: 'Error' }] })
    expectNoPassengerData(result)
  })

  it('an object that throws on every read gives an empty event', () => {
    const hostile = new Proxy(
      {},
      {
        get() {
          throw new Error(`no ${NAME}`)
        },
      },
    )
    let result: unknown
    expect(() => {
      result = scrubEvent(hostile)
    }).not.toThrow()
    expect(result).toEqual({})
  })

  it('a very long text is removed and not searched', () => {
    const long = `${'a '.repeat(60000)}${PHONE}`
    const started = Date.now()
    const result = scrubEvent(withException('TypeError', long))
    expect(valueOf(result)).toBe(REMOVED)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  it('a huge list of frames is cut', () => {
    const frames = Array.from({ length: 5000 }, () => frame())
    const event = baseEvent({ exception: { values: [{ type: 'Error', value: 'x', stacktrace: { frames } }] } })
    const kept = at(scrubEvent(event), 'exception', 'values', 0, 'stacktrace', 'frames') as unknown[]
    expect(kept.length).toBeLessThanOrEqual(250)
    expect(kept.length).toBeGreaterThan(0)
  })
})
