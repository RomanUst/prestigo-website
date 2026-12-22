// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// Plan 100-25 (CERT-01, D-15, T-100-102..106): the owner-run purge of test reservations. The script is only ever run
// here against a fake curl that is first on PATH: no test reaches a host or a database.
const SCRIPT = join(process.cwd(), 'scripts/gnet-test-purge.sh')
const text = existsSync(SCRIPT) ? readFileSync(SCRIPT, 'utf8') : ''

// A host that cannot be a real project (project references carry no hyphen).
const PROJECT_URL = 'https://not-a-real-project-100-25.supabase.co'
const KEY = 'fake-service-key.100-25_not-a-real-one'
const FINGERPRINT = '0123456789abcdef0123456789abcdef'

// Records the arguments, the config read on standard input and the environment of each call, then answers with the
// canned body and HTTP status of the function named in the address, in the layout of --write-out '\n%{http_code}'.
const FAKE_CURL = `#!/bin/bash
dir="$FAKE_DIR"
n=1
while [ -e "$dir/call-$n.args" ]; do n=$((n+1)); done
printf '%s\\0' "$@" > "$dir/call-$n.args"
cat > "$dir/call-$n.config"
env > "$dir/call-$n.env"
case "$*" in
  *rpc/gnet_test_purge_list*) name=list ;;
  *rpc/gnet_test_purge_delete*) name=delete ;;
  *) name=other ;;
esac
if [ -f "$dir/$name.exit" ]; then
  printf '\\n000'
  exit "$(cat "$dir/$name.exit")"
fi
cat "$dir/$name.body"
printf '\\n%s' "$(cat "$dir/$name.status")"
`

function row(reference: string, extra: Record<string, unknown> = {}) {
  return {
    reference,
    partner: '99001',
    status: 'cancelled',
    pickup_date: '2026-11-01',
    created_on: '2026-10-20',
    ...extra,
  }
}

function listing(overrides: Record<string, unknown> = {}) {
  return {
    status: 'ok',
    reason: null,
    detail: null,
    removable: [row('PRG-REM-0001'), row('PRG-REM-0002', { status: 'confirmed' })],
    kept_as_evidence: [row('PRG-KEPT-0001', { partner: '99002' })],
    blocked: [],
    count: 2,
    fingerprint: FINGERPRINT,
    ...overrides,
  }
}

type Answer = { status?: number; body?: unknown; raw?: string; exit?: number }
type Call = { args: string[]; config: string; env: string; url: string }

// Written once: macOS checks every new executable on its first run, which costs about a second each time.
let binDir: string
let root: string
let logDir: string
let workDir: string
let homeDir: string

// Each run starts bash and node; a busy machine must not turn that into a time-out.
vi.setConfig({ testTimeout: 30_000 })

beforeAll(() => {
  binDir = mkdtempSync(join(tmpdir(), 'gnet-purge-bin-'))
  writeFileSync(join(binDir, 'curl'), FAKE_CURL)
  chmodSync(join(binDir, 'curl'), 0o755)
})

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true })
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gnet-purge-test-'))
  logDir = join(root, 'log')
  workDir = join(root, 'work')
  homeDir = join(root, 'home')
  for (const d of [logDir, workDir, homeDir]) mkdirSync(d)
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

function canned(name: 'list' | 'delete', answer: Answer) {
  writeFileSync(join(logDir, `${name}.status`), String(answer.status ?? 200))
  writeFileSync(join(logDir, `${name}.body`), answer.raw ?? JSON.stringify(answer.body ?? null))
  if (answer.exit !== undefined) writeFileSync(join(logDir, `${name}.exit`), String(answer.exit))
}

function calls(): Call[] {
  const out: Call[] = []
  for (let n = 1; existsSync(join(logDir, `call-${n}.args`)); n++) {
    const args = readFileSync(join(logDir, `call-${n}.args`), 'utf8').split('\0').slice(0, -1)
    out.push({
      args,
      config: readFileSync(join(logDir, `call-${n}.config`), 'utf8'),
      env: readFileSync(join(logDir, `call-${n}.env`), 'utf8'),
      url: args.find((a) => a.startsWith('https://')) ?? '',
    })
  }
  return out
}

