// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { checkRateLimit } from '@/lib/rate-limit'
import { DRIVER_API_LIMIT_KEYS } from '@/lib/driver-api/config'

/**
 * Phase 104 plan 104-03 (API-01, API-02) - source gates of the driver app's API.
 *
 * - bearer only: nothing under the API names a cookie function, the Next headers module or a Supabase auth helper
 *   (that is what makes it safe to leave /api/driver/v1 out of the CSRF lists of middleware.ts)
 * - the API never writes the bookings table and never reaches the status writer
 * - no log line carries a token, a code, an address, a phone number or a position
 * - every route is dynamic, caps the body of a write and is rate limited with keys that exist: a key that is not in
 *   LIMITS allows everything, so the keys found in the routes are asked of the real limiter
 * - every route outside the short public list goes through requireAppDriver
 *
 * They guard against regressions from later edits; the behaviour tests stay authoritative.
 */

const REPO_ROOT = path.resolve(__dirname, '..')
const CODE_EXT = new Set(['.ts', '.tsx'])

const ROUTES_ROOT = 'app/api/driver/v1'
const LIB_ROOT = 'lib/driver-api'

/** Routes that have no session, by the folder below the API root. Adding one here is a security decision. */
const PUBLIC_ROUTES = ['auth/request-code', 'auth/verify', 'auth/sign-out', 'meta']
/** Routes that write and never look at the body. */
const BODYLESS_ROUTES = ['auth/sign-out', 'account-deletion']
/** The sign-in routes spend a guessing budget, so their limits deny when the limiter cannot answer. */
const FAIL_CLOSED_ROUTES = ['auth/request-code', 'auth/verify']

// The scan cannot silently shrink: a moved file fails here instead of dropping out of the gate.
// Plans 104-07 and 104-09 extend this list with their routes.
const SCOPE_FLOOR_ROUTES = [
  'auth/request-code', 'auth/verify', 'auth/sign-out', 'offers', 'rides', 'trips/[assignmentId]', 'me', 'meta',
  'trips/[assignmentId]/actions', 'offers/[assignmentId]/respond', 'trips/[assignmentId]/position',
  'device', 'alerts/seen',
  'help', 'account-deletion',
].map((route) => `${ROUTES_ROOT}/${route}/route.ts`)
const SCOPE_FLOOR_LIB = ['auth', 'body', 'config', 'demo', 'dto', 'guard', 'http', 'ownership', 'position', 'replay'].map(
  (name) => `${LIB_ROOT}/${name}.ts`,
)

interface Source {
  file: string
  src: string
}

function walk(target: string): string[] {
  const abs = path.join(REPO_ROOT, target)
  if (!fs.existsSync(abs)) return []
  if (fs.statSync(abs).isFile()) return CODE_EXT.has(path.extname(abs)) ? [target] : []
  return fs
    .readdirSync(abs, { withFileTypes: true })
    .filter((entry) => entry.name !== 'node_modules' && !entry.name.startsWith('.'))
    .flatMap((entry) => walk(path.posix.join(target, entry.name)))
}

const read = (file: string): Source => ({ file, src: fs.readFileSync(path.join(REPO_ROOT, file), 'utf8') })

const libFiles = walk(LIB_ROOT).map(read)
const allRouteRootFiles = walk(ROUTES_ROOT).map(read)
const routes = allRouteRootFiles.filter((s) => path.posix.basename(s.file) === 'route.ts')
const scope = [...allRouteRootFiles, ...libFiles]

/** 'auth/verify' for app/api/driver/v1/auth/verify/route.ts */
const routeName = (s: Source) => path.posix.dirname(s.file).slice(`${ROUTES_ROOT}/`.length)

// == Detectors ========================================================================================================

