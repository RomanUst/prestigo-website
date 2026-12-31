// @vitest-environment node
import { execFile, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

/**
 * Phase 103 (FND-04): the check scripts of the driver app answer yes or no.
 * They are started here as separate programs with example files in a
 * throwaway folder. Nothing is imported from apps/, and no test reads the real
 * apps/driver/app.json or src/crash/config.ts: the owner's values are written
 * there later, and this file has to pass before and after that.
 *
 * Every address, name and number below is invented.
 */

vi.setConfig({ testTimeout: 30_000 })

const ROOT = path.resolve(__dirname, '..')
const SCRIPTS = path.join(ROOT, 'apps', 'driver', 'scripts')
const CRASH_EVENTS = path.join(SCRIPTS, 'check-crash-events.mjs')
const CRASH_EVENTS_SH = path.join(SCRIPTS, 'check-crash-events.sh')
const RELEASE_CONFIG = path.join(SCRIPTS, 'check-release-config.mjs')
const CHECK_16K = path.join(SCRIPTS, 'check_16k.py')

const TMP = mkdtempSync(path.join(os.tmpdir(), 'driver-app-scripts-'))
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

let counter = 0
function freshDir(): string {
  counter += 1
  const dir = path.join(TMP, `case-${counter}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

type Result = { status: number | null; stdout: string; stderr: string; all: string }
type Extra = Record<string, string | undefined>

// The scripts never see a Sentry setting of the machine the tests run on.
function envWith(extra: Extra = {}): NodeJS.ProcessEnv {
  return {
    ...process.env,
    SENTRY_READ_TOKEN: undefined,
    SENTRY_ORG: undefined,
    SENTRY_PROJECT: undefined,
    SENTRY_AUTH_TOKEN: undefined,
    ...extra,
  }
}

function run(command: string, args: string[], extra: Extra = {}, input?: string): Result {
  const done = spawnSync(command, args, { encoding: 'utf8', env: envWith(extra), input, cwd: TMP })
  const stdout = done.stdout ?? ''
  const stderr = done.stderr ?? ''
  return { status: done.status, stdout, stderr, all: `${stdout}\n${stderr}` }
}

// Like run, but the test keeps running meanwhile (needed when the test itself is the server).
function runAsync(command: string, args: string[], extra: Extra = {}): Promise<Result> {
  return new Promise(resolve => {
    execFile(command, args, { encoding: 'utf8', env: envWith(extra), cwd: TMP }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === 'number' ? error.code : null
      resolve({ status: code, stdout, stderr, all: `${stdout}\n${stderr}` })
    })
  })
}

function lines(text: string, start: string): string[] {
  return text.split('\n').filter(line => line.startsWith(start))
}

// ---------------------------------------------------------------------------
// check-crash-events.mjs
// ---------------------------------------------------------------------------

type Platform = 'ios' | 'android'
type Kind = 'js' | 'native'
type Json = Record<string, unknown>

const RELEASE = 'com.example.driver@1.0.0+7'
const MODEL: Record<Platform, string> = { ios: 'iPhone15,2', android: 'Pixel 8' }
const OS_NAME: Record<Platform, string> = { ios: 'iOS', android: 'Android' }
const GROUPS: [Platform, Kind][] = [
  ['ios', 'js'],
  ['ios', 'native'],
  ['android', 'js'],
  ['android', 'native'],
]

let serial = 0
function eventId(): string {
  serial += 1
  return serial.toString(16).padStart(32, '0')
}

// An event the way the app sends it.
function sentEvent(platform: Platform, kind: Kind, extra: Json = {}): Json {
  return {
    event_id: eventId(),
    timestamp: 1798566728 + serial,
    release: RELEASE,
    tags: { test_crash: kind },
    contexts: { device: { model: MODEL[platform] }, os: { name: OS_NAME[platform], version: '18.1' } },
    exception: { values: [{ type: 'Error', value: '[removed]' }] },
    ...extra,
  }
}

// The same event the way the Sentry API hands it back.
function storedEvent(platform: Platform, kind: Kind, extra: Json = {}): Json {
  const id = eventId()
  return {
    id,
    eventID: id,
    dateCreated: new Date((1798566728 + serial) * 1000).toISOString(),
    tags: [
      { key: 'test_crash', value: kind },
      { key: 'release', value: RELEASE },
      { key: 'os.name', value: OS_NAME[platform] },
      { key: 'device', value: MODEL[platform] },
    ],
    user: null,
    contexts: { device: { type: 'device', model: MODEL[platform] }, os: { type: 'os', name: OS_NAME[platform] } },
    entries: [
      { type: 'exception', data: { values: [{ type: 'Error', value: '[removed]' }] } },
      { type: 'breadcrumbs', data: { values: [] } },
    ],
    ...extra,
  }
}

function fourGood(make: (platform: Platform, kind: Kind) => Json = sentEvent): Json[] {
  return GROUPS.map(([platform, kind]) => make(platform, kind))
}

function judge(events: unknown, args: string[] = []): Result {
  const file = path.join(freshDir(), 'events.json')
  writeFileSync(file, typeof events === 'string' ? events : JSON.stringify(events))
  return run('node', [CRASH_EVENTS, '--file', file, ...args])
}

// Three good events and this one as the iPhone JavaScript crash.
function judgeWithIosJsAnd(event: Json, args: string[]): Result {
  return judge([event, sentEvent('ios', 'native'), sentEvent('android', 'js'), sentEvent('android', 'native')], args)
}

function judgeWithIosJs(event: Json): Result {
  return judgeWithIosJsAnd(event, [])
}

describe('check-crash-events.mjs: a saved list of events', () => {
  it('four good events give four OK lines and exit 0', () => {
    const result = judge(fourGood())
    expect(result.status).toBe(0)
    const ok = lines(result.stdout, 'OK ')
    expect(ok).toHaveLength(4)
    for (const [platform, kind] of GROUPS) {
      expect(ok.some(line => line.includes(`${platform}/${kind}`)), `${platform}/${kind}`).toBe(true)
    }
    expect(lines(result.all, 'FAIL')).toEqual([])
  })

  it('reads events in the form the Sentry API hands back', () => {
    const result = judge(fourGood(storedEvent))
    expect(result.status).toBe(0)
    expect(lines(result.stdout, 'OK ')).toHaveLength(4)
  })

  it('names release and phone model on an OK line', () => {
    const result = judge(fourGood())
    const line = lines(result.stdout, 'OK ').find(text => text.includes('android/js')) ?? ''
    expect(line).toContain(RELEASE)
    expect(line).toContain('Pixel 8')
  })

  it('a missing group fails and is named', () => {
    const result = judge(fourGood().slice(0, 3))
    expect(result.status).toBe(1)
    const failed = lines(result.stdout, 'FAIL')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toContain('android/native')
    expect(failed[0]).toContain('no test crash event')
    expect(lines(result.stdout, 'OK ')).toHaveLength(3)
  })

  it.each<[string, Json, string]>([
    ['no release', sentEvent('ios', 'js', { release: undefined }), 'no release'],
    ['an empty release', sentEvent('ios', 'js', { release: '' }), 'no release'],
    ['no phone model', sentEvent('ios', 'js', { contexts: { os: { name: 'iOS' } } }), 'no phone model'],
    [
      'a phone model that was removed',
      sentEvent('ios', 'js', { contexts: { device: { model: '[removed]' }, os: { name: 'iOS' } } }),
      'no phone model',
    ],
    [
      'the marker in the error text',
      sentEvent('ios', 'js', { exception: { values: [{ type: 'Error', value: 'passenger CANARY Testname' }] } }),
      'CANARY',
    ],
    [
      'the marker in small letters deep inside',
      sentEvent('ios', 'js', { extra: { a: [{ b: { url: 'https://canary.invalid/x' } }] } }),
      'CANARY',
    ],
    ['a user IP address', sentEvent('ios', 'js', { user: { ip_address: '198.51.100.77' } }), 'IP address'],
    ['a breadcrumb', sentEvent('ios', 'js', { breadcrumbs: [{ category: 'console', message: 'hello' }] }), 'breadcrumb'],
    [
      'a breadcrumb, wrapped in values',
      sentEvent('ios', 'js', { breadcrumbs: { values: [{ category: 'console', message: 'hello' }] } }),
      'breadcrumb',
    ],
    [
      'a breadcrumb, API form',
      storedEvent('ios', 'js', {
        entries: [{ type: 'breadcrumbs', data: { values: [{ category: 'http', data: { url: 'https://x.test' } }] } }],
      }),
      'breadcrumb',
    ],
    [
      'a personal phone name',
      sentEvent('ios', 'js', { contexts: { device: { model: 'iPhone15,2', name: 'Vendula iPhone' }, os: { name: 'iOS' } } }),
      'phone name',
    ],
  ])('an event with %s fails and the reason is named', (_name, event, reason) => {
    const result = judgeWithIosJs(event)
    expect(result.status).toBe(1)
    const failed = lines(result.stdout, 'FAIL')
    expect(failed).toHaveLength(1)
    expect(failed[0]).toContain('ios/js')
    expect(failed[0]).toContain(reason)
    expect(lines(result.stdout, 'OK ')).toHaveLength(3)
  })

  it('a user without an IP address and a generic phone name pass', () => {
    const event = storedEvent('ios', 'js', {
      user: { id: null, ip_address: null },
      contexts: { device: { type: 'device', model: 'iPhone15,2', name: 'iPhone' }, os: { type: 'os', name: 'iOS' } },
    })
    const result = judgeWithIosJs(event)
    expect(result.status).toBe(0)
  })

  it('all reasons of one event are named together', () => {
    const event = sentEvent('ios', 'js', {
      release: undefined,
      user: { ip_address: '198.51.100.77' },
      breadcrumbs: [{ message: 'CANARY' }],
    })
    const failed = lines(judgeWithIosJs(event).stdout, 'FAIL')
    expect(failed).toHaveLength(1)
    for (const reason of ['no release', 'IP address', 'breadcrumb', 'CANARY']) expect(failed[0]).toContain(reason)
  })

  it.each<[string, unknown]>([
    ['an empty list', []],
    ['events without the tag test_crash', fourGood().map(event => ({ ...event, tags: {} }))],
    ['a tag value that is no crash kind', fourGood().map(event => ({ ...event, tags: { test_crash: 'maybe' } }))],
  ])('%s gives exit 1', (_name, events) => {
    const result = judge(events)
    expect(result.status).toBe(1)
    expect(lines(result.stdout, 'OK ')).toEqual([])
    expect(lines(result.stdout, 'FAIL').length).toBeGreaterThanOrEqual(4)
  })

  it('judges the newest event of a group', () => {
    const older = sentEvent('ios', 'js', { timestamp: 1000, breadcrumbs: [{ message: 'old' }] })
    const newer = sentEvent('ios', 'js', { timestamp: 2000 })
    expect(judgeWithIosJs(older).status).toBe(1)
    const both = [older, newer, sentEvent('ios', 'native'), sentEvent('android', 'js'), sentEvent('android', 'native')]
    expect(judge(both).status).toBe(0)
    expect(judge([...both].reverse()).status).toBe(0)

    const bad = sentEvent('ios', 'js', { timestamp: 3000, breadcrumbs: [{ message: 'new' }] })
    expect(judge([bad, ...both]).status).toBe(1)
  })

  it('never repeats the content of an event', () => {
    const secret = 'XYZSECRET'
    const event = sentEvent('ios', 'js', {
      user: { ip_address: '198.51.100.77', email: `${secret}@example.com` },
      breadcrumbs: [{ message: `${secret} CANARY`, data: { url: `https://canary.invalid/${secret}` } }],
      exception: { values: [{ type: 'Error', value: `CANARY ${secret}` }] },
      contexts: { device: { model: 'iPhone15,2', name: `${secret} phone` }, os: { name: 'iOS' } },
      [secret]: secret,
    })
    const result = judgeWithIosJs(event)
    expect(result.status).toBe(1)
    expect(result.all).not.toContain(secret)
    expect(result.all).not.toContain('198.51.100.77')
    expect(result.all).not.toContain('canary.invalid')
  })

  it('does not print a release or a model that holds the marker or odd characters', () => {
    const event = sentEvent('ios', 'js', {
      release: 'CANARY Testname <b>',
      contexts: { device: { model: 'CANARY Street 12' }, os: { name: 'iOS' } },
    })
    const result = judgeWithIosJs(event)
    expect(result.status).toBe(1)
    expect(result.all).not.toContain('Testname')
    expect(result.all).not.toContain('Street 12')
  })

  // Review L1: an old report must not stand in for the build under test.
  describe('--release', () => {
    const OLD = 'com.example.driver@1.0.0+6'

    it('four events of the wanted release pass', () => {
      const result = judge(fourGood(), ['--release', RELEASE])
      expect(result.status).toBe(0)
      expect(lines(result.stdout, 'OK ')).toHaveLength(4)
    })

    it('events of another release fail in every group and the wanted release is named', () => {
      const result = judge(fourGood(), ['--release', OLD])
      expect(result.status).toBe(1)
      const failed = lines(result.stdout, 'FAIL')
      expect(failed).toHaveLength(4)
      for (const line of failed) {
        expect(line).toContain('another release')
        expect(line).toContain(OLD)
      }
      expect(lines(result.stdout, 'OK ')).toEqual([])
    })

    it('a group whose newest event is an old report fails, even with a good report of the wanted release before it', () => {
      const wanted = sentEvent('ios', 'js', { timestamp: 1000 })
      const stale = sentEvent('ios', 'js', { timestamp: 2000, release: OLD })
      const result = judge(
        [wanted, stale, sentEvent('ios', 'native'), sentEvent('android', 'js'), sentEvent('android', 'native')],
        ['--release', RELEASE],
      )
      expect(result.status).toBe(1)
      const failed = lines(result.stdout, 'FAIL')
      expect(failed).toHaveLength(1)
      expect(failed[0]).toContain('ios/js')
      expect(failed[0]).toContain('another release')
    })

    it('a group that only has an old report fails', () => {
      const result = judgeWithIosJsAnd(sentEvent('ios', 'js', { release: OLD }), ['--release', RELEASE])
      expect(result.status).toBe(1)
      expect(lines(result.stdout, 'FAIL')).toHaveLength(1)
    })

    it('reads the release of an event in the form the Sentry API hands back', () => {
      expect(judge(fourGood(storedEvent), ['--release', RELEASE]).status).toBe(0)
      expect(judge(fourGood(storedEvent), ['--release', OLD]).status).toBe(1)
    })

    it('each platform can have its own release', () => {
      const android = 'com.example.driver@1.0.0+9'
      const events = [
        sentEvent('ios', 'js'),
        sentEvent('ios', 'native'),
        sentEvent('android', 'js', { release: android }),
        sentEvent('android', 'native', { release: android }),
      ]
      expect(judge(events, ['--release-ios', RELEASE, '--release-android', android]).status).toBe(0)
      expect(judge(events, ['--release', RELEASE]).status).toBe(1)
      const swapped = judge(events, ['--release-ios', android, '--release-android', RELEASE])
      expect(lines(swapped.stdout, 'FAIL')).toHaveLength(4)
    })

    it.each(['', 'two words', 'a;b', '<b>', 'x'.repeat(200)])('refuses the value "%s"', value => {
      const result = judge(fourGood(), ['--release', value])
      expect(result.status).toBe(2)
      expect(lines(result.stdout, 'OK ')).toEqual([])
    })

    it('without it the check still runs and says that an old report can pass', () => {
      const result = judge(fourGood())
      expect(result.status).toBe(0)
      expect(result.stderr).toContain('--release')
    })

    it('with it nothing is said about old reports', () => {
      expect(judge(fourGood(), ['--release', RELEASE]).stderr).not.toContain('--release')
    })
  })

  // Review L1: the marker fails the check wherever it is, tagged or not.
  describe('the marker in any event', () => {
    it('an event without the tag that holds the marker fails the check and is counted', () => {
      const dirty = sentEvent('android', 'native', { tags: {}, message: 'passenger CANARY Testname' })
      const result = judge([...fourGood(), dirty])
      expect(result.status).toBe(1)
      expect(lines(result.stdout, 'OK ')).toHaveLength(4)
      const failed = lines(result.stdout, 'FAIL')
      expect(failed).toHaveLength(1)
      expect(failed[0]).toContain('1 other event')
      expect(failed[0]).toContain('CANARY')
      expect(failed[0]).toContain(String(dirty.event_id))
    })

    it('an event that names no platform and holds the marker fails the check', () => {
      const dirty = { event_id: eventId(), breadcrumbs: [{ message: 'canary.invalid' }] }
      expect(judge([...fourGood(), dirty]).status).toBe(1)
    })

    it('an older tagged event of a group that holds the marker fails the check', () => {
      const older = sentEvent('ios', 'js', { timestamp: 1000, extra: { note: 'CANARY Street 12' } })
      const newer = sentEvent('ios', 'js', { timestamp: 2000 })
      const result = judge([older, newer, sentEvent('ios', 'native'), sentEvent('android', 'js'), sentEvent('android', 'native')])
      expect(result.status).toBe(1)
      expect(lines(result.stdout, 'OK ')).toHaveLength(4)
      expect(lines(result.stdout, 'FAIL')).toHaveLength(1)
    })

    it('the marker in the newest event of a group is reported once, on the line of that group', () => {
      const dirty = sentEvent('ios', 'js', { exception: { values: [{ type: 'Error', value: 'CANARY' }] } })
      const failed = lines(judgeWithIosJs(dirty).stdout, 'FAIL')
      expect(failed).toHaveLength(1)
      expect(failed[0]).toContain('ios/js')
    })

    it('many such events are counted and only a few ids are listed', () => {
      const dirty = Array.from({ length: 12 }, () => sentEvent('ios', 'js', { tags: {}, message: 'CANARY' }))
      const result = judge([...fourGood(), ...dirty])
      const failed = lines(result.stdout, 'FAIL')
      expect(failed).toHaveLength(1)
      expect(failed[0]).toContain('12 other event')
      expect((failed[0].match(/[0-9a-f]{32}/g) ?? []).length).toBe(5)
    })

    it('never repeats the content of such an event', () => {
      const secret = 'XYZSECRET'
      const dirty = { event_id: eventId(), message: `CANARY ${secret}`, [secret]: `https://canary.invalid/${secret}` }
      const result = judge([...fourGood(), dirty])
      expect(result.status).toBe(1)
      expect(result.all).not.toContain(secret)
      expect(result.all).not.toContain('canary.invalid')
    })

    it('clean events without the tag change nothing', () => {
      const other = sentEvent('ios', 'js', { tags: {}, message: '[removed]' })
      const result = judge([...fourGood(), other])
      expect(result.status).toBe(0)
      expect(lines(result.all, 'FAIL')).toEqual([])
    })
  })

  it.each<[string, string]>([
    ['a file that is not JSON', '{ not json'],
    ['a file that holds no list', '{"a": 1}'],
  ])('%s gives exit 1 and a plain sentence', (_name, text) => {
    const result = judge(text)
    expect(result.status).toBe(1)
    expect(result.all).not.toMatch(/\n\s+at .+:\d+:\d+/)
    expect(result.stderr.trim()).not.toBe('')
  })

  it('a file that does not exist gives exit 1', () => {
    const result = run('node', [CRASH_EVENTS, '--file', path.join(TMP, 'nowhere.json')])
    expect(result.status).toBe(1)
    expect(result.all).not.toMatch(/\n\s+at .+:\d+:\d+/)
  })
})

