#!/usr/bin/env node
// Phase 104 plan 104-11 (API-08): one command that walks the driver API like a store reviewer. Answers OK or FAIL.
//
//   node scripts/driver-api/walk.mjs --base <address> --login <file> [--write]
//
//   --base   the site: https, or http on this machine
//   --login  a file of two lines: the demo address, then the 8-digit demo code. The script reads it itself, so that
//            neither of them is ever an argument.
//   --write  also drive the ready ride: On my way (sent twice), a position, the other three steps, the end.
//
// Only the demo driver can sign in with that file, so the same walk serves staging and the live site. It is not only
// reading even without --write: a demo sign-in makes the three demo rides fresh, and the walk signs out at the end.
// With --write the ready ride is left completed; the next demo sign-in makes it fresh again. Nothing is written to a
// ride unless the server says it is a demo ride.
//
// Every check prints one line, OK or FAIL with its name; the last line is the verdict. Nothing of an answer is printed
// but an HTTP status and a fixed error word: no token, code, address, phone number or name.
//
// Exit status: 0 every check OK, 1 a check failed, 2 wrong arguments or login file. Plain Node 18 or newer.
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

const USAGE = 'Usage: node scripts/driver-api/walk.mjs --base <address> --login <file> [--write].'
const API = '/api/driver/v1'
const TIMEOUT_MS = 30_000
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']
const APP_HEADERS = {
  'x-prestigo-app-platform': 'ios',
  'x-prestigo-app-version': '1.0.0',
  'x-prestigo-app-build': '1',
}
const CABINET_COOKIE = 'prestigo_driver_session'
const DEMO_REFERENCE = 'PRG-DEMO-'
// The pickup of the ready ride, Old Town Square: a position the server throws away.
const PICKUP = { lat: 50.0875, lng: 14.4213, accuracy: 10, ageMs: 100 }
const VERSION = /^\d+\.\d+\.\d+$/
const ERROR_WORD = /^[a-z_]{1,40}$/

/** One sentence and exit 2. The arguments are never quoted: a code typed by mistake must not reach the screen. */
function usage(sentence) {
  console.error(sentence)
  process.exit(2)
}

function readArguments(argv) {
  const options = { write: false }
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i]
    if (name === '--write') {
      options.write = true
    } else if ((name === '--base' || name === '--login') && i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
      options[name.slice(2)] = argv[(i += 1)]
    } else {
      usage(`Unknown or incomplete option. ${USAGE}`)
    }
  }
  if (!options.base || !options.login) usage(USAGE)
  return options
}

function readBase(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    usage('--base is not an address.')
  }
  const allowed = url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOSTS.includes(url.hostname))
  if (!allowed || url.username || url.password) usage('--base must be an https address, or http on this machine.')
  return url.origin
}

function readLogin(file) {
  let text
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    usage('The login file cannot be read.')
  }
  const [email = '', code = ''] = text.split('\n').map((line) => line.trim())
  if (!email.includes('@') || !/^\d{8}$/.test(code)) {
    usage('The login file must hold two lines: the address, then the 8-digit code.')
  }
  return { email, code }
}

const options = readArguments(process.argv.slice(2))
const base = readBase(options.base)
const login = readLogin(options.login)

// == Asking and judging ================================================================================================

const results = []
const answers = { count: 0, cookies: 0, unversioned: 0 }

