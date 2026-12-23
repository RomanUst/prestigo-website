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