// A stand-in for the Sentry API on this machine. Each page is one answer.
type Page = { status?: number; events?: Json[]; next?: string }
type Seen = { url: string; authorization: string | undefined }

async function withApi(
  pages: (base: string) => Page[],
  body: (base: string, seen: Seen[]) => Promise<void>,
): Promise<void> {
  const seen: Seen[] = []
  let answers: Page[] = []
  const server: Server = createServer((request: IncomingMessage, response) => {
    seen.push({ url: request.url ?? '', authorization: request.headers.authorization })
    const page = answers[seen.length - 1] ?? { events: [] }
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (page.next !== undefined) headers.link = `<${page.next}>; rel="next"; results="true"; cursor="0:100:0"`
    response.writeHead(page.status ?? 200, headers)
    response.end(JSON.stringify(page.status === undefined ? (page.events ?? []) : { detail: 'refused' }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  answers = pages(base)
  try {
    await body(base, seen)
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}

describe('check-crash-events.mjs: asking the API', () => {
  const token = ['fixture', 'read', 'token', String(Date.now())].join('-')
  const names = { SENTRY_ORG: 'example-org', SENTRY_PROJECT: 'example-project' }

  it('stops with a plain sentence when the token is not set', () => {
    const result = run('node', [CRASH_EVENTS, '--api-base', 'http://127.0.0.1:9'], names)
    expect(result.status).toBe(1)
    expect(result.all).toContain('SENTRY_READ_TOKEN')
    expect(lines(result.stdout, 'OK ')).toEqual([])
  })

  it('refuses an API address that is not this machine', () => {
    const result = run('node', [CRASH_EVENTS, '--api-base', 'https://example.com'], {
      ...names,
      SENTRY_READ_TOKEN: token,
    })
    expect(result.status).not.toBe(0)
    expect(result.all).toContain('--api-base')
    expect(result.all).not.toContain(token)
  })

  it('asks for full events of the last 30 days, follows pages and sends the token as a header', async () => {
    const good = fourGood(storedEvent)
    await withApi(
      base => [
        { events: good.slice(0, 2), next: `${base}/api/0/projects/example-org/example-project/events/?full=true&cursor=0:100:0` },
        { events: good.slice(2) },
      ],
      async (base, seen) => {
        const result = await runAsync('node', [CRASH_EVENTS, '--api-base', base], { ...names, SENTRY_READ_TOKEN: token })
        expect(result.status).toBe(0)
        expect(lines(result.stdout, 'OK ')).toHaveLength(4)
        expect(seen).toHaveLength(2)
        expect(seen[0].url).toContain('/api/0/projects/example-org/example-project/events/')
        expect(seen[0].url).toContain('full=true')
        expect(seen[0].url).toContain('statsPeriod=30d')
        expect(seen[1].url).toContain('cursor=')
        expect(seen.map(entry => entry.authorization)).toEqual([`Bearer ${token}`, `Bearer ${token}`])
        expect(result.all).not.toContain(token)
      },
    )
  })

  it('--days narrows the period', async () => {
    await withApi(
      () => [{ events: fourGood(storedEvent) }],
      async (base, seen) => {
        const result = await runAsync('node', [CRASH_EVENTS, '--api-base', base, '--days', '7'], {
          ...names,
          SENTRY_READ_TOKEN: token,
        })
        expect(result.status).toBe(0)
        expect(seen[0].url).toContain('statsPeriod=7d')
      },
    )
  })

  it('an event without the tag on a later page that holds the marker fails the check', async () => {
    const dirty = storedEvent('android', 'native', { tags: [], message: 'passenger CANARY Testname' })
    await withApi(
      base => [
        { events: fourGood(storedEvent), next: `${base}/api/0/projects/example-org/example-project/events/?full=true&cursor=0:100:0` },
        { events: [dirty] },
      ],
      async base => {
        const result = await runAsync('node', [CRASH_EVENTS, '--api-base', base, '--release', RELEASE], {
          ...names,
          SENTRY_READ_TOKEN: token,
        })
        expect(result.status).toBe(1)
        expect(lines(result.stdout, 'OK ')).toHaveLength(4)
        expect(lines(result.stdout, 'FAIL')).toHaveLength(1)
        expect(result.all).not.toContain('Testname')
      },
    )
  })

  it('--release is checked on events that came from the API', async () => {
    await withApi(
      () => [{ events: fourGood(storedEvent) }, { events: fourGood(storedEvent) }],
      async base => {
        const env = { ...names, SENTRY_READ_TOKEN: token }
        const good = await runAsync('node', [CRASH_EVENTS, '--api-base', base, '--release', RELEASE], env)
        expect(good.status).toBe(0)
        const stale = await runAsync('node', [CRASH_EVENTS, '--api-base', base, '--release', 'com.example.driver@1.0.0+8'], env)
        expect(stale.status).toBe(1)
        expect(lines(stale.stdout, 'FAIL')).toHaveLength(4)
      },
    )
  })

  it.each([401, 403])('on %i it says which rights the token needs and does not print it', async status => {
    await withApi(
      () => [{ status }],
      async base => {
        const result = await runAsync('node', [CRASH_EVENTS, '--api-base', base], { ...names, SENTRY_READ_TOKEN: token })
        expect(result.status).toBe(1)
        expect(result.all).toContain('event:read')
        expect(result.all).toContain('project:read')
        expect(result.all).not.toContain(token)
      },
    )
  })

  it('does not follow a next page on another address, so the token goes nowhere else', async () => {
    await withApi(
      () => [{ events: [] }],
      async (elsewhere, seenElsewhere) => {
        await withApi(
          () => [{ events: fourGood(storedEvent), next: `${elsewhere}/api/0/projects/a/b/events/?cursor=1` }],
          async (base, seen) => {
            const result = await runAsync('node', [CRASH_EVENTS, '--api-base', base], {
              ...names,
              SENTRY_READ_TOKEN: token,
            })
            expect(result.status).toBe(1)
            expect(seen).toHaveLength(1)
            expect(seenElsewhere).toEqual([])
            expect(result.all).not.toContain(token)
          },
        )
      },
    )
  })
})

describe('check-crash-events.sh: the owner’s wrapper', () => {
  const source = (): string => readFileSync(CRASH_EVENTS_SH, 'utf8')

  it('is valid bash', () => {
    expect(run('bash', ['-n', CRASH_EVENTS_SH]).status).toBe(0)
  })

  it('reads the token without showing it and never puts it on a command line', () => {
    const text = source()
    expect(text).toContain('read -rs')
    const commandLines = text.split('\n').filter(line => /^\s*(node|npx|curl)\b/.test(line))
    expect(commandLines.length).toBeGreaterThan(0)
    for (const line of commandLines) expect(line).not.toMatch(/TOKEN/)
  })

  it('hands the typed token on through the environment and runs the check', () => {
    const token = ['typed', 'token', String(Date.now())].join('-')
    const file = path.join(freshDir(), 'events.json')
    writeFileSync(file, JSON.stringify(fourGood()))
    const result = run('bash', [CRASH_EVENTS_SH, '--file', file, '--release', RELEASE], {}, `${token}\n`)
    expect(result.status).toBe(0)
    expect(lines(result.stdout, 'OK ')).toHaveLength(4)
    expect(result.all).not.toContain(token)
  })

  it('stops when no token is typed', () => {
    const result = run('bash', [CRASH_EVENTS_SH], {}, '\n')
    expect(result.status).toBe(1)
    expect(lines(result.stdout, 'OK ')).toEqual([])
  })

  // Review L1: the wrapper says which build the reports have to come from. It
  // runs here in a copy of the two scripts next to an example app.json.
  type AppCopy = { script: string; file: string }

  function appCopy(events: Json[], change: (expo: Json) => void = () => undefined, eas: Json | null = REMOTE_EAS): AppCopy {
    const app = freshDir()
    mkdirSync(path.join(app, 'scripts'))
    for (const name of ['check-crash-events.sh', 'check-crash-events.mjs']) {
      copyFileSync(path.join(SCRIPTS, name), path.join(app, 'scripts', name))
    }
    const expo = completeExpo()
    change(expo)
    writeFileSync(path.join(app, 'app.json'), JSON.stringify({ expo }, null, 2))
    if (eas !== null) writeFileSync(path.join(app, 'eas.json'), JSON.stringify(eas, null, 2))
    const file = path.join(app, 'events.json')
    writeFileSync(file, JSON.stringify(events))
    return { script: path.join(app, 'scripts', 'check-crash-events.sh'), file }
  }

  const REMOTE_EAS: Json = { cli: { appVersionSource: 'remote' } }
  const ANDROID_RELEASE = 'com.example.driver@1.0.0+9'
  const mixed = (): Json[] => [
    sentEvent('ios', 'js'),
    sentEvent('ios', 'native'),
    sentEvent('android', 'js', { release: ANDROID_RELEASE }),
    sentEvent('android', 'native', { release: ANDROID_RELEASE }),
  ]

  it('asks for both build numbers and wants reports of exactly these builds', () => {
    const copy = appCopy(mixed())
    const result = run('bash', [copy.script, '--file', copy.file], {}, 'typed-token\n7\n9\n')
    expect(result.status).toBe(0)
    expect(lines(result.stdout, 'OK ')).toHaveLength(4)
    expect(result.stderr).toContain('Номер сборки для iPhone')
    expect(result.stderr).toContain('Номер сборки для Android')
    expect(result.stderr).toContain('com.example.driver@1.0.0+7')
    expect(result.stderr).toContain(ANDROID_RELEASE)
  })

  it('reports of an earlier build do not pass for the build number that was typed', () => {
    const copy = appCopy(mixed())
    const result = run('bash', [copy.script, '--file', copy.file], {}, 'typed-token\n8\n9\n')
    expect(result.status).toBe(1)
    const failed = lines(result.stdout, 'FAIL')
    expect(failed).toHaveLength(2)
    for (const line of failed) expect(line).toContain('another release')
    expect(lines(result.stdout, 'OK ')).toHaveLength(2)
  })

  it.each<[string, string]>([
    ['no number for iPhone', 'typed-token\n\n9\n'],
    ['no number for Android', 'typed-token\n7\n\n'],
    ['a word instead of a number', 'typed-token\nseven\n9\n'],
    ['a version instead of a number', 'typed-token\n7\n1.0.0\n'],
    ['a number with an option glued on', 'typed-token\n7 --days 1\n9\n'],
  ])('stops on %s and checks nothing', (_name, input) => {
    const copy = appCopy(mixed())
    const result = run('bash', [copy.script, '--file', copy.file], {}, input)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Номер сборки')
    expect(result.stderr).toContain('Ничего не проверено')
    expect(lines(result.stdout, 'OK ')).toEqual([])
    expect(lines(result.stdout, 'FAIL')).toEqual([])
  })

  it('does not ask when eas.json says that app.json holds the build numbers', () => {
    const copy = appCopy(
      mixed(),
      expo => {
        ;(expo.ios as Json).buildNumber = '7'
        ;(expo.android as Json).versionCode = 9
      },
      { cli: { appVersionSource: 'local' } },
    )
    const result = run('bash', [copy.script, '--file', copy.file], {}, 'typed-token\n')
    expect(result.status).toBe(0)
    expect(result.stderr).not.toContain('Номер сборки для')
    expect(lines(result.stdout, 'OK ')).toHaveLength(4)
  })

  it.each<[string, Json | null]>([
    ['the build service counts the builds itself', REMOTE_EAS],
    ['there is no eas.json to say who counts them', null],
  ])('asks all the same when %s', (_name, eas) => {
    const copy = appCopy(
      mixed(),
      expo => {
        ;(expo.ios as Json).buildNumber = '1'
        ;(expo.android as Json).versionCode = 1
      },
      eas,
    )
    const result = run('bash', [copy.script, '--file', copy.file], {}, 'typed-token\n7\n9\n')
    expect(result.status).toBe(0)
    expect(result.stderr).toContain('Номер сборки для iPhone')
    expect(result.stderr).toContain('Номер сборки для Android')
  })

  it('does not ask when the release is given on the command line', () => {
    const copy = appCopy(fourGood())
    const result = run('bash', [copy.script, '--file', copy.file, '--release', RELEASE], {}, 'typed-token\n')
    expect(result.status).toBe(0)
    expect(result.stderr).not.toContain('Номер сборки для')
  })

  it('stops with a plain sentence when app.json cannot be read', () => {
    const copy = appCopy(fourGood())
    writeFileSync(path.join(path.dirname(copy.script), '..', 'app.json'), '{ not json')
    const result = run('bash', [copy.script, '--file', copy.file], {}, 'typed-token\n7\n9\n')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('app.json')
    expect(result.stderr).toContain('Ничего не проверено')
    expect(result.all).not.toMatch(/\n\s+at .+:\d+:\d+/)
    expect(lines(result.stdout, 'OK ')).toEqual([])
  })

  it('never shows the typed token, whatever the answer', () => {
    const token = ['typed', 'token', String(Date.now())].join('-')
    const copy = appCopy(mixed())
    for (const input of [`${token}\n7\n9\n`, `${token}\n8\n9\n`, `${token}\nx\n`]) {
      expect(run('bash', [copy.script, '--file', copy.file], {}, input).all).not.toContain(token)
    }
  })
})

// ---------------------------------------------------------------------------
// check-release-config.mjs — every case runs on an example folder (--root)
// ---------------------------------------------------------------------------

const EU_ADDRESS = ['https://examplepublickey@o0.ingest', 'de.sentry.io/0'].join('.')
const US_ADDRESS = ['https://examplepublickey@o0.ingest', 'us.sentry.io/0'].join('.')
const PLAIN_ADDRESS = ['https://examplepublickey@o0.ingest', 'sentry.io/0'].join('.')
const PROJECT_ID = '11111111-2222-4333-8444-555555555555'

function completeExpo(): Json {
  return {
    name: 'Example Driver',
    slug: 'example-driver',
    owner: 'example-owner',
    version: '1.0.0',
    ios: { bundleIdentifier: 'com.example.driver', supportsTablet: false },
    android: { package: 'com.example.driver', blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'] },
    plugins: ['expo-router', ['@sentry/react-native/expo', { organization: 'example-org', project: 'example-project' }]],
    extra: { testCrash: true, eas: { projectId: PROJECT_ID } },
  }
}

// What the app folder looks like before the owner's accounts exist.
function bareExpo(): Json {
  return {
    name: 'Example Driver',
    slug: 'example-driver',
    version: '1.0.0',
    ios: { bundleIdentifier: 'com.example.driver' },
    android: { package: 'com.example.driver' },
    plugins: ['expo-router'],
    extra: { testCrash: true },
  }
}

function configSource(address: string): string {
  return `// example\nexport const SENTRY_DSN = '${address}'\n`
}

// The crash settings the release check wants, the way src/crash/init.ts of an
// app folder holds them. A case changes one line of it.
const INIT_LINES = [
  "import * as Sentry from '@sentry/react-native'",
  "import { scrubEvent } from '@shared/crash-scrub'",
  "import { SENTRY_DSN } from './config'",
  'Sentry.init({',
  '  dsn: SENTRY_DSN,',
  '  sendDefaultPii: false,',
  '  maxBreadcrumbs: 0,',
  '  attachScreenshot: false,',
  '  attachViewHierarchy: false,',
  '  beforeSend: event => scrubEvent(event),',
  '})',
]

function initSource(change: (lines: string[]) => string[] = lines => lines): string {
  return `${change([...INIT_LINES]).join('\n')}\n`
}

// One line of the example init.ts replaced by other lines (or by nothing).
function initWith(start: string, ...instead: string[]): string {
  return initSource(lines => lines.flatMap(line => (line.trim().startsWith(start) ? instead : [line])))
}

const PACKAGES: Json = {
  name: 'example-driver',
  dependencies: { expo: '~58.1.5', 'expo-router': '~58.1.2', '@sentry/react-native': '~8.28.1' },
  devDependencies: { typescript: '~6.0.3' },
}

type Example = {
  expo?: Json | null
  address?: string | null
  config?: string
  init?: string | null
  packages?: Json | string | null
  files?: Record<string, string>
}

function exampleRoot({
  expo = completeExpo(),
  address = EU_ADDRESS,
  config,
  init = initSource(),
  packages = PACKAGES,
  files = {},
}: Example = {}): string {
  const root = freshDir()
  if (expo !== null) writeFileSync(path.join(root, 'app.json'), JSON.stringify({ expo }, null, 2))
  mkdirSync(path.join(root, 'src', 'crash'), { recursive: true })
  if (config !== undefined) writeFileSync(path.join(root, 'src', 'crash', 'config.ts'), config)
  else if (address !== null) writeFileSync(path.join(root, 'src', 'crash', 'config.ts'), configSource(address))
  if (init !== null) writeFileSync(path.join(root, 'src', 'crash', 'init.ts'), init)
  if (packages !== null) {
    writeFileSync(path.join(root, 'package.json'), typeof packages === 'string' ? packages : JSON.stringify(packages, null, 2))
  }
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    writeFileSync(path.join(root, name), text)
  }
  return root
}

// The only way this file starts the release check: always with --root.
function checkRelease(example: Example = {}): Result {
  return run('node', [RELEASE_CONFIG, '--root', exampleRoot(example)])
}

function withExpo(change: (expo: Json) => void): Json {
  const expo = completeExpo()
  change(expo)
  return expo
}

// Phase 105: the position while the app is in use, every other switch off.
const SAFE_LOCATION = {
  locationWhenInUsePermission: 'Why the app needs it',
  locationAlwaysAndWhenInUsePermission: false,
  locationAlwaysPermission: false,
  locationFullAccuracyPermission: false,
  motionUsagePermission: false,
  isIosBackgroundLocationEnabled: false,
  isAndroidBackgroundLocationEnabled: false,
  isAndroidForegroundServiceEnabled: false,
  isAndroidMotionActivityEnabled: false,
}

describe('check-release-config.mjs', () => {
  it('a complete example passes', () => {
    const result = checkRelease()
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^OK release config/)
    expect(result.stderr.trim()).toBe('')
  })

  it('an example with nothing configured fails and lists what is missing', () => {
    const result = checkRelease({ expo: bareExpo(), address: '' })
    expect(result.status).toBe(1)
    expect(result.stdout).not.toMatch(/^OK/m)
    expect(result.stderr).toMatch(/^FAIL release config/)
    for (const missing of ['Sentry address', 'Sentry plugin', 'Expo project', 'owner']) {
      expect(result.stderr, missing).toContain(missing)
    }
  })

  it.each<[string, string]>([
    ['a US address', US_ADDRESS],
    ['an address without a region', PLAIN_ADDRESS],
    ['an address that is not https', EU_ADDRESS.replace('https://', 'http://')],
    ['a text that is no address', 'later'],
  ])('%s fails on the Sentry address', (_name, address) => {
    const result = checkRelease({ address })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Sentry address')
    expect(result.stderr).not.toContain('Expo project')
  })

  it('names the EU region when the address is elsewhere', () => {
    expect(checkRelease({ address: US_ADDRESS }).stderr).toContain('EU')
  })

  it('a folder without app.json fails', () => {
    const result = checkRelease({ expo: null })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('app.json')
  })

  it('a folder without src/crash/config.ts fails', () => {
    const result = checkRelease({ address: null })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('config.ts')
  })

  it('a folder that does not exist fails', () => {
    const result = run('node', [RELEASE_CONFIG, '--root', path.join(TMP, 'nowhere')])
    expect(result.status).toBe(1)
  })

  it.each<[string, (expo: Json) => void, string]>([
    ['no owner', expo => delete expo.owner, 'owner'],
    ['no Expo project id', expo => (expo.extra = { testCrash: true }), 'Expo project'],
    ['an Expo project id that is no UUID', expo => (expo.extra = { eas: { projectId: 'soon' } }), 'Expo project'],
    ['no Sentry plugin', expo => (expo.plugins = ['expo-router']), 'Sentry plugin'],
    [
      'a Sentry plugin without organisation',
      expo => (expo.plugins = [['@sentry/react-native/expo', { project: 'example-project' }]]),
      'organization',
    ],
    [
      'a Sentry plugin without project',
      expo => (expo.plugins = [['@sentry/react-native/expo', { organization: 'example-org' }]]),
      'project',
    ],
    ['a Sentry plugin without options', expo => (expo.plugins = ['@sentry/react-native/expo']), 'organization'],
    ['no iPhone app id', expo => (expo.ios = {}), 'ios.bundleIdentifier'],
    ['no Android app id', expo => (expo.android = {}), 'android.package'],
    [
      'a background mode',
      expo => (expo.ios = { bundleIdentifier: 'com.example.driver', infoPlist: { UIBackgroundModes: ['fetch'] } }),
      'UIBackgroundModes',
    ],
    [
      'a location text',
      expo =>
        (expo.ios = {
          bundleIdentifier: 'com.example.driver',
          infoPlist: { NSLocationWhenInUseUsageDescription: 'x' },
        }),
      'NSLocationWhenInUseUsageDescription',
    ],
    [
      'an Android location permission',
      expo => (expo.android = { package: 'com.example.driver', permissions: ['ACCESS_FINE_LOCATION'] }),
      'ACCESS_FINE_LOCATION',
    ],
    [
      'the location plugin without its switches',
      expo => (expo.plugins = [...(expo.plugins as unknown[]), ['expo-location', {}]]),
      'isIosBackgroundLocationEnabled',
    ],
    [
      'the location plugin with background position',
      expo =>
        (expo.plugins = [
          ...(expo.plugins as unknown[]),
          ['expo-location', { ...SAFE_LOCATION, isAndroidBackgroundLocationEnabled: true }],
        ]),
      'isAndroidBackgroundLocationEnabled',
    ],
    [
      'the location plugin without a text for the driver',
      expo =>
        (expo.plugins = [
          ...(expo.plugins as unknown[]),
          ['expo-location', { ...SAFE_LOCATION, locationWhenInUsePermission: '' }],
        ]),
      'locationWhenInUsePermission',
    ],
  ])('%s fails and is named', (_name, change, word) => {
    const result = checkRelease({ expo: withExpo(change) })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(word)
  })

  it('code that hands data to the crash tool fails and the file is named', () => {
    const call = ['Sentry.set', 'User({ id: driver.id })'].join('')
    const result = checkRelease({ files: { 'src/session.ts': `import * as Sentry from 'x'\n${call}\n` } })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/session.ts')
  })

  // Review M4 (b): more ways of handing something to the crash tool.
  it.each(['setTag', 'setTags', 'addAttachment', 'captureMessage', 'captureFeedback', 'setExtra', 'setContext', 'addBreadcrumb'])(
    'a call of %s in the app code fails, and the file and the call are named',
    name => {
      const call = ['Sentry.', name, '(value)'].join('')
      const result = checkRelease({ files: { 'src/trips/list.tsx': `import * as Sentry from 'x'\n${call}\n` } })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain('src/trips/list.tsx')
      expect(result.stderr).toContain(`(${name})`)
    },
  )

  it('src/crash/test-crash.ts may set its one tag', () => {
    const call = ['Sentry.set', "Tag('test_crash', kind)"].join('')
    const result = checkRelease({ files: { 'src/crash/test-crash.ts': `import * as Sentry from 'x'\n${call}\n` } })
    expect(result.status).toBe(0)
  })

  it.each(['setTags', 'setUser', 'captureMessage'])('src/crash/test-crash.ts may not call %s', name => {
    const allowed = ['Sentry.set', "Tag('test_crash', kind)"].join('')
    const call = ['Sentry.', name, '(value)'].join('')
    const result = checkRelease({ files: { 'src/crash/test-crash.ts': `${allowed}\n${call}\n` } })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/crash/test-crash.ts')
    expect(result.stderr).toContain(`(${name})`)
  })

  it('a file of the same name in another folder may not set a tag', () => {
    const call = ['Sentry.set', "Tag('trip', id)"].join('')
    const result = checkRelease({ files: { 'src/trips/test-crash.ts': `${call}\n` } })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/trips/test-crash.ts')
  })

  it('every call of one file is named, not only the first', () => {
    const calls = ['setTag', 'captureMessage'].map(name => ['Sentry.', name, '(value)'].join('')).join('\n')
    const result = checkRelease({ files: { 'src/a.ts': `${calls}\n` } })
    expect(result.stderr).toContain('(setTag)')
    expect(result.stderr).toContain('(captureMessage)')
  })

  // Review M4 (a): the crash settings themselves.
  it.each<[string, string, string]>([
    ['sendDefaultPii', 'sendDefaultPii', '  sendDefaultPii: true,'],
    ['maxBreadcrumbs', 'maxBreadcrumbs', '  maxBreadcrumbs: 100,'],
    ['attachScreenshot', 'attachScreenshot', '  attachScreenshot: true,'],
    ['attachViewHierarchy', 'attachViewHierarchy', '  attachViewHierarchy: true,'],
  ])('the crash setting %s fails when it is missing, changed, only in a comment or set twice', (name, start, changed) => {
    const good = INIT_LINES.find(line => line.trim().startsWith(start)) ?? ''
    const cases = [
      initWith(start),
      initWith(start, changed),
      initWith(start, `  // ${good.trim()}`),
      initWith(start, `  /* ${good.trim()} */`),
      initWith(start, good, changed),
      initWith(start, changed, good),
    ]
    for (const init of cases) {
      const result = checkRelease({ init })
      expect(result.status, init).toBe(1)
      expect(result.stderr, init).toContain(`Crash setting ${name}`)
      expect(result.stderr, init).toContain('src/crash/init.ts')
      expect(result.stderr, init).not.toContain('Sentry address')
    }
  })

  it.each<[string, string[]]>([
    ['is missing', []],
    ['sends the event as it is', ['  beforeSend: event => event,']],
    ['filters and then sends the event as it is', ['  beforeSend: event => (scrubEvent(event), event),']],
    ['is only in a comment', ['  // beforeSend: event => scrubEvent(event),']],
    ['is set twice', ['  beforeSend: event => scrubEvent(event),', '  beforeSend: event => event,']],
    ['calls another function of the same name ending', ['  beforeSend: event => notScrubEvent(event),']],
  ])('the crash filter fails when beforeSend %s', (_name, instead) => {
    const result = checkRelease({ init: initWith('beforeSend', ...instead) })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Crash setting beforeSend')
    expect(result.stderr).toContain('scrubEvent')
  })

  it.each([
    '  beforeSend: scrubEvent,',
    '  beforeSend: (event) => scrubEvent(event),',
    '  beforeSend: e => scrubEvent(e)',
  ])('the crash filter passes as "%s"', line => {
    expect(checkRelease({ init: initWith('beforeSend', line) }).status).toBe(0)
  })

  it('settings written on one line are read one by one', () => {
    const oneLine = (pii: string) =>
      initSource(lines => [
        ...lines.slice(0, 3),
        `Sentry.init({ dsn: SENTRY_DSN, sendDefaultPii: ${pii}, maxBreadcrumbs: 0, attachScreenshot: false, attachViewHierarchy: false,`,
        '  beforeSend: event => scrubEvent(event),',
        '})',
      ])
    expect(checkRelease({ init: oneLine('false') }).status).toBe(0)
    const result = checkRelease({ init: oneLine('true') })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Crash setting sendDefaultPii')
    expect(result.stderr).not.toContain('Crash setting maxBreadcrumbs')
  })

  it('the crash filter fails when scrubEvent is not the shared one', () => {
    const result = checkRelease({ init: initWith('import { scrubEvent }', 'const scrubEvent = (event: unknown) => event') })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Crash setting beforeSend')
    expect(result.stderr).toContain('crash-scrub')
  })

  it('a folder without src/crash/init.ts fails and the file is named', () => {
    const result = checkRelease({ init: null })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('src/crash/init.ts was not found')
  })

  it('every changed crash setting is named in one run', () => {
    const init = initSource(lines => lines.map(line => line.replace(': false', ': true').replace(': 0', ': 50')))
    const result = checkRelease({ init })
    for (const name of ['sendDefaultPii', 'maxBreadcrumbs', 'attachScreenshot', 'attachViewHierarchy']) {
      expect(result.stderr, name).toContain(`Crash setting ${name}`)
    }
  })

  it('an example with nothing configured does not fail on the crash settings', () => {
    const result = checkRelease({ expo: bareExpo(), address: '' })
    expect(result.stderr).not.toContain('Crash setting')
    expect(result.stderr).not.toContain('crash tool')
    expect(result.stderr).not.toContain('package')
    expect(lines(result.stderr, '  - ')).toHaveLength(4)
  })

  // Review M4 (c): only the line that is code is judged.
  it('a commented example above the address line is not judged', () => {
    const config = `// export const SENTRY_DSN = '${US_ADDRESS}'\n/*\nexport const SENTRY_DSN = 'later'\n*/\nexport const SENTRY_DSN = '${EU_ADDRESS}'\n`
    expect(checkRelease({ config }).status).toBe(0)
  })

  it('a good address in a comment does not stand in for an empty one', () => {
    const config = `// export const SENTRY_DSN = '${EU_ADDRESS}'\nexport const SENTRY_DSN = ''\n`
    const result = checkRelease({ config })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Sentry address is not set')
  })

  it('an address line that is only a comment counts as no line', () => {
    const config = `// export const SENTRY_DSN = '${EU_ADDRESS}'\n/* export const SENTRY_DSN = '${EU_ADDRESS}' */\n`
    const result = checkRelease({ config })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('was not found in src/crash/config.ts')
  })

  // Review L3: a package of a forbidden kind, even before any plugin names it.
  it.each<[string, string]>([
    ['dependencies', 'expo-task-manager'],
    ['devDependencies', 'expo-notifications'],
    ['dependencies', 'react-native-maps'],
    ['dependencies', 'expo-updates'],
    ['dependencies', 'expo-background-task'],
    ['dependencies', '@react-native-community/geolocation'],
    ['devDependencies', 'expo-location'],
    ['optionalDependencies', 'expo-updates'],
    ['peerDependencies', 'react-native-maps'],
  ])('a package in %s named %s fails and is named', (section, name) => {
    const packages = { ...PACKAGES, [section]: { ...(PACKAGES[section] as Json | undefined), [name]: '1.0.0' } }
    const result = checkRelease({ packages })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`package.json, ${section}: ${name}`)
  })

  it('expo-location with every background switch off passes, as a package and as a plugin', () => {
    const result = checkRelease({
      expo: withExpo(expo => (expo.plugins = [...(expo.plugins as unknown[]), ['expo-location', SAFE_LOCATION]])),
      packages: { ...PACKAGES, dependencies: { ...(PACKAGES.dependencies as Json | undefined), 'expo-location': '1.0.0' } },
    })
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
  })

  it.each([
    [false, 0],
    [true, 1],
    [undefined, 1],
  ])('expo-notifications with enableBackgroundRemoteNotifications %s: exit %i', (background, status) => {
    const plugin = ['expo-notifications', { enableBackgroundRemoteNotifications: background }]
    const result = checkRelease({
      expo: withExpo(expo => (expo.plugins = [...(expo.plugins as unknown[]), plugin])),
      packages: { ...PACKAGES, dependencies: { ...(PACKAGES.dependencies as Json | undefined), 'expo-notifications': '1.0.0' } },
    })
    expect(result.status).toBe(status)
    if (status === 1) expect(result.stderr).toContain('enableBackgroundRemoteNotifications')
  })

  it('a folder without package.json fails', () => {
    const result = checkRelease({ packages: null })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('package.json was not found')
  })

  it('package.json that is not JSON fails with a plain sentence', () => {
    const result = checkRelease({ packages: '{ not json' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('package.json is not valid JSON')
    expect(result.all).not.toMatch(/\n\s+at .+:\d+:\d+/)
  })

  it('does not print the Sentry address', () => {
    const good = checkRelease()
    const bad = checkRelease({ address: US_ADDRESS })
    expect(good.all).not.toContain('examplepublickey')
    expect(bad.all).not.toContain('examplepublickey')
  })

  it('app.json that is not JSON fails with a plain sentence', () => {
    const root = exampleRoot()
    writeFileSync(path.join(root, 'app.json'), '{ not json')
    const result = run('node', [RELEASE_CONFIG, '--root', root])
    expect(result.status).toBe(1)
    expect(result.all).not.toMatch(/\n\s+at .+:\d+:\d+/)
  })
})

// ---------------------------------------------------------------------------
// check_16k.py
// ---------------------------------------------------------------------------

// A made-up 64-bit library: a header and one LOAD entry per alignment.
function library(alignments: number[], bits: 32 | 64 = 64): Buffer {
  const headerSize = 64
  const entrySize = 56
  const data = Buffer.alloc(headerSize + entrySize * alignments.length)
  data.write('\x7fELF', 0, 'latin1')
  data[4] = bits === 64 ? 2 : 1
  data[5] = 1
  data[6] = 1
  data.writeBigUInt64LE(BigInt(headerSize), 0x20)
  data.writeUInt16LE(entrySize, 0x36)
  data.writeUInt16LE(alignments.length, 0x38)
  alignments.forEach((alignment, index) => {
    const offset = headerSize + index * entrySize
    data.writeUInt32LE(1, offset)
    data.writeBigUInt64LE(BigInt(alignment), offset + 48)
  })
  return data
}

function libraryFile(name: string, content: Buffer): string {
  const file = path.join(freshDir(), name)
  writeFileSync(file, content)
  return file
}

function check16k(files: string[]): Result {
  return run('python3', ['-I', CHECK_16K, ...files])
}

describe('check_16k.py', () => {
  it('a library with 16384 alignment passes', () => {
    const result = check16k([libraryFile('libgood.so', library([16384, 16384]))])
    expect(result.status).toBe(0)
    expect(result.stdout).toMatch(/^OK/)
  })

  it('a larger alignment passes too', () => {
    expect(check16k([libraryFile('libbig.so', library([65536]))]).status).toBe(0)
  })

  it('a library with 4096 alignment fails and is named', () => {
    const result = check16k([libraryFile('libold.so', library([4096]))])
    expect(result.status).toBe(1)
    expect(result.stdout).toMatch(/^FAIL/)
    expect(result.all).toContain('libold.so')
  })

  it('one bad segment among good ones fails', () => {
    expect(check16k([libraryFile('libmixed.so', library([16384, 4096, 16384]))]).status).toBe(1)
  })

  it('one bad library among good ones fails and only the bad one is named', () => {
    const good = libraryFile('libgood.so', library([16384]))
    const bad = libraryFile('libold.so', library([4096]))
    const result = check16k([good, bad])
    expect(result.status).toBe(1)
    expect(result.all).toContain('libold.so')
    expect(result.all).not.toContain('libgood.so')
  })

  it('no file at all fails', () => {
    const result = check16k([])
    expect(result.status).toBe(1)
    expect(result.all).toContain('no libraries given')
  })

  it.each<[string, () => string]>([
    ['a path that matched nothing', () => path.join(TMP, 'lib', '*.so')],
    ['a file that is no library', () => libraryFile('notes.so', Buffer.from('hello'))],
    ['a 32-bit library only', () => libraryFile('lib32.so', library([4096], 32))],
    ['a library without a LOAD entry', () => libraryFile('libempty.so', library([]))],
    ['a library cut short', () => libraryFile('libcut.so', library([16384]).subarray(0, 70))],
  ])('%s fails', (_name, make) => {
    const result = check16k([make()])
    expect(result.status).toBe(1)
    expect(result.stdout).not.toMatch(/^OK/m)
    expect(result.all).not.toContain('Traceback')
  })

  it('writes nothing next to the script when it runs', () => {
    const before = run('ls', ['-a', SCRIPTS]).stdout
    expect(before).toContain('check_16k.py')
    check16k([libraryFile('libgood.so', library([16384]))])
    expect(run('ls', ['-a', SCRIPTS]).stdout).toBe(before)
  })
})

// ---------------------------------------------------------------------------
// setup-eas.sh and first-build.sh: the owner's Terminal scripts (plan 103-05)
// ---------------------------------------------------------------------------
//
// Both are run here in a throwaway copy of a repository, with a stand-in for
// npx first on the PATH. The stand-in writes down how it was called and
// downloads nothing, so the real build tool is never started by a test.

const SETUP_EAS = path.join(SCRIPTS, 'setup-eas.sh')
const FIRST_BUILD = path.join(SCRIPTS, 'first-build.sh')
const EAS = '--yes eas-cli@28.5.0'

const FAKE_NPX = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_NPX_LOG"
shift 2
case "\${1:-}" in
  whoami) [ "\${FAKE_WHOAMI:-ok}" = ok ] || exit 1; echo example-owner ;;
  login) exit 0 ;;
  init) node -e 'const fs = require("fs"); const j = JSON.parse(fs.readFileSync("app.json", "utf8")); j.expo.owner = process.argv[1]; j.expo.extra = { ...j.expo.extra, eas: { projectId: process.argv[2] } }; fs.writeFileSync("app.json", JSON.stringify(j, null, 2))' "$3" "$FAKE_PROJECT_ID" ;;
  env:set) [ "\${FAKE_ENVSET:-ok}" = ok ] || exit 1 ;;
  build) exit "\${FAKE_BUILD_STATUS:-0}" ;;
  *) exit 64 ;;