const FORBIDDEN_NAMES: Array<[string, RegExp]> = [
  ['cookie function', /\bcookies\s*\(|\.cookies\b|set-cookie/i],
  ['cabinet session', /\b(getDriverSession|requireDriver|createDriverSession|driverSessionCookieOptions|DRIVER_SESSION_COOKIE)\b/],
  ['Next headers module', /next\/headers/],
  ['Supabase auth helper', /@supabase\/(ssr|auth-helpers)|@\/lib\/supabase\/|\.auth\.|\bgetAdminUser\b/],
  ['status writer', /booking-status-service|advance_booking_status/],
]

const forbiddenNames = (src: string) => FORBIDDEN_NAMES.filter(([, re]) => re.test(src)).map(([name]) => name)

/** Text of the statement that follows each from('bookings'): up to the next blank line, semicolon or from(. */
function bookingWrites(src: string): number {
  let writes = 0
  const re = /from\(\s*['"`]bookings['"`]\s*\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const rest = src.slice(m.index + m[0].length)
    const end = rest.search(/\n\s*\n|;|\bfrom\(/)
    if (/\.\s*(update|insert|upsert|delete)\s*\(/.test(end === -1 ? rest : rest.slice(0, end))) writes += 1
  }
  return writes
}

/** The arguments of every console call, as written. */
function consoleArguments(src: string): string[] {
  const out: string[] = []
  const re = /console\.\w+\(/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    let depth = 1
    let quote = ''
    let i = m.index + m[0].length
    for (; i < src.length && depth > 0; i += 1) {
      const ch = src[i]
      if (quote) {
        if (ch === '\\') i += 1
        else if (ch === quote) quote = ''
      } else if (ch === "'" || ch === '"' || ch === '`') quote = ch
      else if (ch === '(') depth += 1
      else if (ch === ')') depth -= 1
    }
    out.push(src.slice(m.index + m[0].length, i - 1))
  }
  return out
}

// Words that mark a value which must not reach a log. A database error object is one: its message can quote a value.
const PRIVATE_WORDS = new Set([
  'token', 'code', 'email', 'address', 'phone', 'password', 'secret', 'authorization', 'headers', 'body', 'raw',
  'lat', 'lng', 'position', 'error', 'err', 'data', 'row',
])

/** Identifiers with a private word that are logged. Plain text inside quotes is not a value and is ignored. */
function privateLogs(src: string): string[] {
  return consoleArguments(src).flatMap((args) => {
    const expressions = args
      .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, ' ')
      .replace(/`(?:[^`\\]|\\.)*`/g, (text) => [...text.matchAll(/\$\{([^}]*)\}/g)].map((x) => x[1]).join(' '))
      // errorCode() keeps only the short code of a database error.
      .replace(/\berrorCode\([^()]*\)/g, ' ')
    return (expressions.match(/[A-Za-z_$][\w$]*/g) ?? []).filter((name) =>
      name
        .split(/(?=[A-Z])|_/)
        .some((word) => PRIVATE_WORDS.has(word.toLowerCase())),
    )
  })
}

/** Limit keys of a route: the first argument of checkRateLimit and the second of requireAppDriver. */
function limitCalls(src: string): { direct: string[]; guarded: string[]; calls: number } {
  const direct = [...src.matchAll(/\bcheckRateLimit\(\s*(['"`])([^'"`$]+)\1/g)].map((m) => m[2])
  const guarded = [...src.matchAll(/\brequireAppDriver\(\s*[\w.]+\s*,\s*(['"`])([^'"`$]+)\1/g)].map((m) => m[2])
  const calls = [...src.matchAll(/\b(checkRateLimit|requireAppDriver)\(/g)].length
  return { direct, guarded, calls }
}

/** The limit the real limiter applies to a key; Infinity when the key is not in LIMITS. */
const limitOf = async (key: string) => (await checkRateLimit(key, 'driver-api-gate')).limit

/** Every problem with the limit keys of these routes, as 'file: what'. */
async function limitProblems(sources: Source[]): Promise<string[]> {
  const problems: string[] = []
  for (const { file, src } of sources) {
    const { direct, guarded, calls } = limitCalls(src)
    if (direct.length + guarded.length === 0) problems.push(`${file}: no limit key`)
    if (direct.length + guarded.length < calls) problems.push(`${file}: a limit key that is not written out`)
    // The guard limits by address with the key itself and by session with its '#session' twin.
    for (const key of [...direct, ...guarded, ...guarded.map((k) => `${k}#session`)]) {
      if (!Number.isFinite(await limitOf(key))) problems.push(`${file}: no limit for ${key}`)
    }
  }
  return problems
}

/** The request's own readers buffer the whole body, whatever its size. */
const UNBOUNDED_READ = /\brequest\s*(\.\s*clone\s*\(\s*\)\s*)?\.\s*(json|text|formData|arrayBuffer|blob|bytes)\s*\(/
const CAPPED_READ = /\b(readJsonBody|readPositionBody|readCappedBody)\(/

/**
 * A route that writes must measure the declared body and then read it with the reader that counts the bytes: the
 * declared length can be missing or false. A route that reads no body at all has to be on BODYLESS_ROUTES.
 */
function uncappedWrite(src: string, bodyless = false): boolean {
  if (!/export\s+(async\s+function|const)\s+(POST|PUT|PATCH|DELETE)\b/.test(src)) return false
  const cap = src.search(/\benforceMaxBody\(|\bmaxBody\s*:/)
  if (cap === -1) return true
  if (UNBOUNDED_READ.test(src)) return true
  const bodyRead = src.search(CAPPED_READ)
  return bodyless ? bodyRead !== -1 : bodyRead < cap
}

// The limiter without its distributed store counts in memory: no network, and its fallback log is silenced.
beforeAll(() => {
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '')
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterAll(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

// == Gates ============================================================================================================

describe('driver API scope', () => {
  it('finds every route and library file of the floor', () => {
    const seen = new Set([...routes, ...libFiles].map((s) => s.file))
    const missing = [...SCOPE_FLOOR_ROUTES, ...SCOPE_FLOOR_LIB].filter((f) => !seen.has(f))
    expect(missing, `files missing from the scan: ${missing.join(', ')}`).toEqual([])
  })
})

describe('bearer only, and no hand on the bookings (API-01)', () => {
  it('no file names a cookie function, the Next headers module, an auth helper or the status writer', () => {
    const offenders = scope.flatMap((s) => forbiddenNames(s.src).map((name) => `${s.file}: ${name}`))
    expect(offenders).toEqual([])
  })

  it('no file writes the bookings table', () => {
    expect(scope.filter((s) => bookingWrites(s.src) > 0).map((s) => s.file)).toEqual([])
  })

  it('no select names a client fare, payment, contact or deposit column', () => {
    const forbidden = ['amount_', 'payment_', 'client_email', 'client_phone', 'client_last_name', 'deposit']
    const selects = scope.flatMap((s) =>
      [...s.src.matchAll(/\.select\(\s*(['"`])([\s\S]*?)\1/g)].map((m) => ({ file: s.file, text: m[2] })),
    )
    // teeth: the session lookup is seen
    expect(selects.some((s) => s.text.includes('drivers!inner('))).toBe(true)
    const offenders = selects.filter((s) => forbidden.some((column) => s.text.includes(column)))
    expect(offenders).toEqual([])
  })

  it('no log line carries a token, a code, an address, a phone number or a position', () => {
    const offenders = scope.flatMap((s) => privateLogs(s.src).map((name) => `${s.file}: ${name}`))
    expect(offenders).toEqual([])
    // teeth: the fixed log lines of the session are read
    expect(scope.flatMap((s) => consoleArguments(s.src)).length).toBeGreaterThanOrEqual(3)
  })
})

describe('every route', () => {
  it('is dynamic', () => {
    const offenders = routes.filter((s) => !/export const dynamic\s*=\s*['"]force-dynamic['"]/.test(s.src))
    expect(offenders.map((s) => s.file)).toEqual([])
  })

  it('caps the declared body and counts the bytes it reads when it writes', () => {
    const offenders = routes.filter((s) => uncappedWrite(s.src, BODYLESS_ROUTES.includes(routeName(s))))
    expect(offenders.map((s) => s.file)).toEqual([])
  })

  it('the library reads a request body in the one capped reader only', () => {
    expect(libFiles.filter((s) => UNBOUNDED_READ.test(s.src)).map((s) => s.file)).toEqual([])
    expect(libFiles.filter((s) => /\.getReader\(/.test(s.src)).map((s) => s.file)).toEqual([`${LIB_ROOT}/body.ts`])
  })

  it('is rate limited with keys the real limiter knows, the session twin included', async () => {
    expect(await limitProblems(routes)).toEqual([])
  })

  it('every key a route may hand to the guard has its limit by address and by session', async () => {
    const missing: string[] = []
    for (const key of DRIVER_API_LIMIT_KEYS) {
      for (const full of [key, `${key}#session`]) {
        if (!Number.isFinite(await limitOf(full))) missing.push(full)
      }
    }
    expect(missing).toEqual([])
  })

  it('goes through requireAppDriver unless it is on the public list', () => {
    const open = routes.filter((s) => !/\brequireAppDriver\(/.test(s.src)).map(routeName)
    expect(open.filter((name) => !PUBLIC_ROUTES.includes(name))).toEqual([])
    expect(open).toEqual(expect.arrayContaining(['auth/request-code', 'auth/verify', 'auth/sign-out', 'meta']))
  })

  it('the sign-in routes deny when the limiter cannot answer', () => {
    const signIn = routes.filter((s) => FAIL_CLOSED_ROUTES.includes(routeName(s)))
    expect(signIn.map(routeName).sort()).toEqual([...FAIL_CLOSED_ROUTES].sort())
    for (const { file, src } of signIn) {
      const calls = [...src.matchAll(/\bcheckRateLimit\(/g)].length
      const closed = [...src.matchAll(/failClosed:\s*true/g)].length
      expect(closed, `${file}: a limit that fails open`).toBeGreaterThanOrEqual(calls)
    }
  })
})

describe('the detectors have teeth', () => {
  const route = (src: string): Source => ({ file: 'sample/route.ts', src })

  it('reports a mistyped limit key', async () => {
    const typo = route("await checkRateLimit('/api/driver/v1/auth/sing-out', ip)")
    expect(await limitProblems([typo])).toEqual(['sample/route.ts: no limit for /api/driver/v1/auth/sing-out'])
    const guarded = route("const gate = await requireAppDriver(request, '/api/driver/v1/reed')")
    expect(await limitProblems([guarded])).toEqual([
      'sample/route.ts: no limit for /api/driver/v1/reed',
      'sample/route.ts: no limit for /api/driver/v1/reed#session',
    ])
  })

  it('reports a key without its session twin, a key in a variable and a route without a limit', async () => {
    const noTwin = route("await requireAppDriver(request, '/api/driver/v1/meta')")
    expect(await limitProblems([noTwin])).toEqual(['sample/route.ts: no limit for /api/driver/v1/meta#session'])
    const variable = route('await checkRateLimit(KEY, ip)')
    expect(await limitProblems([variable])).toEqual([
      'sample/route.ts: no limit key',
      'sample/route.ts: a limit key that is not written out',
    ])
  })

  it('sees the cookie functions, the headers module and a bookings write', () => {
    expect(forbiddenNames("const jar = await cookies()")).toEqual(['cookie function'])
    expect(forbiddenNames("response.cookies.set('a', 'b')")).toEqual(['cookie function'])
    expect(forbiddenNames("import { x } from 'next/headers'")).toEqual(['Next headers module'])
    expect(forbiddenNames('await supabase.auth.getUser()')).toEqual(['Supabase auth helper'])
    expect(bookingWrites("await supabase\n  .from('bookings')\n  .update({ a: 1 })\n  .eq('id', id)\n")).toBe(1)
    expect(bookingWrites("await supabase.from('bookings').select('id').eq('id', id)\n")).toBe(0)
  })

  it('sees a private value in a log line, and leaves fixed text and error codes alone', () => {
    expect(privateLogs('console.error(`[x] failed ${token}`)')).toEqual(['token'])
    expect(privateLogs("console.log('[x]', driver.email)")).toEqual(['email'])
    expect(privateLogs('console.warn(`[x] ${String(parsed.data.code)}`)')).toContain('code')
    expect(privateLogs("console.error('[x] failed', error)")).toEqual(['error'])
    expect(privateLogs('console.info(`at ${rawToken}`)')).toEqual(['rawToken'])
    expect(privateLogs("console.error('[x] token expired code=thrown')")).toEqual([])
    expect(privateLogs('console.error(`[x] failed code=${errorCode(error)} id=${sessionId}`)')).toEqual([])
  })

  it('sees an uncapped write', () => {
    expect(uncappedWrite('export async function POST(request) { await request.json() }')).toBe(true)
    expect(uncappedWrite('export async function POST(request) { await request.json(); enforceMaxBody(request, 1) }')).toBe(true)
    // the declared length alone is not enough
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1); await request.json() }')).toBe(true)
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1); await request.clone().text() }')).toBe(true)
    expect(uncappedWrite('export async function POST(request) { await readJsonBody(request, 1); enforceMaxBody(request, 1) }')).toBe(true)
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1); await readJsonBody(request, 1) }')).toBe(false)
    // a route that reads nothing says so, and one that says so reads nothing
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1) }')).toBe(true)
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1) }', true)).toBe(false)
    expect(uncappedWrite('export async function POST(request) { enforceMaxBody(request, 1); await readJsonBody(request, 1) }', true)).toBe(true)
    expect(uncappedWrite('export async function GET() {}')).toBe(false)
  })
})