// The test-only switch of delete mode: the harness has no terminal, so it pipes the key and the phrase. The script
// honours it only for a host that cannot be a real project, such as PROJECT_URL. Listing runs never get it by default.
const PIPED_INPUT: Record<string, string> = { GNET_TEST_PURGE_PIPED_INPUT: 'only-in-the-test-harness' }

function run(
  args: string[],
  input = `${KEY}\n`,
  extraEnv: Record<string, string> = args.includes('--delete') ? PIPED_INPUT : {},
) {
  const env = {
    NODE_ENV: 'test' as const,
    PATH: [binDir, dirname(process.execPath), '/usr/bin', '/bin'].join(':'),
    HOME: homeDir,
    TMPDIR: workDir,
    FAKE_DIR: logDir,
    // Second guard: were the real curl ever reached, it could only talk to a closed local port.
    https_proxy: 'http://127.0.0.1:9',
    ...extraEnv,
  }
  const result = spawnSync('/bin/bash', [SCRIPT, ...args], {
    cwd: workDir,
    env,
    input,
    encoding: 'utf8',
    timeout: 20_000,
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, out: result.stdout + result.stderr }
}

describe('scripts/gnet-test-purge.sh: static safety', () => {
  it('is an executable bash script with a valid syntax and strict mode right after the header', () => {
    expect(text.startsWith('#!/usr/bin/env bash')).toBe(true)
    const firstCommand = text.split('\n').find((l) => l.trim() !== '' && !l.startsWith('#'))
    expect(firstCommand).toBe('set -euo pipefail')
    expect(() => execFileSync('bash', ['-n', SCRIPT])).not.toThrow()
    expect((statSync(SCRIPT).mode & 0o111) !== 0).toBe(true)
  })

  it('asks for the key hidden, hands it to curl on standard input and knows nothing of env files or the hold', () => {
    expect(text).toContain('read -rs')
    expect(text).toContain('--config -')
    expect(text).not.toContain('.env')
    expect(text).not.toContain('evidence_hold')
    expect(text).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(text).not.toContain('--header')
    expect(text).not.toMatch(/\s-H\s/)
  })
})

describe('refusals before anything is sent', () => {
  it.each([
    ['no argument', []],
    ['a plain http address', ['http://abc.supabase.co']],
    ['another host', ['https://example.com']],
    ['a look-alike host', ['https://abc.supabase.co.example.com']],
    ['a path behind the host', ['https://abc.supabase.co/rest/v1']],
    ['a user part in the address', ['https://x@abc.supabase.co']],
    ['two addresses', ['https://abc.supabase.co', 'https://def.supabase.co']],
  ])('refuses %s', (_name, args) => {
    canned('list', { body: listing() })
    const r = run(args)
    expect(r.code).not.toBe(0)
    expect(r.out).toMatch(/Usage|Refusing/)
    expect(calls()).toHaveLength(0)
    // an argument is never repeated: it could be a key pasted in the wrong place
    for (const a of args) expect(r.out).not.toContain(a)
  })

  it('refuses an empty key without calling anything', () => {
    canned('list', { body: listing() })
    const r = run([PROJECT_URL], '\n')
    expect(r.code).not.toBe(0)
    expect(calls()).toHaveLength(0)
  })
})

describe('listing mode', () => {
  it('makes one call to the listing and keeps the key out of arguments, environment and output', () => {
    canned('list', { body: listing() })
    const r = run([PROJECT_URL])
    expect(r.code).toBe(0)
    const made = calls()
    expect(made).toHaveLength(1)
    expect(made[0].url).toBe(`${PROJECT_URL}/rest/v1/rpc/gnet_test_purge_list`)
    expect(made[0].args[0]).toBe('-q') // no curlrc of the user can turn on tracing
    for (const a of made[0].args) expect(a).not.toContain(KEY)
    expect(made[0].env).not.toContain(KEY)
    expect(r.out).not.toContain(KEY)
    expect(made[0].config).toContain(`header = "apikey: ${KEY}"`)
    expect(made[0].config).toContain(`header = "Authorization: Bearer ${KEY}"`)
    expect(readdirSync(homeDir)).toEqual([])
  })

  it('does not pass the key on even when the caller had exported a variable of that name', () => {
    canned('list', { body: listing() })
    const r = run([PROJECT_URL], `${KEY}\n`, { SERVICE_KEY: 'old', CURL_CONFIG: 'old' })
    expect(r.code).toBe(0)
    expect(calls()[0].env).not.toContain(KEY)
  })

  it('prints the three lists with the count and says that nothing was removed', () => {
    canned('list', { body: listing() })
    const r = run([PROJECT_URL])
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('Removable (2)')
    expect(r.stdout).toContain('Kept as evidence (1)')
    expect(r.stdout).toContain('Blocked (0)')
    for (const ref of ['PRG-REM-0001', 'PRG-REM-0002', 'PRG-KEPT-0001']) expect(r.stdout).toContain(ref)
    expect(r.stdout).toContain('PRG-REM-0001 | 99001 | cancelled | 2026-11-01 | 2026-10-20')
    expect(r.stdout).toContain('Removable count: 2')
    expect(r.stdout).toContain('Nothing was removed.')
  })

  it('prints only the five listed fields, whatever else the answer holds', () => {
    canned('list', {
      body: listing({
        note: 'Jane Secretname',
        removable: [row('PRG-REM-0001', { client_name: 'Jane Secretname', phone: '+420000000000' })],
        count: 1,
      }),
    })
    const r = run([PROJECT_URL])
    expect(r.code).toBe(0)
    expect(r.out).not.toContain('Secretname')
    expect(r.out).not.toContain('+420000000000')
  })

  it('shows why a blocked listing is blocked and ends non-zero', () => {
    canned('list', {
      body: listing({ status: 'blocked', reason: 'money_trace', blocked: [{ reference: 'PRG-PAID-0001', reason: 'money_trace' }] }),
    })
    const r = run([PROJECT_URL])
    expect(r.code).toBe(1)
    expect(r.stdout).toContain('Blocked (1)')
    expect(r.stdout).toContain('PRG-PAID-0001 | money_trace')
    expect(r.out).toContain('Reason: money_trace')
    expect(r.out).toContain('Nothing was removed.')
    expect(calls()).toHaveLength(1)
  })

  it('shows the catalogue detail of a database it does not know', () => {
    canned('list', {
      body: listing({ status: 'blocked', reason: 'unknown_dependent', detail: 'booking_surprises', removable: [], kept_as_evidence: [], count: 0 }),
    })
    const r = run([PROJECT_URL])
    expect(r.code).toBe(1)
    expect(r.out).toContain('Reason: unknown_dependent')
    expect(r.out).toContain('Detail: booking_surprises')
  })

  // sender_off_count (plan 100-32): test reservations of a switched-off sender are in none of the three lists
  const SEVERAL =
    'Not listed: 3 test reservations of senders that are switched off. They cannot be removed. Switch the sender on to list them. Restore them to real in the admin only if that sender was marked test by mistake, never for the certification test sender.'
  const ONE =
    'Not listed: 1 test reservation of a sender that is switched off. It cannot be removed. Switch the sender on to list it. Restore it to real in the admin only if that sender was marked test by mistake, never for the certification test sender.'

  function listed(overrides: Record<string, unknown>) {
    canned('list', { body: listing(overrides) })
    return run([PROJECT_URL])
  }

  it.each([
    [3, SEVERAL],
    [1, ONE],
  ])('says after the count that %i are not listed because a sender is switched off', (count, sentence) => {
    const r = listed({ sender_off_count: count })
    expect(r.code).toBe(0)
    expect(r.stdout.split('\n')).toContain(sentence)
    expect(r.stdout).toContain(`Removable count: 2\n${sentence}\n`)
  })

  // The restore is the one thing the owner must never do to the certification sender: never advise it bare.
  it.each([3, 1])('mentions a restore for %i only together with its limit', (count) => {
    const restore = listed({ sender_off_count: count })
      .stdout.split('\n')
      .filter((line) => /restore/i.test(line))
    expect(restore).toHaveLength(1)
    expect(restore[0]).toContain('only if that sender was marked test by mistake')
    expect(restore[0]).toContain('never for the certification test sender')
    expect(restore[0]).not.toContain('or restore')
  })

  it.each<[string, unknown]>([
    ['zero', 0],
    ['negative', -2],
    ['fractional', 2.5],
    ['a number as text', '3'],
    ['null', null],
    ['true', true],
    ['a list', [3]],
    ['a shell command', '$(touch marker)'],
    ['a terminal escape', '\u001b[2J3'],
    ['a second line', '3\nNot listed: 9'],
  ])('adds nothing when sender_off_count is %s', (_name, value) => {
    const without = listed({})
    const r = listed({ sender_off_count: value })
    expect(without.stdout).not.toContain('Not listed')
    expect(r.code).toBe(0)
    expect(r.stdout).toBe(without.stdout)
    expect(r.stderr).toBe(without.stderr)
    expect(readdirSync(workDir)).toEqual([])
  })

  it('says it for a blocked listing too, without changing its exit status', () => {
    const r = listed({ status: 'blocked', reason: 'money_trace', sender_off_count: 3 })
    expect(r.code).toBe(1)
    expect(r.stdout).toContain(SEVERAL)
    expect(r.out).toContain('Nothing was removed.')
  })

  it('never lets the switched-off count enable a delete', () => {
    canned('list', { body: listing({ removable: [], count: 0, sender_off_count: 3 }) })
    canned('delete', { body: { status: 'purged', count: 3, run_id: 'x' } })
    const r = run([PROJECT_URL, '--delete'], `${KEY}\nDELETE 3 TEST RESERVATIONS\n`)
    expect(r.code).toBe(0)
    expect(r.stdout).toContain(SEVERAL)
    expect(r.stdout).toContain('There is nothing to remove.')
    expect(calls()).toHaveLength(1)
  })

  it.each<[string, Answer]>([
    ['an HTTP error', { status: 401, body: { message: 'RAW-BODY-MARKER' } }],
    // a listing removes nothing, so a server error here is not an unknown outcome
    ['a server error', { status: 500, body: { message: 'RAW-BODY-MARKER' } }],
    ['an answer that is not JSON', { raw: '<html>RAW-BODY-MARKER</html>' }],
    ['an answer of another shape', { body: { hello: 'RAW-BODY-MARKER' } }],
    ['an empty answer', { raw: '' }],
    ['a network failure', { exit: 7 }],
  ])('turns %s into one plain line without the key or the body', (_name, answer) => {
    canned('list', answer)
    const r = run([PROJECT_URL])
    expect(r.code).toBe(1)
    expect(r.out).not.toContain('RAW-BODY-MARKER')
    expect(r.out).not.toContain(KEY)
    expect(r.stderr.trim().split('\n')).toHaveLength(1)
    expect(r.stderr).toContain('Nothing was removed.')
  })
})

describe('delete mode needs a terminal', () => {
  const REFUSAL = 'Delete mode must be run from a terminal. Nothing was removed.\n'
  const piped = `${KEY}\nDELETE 2 TEST RESERVATIONS\n`

  function expectRefused(url: string, env: Record<string, string>) {
    canned('list', { body: listing() })
    canned('delete', { body: { status: 'purged', count: 2, run_id: 'x' } })
    const r = run([url, '--delete'], piped, env)
    expect(r.code).toBe(1)
    // the one line and nothing else: not even the line end that follows the key prompt
    expect(r.stderr).toBe(REFUSAL)
    expect(r.stdout).toBe('')
    expect(calls()).toHaveLength(0)
  }

  it('refuses a piped --delete before it asks for the key or calls anything', () => {
    expectRefused(PROJECT_URL, {})
  })

  it.each([
    'https://abcdefghijklmnopqrst.supabase.co',
    'https://not-a-real-projectx.supabase.co',
    'https://my-not-a-real-project-1.supabase.co',
  ])('refuses %s even with the switch set', (url) => {
    expectRefused(url, PIPED_INPUT)
  })

  it.each(['', '1', 'true', 'Only-In-The-Test-Harness', 'only-in-the-test-harness '])(
    'refuses the test host when the switch holds "%s"',
    (value) => {
      expectRefused(PROJECT_URL, { GNET_TEST_PURGE_PIPED_INPUT: value })
    },
  )

  it('lists with a piped key, with or without the switch', () => {
    canned('list', { body: listing() })
    for (const env of [{}, PIPED_INPUT]) {
      const r = run(['https://abcdefghijklmnopqrst.supabase.co'], `${KEY}\n`, env)
      expect(r.code).toBe(0)
      expect(r.stdout).toContain('Nothing was removed.')
    }
    expect(calls()).toHaveLength(2)
  })

  it('tests standard input for a terminal before the key is asked and documents the switch as test-only', () => {
    const refusal = text.indexOf('fail "Delete mode must be run from a terminal."')
    expect(refusal).toBeGreaterThan(-1)
    expect(refusal).toBeLessThan(text.indexOf('read -rs'))
    expect(text).toContain('[ ! -t 0 ]')
    const header = text.slice(0, text.indexOf('set -euo pipefail'))
    expect(header).toContain('the key and the phrase cannot be piped in')
    expect(header).toContain('Test-only switch')
    expect(header).toContain('GNET_TEST_PURGE_PIPED_INPUT')
  })
})

describe('delete mode', () => {
  const PHRASE = 'DELETE 2 TEST RESERVATIONS'
  const PURGED = { status: 'purged', count: 2, run_id: '11111111-2222-4333-8444-555555555555' }
  const input = (typed: string) => `${KEY}\n${typed}\n`

  function sentBody(call: Call): Record<string, unknown> {
    return JSON.parse(call.args[call.args.indexOf('--data') + 1])
  }

  it('lists first, asks for the phrase with the count and then deletes with the listed count and fingerprint', () => {
    canned('list', { body: listing() })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(0)
    expect(r.stdout).toContain('Removable (2)')
    expect(r.stdout).toContain(PHRASE)
    expect(r.stdout.indexOf('Removable (2)')).toBeLessThan(r.stdout.indexOf(PHRASE))
    expect(r.stdout).toContain('Removed 2 test reservations.')
    expect(r.stdout).toContain(PURGED.run_id)
    expect(r.out).not.toContain('Nothing was removed')

    const made = calls()
    expect(made).toHaveLength(2)
    expect(made[0].url).toBe(`${PROJECT_URL}/rest/v1/rpc/gnet_test_purge_list`)
    expect(made[1].url).toBe(`${PROJECT_URL}/rest/v1/rpc/gnet_test_purge_delete`)
    const body = sentBody(made[1])
    expect(Object.keys(body).sort()).toEqual(['p_actor', 'p_expected_count', 'p_fingerprint'])
    expect(body.p_expected_count).toBe(2)
    expect(body.p_fingerprint).toBe(FINGERPRINT)
    expect(body.p_actor).toMatch(/^gnet-test-purge:.+/)
    expect(String(body.p_actor).length).toBeLessThanOrEqual(200)
    expect(made[1].args).toContain('--config')
  })

  it('asks for the key once, uses it for both calls and puts it in no argument', () => {
    canned('list', { body: listing() })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(0)
    for (const call of calls()) {
      expect(call.config).toContain(`header = "apikey: ${KEY}"`)
      expect(call.config).toContain(`header = "Authorization: Bearer ${KEY}"`)
      expect(call.config).toContain('header = "Content-Type: application/json"')
      expect(call.env).not.toContain(KEY)
      for (const a of call.args) expect(a).not.toContain(KEY)
    }
    expect(r.out).not.toContain(KEY)
  })

  it.each([
    ['another count', `${KEY}\nDELETE 3 TEST RESERVATIONS\n`],
    ['lower case', `${KEY}\ndelete 2 test reservations\n`],
    ['extra text', `${KEY}\n${PHRASE} please\n`],
    ['a trailing space', `${KEY}\n${PHRASE} \n`],
    ['a leading space', `${KEY}\n ${PHRASE}\n`],
    ['yes', `${KEY}\nyes\n`],
    ['an empty line', `${KEY}\n\n`],
    ['end of input', `${KEY}\n`],
    ['the phrase without a line end', `${KEY}\n${PHRASE}`],
  ])('does not delete after %s', (_name, typed) => {
    canned('list', { body: listing() })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], typed)
    expect(r.code).toBe(1)
    expect(calls()).toHaveLength(1)
    expect(r.out).toContain('Nothing was removed.')
  })

  it('never asks and never deletes when the listing is blocked, even with removable reservations', () => {
    canned('list', {
      body: listing({ status: 'blocked', reason: 'money_trace', blocked: [{ reference: 'PRG-PAID-0001', reason: 'money_trace' }] }),
    })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(1)
    expect(calls()).toHaveLength(1)
    expect(r.out).not.toContain('TEST RESERVATIONS')
    expect(r.out).toContain('Reason: money_trace')
  })

  it('stops with "nothing to remove" when the count is 0', () => {
    canned('list', { body: listing({ removable: [], count: 0 }) })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], input('DELETE 0 TEST RESERVATIONS'))
    expect(r.code).toBe(0)
    expect(calls()).toHaveLength(1)
    expect(r.stdout).toContain('There is nothing to remove.')
    expect(r.out).not.toContain('DELETE 0')
  })

  it.each<[string, Record<string, unknown>, string]>([
    ['mismatch', { status: 'mismatch', count: 3 }, 'the set changed'],
    ['blocked', { status: 'blocked', reason: 'money_trace', detail: null }, 'Reason: money_trace'],
    ['nothing', { status: 'nothing' }, 'no removable reservation'],
    ['invalid', { status: 'invalid' }, 'refused the request'],
  ])('reports the answer %s and ends non-zero', (_name, body, words) => {
    canned('list', { body: listing() })
    canned('delete', { body })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(1)
    expect(calls()).toHaveLength(2)
    expect(r.out).toContain(words)
    expect(r.out).toContain('Nothing was removed.')
  })

  // A refused request: the API layer answers it, so nothing ran or everything was rolled back.
  it.each([400, 401, 403, 404, 409, 422])('says nothing was removed after HTTP %i from the delete', (status) => {
    canned('list', { body: listing() })
    canned('delete', { status, body: { code: 'P0001', message: 'RAW-BODY-MARKER' } })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(1)
    expect(r.stderr).toContain(`The delete request failed (HTTP ${status}). Nothing was removed.`)
    expect(r.out).not.toContain('RAW-BODY-MARKER')
    expect(calls()).toHaveLength(2)
  })

  // A gateway that gave up (408) or broke (5xx) does not know what the database did.
  it.each([408, 500, 502, 503, 504])('says the outcome is not known after HTTP %i from the delete', (status) => {
    canned('list', { body: listing() })
    canned('delete', { status, body: { code: 'P0001', message: 'RAW-BODY-MARKER' } })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(3)
    const line = r.stderr.split('\n').filter((l) => l.includes('not known'))
    expect(line).toHaveLength(1)
    expect(line[0]).toContain(`HTTP ${status}`)
    expect(line[0]).toContain('without --delete')
    expect(r.out).not.toContain('Nothing was removed')
    expect(r.out).not.toContain('RAW-BODY-MARKER')
    expect(calls()).toHaveLength(2) // never sent a second time
  })

  it.each<[string, Answer]>([
    ['no answer', { exit: 28 }],
    ['a gateway error', { status: 504, raw: '<html>RAW-BODY-MARKER</html>' }],
    ['an unreadable success', { status: 200, raw: '<html>RAW-BODY-MARKER</html>' }],
    ['a success with an unknown status', { body: { status: 'RAW-BODY-MARKER' } }],
  ])('does not claim that nothing was removed after %s to the delete', (_name, answer) => {
    canned('list', { body: listing() })
    canned('delete', answer)
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(3)
    expect(r.out).not.toContain('Nothing was removed')
    expect(r.stderr).toContain('not known')
    expect(r.stderr).toContain('without --delete')
    expect(r.out).not.toContain('RAW-BODY-MARKER')
    expect(calls()).toHaveLength(2) // never sent a second time
  })

  it.each([
    ['an unknown flag', [PROJECT_URL, '--force']],
    ['a short flag', [PROJECT_URL, '-d']],
    ['the flag twice', [PROJECT_URL, '--delete', '--delete']],
    ['the flag before the address', ['--delete', PROJECT_URL]],
    ['the flag alone', ['--delete']],
  ])('refuses %s before asking for the key', (_name, args) => {
    canned('list', { body: listing() })
    const r = run(args, input(PHRASE))
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('Usage')
    expect(calls()).toHaveLength(0)
  })

  it('names the flag, the phrase and only the two purge functions', () => {
    expect(text).toContain('--delete')
    expect(text).toContain('TEST RESERVATIONS')
    expect(text).toContain('rest/v1/rpc/gnet_test_purge_delete')
  })
})

