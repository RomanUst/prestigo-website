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

function run(args: string[], input = `${KEY}\n`, extraEnv: Record<string, string> = {}) {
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

  it.each<[string, Answer]>([
    ['an HTTP error', { status: 401, body: { message: 'RAW-BODY-MARKER' } }],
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

  it.each([400, 401, 404, 409, 500])('says nothing was removed after HTTP %i from the delete', (status) => {
    canned('list', { body: listing() })
    canned('delete', { status, body: { code: 'P0001', message: 'RAW-BODY-MARKER' } })
    const r = run([PROJECT_URL, '--delete'], input(PHRASE))
    expect(r.code).toBe(1)
    expect(r.out).toContain('Nothing was removed.')
    expect(r.out).not.toContain('RAW-BODY-MARKER')
    expect(calls()).toHaveLength(2)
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
