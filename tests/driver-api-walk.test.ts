// @vitest-environment node
import { execFile } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

/**
 * Phase 104 plan 104-11 (API-08): scripts/driver-api/walk.mjs walks the driver API like a store reviewer and answers
 * OK or FAIL. It is started here as a separate program against a small server on this machine that plays the API: once
 * as it should be, and once for each way it can be wrong.
 *
 * Every address, code, token, name and number below is invented. No run may print one of them.
 */

vi.setConfig({ testTimeout: 30_000 })

const WALK = path.resolve(__dirname, '..', 'scripts', 'driver-api', 'walk.mjs')
const EMAIL = ['store.review', 'example.org'].join('@')
const CODE = ['7302', '9514'].join('')
const TOKEN = 'Tk'.repeat(21) + 'x'
const PHONE = ['+4477', '00900103'].join('')
const PASSENGER = 'Maria Preview'
const PRIVATE = [EMAIL, CODE, TOKEN, PHONE, 'Maria', 'Preview']

const TMP = mkdtempSync(path.join(os.tmpdir(), 'driver-api-walk-'))
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

function file(name: string, text: string): string {
  const full = path.join(TMP, name)
  writeFileSync(full, text)
  return full
}

const LOGIN = file('login', `${EMAIL}\n${CODE}\n`)

// == The server that plays the API ====================================================================================

/** One way the API can be wrong. */
type Fault =
  | 'meta' | 'open-without-token' | 'cookie-opens' | 'request-code' | 'sign-in' | 'no-offer' | 'two-offers'
  | 'offer-fee' | 'one-ride' | 'not-a-demo-ride' | 'no-position-sharing' | 'ride-fee' | 'ride-test-mark' | 'no-phone'
  | 'on-my-way' | 'repeat-differs' | 'position-refused' | 'on-site' | 'on-board' | 'completed' | 'not-closed'
  | 'position-stays-open' | 'sign-out' | 'token-survives' | 'cookie-set' | 'version-header-missing'

interface Seen {
  method: string
  path: string
  authorization?: string
  cookie?: string
  body: Record<string, unknown>
}

const ASSIGNMENT = 'de300000-0000-4000-8000-0000000000a3'
const STEP_STATUS: Record<string, string> = {
  en_route: 'en_route',
  on_site: 'on_location',
  on_board: 'on_board',
  completed: 'completed',
}
const STEP_FAULT: Record<string, Fault> = { en_route: 'on-my-way', on_site: 'on-site', on_board: 'on-board', completed: 'completed' }