describe('hostile answers', () => {
  const PHRASE = 'DELETE 2 TEST RESERVATIONS'
  const input = `${KEY}\n${PHRASE}\n`
  const PURGED = { status: 'purged', count: 2, run_id: '11111111-2222-4333-8444-555555555555' }

  // Only line ends and printable ASCII may reach the terminal.
  function onlyPrintable(output: string) {
    const bad = [...output].filter((c) => c !== '\n' && (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) > 0x7e))
    expect(bad).toEqual([])
  }

  it.each<[string, Record<string, unknown>]>([
    ['a count as text', { count: '2' }],
    ['a count with a shell command', { count: '$(touch marker)' }],
    ['a negative count', { count: -1 }],
    ['a fractional count', { count: 2.5 }],
    ['a huge count', { count: 1e21 }],
    ['no count', { count: null }],
    ['a count that is not the number of removable rows', { count: 7 }],
    ['an upper-case fingerprint', { fingerprint: FINGERPRINT.toUpperCase() }],
    ['a short fingerprint', { fingerprint: FINGERPRINT.slice(1) }],
    ['a long fingerprint', { fingerprint: `${FINGERPRINT}0` }],
    ['a fingerprint with a line end', { fingerprint: `${FINGERPRINT}\n` }],
    ['a fingerprint with a shell command', { fingerprint: '$(touch marker)' }],
    ['a numeric fingerprint', { fingerprint: 5 }],
    ['no fingerprint', { fingerprint: null }],
    ['an ok status that still lists blocked rows', { blocked: [{ reference: 'PRG-PAID-0001', reason: 'money_trace' }] }],
  ])('refuses before the prompt on %s', (_name, override) => {
    canned('list', { body: listing(override) })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], input)
    expect(r.code).toBe(1)
    expect(calls()).toHaveLength(1)
    expect(r.out).not.toContain('TEST RESERVATIONS')
    expect(r.out).toContain('Nothing was removed.')
    expect(readdirSync(workDir)).toEqual([])
  })

  const NASTY = [
    '$(touch marker)',
    '`touch marker`',
    '\'; touch marker; \'',
    '"; touch marker; "',
    '| touch marker',
    'X\nNothing was removed.',
    '\u001b[2J\u001b]0;title\u0007',
    '\u009b31m \u202e \r',
    '${KEY} %s %n \\c',
  ]

  it('prints hostile text as inert characters, runs nothing and still sends a valid body', () => {
    const rows = NASTY.map((v) => row(v, { partner: v, status: v, pickup_date: v, created_on: v }))
    canned('list', {
      body: listing({ removable: rows, kept_as_evidence: rows, count: rows.length, detail: NASTY.join(''), reason: NASTY[0] }),
    })
    canned('delete', { body: { status: 'purged', count: NASTY[0], run_id: NASTY.join('') } })
    const r = run([PROJECT_URL, '--delete'], `${KEY}\nDELETE ${rows.length} TEST RESERVATIONS\n`)
    expect(r.code).toBe(0)
    expect(readdirSync(workDir)).toEqual([])
    onlyPrintable(r.out)
    expect(r.out).toContain('\\u001b')
    expect(r.out).toContain('X\\u000aNothing was removed.')
    expect(r.out).not.toContain(KEY)
    const made = calls()
    expect(made).toHaveLength(2)
    const body = JSON.parse(made[1].args[made[1].args.indexOf('--data') + 1])
    expect(body).toMatchObject({ p_expected_count: rows.length, p_fingerprint: FINGERPRINT })
  })

  it('prints hostile text of a blocked listing and of a blocked delete as inert characters', () => {
    canned('list', {
      body: listing({
        status: 'blocked',
        reason: NASTY[6],
        detail: NASTY[0],
        blocked: NASTY.map((v) => ({ reference: v, reason: v })),
      }),
    })
    const first = run([PROJECT_URL])
    expect(first.code).toBe(1)
    onlyPrintable(first.out)
    canned('list', { body: listing() })
    canned('delete', { body: { status: 'blocked', reason: NASTY[0], detail: NASTY[6] } })
    const second = run([PROJECT_URL, '--delete'], input)
    expect(second.code).toBe(1)
    onlyPrintable(second.out)
    expect(readdirSync(workDir)).toEqual([])
  })

  it('leaves no file behind and never makes more than the two purge calls', () => {
    canned('list', { body: listing() })
    canned('delete', { body: PURGED })
    const r = run([PROJECT_URL, '--delete'], `${KEY}\n${PHRASE}\n${PHRASE}\n${PHRASE}\n`)
    expect(r.code).toBe(0)
    expect(readdirSync(workDir)).toEqual([])
    expect(readdirSync(homeDir)).toEqual([])
    const made = calls()
    expect(made).toHaveLength(2)
    for (const call of made) {
      expect(call.url.startsWith(`${PROJECT_URL}/rest/v1/rpc/gnet_test_purge_`)).toBe(true)
      expect(call.args.filter((a) => /^https?:/.test(a))).toHaveLength(1)
    }
  })
})