esac
`

const FAKE_PERMISSIONS = `if (process.env.FAKE_PERMISSIONS === 'fail') {
  process.stderr.write('FAIL permissions\\n')
  process.exit(1)
}
process.stdout.write('OK permissions\\n')
`

// A stand-in for ssh. The example clone names the real GitHub address as its
// origin; this program answers for GitHub from a folder on this machine, so a
// test never opens a connection. FAKE_ORIGIN is that folder.
const FAKE_SSH = `#!/bin/sh
for last in "$@"; do :; done
case "$last" in
  git-upload-pack*) exec git-upload-pack "$FAKE_ORIGIN" ;;
  *) exit 1 ;;
esac
`
const GITHUB_ORIGIN = 'git@github.com:RomanUst/prestigo-website.git'

type Clone = { clone: string; driver: string; origin: string; env: Extra; calls: () => string[] }

function git(cwd: string, args: string[]): void {
  const identity = ['-c', 'user.name=Example', '-c', 'user.email=example@example.invalid', '-c', 'commit.gpgsign=false']
  const env = envWith({ GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined })
  const done = spawnSync('git', [...identity, ...args], { cwd, encoding: 'utf8', env })
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`)
}

// A fresh copy of a repository whose main branch is on its origin, with an app
// folder that passes the release check unless the caller says otherwise.
function buildClone({ expo = completeExpo(), address = EU_ADDRESS }: { expo?: Json; address?: string } = {}): Clone {
  const base = freshDir()
  const origin = path.join(base, 'origin.git')
  const clone = path.join(base, 'clone')
  const driver = path.join(clone, 'apps', 'driver')
  const bin = path.join(base, 'bin')
  const log = path.join(base, 'npx.log')
  for (const dir of [path.join(driver, 'scripts'), path.join(driver, 'src', 'crash'), path.join(driver, 'node_modules', 'expo'), bin]) {
    mkdirSync(dir, { recursive: true })
  }
  for (const name of ['first-build.sh', 'setup-eas.sh', 'check-release-config.mjs']) {
    copyFileSync(path.join(SCRIPTS, name), path.join(driver, 'scripts', name))
  }
  writeFileSync(path.join(driver, 'scripts', 'check-permissions.mjs'), FAKE_PERMISSIONS)
  writeFileSync(path.join(driver, 'app.json'), JSON.stringify({ expo }, null, 2))
  writeFileSync(path.join(driver, 'src', 'crash', 'config.ts'), configSource(address))
  writeFileSync(path.join(driver, 'src', 'crash', 'init.ts'), initSource())
  writeFileSync(path.join(driver, 'package.json'), JSON.stringify(PACKAGES, null, 2))
  writeFileSync(path.join(clone, '.gitignore'), 'node_modules\n')
  writeFileSync(path.join(bin, 'npx'), FAKE_NPX)
  chmodSync(path.join(bin, 'npx'), 0o755)
  writeFileSync(path.join(bin, 'fake-ssh'), FAKE_SSH)
  chmodSync(path.join(bin, 'fake-ssh'), 0o755)
  writeFileSync(log, '')

  git(base, ['init', '-q', '--bare', '-b', 'main', origin])
  git(clone, ['init', '-q', '-b', 'main'])
  git(clone, ['add', '-A'])
  git(clone, ['commit', '-q', '-m', 'example'])
  git(clone, ['push', '-q', origin, 'main'])
  git(clone, ['remote', 'add', 'origin', GITHUB_ORIGIN])

  return {
    clone,
    driver,
    origin,
    env: {
      PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      FAKE_NPX_LOG: log,
      FAKE_PROJECT_ID: PROJECT_ID,
      // GitHub is answered from this machine, and no other way out is open.
      GIT_SSH_COMMAND: path.join(bin, 'fake-ssh'),
      GIT_SSH: undefined,
      GIT_ALLOW_PROTOCOL: 'ssh:file',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      FAKE_ORIGIN: origin,
      GIT_DIR: undefined,
      GIT_WORK_TREE: undefined,
      GIT_INDEX_FILE: undefined,
    },
    calls: () => readFileSync(log, 'utf8').split('\n').filter(line => line !== ''),
  }
}

