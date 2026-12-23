// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

// Plan 101-10 (STAT-08, D-25, A-12, T-101-54..59): the owner-run check of GNet's location service. The script is only
// ever run here against a fake curl and a fake sleep that are first on PATH: no test reaches a host.
const SCRIPT = join(process.cwd(), 'scripts/gnet-position-check.sh')
const text = existsSync(SCRIPT) ? readFileSync(SCRIPT, 'utf8') : ''

const TX = 'fake-tx-101-10-0001'
const USER = 'fake-user.101-10@example.invalid'
const PASSWORD = 'fake pa$$w0rd "101-10" \\x'
const TOKEN = 'fake.legacy-token_101-10'

const LOGIN_URL = 'https://core.grdd.net/api/token'
const SAVE_URL = 'https://location.grdd.net/api/GGPS.svc/saveGPScache'
const READ_URL = `https://location.grdd.net/api/GGPS.svc/GetLocationByTransactionId/${TX}/v1`

// Records the arguments, the standard input and the environment of each call, then answers with the canned body and
// HTTP status of the address, in the layout of --write-out '\n%{http_code}'. A numbered answer (read.2.body) wins.
const FAKE_CURL = `#!/bin/bash
dir="$FAKE_DIR"
n=1
while [ -e "$dir/call-$n.args" ]; do n=$((n+1)); done
printf '%s\\0' "$@" > "$dir/call-$n.args"
cat > "$dir/call-$n.stdin"
env > "$dir/call-$n.env"
case "$*" in
  */api/token*) name=login ;;
  */saveGPScache*) name=save ;;
  */GetLocationByTransactionId/*) name=read ;;
  *) name=other ;;
esac
printf '%s\\n' "$name" >> "$dir/sequence"
k="$(grep -c "^$name\\$" "$dir/sequence")"
pick() { if [ -f "$dir/$name.$k.$1" ]; then echo "$dir/$name.$k.$1"; else echo "$dir/$name.$1"; fi; }
if [ -f "$(pick exit)" ]; then
  printf '\\n000'
  exit "$(cat "$(pick exit)")"
fi
cat "$(pick body)"
printf '\\n%s' "$(cat "$(pick status)")"
`

const FAKE_SLEEP = `#!/bin/bash
printf 'sleep %s\\n' "$*" >> "$FAKE_DIR/sequence"
`

type Name = 'login' | 'save' | 'read'
type Answer = { status?: number; body?: unknown; raw?: string; exit?: number }
type Call = { args: string[]; stdin: string; env: string; url: string }

// Written once: macOS checks every new executable on its first run, which costs about a second each time.
let binDir: string
let root: string
let logDir: string
let workDir: string
let homeDir: string

// Each run starts bash and node; a busy machine must not turn that into a time-out.
vi.setConfig({ testTimeout: 30_000 })

beforeAll(() => {
  binDir = mkdtempSync(join(tmpdir(), 'gnet-position-bin-'))
  writeFileSync(join(binDir, 'curl'), FAKE_CURL)
  writeFileSync(join(binDir, 'sleep'), FAKE_SLEEP)
  chmodSync(join(binDir, 'curl'), 0o755)
  chmodSync(join(binDir, 'sleep'), 0o755)
})

afterAll(() => {
  rmSync(binDir, { recursive: true, force: true })
})

const LOGIN_OK = { success: true, token: 'fake.access-token_101-10', legacy: TOKEN }
const FOUND = {
  code: 'EN_ROUTE',
  location: { lat: 50.0755, lon: 14.4378 },
  timestamp: '2026-12-23T10:00:00Z',
  transactionId: TX,
}
const NOT_FOUND = { code: 'location-not-found', location: { lat: 0, lon: 0 }, timestamp: '2026-12-23T10:00:00Z' }

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'gnet-position-test-'))
  logDir = join(root, 'log')
  workDir = join(root, 'work')
  homeDir = join(root, 'home')
  for (const d of [logDir, workDir, homeDir]) mkdirSync(d)
  canned('login', { body: LOGIN_OK })
  canned('save', { body: { status: 'OK' } })
  canned('read', { body: FOUND })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