describe('what the script and the application can reach', () => {
  it('names only the two purge functions, no other REST path and no SQL of its own', () => {
    expect([...new Set(text.match(/rpc\/[a-z_]+/g))].sort()).toEqual(['rpc/gnet_test_purge_delete', 'rpc/gnet_test_purge_list'])
    expect([...new Set(text.match(/\/rest\/v1\/[A-Za-z0-9_/]*/g))].sort()).toEqual([
      '/rest/v1/rpc/gnet_test_purge_delete',
      '/rest/v1/rpc/gnet_test_purge_list',
    ])
    expect(text).not.toMatch(/\bdelete\s+from\b/i)
    expect(text).not.toMatch(/\bupdate\b[^\n]*\bset\b/i)
    expect(text).not.toMatch(/\binsert\s+into\b|\btruncate\b/i)
    expect(text).not.toContain('mktemp')
    // one place that calls curl, used by the two calls
    expect(text.match(/curl -q/g)).toHaveLength(1)
    expect(text.match(/^send "/gm)).toHaveLength(2)
    expect(text).not.toMatch(/\beval\b/)
  })

  // The delete is granted to the service role, which every route holds: "only the owner's script calls it" has to be
  // a test. This also guards the plans that come after this one (D-15, D-16).
  function filesNaming(folder: string, word: RegExp): string[] {
    const names = readdirSync(join(process.cwd(), folder), { recursive: true, encoding: 'utf8' })
    const files = names
      .filter((name) => !name.split('/').includes('node_modules'))
      .map((name) => join(folder, name))
      .filter((path) => statSync(join(process.cwd(), path)).isFile())
    expect(files.length).toBeGreaterThan(0)
    return files.filter((path) => word.test(readFileSync(join(process.cwd(), path), 'utf8')))
  }

  it.each(['app', 'lib', 'components'])('nothing under %s/ names the purge functions or the hold column', (folder) => {
    const offenders = filesNaming(folder, /gnet_test_purge_|evidence_hold/)
    expect(offenders, `these files must not name the purge functions or the hold column: ${offenders.join(', ')}`).toEqual([])
  })

  it('under scripts/ only gnet-test-purge.sh names the purge functions', () => {
    const offenders = filesNaming('scripts', /gnet_test_purge_/).filter((path) => path !== 'scripts/gnet-test-purge.sh')
    expect(offenders, `only scripts/gnet-test-purge.sh may name the purge functions: ${offenders.join(', ')}`).toEqual([])
  })
})