function firstBuild(repo: Clone, args: string[], extra: Extra = {}): Result {
  return run('bash', [path.join(repo.driver, 'scripts', 'first-build.sh'), ...args], { ...repo.env, ...extra })
}

function setupEas(repo: Clone, input: string, extra: Extra = {}): Result {
  return run('bash', [path.join(repo.driver, 'scripts', 'setup-eas.sh')], { ...repo.env, ...extra }, input)
}

describe('the owner’s Terminal scripts: what is written in them', () => {
  it.each([SETUP_EAS, FIRST_BUILD])('%s is valid bash and stops on the first error', file => {
    expect(run('bash', ['-n', file]).status).toBe(0)
    expect(readFileSync(file, 'utf8')).toContain('set -euo pipefail')
  })

  it.each([SETUP_EAS, FIRST_BUILD])('%s starts the build tool in one place, at one exact version', file => {
    const text = readFileSync(file, 'utf8')
    expect([...new Set(text.match(/eas-cli@[0-9A-Za-z.^~*-]*/g))]).toEqual(['eas-cli@28.5.0'])
    const npxLines = text.split('\n').filter(line => /^\s*npx\b/.test(line))
    expect(npxLines.map(line => line.trim())).toEqual(['npx --yes "$EAS_CLI" "$@"'])
  })

  it.each([SETUP_EAS, FIRST_BUILD])('%s never reads a secret, passes a value on or traces its commands', file => {
    const code = readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => !line.trim().startsWith('#'))
      .join('\n')
    for (const banned of ['--value', '--what-to-test', 'env:create', 'set -x', 'read -s', 'read -rs', '.env', 'curl ']) {
      expect(code, banned).not.toContain(banned)
    }
  })

  it('setup-eas.sh stores the Sentry token with secret visibility and lets the tool ask for it', () => {
    const text = readFileSync(SETUP_EAS, 'utf8')
    const line = text.split('\n').filter(entry => entry.includes('env:set'))
    expect(line).toHaveLength(1)
    expect(line[0]).toContain('eas env:set production --name SENTRY_AUTH_TOKEN --visibility secret --type string --scope project ||')
  })
})