function api(fault: Fault | null, seen: Seen[]) {
  let status = 'assigned'
  let signedOut = false
  const answered = new Map<string, string>()

  const offer = {
    assignmentId: 'de300000-0000-4000-8000-0000000000a1',
    firstName: 'Anna',
    feeLabel: fault === 'offer-fee' ? 'a fee' : null,
    isTest: false,
  }
  const row = (assignmentId: string) => ({ assignmentId, firstName: 'Maria', isTest: false })

  return (request: IncomingMessage, response: ServerResponse, text: string) => {
    const method = request.method ?? 'GET'
    const route = (request.url ?? '').replace('/api/driver/v1/', '')
    const { authorization, cookie } = request.headers
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    seen.push({ method, path: route, authorization, cookie, body })

    const send = (code: number, payload: unknown, raw?: string) => {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      headers['x-prestigo-min-app-ios'] = '1.0.0'
      if (!(fault === 'version-header-missing' && route === 'rides')) headers['x-prestigo-min-app-android'] = '1.0.0'
      if (fault === 'cookie-set' && route === 'rides') headers['Set-Cookie'] = 'a=b'
      response.writeHead(code, headers)
      response.end(raw ?? JSON.stringify(payload))
    }
    const refused = () => send(401, { error: 'unauthorized' })

    if (route === 'meta') {
      return fault === 'meta'
        ? send(500, { error: 'unavailable' })
        : send(200, { apiVersion: 'v1', minAppVersion: { ios: '1.0.0', android: '1.0.0' } })
    }
    if (route === 'auth/request-code') {
      return fault === 'request-code' ? send(429, { error: 'rate_limited' }) : send(200, { ok: true })
    }
    if (route === 'auth/verify') {
      // A refusal that quotes what was sent: the walk must not repeat it.
      if (fault === 'sign-in' || body.email !== EMAIL || body.code !== CODE) {
        return send(400, { error: `wrong_code ${String(body.email)} ${String(body.code)}` })
      }
      return send(200, { token: TOKEN, expiresAt: '2027-06-01T00:00:00.000Z' })
    }
    if (route === 'auth/sign-out') {
      if (fault === 'sign-out') return send(503, { error: 'unavailable' })
      signedOut = true
      return send(200, { ok: true })
    }

    if (authorization !== `Bearer ${TOKEN}`) {
      if (fault === 'open-without-token' && !authorization && !cookie) return send(200, { offers: [] })
      if (fault === 'cookie-opens' && cookie) return send(200, { offers: [] })
      return refused()
    }
    if (signedOut && fault !== 'token-survives') return refused()

    if (route === 'offers') {
      const offers = fault === 'no-offer' ? [] : fault === 'two-offers' ? [offer, offer] : [offer]
      return send(200, { offers })
    }
    if (route === 'rides') {
      const rows = fault === 'one-ride' ? [row(ASSIGNMENT)] : [row(ASSIGNMENT), row('de300000-0000-4000-8000-0000000000a2')]
      return send(200, { groups: [{ dateIso: '2027-03-10', label: 'Today', rows }] })
    }
    if (route === `trips/${ASSIGNMENT}`) {
      if (status === 'completed' && fault !== 'not-closed') {
        return send(200, { kind: 'closed', closed: { state: 'completed', feeLabel: null, isTest: false } })
      }
      return send(200, {
        kind: 'active',
        trip: {
          assignmentId: ASSIGNMENT,
          reference: fault === 'not-a-demo-ride' ? 'PRG-1234' : 'PRG-DEMO-READY',
          positionSharing: fault !== 'no-position-sharing',
          driverFee: fault === 'ride-fee' ? 'a fee' : null,
          isTest: fault === 'ride-test-mark',
          passengers: [{ name: PASSENGER, ...(fault === 'no-phone' ? {} : { phones: [PHONE] }) }],
        },
      })
    }
    if (route === `trips/${ASSIGNMENT}/actions`) {
      const step = String(body.step)
      const id = String(body.actionId)
      const first = answered.get(id)
      if (first !== undefined) {
        return fault === 'repeat-differs' ? send(200, { ok: true, replay: true }) : send(200, null, first)
      }
      if (fault === STEP_FAULT[step]) return send(409, { error: 'step_conflict' })
      status = STEP_STATUS[step]
      const answer = JSON.stringify({ ok: true, status })
      answered.set(id, answer)
      return send(200, null, answer)
    }
    if (route === `trips/${ASSIGNMENT}/position`) {
      const onTheWay = status === 'en_route' || status === 'on_location'
      if (fault === 'position-refused') return send(200, { status: 'closed' })
      return send(200, { status: onTheWay || fault === 'position-stays-open' ? 'accepted' : 'closed' })
    }
    return send(404, { error: 'not_available' })
  }
}

interface Run {
  status: number | null
  lines: string[]
  all: string
}

function walk(args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    execFile('node', [WALK, ...args], { encoding: 'utf8', cwd: TMP }, (error, stdout, stderr) => {
      const status = error === null ? 0 : typeof error.code === 'number' ? error.code : null
      const all = `${stdout}\n${stderr}`
      resolve({ status, lines: all.split('\n').filter((line) => line.trim() !== ''), all })
    })
  })
}

async function walkAgainst(fault: Fault | null, write: boolean): Promise<Run & { seen: Seen[] }> {
  const seen: Seen[] = []
  const handle = api(fault, seen)
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => (text += chunk))
    request.on('end', () => handle(request, response, text))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const run = await walk(['--base', base, '--login', LOGIN, ...(write ? ['--write'] : [])])
    return { ...run, seen }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const ok = (run: Run) => run.lines.filter((line) => line.startsWith('OK ')).map((line) => line.slice(3).trim())