/** `nth` cans the answer of that call of the same address only. */
function canned(name: Name, answer: Answer, nth?: number) {
  const base = nth === undefined ? name : `${name}.${nth}`
  writeFileSync(join(logDir, `${base}.status`), String(answer.status ?? 200))
  writeFileSync(join(logDir, `${base}.body`), answer.raw ?? JSON.stringify(answer.body ?? null))
  if (answer.exit !== undefined) writeFileSync(join(logDir, `${base}.exit`), String(answer.exit))
}

function calls(): Call[] {
  const out: Call[] = []
  for (let n = 1; existsSync(join(logDir, `call-${n}.args`)); n++) {
    const args = readFileSync(join(logDir, `call-${n}.args`), 'utf8').split('\0').slice(0, -1)
    out.push({
      args,
      stdin: readFileSync(join(logDir, `call-${n}.stdin`), 'utf8'),
      env: readFileSync(join(logDir, `call-${n}.env`), 'utf8'),
      url: args.find((a) => a.startsWith('https://')) ?? '',
    })
  }
  return out
}

/** Calls and waits in the order they happened. */
function sequence(): string[] {
  const file = join(logDir, 'sequence')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []
}

const CONFIRMED = `test\n${USER}\n${PASSWORD}\n`
const SECRETS_ONLY = `${USER}\n${PASSWORD}\n`

function run(
  args: string[] = [TX],
  input = args.includes('--read-only') ? SECRETS_ONLY : CONFIRMED,
  extraEnv: Record<string, string> = {},
  bashArgs: string[] = [],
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
  const result = spawnSync('/bin/bash', [...bashArgs, SCRIPT, ...args], {
    cwd: workDir,
    env,
    input,
    encoding: 'utf8',
    timeout: 20_000,
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, out: result.stdout + result.stderr }
}

/** The lines of the output that start with a verdict word. */
function verdicts(out: string): string[] {
  return out.split('\n').filter((l) => /^(SAVE|READBACK|LOGIN)_[A-Z]+/.test(l))
}

describe('scripts/gnet-position-check.sh: static safety', () => {
  it('is an executable bash script with a valid syntax and strict mode right after the header', () => {
    expect(text.startsWith('#!/usr/bin/env bash')).toBe(true)
    const firstCommand = text.split('\n').find((l) => l.trim() !== '' && !l.startsWith('#'))
    expect(firstCommand).toBe('set -euo pipefail')
    expect(() => execFileSync('bash', ['-n', SCRIPT])).not.toThrow()
    expect((statSync(SCRIPT).mode & 0o111) !== 0).toBe(true)
  })

  it('asks for the username and the password hidden and hands the token to curl on standard input', () => {
    expect(text.match(/read -rs\b/g)?.length).toBeGreaterThanOrEqual(2)
    expect(text).toContain('--config -')
  })
})

describe('one full run', () => {
  it('signs in, saves the fixed point, reads it back and says so', () => {
    const r = run()
    expect(r.code).toBe(0)
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL, READ_URL])
    expect(r.out).toMatch(/^SAVE_OK\b/m)
    expect(r.out).toMatch(/^READBACK_OK\b/m)
    expect(r.out).toContain('EN_ROUTE')
    expect(r.out).toContain('2026-12-23T10:00:00Z')
    expect(r.out).toContain('position present')
  })

  it('asks for the word test, naming the transaction id, before the secrets are asked for', () => {
    const r = run()
    const question = r.out.split('\n').filter((l) => l.includes('Type the word test'))
    expect(question).toHaveLength(1)
    expect(question[0]).toContain(TX)
    expect(question[0]).toContain('a test position is about to be sent')
    expect(question[0]).toContain('TEST reservation')
    // the question stands before the prompts in the file as well as in the run
    expect(text.indexOf('Type the word test')).toBeLessThan(text.indexOf('read -rs'))
  })

  it('sends the login as exactly uid and pw on standard input', () => {
    run()
    const login = calls()[0]
    expect(JSON.parse(login.stdin)).toEqual({ uid: USER, pw: PASSWORD })
    expect(login.args).toContain('@-')
  })

  it('sends the position with the token header from standard input and exactly the wire keys', () => {
    run()
    const save = calls()[1]
    expect(save.stdin).toContain(`header = "token: ${TOKEN}"`)
    const body = JSON.parse(save.args[save.args.indexOf('--data') + 1])
    expect(Object.keys(body)).toEqual(['transactionId', 'latitude', 'longitude', 'locationDateTime'])
    expect(body).toMatchObject({ transactionId: TX, latitude: 50.0755, longitude: 14.4378 })
    expect(body.locationDateTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
  })

  it('waits about 4 seconds after the save and reads with the token header from standard input', () => {
    run()
    expect(sequence()).toEqual(['login', 'save', 'sleep 4', 'read'])
    expect(calls()[2].stdin).toContain(`header = "token: ${TOKEN}"`)
  })
})