describe('first-build.sh: refuses before any build', () => {
  it.each<[string, string[]]>([
    ['no platform', []],
    ['an unknown platform', ['windows']],
    ['two platforms', ['ios', 'android']],
  ])('%s', (_name, args) => {
    const repo = buildClone()
    const result = firstBuild(repo, args)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('android или ios')
    expect(repo.calls()).toEqual([])
  })

  it('a file that is not committed', () => {
    const repo = buildClone()
    writeFileSync(path.join(repo.clone, 'notes.txt'), 'x')
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('несохранённые изменения')
    expect(result.stderr).toContain('notes.txt')
    expect(repo.calls()).toEqual([])
  })

  it('a changed file that is not committed', () => {
    const repo = buildClone()
    writeFileSync(path.join(repo.driver, 'src', 'crash', 'config.ts'), `${configSource(EU_ADDRESS)}// edited\n`)
    const result = firstBuild(repo, ['ios'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('несохранённые изменения')
    expect(repo.calls()).toEqual([])
  })

  it('a commit that is not on the main branch of origin', () => {
    const repo = buildClone()
    writeFileSync(path.join(repo.clone, 'notes.txt'), 'x')
    git(repo.clone, ['add', 'notes.txt'])
    git(repo.clone, ['commit', '-q', '-m', 'local only'])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('не входит в основную ветку')
    expect(repo.calls()).toEqual([])
  })

  it('an origin that cannot be reached', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['android'], { FAKE_ORIGIN: path.join(repo.clone, '..', 'gone.git') })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Не удалось получить основную ветку')
    expect(repo.calls()).toEqual([])
  })

  // Review L2: "is on main" is only worth something when main is the website's
  // repository on GitHub. The example origin holds the very same commit, so
  // without this check every one of these would go on to the build.
  it.each<[string, (repo: Clone) => string]>([
    ['a folder on this machine', repo => repo.origin],
    ['a folder on this machine, as a file address', repo => `file://${repo.origin}`],
    ['another repository on GitHub', () => 'git@github.com:RomanUst/other-website.git'],
    ['the same repository name of another account', () => 'git@github.com:SomeoneElse/prestigo-website.git'],
    ['another host with the same path', () => 'git@example.com:RomanUst/prestigo-website.git'],
    ['a host that only starts like GitHub', () => 'ssh://git@github.com.example.org/RomanUst/prestigo-website.git'],
    ['an address that only holds the name inside', () => 'ssh://git@example.org/github.com/RomanUst/prestigo-website'],
    ['a name that only starts like the repository', () => 'git@github.com:RomanUst/prestigo-website-copy.git'],
    ['a plain http address', () => 'http://github.com/RomanUst/prestigo-website.git'],
  ])('an origin that is %s', (_name, address) => {
    const repo = buildClone()
    git(repo.clone, ['remote', 'set-url', 'origin', address(repo)])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('не из репозитория сайта на GitHub')
    expect(result.stderr).toContain('RomanUst/prestigo-website')
    expect(result.stderr.trim().split('\n').pop()).toBe('Сборка не запущена.')
    expect(repo.calls()).toEqual([])
  })

  it('a clone without an origin', () => {
    const repo = buildClone()
    git(repo.clone, ['remote', 'remove', 'origin'])
    const result = firstBuild(repo, ['ios'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('не из репозитория сайта на GitHub')
    expect(repo.calls()).toEqual([])
  })

  it('an origin that is rewritten to another address by a git setting', () => {
    const repo = buildClone()
    git(repo.clone, ['config', `url.${repo.origin}.insteadOf`, GITHUB_ORIGIN])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('не из репозитория сайта на GitHub')
    expect(repo.calls()).toEqual([])
  })

  it('does not print the origin address, which can hold a password', () => {
    const repo = buildClone()
    git(repo.clone, ['remote', 'set-url', 'origin', 'https://someone:hunter2secret@example.com/RomanUst/prestigo-website.git'])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.all).not.toContain('hunter2secret')
  })

  it('an app folder that is not ready for a store build', () => {
    const repo = buildClone({ expo: bareExpo(), address: '' })
    const result = firstBuild(repo, ['ios'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('FAIL release config')
    expect(result.stderr).toContain('Настройки приложения не готовы')
    expect(repo.calls()).toEqual([])
  })

  it('a failed permission check', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['android'], { FAKE_PERMISSIONS: 'fail' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Проверка разрешений не пройдена')
    expect(repo.calls()).toEqual([])
  })

  it('packages that are not installed', () => {
    const repo = buildClone()
    rmSync(path.join(repo.driver, 'node_modules'), { recursive: true })
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('не установлены пакеты')
    expect(repo.calls()).toEqual([])
  })

  it('nobody signed in to Expo: asks once, does not sign in and does not build', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['ios'], { FAKE_WHOAMI: 'no' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('setup-eas.sh')
    expect(repo.calls()).toEqual([`${EAS} whoami`])
  })

  it('every refusal ends with the same plain sentence', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['ios'], { FAKE_WHOAMI: 'no' })
    expect(result.stderr.trim().split('\n').pop()).toBe('Сборка не запущена.')
    expect(result.stdout).not.toContain('Готово')
  })
})

describe('first-build.sh: the GitHub addresses it takes', () => {
  it.each([
    'git@github.com:RomanUst/prestigo-website.git',
    'git@github.com:RomanUst/prestigo-website',
    'git@github.com:romanust/Prestigo-Website.git',
    'ssh://git@github.com/RomanUst/prestigo-website.git',
  ])('%s: checked against main and built', address => {
    const repo = buildClone()
    git(repo.clone, ['remote', 'set-url', 'origin', address])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(0)
    expect(repo.calls()).toEqual([`${EAS} whoami`, `${EAS} build --platform android --profile production`])
  })

  // An https address would need the network. The stand-in closes that way, so
  // the script gets past the origin check and then stops at the fetch.
  it.each([
    'https://github.com/RomanUst/prestigo-website.git',
    'https://github.com/RomanUst/prestigo-website',
    'https://github.com/RomanUst/prestigo-website/',
    'https://someone@github.com/RomanUst/prestigo-website.git',
  ])('%s: taken as the GitHub repository', address => {
    const repo = buildClone()
    git(repo.clone, ['remote', 'set-url', 'origin', address])
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(1)
    expect(result.stderr).not.toContain('не из репозитория сайта на GitHub')
    expect(result.stderr).toContain('Не удалось получить основную ветку')
    expect(repo.calls()).toEqual([])
  })
})

describe('first-build.sh: the build it starts', () => {
  it('android: a production build, nothing else', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['android'])
    expect(result.status).toBe(0)
    expect(repo.calls()).toEqual([`${EAS} whoami`, `${EAS} build --platform android --profile production`])
    expect(result.stdout).toContain('Готово')
  })

  it('ios: a production build that is handed to the store', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['ios'])
    expect(result.status).toBe(0)
    expect(repo.calls()).toEqual([`${EAS} whoami`, `${EAS} build --platform ios --profile production --auto-submit`])
    expect(result.stdout).toContain('Готово')
  })

  it('a build that fails is not reported as done', () => {
    const repo = buildClone()
    const result = firstBuild(repo, ['android'], { FAKE_BUILD_STATUS: '7' })
    expect(result.status).toBe(7)
    expect(result.stdout).not.toContain('Готово')
    expect(result.stderr).toContain('Сборка не удалась')
  })
})

