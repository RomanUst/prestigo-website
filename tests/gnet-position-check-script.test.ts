// @vitest-environment node
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { buildPositionWireBody } from '@/lib/gnet-position-rules'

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
  const out = result.stdout + result.stderr
  // In EVERY run of this file: no secret in an argument, in an environment or in the output. An inherited variable
  // of the caller is his own, so only what the script could have added is looked at there.
  const secrets = [USER, PASSWORD, TOKEN]
  for (const secret of secrets) expect(out).not.toContain(secret)
  for (const call of calls()) {
    for (const secret of secrets) {
      expect(call.args.join('\n')).not.toContain(secret)
      expect(call.env).not.toContain(secret)
    }
  }
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, out }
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

// Plan 101-22 (review S-IN-05, T-101-101): the whole output of a refusal is fixed words, so no argument can be in it,
// whole or in part. The usage line holds the text of the flag as part of its own wording.
describe('what becomes of the arguments', () => {
  const USAGE = 'Usage: bash scripts/gnet-position-check.sh <transactionId> [--read-only]\n'
  const REFUSING = `Refusing: the transaction id must be 8 to 64 letters, digits and hyphens, starting with a letter or digit.\n${USAGE}`
  const PASTED = 'Summer!Pa$$word2026'

  it.each<[string, string[], string]>([
    ['a short id', ['abc1234'], REFUSING],
    ['a long id', ['a'.repeat(65)], REFUSING],
    ['an id with an underscore', ['fake_tx_101_10'], REFUSING],
    ['an id with a slash', ['fake/tx/101'], REFUSING],
    ['an id with a space', ['fake tx 101 10'], REFUSING],
    ['an id with a quote', ["fake'tx'101"], REFUSING],
    ['an id with a semicolon', ['fake-tx;id'], REFUSING],
    ['an id with a line break', ['fake-tx-101\nsecond-line'], REFUSING],
    ['a pasted password', [PASTED], REFUSING],
    ['a pasted password with --read-only', [PASTED, '--read-only'], REFUSING],
    ['the flag without an id', ['--read-only'], REFUSING],
    ['the flag before the id', ['--read-only', TX], USAGE],
    ['a second argument that is not the flag', [TX, '--force'], USAGE],
    ['a pasted password as the second argument', [TX, PASTED], USAGE],
    ['a third argument', [TX, '--read-only', 'more'], USAGE],
  ])('prints only fixed words for %s', (_name, args, said) => {
    const r = run(args, CONFIRMED)
    expect(r.code).toBe(1)
    expect(r.out).toBe(said)
    for (const argument of args) if (argument !== '--read-only') expect(r.out).not.toContain(argument)
    expect(calls()).toHaveLength(0)
  })

  it('shows an id that passes exactly once in a save run, in the line that asks for the word test', () => {
    const r = run()
    expect(r.code).toBe(0)
    expect(r.out.split(TX)).toHaveLength(2)
    expect(r.out.split('\n').find((l) => l.includes(TX))).toContain('Type the word test')
  })

  it('does not show the id at all with --read-only', () => {
    const r = run([TX, '--read-only'])
    expect(r.code).toBe(0)
    expect(r.out).not.toContain(TX)
  })

  it.each<[string, string[], boolean[]]>([
    ['a save run', [TX], [false, false, true]],
    ['a --read-only run', [TX, '--read-only'], [false, true]],
  ])('puts the id in the address of the read-back request and of no other in %s', (_name, args, inAddress) => {
    expect(run(args).code).toBe(0)
    expect(calls().map((c) => c.url.includes(TX))).toEqual(inAddress)
  })

  it('hands the id to the save in its body only', () => {
    run()
    const [login, save] = calls()
    expect([...login.args, login.stdin].join('\n')).not.toContain(TX)
    expect(save.stdin).not.toContain(TX)
    const body = save.args[save.args.indexOf('--data') + 1]
    expect(save.args.filter((a) => a.includes(TX))).toEqual([body])
    expect(JSON.parse(body).transactionId).toBe(TX)
  })

  const header = text
    .slice(0, text.indexOf('\nset -euo pipefail'))
    .split('\n')
    .map((l) => l.replace(/^#\s?/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')

  it.each([
    'An argument that does not look like a transaction id is never repeated',
    "The transaction id is part of the address of the read-back request, in both modes, because GNet's read call takes it in its path and nowhere else",
    'pass nothing but the transaction id as the first argument',
  ])('says in its header: %s', (sentence) => {
    expect(header).toContain(sentence)
  })

  it('no longer claims that no argument is ever repeated', () => {
    expect(text).not.toContain('An argument is never repeated')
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
    // Plan 101-22: what the server does not count as delivered is not SAVE_OK here either.
    ['a 200 with an array that holds status OK', { body: [{ status: 'OK' }] }, [/^SAVE_FAILED HTTP 200\b/]],
    ['a 200 with the bare text "OK"', { body: 'OK' }, [/^SAVE_FAILED HTTP 200\b/]],
    ['a 200 with null', { body: null }, [/^SAVE_FAILED HTTP 200\b/]],
    ['a 200 whose status is true', { body: { status: true } }, [/^SAVE_FAILED HTTP 200\b/]],
    ['a 200 with another status', { body: { status: 'OKAY' } }, [/^SAVE_FAILED HTTP 200\b/]],
  ])('says what %s means and does not read back', (_name, answer, lines) => {
    canned('save', answer)
    const r = run()
    expect(r.code).toBe(1)
    const said = verdicts(r.out)
    expect(said).toHaveLength(1)
    for (const line of lines) expect(said[0]).toMatch(line)
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL])
  })

  // Plan 101-22 (review S-IN-06): the server counts status OK in any letter case (saysOk in lib/gnet-position.ts).
  it.each(['Ok', 'ok', 'oK'])('counts status %s as accepted, like the server', (status) => {
    canned('save', { body: { status } })
    const r = run()
    expect(r.code).toBe(0)
    expect(verdicts(r.out)).toEqual([
      'SAVE_OK GNet accepted the test position (HTTP 200, status OK).',
      'READBACK_OK GNet holds a position for this reservation and gave it back.',
    ])
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL, READ_URL])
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

describe('secrets', () => {
  it('reach curl on its standard input and nowhere else', () => {
    const r = run()
    expect(r.code).toBe(0)
    const made = calls()
    expect(JSON.parse(made[0].stdin)).toEqual({ uid: USER, pw: PASSWORD })
    for (const call of made.slice(1)) expect(call.stdin).toBe(`header = "token: ${TOKEN}"\n`)
    // every call ignores a curl settings file of the home folder, follows no redirect and speaks https only
    for (const call of made) {
      expect(call.args[0]).toBe('-q')
      expect(call.args).toContain('=https')
      expect(call.args).not.toContain('--location')
      expect(call.args).not.toContain('-L')
    }
  })

  it('stay out of the environment when the caller exported a variable of the same name', () => {
    const names = ['LOGIN_NAME', 'LOGIN_PW', 'TOKEN', 'RESPONSE', 'ANSWER', 'LOGIN_RESULT']
    const r = run([TX], CONFIRMED, Object.fromEntries(names.map((n) => [n, 'preset'])))
    expect(r.code).toBe(0)
    expect(calls()).toHaveLength(3)
  })

  it('are not traced when the script is started with bash -x', () => {
    const r = run([TX], CONFIRMED, {}, ['-x'])
    expect(r.code).toBe(0)
  })

  it('are hidden when GNet repeats them in the text of a refusal', () => {
    canned('save', { status: 400, body: { error: `bad token ${TOKEN} of ${USER} with ${PASSWORD}` } })
    const r = run()
    expect(r.code).toBe(1)
    expect(r.out).toContain('[hidden]')
  })

  // Plan 101-22 (review S-IN-06, T-101-99): the check of run() looks for the secrets as they were typed, so these
  // cases look without regard to the letter case.
  function noneInAnyCase(out: string, secrets = [USER, PASSWORD, TOKEN]) {
    for (const secret of secrets) expect(out.toLowerCase()).not.toContain(secret.toLowerCase())
  }

  const SHOUTED = `bad token ${TOKEN.toUpperCase()} of ${USER.toUpperCase()} with ${PASSWORD.toUpperCase()}`

  it.each<[string, Answer, string]>([
    ['a 400', { status: 400, body: { error: SHOUTED } }, 'SAVE_REFUSED 400: GNet refused the position: '],
    ['a 200 without status OK', { body: { status: 'ERROR', error: SHOUTED } }, 'SAVE_FAILED HTTP 200 but GNet did not answer status OK: '],
    ['a 500', { status: 500, raw: SHOUTED }, 'SAVE_FAILED HTTP 500: '],
  ])('are hidden when GNet repeats them in another letter case on %s', (_name, answer, start) => {
    canned('save', answer)
    const r = run()
    expect(r.code).toBe(1)
    noneInAnyCase(r.out)
    expect(verdicts(r.out)).toEqual([`${start}bad token [hidden] of [hidden] with [hidden]`])
  })

  it('are matched character for character, so a dot of the username is no wildcard', () => {
    const other = USER.replace('.', 'X')
    canned('save', { status: 400, body: { error: `user ${other}` } })
    expect(verdicts(run().out)).toEqual([`SAVE_REFUSED 400: GNet refused the position: user ${other}`])
  })

  it('are hidden in the JSON form too, when the whole answer is printed', () => {
    canned('save', { status: 500, body: { message: `login ${USER.toUpperCase()} ${PASSWORD}` } })
    const r = run()
    noneInAnyCase(r.out, [USER, PASSWORD, JSON.stringify(PASSWORD).slice(1, -1)])
    expect(verdicts(r.out)).toEqual(['SAVE_FAILED HTTP 500: {"message":"login [hidden] [hidden]"}'])
  })

  it('are hidden whole when the username stands inside the password', () => {
    canned('save', { status: 400, body: { error: 'refused Fake-Login!2026 for FAKE-LOGIN' } })
    const r = run([TX], 'test\nfake-login\nFake-Login!2026\n')
    expect(r.out).not.toContain('!2026')
    expect(verdicts(r.out)).toEqual(['SAVE_REFUSED 400: GNet refused the position: refused [hidden] for [hidden]'])
  })

  // No run of the script can reach the reason program with an empty secret, so the program is run by itself.
  it.each([
    ['three empty secrets', '\n\n\nplain words', 'plain words'],
    ['one secret between two empty ones', '\nsomebody\n\nabout SomeBody', 'about [hidden]'],
  ])('blank nothing for an empty one, with %s', (_name, input, said) => {
    const program = /^READ_REASON='\n([\s\S]*?)\n'$/m.exec(text)?.[1] ?? ''
    expect(program).not.toBe('')
    expect(execFileSync(process.execPath, ['-e', program], { input, encoding: 'utf8' })).toBe(said)
  })
})

describe('no coordinate and nothing about a chauffeur', () => {
  const PRIVATE = ['48.123456', '17.654321', 'Jan Distinctive', '+420 777 101 010', '420777101010']

  it('prints neither after a read that holds them', () => {
    canned('read', {
      body: {
        code: 'ON_LOCATION',
        location: { lat: 48.123456, lon: 17.654321 },
        timestamp: '2026-12-23T10:00:00Z',
        chauffeur: { name: 'Jan Distinctive', phone: '+420 777 101 010' },
      },
    })
    const r = run([TX, '--read-only'])
    expect(r.code).toBe(0)
    for (const value of PRIVATE) expect(r.out).not.toContain(value)
  })

  it.each([
    ['a number as the code and the timestamp', '420777101010', '420777101010'],
    ['coordinates as the code and the timestamp', '48.123456,17.654321', '48.123456'],
    ['a name with a phone', 'Jan Distinctive +420 777 101 010', '+420 777 101 010'],
  ])('shows neither %s', (_name, code, timestamp) => {
    canned('read', { body: { code, timestamp, location: { lat: 48.123456, lon: 17.654321 } } })
    const r = run([TX, '--read-only'])
    expect(r.code).toBe(0)
    for (const value of PRIVATE) expect(r.out).not.toContain(value)
    expect(r.out).toContain('code not shown, timestamp not shown')
  })

  it.each([
    '2026-12-23T10:00:00',
    '2026-12-23T10:00:00.1234567+01:00',
    '1798020000000',
    '/Date(1798020000000+0100)/',
  ])('shows the timestamp %s', (timestamp) => {
    canned('read', { body: { ...FOUND, timestamp } })
    expect(run([TX, '--read-only']).out).toContain(`timestamp ${timestamp},`)
  })
})

describe('hostile answers', () => {
  const NASTY =
    '$(touch marker) `touch marker` \'; touch marker; \' "; touch marker; " | touch marker ${TOKEN} %s \\c\nSAVE_OK forged\r\u001b[2J\u001b]0;title\u0007 \u009b31m \u202e'

  // Only line ends and printable ASCII may reach the terminal.
  function onlyPrintable(output: string) {
    const bad = [...output].filter((c) => c !== '\n' && (c.charCodeAt(0) < 0x20 || c.charCodeAt(0) > 0x7e))
    expect(bad).toEqual([])
  }

  function inert(r: { out: string }) {
    onlyPrintable(r.out)
    expect(existsSync(join(workDir, 'marker'))).toBe(false)
    expect(readdirSync(workDir)).toEqual([])
    expect(r.out).not.toMatch(/^SAVE_OK forged/m)
  }

  it.each<[string, Answer]>([
    ['the error text of a 400', { status: 400, body: { error: NASTY } }],
    ['the body of a 500', { status: 500, raw: NASTY }],
    ['the body of a 200', { body: { status: NASTY } }],
  ])('prints %s as inert characters', (_name, answer) => {
    canned('save', answer)
    const r = run()
    expect(r.code).toBe(1)
    inert(r)
    expect(r.out).toContain('touch marker')
    expect(verdicts(r.out)).toHaveLength(1)
  })

  it('prints a hostile read-back as nothing', () => {
    canned('read', { body: { code: NASTY, timestamp: NASTY, location: { lat: NASTY, lon: NASTY } } })
    const r = run()
    expect(r.code).toBe(1)
    inert(r)
    expect(r.out).not.toContain('touch marker')
  })

  it('cuts a very long refusal text', () => {
    canned('save', { status: 400, body: { error: 'x'.repeat(5000) } })
    const r = run()
    for (const line of r.out.split('\n')) expect(line.length).toBeLessThanOrEqual(400)
  })

  it.each([
    ['a line end', `abc\nurl = "https://example.com"`],
    ['a space', 'two words'],
    ['a number', 12345],
  ])('refuses a legacy token with %s', (_name, legacy) => {
    canned('login', { body: { success: true, legacy } })
    const r = run()
    expect(r.code).toBe(1)
    expect(verdicts(r.out)[0]).toMatch(/no legacy token/)
    expect(calls()).toHaveLength(1)
  })

  it('escapes a quote and a backslash of the token in the curl config', () => {
    canned('login', { body: { success: true, legacy: 'a"b\\c' } })
    run()
    expect(calls()[1].stdin).toBe('header = "token: a\\"b\\\\c"\n')
  })

  it.each(['fake/tx/101', '../../api/token', 'fake tx 101 10', "fake'tx'101", 'fake-tx;id', 'fake-tx-101\nsecond-line'])(
    'refuses the transaction id %j before the prompts',
    (id) => {
      const r = run([id])
      expect(r.code).toBe(1)
      expect(r.out).toContain('Refusing')
      expect(r.out).not.toContain('Type the word test')
      expect(calls()).toHaveLength(0)
    },
  )
})

describe('what a run can cost and leave behind', () => {
  it('leaves no file behind and never makes more than five calls, one of them the login', () => {
    canned('read', { status: 201, body: NOT_FOUND })
    run()
    const made = calls()
    expect(made).toHaveLength(5)
    expect(made.filter((c) => c.url === LOGIN_URL)).toHaveLength(1)
    expect(readdirSync(workDir)).toEqual([])
    expect(readdirSync(homeDir)).toEqual([])
  })

  it('goes to the two fixed hosts whatever the environment says', () => {
    const elsewhere = 'https://example.com'
    const r = run([TX], CONFIRMED, {
      LOGIN_URL: elsewhere,
      LOCATION_URL: elsewhere,
      GNET_CORE_TOKEN_URL: elsewhere,
      GNET_LOCATION_URL: elsewhere,
    })
    expect(r.code).toBe(0)
    expect(calls().map((c) => c.url)).toEqual([LOGIN_URL, SAVE_URL, READ_URL])
  })
})

describe('static pins of the script', () => {
  const code = text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')

  it('names core.grdd.net and location.grdd.net and no other host, and no plain http address', () => {
    expect([...new Set(text.match(/[a-z0-9-]+(\.[a-z0-9-]+)*\.(net|com|dev|org|io|cz|invalid)\b/gi))].sort()).toEqual([
      'core.grdd.net',
      'location.grdd.net',
    ])
    expect(text).not.toContain('http://')
    expect(code.match(/core\.grdd\.net\/api\/token/g)).toHaveLength(1)
  })

  it('reads no env file, assigns no GNET_ name, uses no curl user option and builds no Authorization header', () => {
    expect(text).not.toContain('.env')
    expect(text).not.toMatch(/\bGNET_[A-Z_]*=/)
    expect(text).not.toContain('--user')
    expect(text.replace(/\\\n/g, ' ')).not.toMatch(/\bcurl\b[^\n]*\s-u\b/)
    expect(text).not.toMatch(/Authorization/i)
    expect(text).not.toMatch(/\beval\b|\bsource\b|\bmktemp\b/)
    // one place that calls curl
    expect(code.match(/curl -q/g)).toHaveLength(1)
  })

  it('takes its secrets from read -rs and its two addresses from itself', () => {
    expect(code.match(/read -rs -p "GNet (username|password): "/g)).toHaveLength(2)
    expect(code.match(/^LOGIN_URL=.*$/gm)).toEqual(['LOGIN_URL="https://core.grdd.net/api/token"'])
    expect(code.match(/^LOCATION_URL=.*$/gm)).toEqual(['LOCATION_URL="https://location.grdd.net/api/GGPS.svc"'])
  })

  it('sends the keys and the time format of buildPositionWireBody', () => {
    run()
    const save = calls()[1]
    const sent = JSON.parse(save.args[save.args.indexOf('--data') + 1])
    const server = buildPositionWireBody({ transactionId: TX, lat: 50.0755, lng: 14.4378, receivedAt: new Date() })
    expect(Object.keys(sent)).toEqual(Object.keys(server))
    const shape = (time: string) => time.replace(/\d/g, '0')
    expect(shape(sent.locationDateTime)).toBe(shape(server.locationDateTime))
    expect(Math.abs(Date.parse(sent.locationDateTime) - Date.now())).toBeLessThan(120_000)
  })
})

// The application sends positions and never reads one back. This guards the plans that come after this one.
describe('who may name the location calls', () => {
  function filesNaming(folder: string, word: RegExp): string[] {
    const names = readdirSync(join(process.cwd(), folder), { recursive: true, encoding: 'utf8' })
    const files = names
      .filter((name) => !name.split('/').includes('node_modules'))
      .map((name) => join(folder, name))
      .filter((path) => statSync(join(process.cwd(), path)).isFile())
    expect(files.length).toBeGreaterThan(0)
    return files.filter((path) => word.test(readFileSync(join(process.cwd(), path), 'utf8')))
  }

  it.each(['app', 'lib', 'components'])('nothing under %s/ names the read-back call', (folder) => {
    expect(filesNaming(folder, /GetLocationBy/i)).toEqual([])
  })

  it('under app/, lib/ and components/ only lib/gnet-position.ts names the save call', () => {
    const named = ['app', 'lib', 'components'].flatMap((folder) => filesNaming(folder, /saveGPScache/i))
    expect(named).toEqual(['lib/gnet-position.ts'])
  })

  it('under scripts/ only gnet-position-check.sh names either call', () => {
    expect(filesNaming('scripts', /GetLocationBy|saveGPScache/i)).toEqual(['scripts/gnet-position-check.sh'])
  })
})