describe('refusals before anything is asked or sent', () => {
  it.each<[string, string[]]>([
    ['no argument', []],
    ['a short transaction id', ['abc1234']],
    ['a long transaction id', ['a'.repeat(65)]],
    ['an id with an underscore', ['fake_tx_101_10']],
    ['the flag without an id', ['--read-only']],
    ['the flag before the id', ['--read-only', TX]],
    ['a second argument that is not the flag', [TX, '--force']],
    ['an empty second argument', [TX, '']],
    ['a third argument', [TX, '--read-only', 'more']],
  ])('refuses %s', (_name, args) => {
    const r = run(args, CONFIRMED)
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/Usage|Refusing/)
    expect(r.out).not.toContain('Type the word test')
    expect(calls()).toHaveLength(0)
  })

  it.each([
    ['an empty username', `test\n\n${PASSWORD}\n`],
    ['an empty password', `test\n${USER}\n\n`],
    ['the end of the input after the word', 'test\n'],
  ])('sends nothing with %s', (_name, input) => {
    const r = run([TX], input)
    expect(r.code).toBe(1)
    expect(r.out).toContain('Nothing was sent')
    expect(calls()).toHaveLength(0)
  })
})

describe('the typed confirmation', () => {
  it.each([
    ['an empty line', `\n${USER}\n${PASSWORD}\n`],
    ['Test', `Test\n${USER}\n${PASSWORD}\n`],
    ['yes', `yes\n${USER}\n${PASSWORD}\n`],
    ['the word with a space', `test \n${USER}\n${PASSWORD}\n`],
    ['the end of the input', ''],
  ])('sends nothing and costs no sign-in after %s', (_name, input) => {
    const r = run([TX], input)
    expect(r.code).toBe(1)
    expect(r.out).toContain('Nothing was sent')
    expect(calls()).toHaveLength(0)
    expect(r.out).not.toMatch(/GNet username|GNet password/)
  })

  it('is not asked with --read-only, where the first input line is the username', () => {
    const r = run([TX, '--read-only'])
    expect(r.out).not.toContain('Type the word test')
    expect(JSON.parse(calls()[0].stdin)).toEqual({ uid: USER, pw: PASSWORD })
  })
})

describe('the login answers', () => {
  it.each<[string, Answer, RegExp]>([
    ['429', { status: 429, body: { success: false } }, /429.*GNet refuses more sign-ins.*[Ww]ait 15 minutes/],
    ['an e-mail code prompt', { body: { success: true, mfaRequired: true } }, /e-mail verification.*GATEWAY role/],
    ['a refused password', { status: 401, body: { success: false, message: 'no' } }, /401/],
    ['a server error', { status: 500, raw: '<html>\n<body>down</body>' }, /500/],
    ['a 200 that is not JSON', { raw: 'hello' }, /not readable/],
    ['a 200 without success', { body: { success: false, legacy: TOKEN } }, /did not report success/],
    ['a 200 without a legacy token', { body: { success: true, token: 'x' } }, /no legacy token/],
    ['an empty legacy token', { body: { success: true, legacy: '' } }, /no legacy token/],
    ['no answer', { exit: 28 }, /no answer/],
  ])('prints one plain line on %s and stops after the one call', (_name, answer, line) => {
    canned('login', answer)
    const r = run()
    expect(r.code).toBe(1)
    const said = verdicts(r.out)
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/^LOGIN_FAILED\b/)
    expect(said[0]).toMatch(line)
    expect(said[0]).toContain('No position was sent.')
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL])
  })
})