describe('setup-eas.sh', () => {
  const ENV_SET = `${EAS} env:set production --name SENTRY_AUTH_TOKEN --visibility secret --type string --scope project`

  it('first run: signs in, links the project to the organisation, stores the token', () => {
    const repo = buildClone({ expo: bareExpo() })
    const result = setupEas(repo, 'example-org\n', { FAKE_WHOAMI: 'no' })
    expect(result.status).toBe(0)
    expect(repo.calls()).toEqual([`${EAS} whoami`, `${EAS} login`, `${EAS} init --account example-org`, ENV_SET])
    expect(result.stdout).toContain(`Номер проекта Expo: ${PROJECT_ID}`)
    expect(result.stdout.trim().split('\n').pop()).toBe('Готово')
  })

  it('second run: signed in and linked already, only the token is stored again', () => {
    const repo = buildClone()
    const result = setupEas(repo, '')
    expect(result.status).toBe(0)
    expect(repo.calls()).toEqual([`${EAS} whoami`, ENV_SET])
    expect(result.stdout.trim().split('\n').pop()).toBe('Готово')
  })

  it.each<[string, string]>([
    ['an empty name', '\n'],
    ['a name that starts like an option', '--force\n'],
    ['two words', 'example org\n'],
    ['a name with a command in it', 'a;b\n'],
  ])('%s is refused and nothing is linked', (_name, input) => {
    const repo = buildClone({ expo: bareExpo() })
    const result = setupEas(repo, input)
    expect(result.status).toBe(1)
    expect(repo.calls()).toEqual([`${EAS} whoami`])
    expect(result.stdout).not.toContain('Готово')
  })

  it('a project that was not linked is not reported as done', () => {
    const repo = buildClone({ expo: bareExpo() })
    const result = setupEas(repo, 'example-org\n', { FAKE_PROJECT_ID: '' })
    expect(result.status).toBe(1)
    expect(result.stdout).not.toContain('Готово')
  })

  it('when the tool does not store the token, names the way through the website and does not say done', () => {
    const repo = buildClone()
    const result = setupEas(repo, '', { FAKE_ENVSET: 'no' })
    expect(result.status).toBe(0)
    for (const part of ['expo.dev', 'Environment variables', 'Visibility: Secret', 'Environment: production']) {
      expect(result.stdout, part).toContain(part)
    }
    expect(result.stdout).not.toMatch(/^Готово$/m)
    expect(result.stdout).toContain('Почти готово')
  })
})
