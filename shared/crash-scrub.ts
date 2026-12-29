// Crash event filter of the driver app (Phase 103, FND-04).
//
// A crash report may say which app version crashed on which phone model. It
// may say nothing about a passenger: no name, phone, address, e-mail, trip link.
//
// CODING RULE FOR EVERY LATER PHASE: an error the app throws carries a fixed
// code, PD- followed by capitals, digits and dashes, and never data. Write
// new Error('PD-TRIP-404'). Never build an error text out of a name, a phone
// number, an address, a link or anything else that came over the network.
//
// How the filter works: the answer is built anew out of a short list of known
// fields; whatever is not on the list is not copied. Removal is the default,
// because no pattern can recognise a name or a street.
//   - free text (the text of an error, a message) becomes "[removed]", unless
//     the text is only an app code;
//   - a TypeError, ReferenceError or RangeError is written by the JavaScript
//     engine, but the engine puts the value it was given into some of its texts
//     ("Invalid URL: <whatever came over the network>"). So the text of these
//     three types stays only when it is one of a few known engine wordings, and
//     then the fixed wording is sent, never the name the engine put in it:
//     "Cannot read property '[removed]' of undefined". Any other text of these
//     types becomes "[removed]"; the type and the stack stay;
//   - text that stays is still searched for a trip link, a driver answer link,
//     a token= value, an e-mail address and a phone-like run of 7 or more digits;
//   - names of files and functions are written by the build: they stay when
//     they have no blank in them and are searched the same way;
//   - the name of the screen stays only when it is one of the app's own screens
//     (the list SCREENS below). A later phase that adds a screen adds its route
//     here as the app writes it, with the name of a part in brackets and never
//     its value: trip/[token];
//   - model, system and app version are filled in by the phone: they stay and
//     are searched the same way, except that a run of digits inside a code
//     (model 22101316UG, build BP2A.250805.005) is not taken for a phone.
//
// Limits. A name written into a field the phone fills in (the model, say)
// would not be recognised: nothing may ever write there. And this filter sees
// JavaScript crashes only. A native crash never passes through it, so the app
// gives the crash tool no trail, no user and no trip data to begin with.
//
// No imports on purpose: the site and the app both read this file.

type Bag = Record<string, unknown>

const REMOVED = '[removed]'

const MAX_TEXT = 1000
const MAX_IDENTITY = 120
const MAX_ERRORS = 20
const MAX_FRAMES = 250
const MAX_IMAGES = 300

const ENGINE_ERROR_TYPES = ['TypeError', 'ReferenceError', 'RangeError']

// The engine wordings that stay for those three types, each with the fixed text
// that is sent in its place. The whole text must fit. Nothing the pattern
// matched is copied, apart from the word undefined or null.
const NAMED = "'[^'\\n]{0,200}'"
const ENGINE_TEXTS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    new RegExp(`^Cannot read propert(?:y|ies) (?:${NAMED} )?of (undefined|null)(?: \\(reading ${NAMED}\\))?$`),
    "Cannot read property '[removed]' of $1",
  ],
  [/^(undefined|null) is not (a function|a constructor|iterable|an object)$/, '$1 is not $2'],
  [/^\S{1,200} is not (a function|a constructor|iterable|defined)$/, '[removed] is not $1'],
  [new RegExp(`^Property ${NAMED} doesn't exist$`), "Property '[removed]' doesn't exist"],
  [/^Maximum call stack size exceeded$/, 'Maximum call stack size exceeded'],
  [/^Invalid array length$/, 'Invalid array length'],
  [/^Invalid string length$/, 'Invalid string length'],
  [/^Invalid time value$/, 'Invalid time value'],
  [/^Network request failed$/, 'Network request failed'],
]

// The app's own screens, as the app writes their routes. See the rule above.
const SCREENS = ['/', 'index', '/index', 'diagnostics', '/diagnostics']
const LEVELS = ['fatal', 'error', 'warning', 'log', 'info', 'debug']

const APP_CODE = /^PD-[A-Z0-9-]+$/