describe('the save answers', () => {
  it.each<[string, Answer, RegExp[]]>([
    ['401', { status: 401, body: { error: 'Unauthorized, missing user token' } }, [
      /^SAVE_REFUSED 401\b/, /does not accept this login's token/, /question for GNet/, /not a fault of the phone/, /switched off/,
    ]],
    ['403', { status: 403, body: { error: 'Forbidden' } }, [
      /^SAVE_REFUSED 403\b/, /may not report a position for this reservation/, /switched off/,
    ]],
    ['404', { status: 404, body: { error: 'Trip not found' } }, [/^SAVE_REFUSED 404\b/, /does not know this transaction id/]],
    ['400', { status: 400, body: { error: 'latitude is required' } }, [/^SAVE_REFUSED 400\b/, /latitude is required/]],
    ['500', { status: 500, body: { error: 'Internal server error' } }, [/^SAVE_FAILED HTTP 500\b/, /Internal server error/]],
    ['429', { status: 429, raw: 'slow down' }, [/^SAVE_FAILED HTTP 429\b/, /slow down/]],
    ['no answer', { exit: 7 }, [/^SAVE_FAILED\b/, /no answer/]],
    ['a 200 without status OK', { body: { status: 'ERROR' } }, [/^SAVE_FAILED HTTP 200\b/, /"status":"ERROR"/]],
    ['a 200 that is not JSON', { raw: 'OK' }, [/^SAVE_FAILED HTTP 200\b/]],
  ])('says what %s means and does not read back', (_name, answer, lines) => {
    canned('save', answer)
    const r = run()
    expect(r.code).toBe(1)
    const said = verdicts(r.out)
    expect(said).toHaveLength(1)
    for (const line of lines) expect(said[0]).toMatch(line)
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL])
  })
})

describe('the read-back', () => {
  it('reads again after an empty first answer', () => {
    canned('read', { status: 201, body: NOT_FOUND }, 1)
    const r = run()
    expect(r.code).toBe(0)
    expect(r.out).toContain('location-not-found')
    expect(r.out).toMatch(/^READBACK_OK\b/m)
    expect(sequence()).toEqual(['login', 'save', 'sleep 4', 'read', 'sleep 4', 'read'])
  })

  it.each<[string, Answer]>([
    ['location-not-found', { status: 201, body: NOT_FOUND }],
    ['a 200 with zero coordinates', { body: NOT_FOUND }],
    ['a 200 without a location', { body: { code: 'EN_ROUTE' } }],
    ['a 201 with coordinates', { status: 201, body: FOUND }],
    ['a server error', { status: 500, raw: 'down' }],
    ['no answer', { exit: 28 }],
  ])('gives up after three reads of %s', (_name, answer) => {
    canned('read', answer)
    const r = run()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/^SAVE_OK\b/m)
    expect(r.out).toMatch(/^READBACK_EMPTY\b.*GNet keeps a position for about two minutes/m)
    expect(r.out).not.toMatch(/^READBACK_OK\b/m)
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL, READ_URL, READ_URL, READ_URL])
  })

  it.each([401, 403])('stops at once on %i', (status) => {
    canned('read', { status, body: { error: 'no' } })
    const r = run()
    expect(r.code).toBe(1)
    expect(r.out).toMatch(new RegExp(`^READBACK_REFUSED ${status}\\b`, 'm'))
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL, READ_URL])
  })
})

describe('--read-only', () => {
  it('sends nothing and only reads, without a wait before the first read', () => {
    const r = run([TX, '--read-only'])
    expect(r.code).toBe(0)
    expect(r.out).toMatch(/^READBACK_OK\b/m)
    expect(r.out).not.toContain('SAVE_')
    expect(sequence()).toEqual(['login', 'read'])
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, READ_URL])
  })

  it('exits 1 when GNet holds no position', () => {
    canned('read', { status: 201, body: NOT_FOUND })
    const r = run([TX, '--read-only'])
    expect(r.code).toBe(1)
    expect(r.out).toMatch(/^READBACK_EMPTY\b/m)
    expect(sequence()).toEqual(['login', 'read', 'sleep 4', 'read', 'sleep 4', 'read'])
  })
})