const failed = (run: Run) =>
  run.lines.filter((line) => line.startsWith('FAIL ')).map((line) => line.slice(5).replace(/ \(.*\)$/, '').trim())

function expectNothingPrivate(run: Run) {
  for (const value of PRIVATE) expect(run.all, 'something private was printed').not.toContain(value)
}

const READ_CHECKS = [
  'meta answers with the oldest supported versions',
  'offers without a token is refused',
  'offers with a cabinet cookie alone is refused',
  'asking for a code answers ok',
  'sign-in with the demo login',
  'exactly one open offer',
  'the offer shows no fee and no test mark',
  'at least two upcoming rides',
  'the ready ride is a demo ride',
  'the ready ride asks for the position',
  'the ready ride shows no fee',
  'the ready ride shows no test mark',
  'the ready ride shows a phone number',
]
const WRITE_CHECKS = [
  'On my way is accepted',
  'the same request again gives the identical answer',
  'a position is accepted',
  'arrived at the pickup is accepted',
  'passenger on board is accepted',
  'the ride is completed',
  'the ride is closed as completed',
  'a position after the end answers closed',
]
const END_CHECKS = ['sign-out', 'the old token is refused', 'no answer sets a cookie', 'every answer names both minimum versions']

// == Good runs ========================================================================================================