// Used with replace only (they carry the g flag).
// A trip, sign or offer link carries its token in the path; the link a driver
// answers an offer with (/driver/response?token=...) carries it after the "?".
const TRIP_LINK =
  /((?:\/|%2F)driver(?:\/|%2F)(?:(?:trip|sign|offer)(?:\/|%2F)|response(?:\/|%2F|\?|%3F|#|%23)))[^\s"'<>]+/gi
// The value of any token= in a link, whatever stands before the word token.
const TOKEN_VALUE = /(token(?:=|%3D))[^\s"'<>&#;]+/gi
const EMAIL = /[A-Za-z0-9\u00C0-\uFFFF._%+-]+@[A-Za-z0-9\u00C0-\uFFFF.-]+\.[A-Za-z\u00C0-\uFFFF]{2,}/g
const PHONE = /\+?\(?\d(?:[\s().-]*\d){6,}\)?/g
// The same run, but only when it stands on its own: not glued to a letter, a
// digit, a dot, a dash or a plus in front, and not followed by a letter.
const PHONE_ON_ITS_OWN = /(^|[^A-Za-z0-9.+_-])\+?\(?\d(?:[\s().-]*\d){6,}\)?(?![A-Za-z0-9])/g

// Used with test only (no g flag, so no position is remembered).
const BLANK = /\s/
const WORD = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/
const VERSION = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,31}$/
const CLASS_NAME = /^[A-Za-z_$][A-Za-z0-9_$.]{0,79}$/
const EVENT_ID = /^[0-9a-fA-F]{32}$/
const LONG_ID = /^[0-9a-fA-F-]{32,40}$/
const ADDRESS = /^0x[0-9a-fA-F]{1,16}$/
const SOURCE = /^[A-Za-z0-9_.[\]]{1,32}$/
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?$/
const TEST_CRASH = /^[a-z]{1,16}$/

type Kind = 'text' | 'number' | 'flag'

// The contexts that stay, and the fields of each. Everything here is filled in
// by the phone or by the build. "name" (the name the owner gave the phone) is
// not on the list.
const CONTEXT_FIELDS: Record<string, Record<string, Kind>> = {
  device: {
    model: 'text',
    model_id: 'text',
    family: 'text',
    manufacturer: 'text',
    brand: 'text',
    arch: 'text',
    orientation: 'text',
    simulator: 'flag',
    low_memory: 'flag',
    memory_size: 'number',
    free_memory: 'number',
    processor_count: 'number',
  },
  os: { name: 'text', version: 'text', build: 'text', rooted: 'flag' },
  app: {
    app_name: 'text',
    app_version: 'text',
    app_build: 'text',
    app_identifier: 'text',
    build_type: 'text',
    in_foreground: 'flag',
    app_memory: 'number',
  },
}

function isBag(value: unknown): value is Bag {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function put(target: Bag, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value
}

function hasKeys(value: Bag): boolean {
  return Object.keys(value).length > 0
}

function matching(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === 'string' && pattern.test(value) ? value : undefined
}

function numberOf(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function flagOf(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

// The first or the last `max` entries of a list; anything that is not a list is empty.
function entries(value: unknown, max: number, fromEnd: boolean): unknown[] {
  if (!Array.isArray(value)) return []
  if (value.length <= max) return value.slice()
  return fromEnd ? value.slice(value.length - max) : value.slice(0, max)
}

// Free text that is allowed to stay.
function cleanText(value: string): string {
  if (value.length > MAX_TEXT) return REMOVED
  return value
    .replace(TRIP_LINK, `$1${REMOVED}`)
    .replace(TOKEN_VALUE, `$1${REMOVED}`)
    .replace(EMAIL, REMOVED)
    .replace(PHONE, REMOVED)
}

// The name of a file or a function.
function location(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (BLANK.test(value)) return REMOVED
  return cleanText(value)
}

// A value the phone or the build fills in: model, system version, app version.
function identity(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  if (value.length > MAX_IDENTITY) return REMOVED
  return value
    .replace(TRIP_LINK, `$1${REMOVED}`)
    .replace(TOKEN_VALUE, `$1${REMOVED}`)
    .replace(EMAIL, REMOVED)
    .replace(PHONE_ON_ITS_OWN, `$1${REMOVED}`)
}

// The name of the screen: one of the app's own, or nothing.
function screen(value: unknown): string | undefined {
  return typeof value === 'string' && SCREENS.indexOf(value) !== -1 ? value : undefined
}

function className(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  return CLASS_NAME.test(value) ? value : REMOVED
}

// Text that stays only when it is nothing but an app code.
function appCodeOnly(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > MAX_TEXT || !APP_CODE.test(value)) return REMOVED
  return cleanText(value)
}

// The fixed wording of a known engine text, or "[removed]".
function engineText(value: string): string {
  if (value.length > MAX_TEXT) return REMOVED
  for (const [pattern, fixed] of ENGINE_TEXTS) {
    if (pattern.test(value)) return value.replace(pattern, fixed)
  }
  return REMOVED
}

function errorText(type: unknown, value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') return REMOVED
  const code = appCodeOnly(value)
  if (code !== REMOVED) return code
  const engineWritten = typeof type === 'string' && ENGINE_ERROR_TYPES.indexOf(type) !== -1
  return engineWritten ? engineText(value) : REMOVED
}

function cleanFrame(frame: Bag): Bag {
  const out: Bag = {}
  put(out, 'filename', location(frame.filename))
  put(out, 'abs_path', location(frame.abs_path))
  put(out, 'function', location(frame.function))
  put(out, 'module', location(frame.module))
  put(out, 'package', location(frame.package))
  put(out, 'symbol', location(frame.symbol))
  put(out, 'platform', matching(frame.platform, WORD))
  put(out, 'addr_mode', matching(frame.addr_mode, WORD))
  put(out, 'instruction_addr', matching(frame.instruction_addr, ADDRESS))
  put(out, 'symbol_addr', matching(frame.symbol_addr, ADDRESS))
  put(out, 'image_addr', matching(frame.image_addr, ADDRESS))
  put(out, 'lineno', numberOf(frame.lineno))
  put(out, 'colno', numberOf(frame.colno))
  put(out, 'in_app', flagOf(frame.in_app))
  return out
}

function cleanStack(stack: unknown): Bag | undefined {
  if (!isBag(stack)) return undefined
  // The last frames are the ones closest to the crash.
  const frames = entries(stack.frames, MAX_FRAMES, true)
    .filter(isBag)
    .map(cleanFrame)
    .filter(hasKeys)
  return frames.length > 0 ? { frames } : undefined
}

function cleanMechanism(mechanism: unknown): Bag | undefined {
  if (!isBag(mechanism)) return undefined
  const out: Bag = {}
  put(out, 'type', matching(mechanism.type, WORD))
  put(out, 'handled', flagOf(mechanism.handled))
  put(out, 'synthetic', flagOf(mechanism.synthetic))
  put(out, 'is_exception_group', flagOf(mechanism.is_exception_group))
  put(out, 'exception_id', numberOf(mechanism.exception_id))
  put(out, 'parent_id', numberOf(mechanism.parent_id))
  put(out, 'source', matching(mechanism.source, SOURCE))
  return hasKeys(out) ? out : undefined
}

function cleanError(error: Bag): Bag {
  const out: Bag = {}
  const type = error.type
  put(out, 'type', className(type))
  put(out, 'value', errorText(type, error.value))
  put(out, 'module', location(error.module))
  put(out, 'thread_id', numberOf(error.thread_id))
  put(out, 'mechanism', cleanMechanism(error.mechanism))
  put(out, 'stacktrace', cleanStack(error.stacktrace))
  return out
}

function cleanException(exception: unknown): Bag | undefined {
  if (!isBag(exception)) return undefined
  // The last error of a chain is the one that was thrown.
  const values = entries(exception.values, MAX_ERRORS, true)
    .filter(isBag)
    .map(cleanError)
    .filter(hasKeys)
  return values.length > 0 ? { values } : undefined
}

function cleanLogEntry(entry: unknown): Bag | undefined {
  if (!isBag(entry)) return undefined
  const out: Bag = {}
  put(out, 'message', appCodeOnly(entry.message))
  put(out, 'formatted', appCodeOnly(entry.formatted))
  return hasKeys(out) ? out : undefined
}

function cleanTags(tags: unknown): Bag | undefined {
  if (!isBag(tags)) return undefined
  const kind = matching(tags.test_crash, TEST_CRASH)
  return kind === undefined ? undefined : { test_crash: kind }
}

function cleanContexts(contexts: unknown): Bag | undefined {
  if (!isBag(contexts)) return undefined
  const out: Bag = {}
  for (const name of Object.keys(CONTEXT_FIELDS)) {
    const source = contexts[name]
    if (!isBag(source)) continue
    const fields = CONTEXT_FIELDS[name]
    const kept: Bag = {}
    for (const key of Object.keys(fields)) {
      const value = source[key]
      const kind = fields[key]
      if (kind === 'text') put(kept, key, identity(value))
      else if (kind === 'number') put(kept, key, numberOf(value))
      else put(kept, key, flagOf(value))
    }
    if (hasKeys(kept)) out[name] = kept
  }
  return hasKeys(out) ? out : undefined
}

function cleanSdk(sdk: unknown): Bag | undefined {
  if (!isBag(sdk)) return undefined
  const out: Bag = {}
  put(out, 'name', matching(sdk.name, WORD))
  put(out, 'version', matching(sdk.version, VERSION))
  return hasKeys(out) ? out : undefined
}

// The list that ties a bundle to its source map and a native frame to its library.
function cleanDebugMeta(meta: unknown): Bag | undefined {
  if (!isBag(meta)) return undefined
  const images = entries(meta.images, MAX_IMAGES, false)
    .filter(isBag)
    .map(image => {
      const out: Bag = {}
      put(out, 'type', matching(image.type, WORD))
      put(out, 'arch', matching(image.arch, WORD))
      put(out, 'debug_id', matching(image.debug_id, LONG_ID))
      put(out, 'code_id', matching(image.code_id, LONG_ID))
      put(out, 'code_file', location(image.code_file))
      put(out, 'debug_file', location(image.debug_file))
      put(out, 'image_addr', matching(image.image_addr, ADDRESS))
      put(out, 'image_vmaddr', matching(image.image_vmaddr, ADDRESS))
      put(out, 'image_size', numberOf(image.image_size))
      return out
    })
    .filter(hasKeys)
  return images.length > 0 ? { images } : undefined
}

function timeOf(value: unknown): number | string | undefined {
  return numberOf(value) ?? matching(value, TIME)
}

function levelOf(value: unknown): string | undefined {
  return typeof value === 'string' && LEVELS.indexOf(value) !== -1 ? value : undefined
}

function clean(event: Bag): Bag {
  const out: Bag = {}
  put(out, 'event_id', matching(event.event_id, EVENT_ID))
  put(out, 'timestamp', timeOf(event.timestamp))
  put(out, 'level', levelOf(event.level))
  put(out, 'platform', matching(event.platform, WORD))
  put(out, 'type', matching(event.type, WORD))
  put(out, 'release', identity(event.release))
  put(out, 'dist', identity(event.dist))
  put(out, 'environment', matching(event.environment, WORD))
  put(out, 'sdk', cleanSdk(event.sdk))
  put(out, 'transaction', screen(event.transaction))
  put(out, 'message', appCodeOnly(event.message))
  put(out, 'logentry', cleanLogEntry(event.logentry))
  put(out, 'exception', cleanException(event.exception))
  put(out, 'tags', cleanTags(event.tags))
  put(out, 'contexts', cleanContexts(event.contexts))
  put(out, 'debug_meta', cleanDebugMeta(event.debug_meta))
  return out
}

function attempt(read: () => void): void {
  try {
    read()
  } catch {
    // This one field cannot be read: it is left out.
  }
}

// What is still said when the event cannot be read as a whole: which report it
// is, how bad, on what platform, in which app version, and the kind of error.
function minimal(event: unknown): Bag {
  const out: Bag = {}
  if (typeof event !== 'object' || event === null) return out
  const source = event as Bag
  attempt(() => put(out, 'event_id', matching(source.event_id, EVENT_ID)))
  attempt(() => put(out, 'level', levelOf(source.level)))
  attempt(() => put(out, 'platform', matching(source.platform, WORD)))
  attempt(() => put(out, 'release', identity(source.release)))
  attempt(() => {
    const exception = source.exception
    if (!isBag(exception) || !Array.isArray(exception.values)) return
    const first: unknown = exception.values[0]
    if (!isBag(first)) return
    const type = className(first.type)
    if (type !== undefined) out.exception = { values: [{ type }] }
  })
  return out
}

/**
 * Returns a new crash event without passenger data. Never changes its input
 * and never throws: an event it cannot read is answered with a minimal one.
 * The type of the answer is the caller's own event type.
 */
export function scrubEvent<T>(event: T): T {
  try {
    if (!isBag(event)) return {} as T
    return clean(event) as T
  } catch {
    return minimal(event) as T
  }
}