async function call(method, path, { token, body, cookie } = {}) {
  try {
    const response = await fetch(`${base}${API}/${path}`, {
      method,
      headers: {
        ...APP_HEADERS,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      // A redirect would carry the login or the token somewhere else.
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await response.text()
    answers.count += 1
    if (response.headers.get('set-cookie') !== null) answers.cookies += 1
    const versions = ['x-prestigo-min-app-ios', 'x-prestigo-min-app-android'].map((h) => response.headers.get(h))
    if (!versions.every((v) => v !== null && VERSION.test(v))) answers.unversioned += 1
    let json = null
    try {
      json = JSON.parse(text)
    } catch {
      // Not JSON: every check that reads a value fails.
    }
    return { status: response.status, text, json }
  } catch {
    return { status: 0, text: '', json: null }
  }
}

/** What may be said about an answer: its status and, when it is one, the server's fixed error word. */
function said(answer) {
  if (answer.status === 0) return 'no answer'
  const word = answer.json?.error
  return typeof word === 'string' && ERROR_WORD.test(word) ? `status ${answer.status} ${word}` : `status ${answer.status}`
}

function check(name, passed, answer) {
  results.push(Boolean(passed))
  console.log(passed ? `OK   ${name}` : `FAIL ${name}${answer ? ` (${said(answer)})` : ''}`)
  return Boolean(passed)
}

const is200 = (answer) => answer.status === 200 && answer.json !== null
const noFeeNoMark = (item) => item?.feeLabel === null && item?.isTest === false

// == The walk ==========================================================================================================

async function walk() {
  const meta = await call('GET', 'meta')
  check(
    'meta answers with the oldest supported versions',
    is200(meta) &&
      meta.json.apiVersion === 'v1' &&
      VERSION.test(meta.json.minAppVersion?.ios ?? '') &&
      VERSION.test(meta.json.minAppVersion?.android ?? ''),
    meta,
  )

  const bare = await call('GET', 'offers')
  check('offers without a token is refused', bare.status === 401, bare)

  // Shaped like a cabinet session, and nobody's.
  const cookie = `${CABINET_COOKIE}=${randomBytes(32).toString('base64url')}`
  const cookied = await call('GET', 'offers', { cookie })
  check('offers with a cabinet cookie alone is refused', cookied.status === 401, cookied)

  const asked = await call('POST', 'auth/request-code', { body: { email: login.email } })
  check('asking for a code answers ok', is200(asked) && asked.json.ok === true, asked)

  const signed = await call('POST', 'auth/verify', { body: { email: login.email, code: login.code } })
  const token = typeof signed.json?.token === 'string' ? signed.json.token : ''
  if (!check('sign-in with the demo login', signed.status === 200 && token !== '', signed)) return

  const offered = await call('GET', 'offers', { token })
  const offers = Array.isArray(offered.json?.offers) ? offered.json.offers : []
  check('exactly one open offer', is200(offered) && offers.length === 1, offered)
  check('the offer shows no fee and no test mark', offers.length > 0 && offers.every(noFeeNoMark), offered)

  const listed = await call('GET', 'rides', { token })
  const rows = (Array.isArray(listed.json?.groups) ? listed.json.groups : []).flatMap((group) => group?.rows ?? [])
  check('at least two upcoming rides', is200(listed) && rows.length >= 2, listed)

  await readyRide(token, typeof rows[0]?.assignmentId === 'string' ? rows[0].assignmentId : '')

  const out = await call('POST', 'auth/sign-out', { token })
  check('sign-out', is200(out) && out.json.ok === true, out)
  const after = await call('GET', 'offers', { token })
  check('the old token is refused', after.status === 401, after)
}

/** The ride with the earliest pickup is the one ready to start. */
async function readyRide(token, assignmentId) {
  const path = `trips/${encodeURIComponent(assignmentId)}`
  const opened = await call('GET', path, { token })
  const trip = opened.json?.kind === 'active' ? opened.json.trip : null
  const demo = typeof trip?.reference === 'string' && trip.reference.startsWith(DEMO_REFERENCE)

  check('the ready ride is a demo ride', assignmentId !== '' && demo, opened)
  check('the ready ride asks for the position', trip?.positionSharing === true, opened)
  check('the ready ride shows no fee', trip !== null && trip?.driverFee === null, opened)
  check('the ready ride shows no test mark', trip?.isTest === false, opened)
  check(
    'the ready ride shows a phone number',
    (trip?.passengers ?? []).some((passenger) => (passenger?.phones ?? []).length > 0),
    opened,
  )

  // Never a write to a ride that the server does not call a demo ride.
  if (options.write && demo) await drive(token, path)
}

async function drive(token, path) {
  const step = async (name, stepName, actionId = randomUUID(), tapAgeMs = 1000) => {
    const answer = await call('POST', `${path}/actions`, {
      token,
      body: { actionId, tapAgeMs, type: 'step', step: stepName },
    })
    if (name) check(name, is200(answer) && answer.json.ok === true, answer)
    return answer
  }
  const position = () => call('POST', `${path}/position`, { token, body: PICKUP })

  const actionId = randomUUID()
  const first = await step('On my way is accepted', 'en_route', actionId, 1000)
  // The same action once more, as an app that lost the answer sends it: later, so with a larger tap age.
  const again = await step(null, 'en_route', actionId, 6000)
  check(
    'the same request again gives the identical answer',
    again.status === 200 && again.status === first.status && again.text === first.text,
    again,
  )

  const sent = await position()
  check('a position is accepted', is200(sent) && sent.json.status === 'accepted', sent)

  await step('arrived at the pickup is accepted', 'on_site')
  await step('passenger on board is accepted', 'on_board')
  await step('the ride is completed', 'completed')

  const closed = await call('GET', path, { token })
  check(
    'the ride is closed as completed',
    is200(closed) && closed.json.kind === 'closed' && closed.json.closed?.state === 'completed',
    closed,
  )

  const late = await position()
  check('a position after the end answers closed', is200(late) && late.json.status === 'closed', late)
}

try {
  await walk()
} catch {
  // An answer of a shape nobody expects. Its content is not printed.
  check('the walk ran to its end', false)
}

check('no answer sets a cookie', answers.count > 0 && answers.cookies === 0)
check('every answer names both minimum versions', answers.count > 0 && answers.unversioned === 0)

const failures = results.filter((passed) => !passed).length
console.log(
  failures === 0
    ? `The walk passed: ${results.length} checks.`
    : `The walk FAILED: ${failures} of ${results.length} checks.`,
)
process.exitCode = failures === 0 ? 0 : 1