describe('walk.mjs: a server that behaves', () => {
  it('reads like a reviewer: every line OK, no write to a ride, signed out at the end', async () => {
    const run = await walkAgainst(null, false)
    expect(failed(run)).toEqual([])
    expect(run.status).toBe(0)
    expect(ok(run)).toEqual([...READ_CHECKS, ...END_CHECKS])
    expect(run.lines.at(-1)).toBe(`The walk passed: ${READ_CHECKS.length + END_CHECKS.length} checks.`)
    expect(run.seen.filter((r) => /actions|position|respond/.test(r.path))).toEqual([])
    expect(run.seen.at(-1)).toMatchObject({ path: 'offers', authorization: `Bearer ${TOKEN}` })
    expectNothingPrivate(run)
  })

  it('with --write drives the ready ride to the end and repeats the first step', async () => {
    const run = await walkAgainst(null, true)
    expect(failed(run)).toEqual([])
    expect(run.status).toBe(0)
    expect(ok(run)).toEqual([...READ_CHECKS, ...WRITE_CHECKS, ...END_CHECKS])
    expect(run.lines.at(-1)).toBe(
      `The walk passed: ${READ_CHECKS.length + WRITE_CHECKS.length + END_CHECKS.length} checks.`,
    )

    const actions = run.seen.filter((r) => r.path.endsWith('/actions')).map((r) => r.body)
    expect(actions.map((a) => a.step)).toEqual(['en_route', 'en_route', 'on_site', 'on_board', 'completed'])
    expect(actions[1].actionId).toBe(actions[0].actionId)
    expect(actions[1].tapAgeMs as number).toBeGreaterThan(actions[0].tapAgeMs as number)
    expect(new Set(actions.map((a) => a.actionId)).size).toBe(4)
    for (const a of actions) expect(a.actionId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expectNothingPrivate(run)
  })

  it('sends the cabinet-style cookie with no token, once', async () => {
    const run = await walkAgainst(null, false)
    const withCookie = run.seen.filter((r) => r.cookie !== undefined)
    expect(withCookie).toHaveLength(1)
    expect(withCookie[0].authorization).toBeUndefined()
    expect(withCookie[0].cookie).toMatch(/^prestigo_driver_session=[A-Za-z0-9_-]{43}$/)
  })
})

// == Broken answers ===================================================================================================

describe('walk.mjs: each broken answer gives FAIL with the name of its check', () => {
  it.each<[Fault, string]>([
    ['meta', 'meta answers with the oldest supported versions'],
    ['open-without-token', 'offers without a token is refused'],
    ['cookie-opens', 'offers with a cabinet cookie alone is refused'],
    ['request-code', 'asking for a code answers ok'],
    ['sign-in', 'sign-in with the demo login'],
    ['no-offer', 'exactly one open offer'],
    ['two-offers', 'exactly one open offer'],
    ['offer-fee', 'the offer shows no fee and no test mark'],
    ['one-ride', 'at least two upcoming rides'],
    ['not-a-demo-ride', 'the ready ride is a demo ride'],
    ['no-position-sharing', 'the ready ride asks for the position'],
    ['ride-fee', 'the ready ride shows no fee'],
    ['ride-test-mark', 'the ready ride shows no test mark'],
    ['no-phone', 'the ready ride shows a phone number'],
    ['on-my-way', 'On my way is accepted'],
    ['repeat-differs', 'the same request again gives the identical answer'],
    ['position-refused', 'a position is accepted'],
    ['on-site', 'arrived at the pickup is accepted'],
    ['on-board', 'passenger on board is accepted'],
    ['completed', 'the ride is completed'],
    ['not-closed', 'the ride is closed as completed'],
    ['position-stays-open', 'a position after the end answers closed'],
    ['sign-out', 'sign-out'],
    ['token-survives', 'the old token is refused'],
    ['cookie-set', 'no answer sets a cookie'],
    ['version-header-missing', 'every answer names both minimum versions'],
  ])('%s', async (fault, check) => {
    const run = await walkAgainst(fault, true)
    expect(failed(run)).toContain(check)
    expect(ok(run)).not.toContain(check)
    expect(run.status).toBe(1)
    expect(run.lines.at(-1)).toMatch(/^The walk FAILED: \d+ of \d+ checks\.$/)
    expectNothingPrivate(run)
  })

  it('writes nothing when the ready ride is not a demo ride', async () => {
    const run = await walkAgainst('not-a-demo-ride', true)
    expect(run.seen.filter((r) => /actions|position|respond/.test(r.path))).toEqual([])
  })

  it('a server that cannot be reached is FAIL, not a crash', async () => {
    const run = await walk(['--base', 'http://127.0.0.1:9', '--login', LOGIN])
    expect(run.status).toBe(1)
    expect(failed(run)).toContain('meta answers with the oldest supported versions')
    expect(run.all).not.toContain('at ')
    expectNothingPrivate(run)
  })
})

// == Wrong arguments ==================================================================================================

describe('walk.mjs: wrong arguments end with exit 2 and one sentence', () => {
  const here = 'http://127.0.0.1:9'

  it.each<[string, string[]]>([
    ['nothing', []],
    ['no login file named', ['--base', here]],
    ['a login file that is not there', ['--base', here, '--login', path.join(TMP, 'absent')]],
    ['a login file with one line', ['--base', here, '--login', file('one-line', `${EMAIL}\n`)]],
    ['a login file with a short code', ['--base', here, '--login', file('short', `${EMAIL}\n${CODE.slice(1)}\n`)]],
    ['a login file with the lines swapped', ['--base', here, '--login', file('swapped', `${CODE}\n${EMAIL}\n`)]],
    ['plain http to another machine', ['--base', 'http://example.com', '--login', LOGIN]],
    ['another scheme', ['--base', 'ftp://example.com', '--login', LOGIN]],
    ['a password inside the address', ['--base', `https://${CODE}:x@example.com`, '--login', LOGIN]],
    ['not an address', ['--base', 'example', '--login', LOGIN]],
    ['an unknown option', ['--base', here, '--login', LOGIN, '--code', CODE]],
    ['an option without its value', ['--login', LOGIN, '--base']],
    ['the code as a bare argument', ['--base', here, '--login', LOGIN, CODE]],
  ])('%s', async (_name, args) => {
    const run = await walk(args)
    expect(run.status).toBe(2)
    expect(run.lines).toHaveLength(1)
    expect(run.lines[0].endsWith('.')).toBe(true)
    expectNothingPrivate(run)
  })
})
