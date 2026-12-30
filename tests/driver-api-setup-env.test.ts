// @vitest-environment node
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it, vi } from 'vitest'

/**
 * Phase 104 (API-08, T-104-45, T-104-46): the owner's script that puts the
 * secrets of staging and the demo login into the server settings.
 *
 * It is started here as a separate program with a stand-in for the Vercel
 * program. PATH holds only the stand-ins and the system folders, and HOME is a
 * throwaway folder, so no run can reach a real account or the owner's files.
 * The stand-in records the arguments and the standard input of every call
 * separately.
 *
 * Every address and key below is invented.
 */

vi.setConfig({ testTimeout: 60_000 })

const ROOT = path.resolve(__dirname, '..')
const SCRIPT = path.join(ROOT, 'scripts', 'driver-api', 'setup-env.sh')

const TMP = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'driver-api-setup-env-')))
afterAll(() => rmSync(TMP, { recursive: true, force: true }))

// Characters a shell would expand or split if a value were ever evaluated.
const SERVICE_KEY = 'svc-invented-$HOME*`x`"q\'\\n-111'
const UPSTASH_URL = 'https://invented-name-42.upstash.io'
const UPSTASH_TOKEN = 'upstash-invented-token-222'
const RESEND_KEY = 're_invented_333'
const MAILBOX = 'demo.driver@rideprestigo.com'

const STAGING_INPUT = [SERVICE_KEY, UPSTASH_URL, UPSTASH_TOKEN, RESEND_KEY, MAILBOX, ''].join('\n')

type Call = { args: string[]; stdin: string; npxStatus?: number | null; vercelIds: string[] }

type Case = { dir: string; bin: string; home: string; tmp: string; log: string; npxMarker: string }

const STAND_IN = `#!${process.execPath}
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const args = process.argv.slice(2)
let stdin = ''
try { stdin = fs.readFileSync(0, 'utf8') } catch {}
const record = {
  args,
  stdin,
  vercelIds: Object.keys(process.env).filter(name => name === 'VERCEL_ORG_ID' || name === 'VERCEL_PROJECT_ID'),
}
if (args[0] === 'link') {
  const folder = path.join(args[args.indexOf('--cwd') + 1], '.vercel')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'project.json'), '{}')
  // The real program offers a plugin through npx while it links.
  record.npxStatus = spawnSync('npx', ['plugins', 'add', 'vercel/vercel-plugin', '-y']).status
}
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(record) + '\\n')
if (process.env.FAKE_FAIL && args.join(' ').startsWith(process.env.FAKE_FAIL)) {
  process.stderr.write(process.env.FAKE_ECHO ? 'Error: bad value ' + stdin + '\\n' : 'Error: the service said no\\n')
  process.exit(1)
}
if (args[0] === 'whoami') process.stdout.write('invented-account\\n')
`

let counter = 0
function freshCase(): Case {
  counter += 1
  const dir = path.join(TMP, `case-${counter}`)
  const bin = path.join(dir, 'bin')
  const home = path.join(dir, 'home')
  const tmp = path.join(dir, 'tmp')
  for (const folder of [bin, home, tmp]) mkdirSync(folder, { recursive: true })
  const npxMarker = path.join(dir, 'npx-ran')
  writeFileSync(path.join(bin, 'vercel'), STAND_IN, { mode: 0o755 })
  writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\n: > '${npxMarker}'\n`, { mode: 0o755 })
  symlinkSync(process.execPath, path.join(bin, 'node'))
  return { dir, bin, home, tmp, log: path.join(dir, 'calls.jsonl'), npxMarker }
}

type Result = { status: number | null; stdout: string; stderr: string; all: string }

function run(c: Case, args: string[], input = '', extra: Record<string, string> = {}): Result {
  const env = { HOME: c.home, PATH: `${c.bin}:/usr/bin:/bin`, TMPDIR: c.tmp, FAKE_LOG: c.log, ...extra }
  const done = spawnSync('/bin/bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: env as unknown as NodeJS.ProcessEnv,
    input,
    cwd: c.dir,
  })
  const stdout = done.stdout ?? ''
  const stderr = done.stderr ?? ''
  return { status: done.status, stdout, stderr, all: `${stdout}\n${stderr}` }
}

function calls(c: Case): Call[] {
  if (!existsSync(c.log)) return []
  return readFileSync(c.log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as Call)
}

const envAdds = (c: Case): Call[] => calls(c).filter(call => call.args[0] === 'env' && call.args[1] === 'add')
const settings = (c: Case): Record<string, string> =>
  Object.fromEntries(envAdds(c).map(call => [call.args[2], call.stdin]))

const loginFile = (c: Case, mode: 'staging' | 'production'): string =>
  path.join(c.home, '.config', 'prestigo', `driver-demo-${mode}`)

function expectNowhere(c: Case, result: Result, values: string[]): void {
  for (const value of values) {
    expect(result.all).not.toContain(value)
    for (const call of calls(c)) {
      for (const arg of call.args) expect(arg).not.toContain(value)
    }
  }
}

const lastLines = (text: string): string[] => text.trimEnd().split('\n').slice(-2)

describe('setup-env.sh: the file', () => {
  const source = (): string => readFileSync(SCRIPT, 'utf8')

  it('is valid bash', () => {
    expect(spawnSync('/bin/bash', ['-n', SCRIPT]).status).toBe(0)
  })

  it('reads secrets without showing them and never traces its commands', () => {
    expect(source()).toContain('read -rs')
    expect(source()).not.toMatch(/set -[a-z]*x/)
  })

  it('names no project other than prestigo-staging and prestigo-site', () => {
    const names = new Set(source().match(/prestigo-[a-z0-9-]+/g))
    expect([...names].sort()).toEqual(['prestigo-site', 'prestigo-staging'])
  })
})

describe('setup-env.sh: what it refuses to start', () => {
  it.each<[string, string[]]>([
    ['no argument', []],
    ['an unknown argument', ['preview']],
    ['a second argument', ['staging', 'production']],
    ['an empty argument', ['']],
  ])('%s: usage in Russian, exit 2, nothing called', (_name, args) => {
    const c = freshCase()
    const result = run(c, args, STAGING_INPUT)
    expect(result.status).toBe(2)
    expect(result.stderr).toContain('Запуск:')
    expect(result.stderr).toContain('setup-env.sh staging')
    expect(result.stderr).toContain('setup-env.sh production')
    expect(calls(c)).toEqual([])
  })

  it('says how to get the Vercel program when it is missing', () => {
    const c = freshCase()
    unlinkSync(path.join(c.bin, 'vercel'))
    const result = run(c, ['staging'], STAGING_INPUT)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('npm install -g vercel')
    expect(result.stderr).toContain('Ничего не изменено')
  })

  it.each<[string, string]>([
    ['not signed in', 'whoami'],
    ['a project that is not there', 'project inspect'],
  ])('stops on %s: nothing is linked, asked or set', (_name, failing) => {
    const c = freshCase()
    const result = run(c, ['staging'], STAGING_INPUT, { FAKE_FAIL: failing })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Ничего не изменено')
    expect(calls(c).map(call => call.args[0])).not.toContain('link')
    expect(envAdds(c)).toEqual([])
    expect(result.stdout).not.toContain('SUPABASE_SERVICE_ROLE_KEY')
    expect(existsSync(loginFile(c, 'staging'))).toBe(false)
  })

  it('stops when the folder cannot be linked and removes the throwaway folder', () => {
    const c = freshCase()
    const result = run(c, ['staging'], STAGING_INPUT, { FAKE_FAIL: 'link' })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('the service said no')
    expect(envAdds(c)).toEqual([])
    expect(readdirSync(c.tmp)).toEqual([])
  })
})

describe('setup-env.sh staging', () => {
  it('checks the project exists, links a throwaway folder to it and sets each value', () => {
    const c = freshCase()
    const result = run(c, ['staging'], STAGING_INPUT)
    expect(result.status, result.all).toBe(0)

    const made = calls(c)
    expect(made.slice(0, 3).map(call => call.args.slice(0, 3))).toEqual([
      ['whoami'],
      ['project', 'inspect', 'prestigo-staging'],
      ['link', '--yes', '--project'],
    ])
    const link = made[2].args
    expect(link[3]).toBe('prestigo-staging')
    const folder = link[link.indexOf('--cwd') + 1]
    expect(folder.startsWith(`${c.tmp}/`)).toBe(true)

    for (const call of envAdds(c)) {
      expect(call.args).toEqual(['env', 'add', call.args[2], 'production', '--force', '--sensitive', '--cwd', folder])
    }
    const set = settings(c)
    expect(Object.keys(set)).toEqual([
      'SUPABASE_SERVICE_ROLE_KEY',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'RESEND_API_KEY',
      'DRIVER_DEMO_EMAIL',
      'DRIVER_DEMO_CODE',
    ])
    expect(set.SUPABASE_SERVICE_ROLE_KEY).toBe(SERVICE_KEY)
    expect(set.UPSTASH_REDIS_REST_URL).toBe(UPSTASH_URL)
    expect(set.UPSTASH_REDIS_REST_TOKEN).toBe(UPSTASH_TOKEN)
    expect(set.RESEND_API_KEY).toBe(RESEND_KEY)
    expect(set.DRIVER_DEMO_EMAIL).toBe(MAILBOX)
    expect(set.DRIVER_DEMO_CODE).toMatch(/^\d{8}$/)
    expect(readdirSync(c.tmp)).toEqual([])
  })

  it('writes the login file for the owner only and shows no value anywhere', () => {
    const c = freshCase()
    const result = run(c, ['staging'], STAGING_INPUT)
    expect(result.status, result.all).toBe(0)
    const code = settings(c).DRIVER_DEMO_CODE
    const file = loginFile(c, 'staging')
    expect(readFileSync(file, 'utf8')).toBe(`${MAILBOX}\n${code}\n`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(statSync(path.dirname(file)).mode & 0o777).toBe(0o700)
    expect(readdirSync(path.dirname(file))).toEqual(['driver-demo-staging'])
    expectNowhere(c, result, [SERVICE_KEY, UPSTASH_URL, UPSTASH_TOKEN, RESEND_KEY, MAILBOX, code])
  })

  it('ends with where the login file lies and Готово', () => {
    const result = run(freshCase(), ['staging'], STAGING_INPUT)
    const [before, last] = lastLines(result.stdout)
    expect(last).toBe('Готово')
    expect(before).toContain('.config/prestigo/driver-demo-staging')
    expect(before).toContain('никому не присылайте')
    expect(result.stdout).not.toContain('после следующей выкладки')
  })

  it('leaves the mail key out when Enter is pressed instead of it', () => {
    const c = freshCase()
    const result = run(c, ['staging'], [SERVICE_KEY, UPSTASH_URL, UPSTASH_TOKEN, '', MAILBOX, ''].join('\n'))
    expect(result.status, result.all).toBe(0)
    expect(Object.keys(settings(c))).toEqual([
      'SUPABASE_SERVICE_ROLE_KEY',
      'UPSTASH_REDIS_REST_URL',
      'UPSTASH_REDIS_REST_TOKEN',
      'DRIVER_DEMO_EMAIL',
      'DRIVER_DEMO_CODE',
    ])
  })

  it('stores the demo address in small letters', () => {
    const c = freshCase()
    const input = [SERVICE_KEY, UPSTASH_URL, UPSTASH_TOKEN, '', 'Demo.Driver@RidePrestigo.com', ''].join('\n')
    expect(run(c, ['staging'], input).status).toBe(0)
    expect(settings(c).DRIVER_DEMO_EMAIL).toBe(MAILBOX)
  })

  it('blocks the plugin download that linking would start, and ignores a project set in the shell', () => {
    const c = freshCase()
    const result = run(c, ['staging'], STAGING_INPUT, {
      VERCEL_ORG_ID: 'team_invented',
      VERCEL_PROJECT_ID: 'prj_invented',
    })
    expect(result.status, result.all).toBe(0)
    const link = calls(c).find(call => call.args[0] === 'link')
    expect(typeof link?.npxStatus).toBe('number')
    expect(link?.npxStatus).not.toBe(0)
    expect(existsSync(c.npxMarker)).toBe(false)
    for (const call of calls(c)) expect(call.vercelIds).toEqual([])
  })

  it('gives no typed text to the calls that only look or link', () => {
    const c = freshCase()
    expect(run(c, ['staging'], STAGING_INPUT).status).toBe(0)
    for (const call of calls(c).filter(call => call.args[0] !== 'env')) expect(call.stdin).toBe('')
  })
})

describe('setup-env.sh production', () => {
  it('links the live site, asks for the demo mailbox only and sets the two demo values', () => {
    const c = freshCase()
    const result = run(c, ['production'], `${MAILBOX}\n`)
    expect(result.status, result.all).toBe(0)
    const link = calls(c).find(call => call.args[0] === 'link')
    expect(link?.args.slice(0, 4)).toEqual(['link', '--yes', '--project', 'prestigo-site'])
    expect(calls(c).some(call => call.args.includes('prestigo-staging'))).toBe(false)
    const set = settings(c)
    expect(Object.keys(set)).toEqual(['DRIVER_DEMO_EMAIL', 'DRIVER_DEMO_CODE'])
    expect(set.DRIVER_DEMO_EMAIL).toBe(MAILBOX)
    expect(set.DRIVER_DEMO_CODE).toMatch(/^\d{8}$/)
    const file = loginFile(c, 'production')
    expect(readFileSync(file, 'utf8')).toBe(`${MAILBOX}\n${set.DRIVER_DEMO_CODE}\n`)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(existsSync(loginFile(c, 'staging'))).toBe(false)
    expectNowhere(c, result, [MAILBOX, set.DRIVER_DEMO_CODE])
    expect(result.stdout).not.toContain('SUPABASE')
  })

  it('says that the new code works after the next deployment, then where the file lies and Готово', () => {
    const result = run(freshCase(), ['production'], `${MAILBOX}\n`)
    const [before, last] = lastLines(result.stdout)
    expect(last).toBe('Готово')
    expect(before).toContain('.config/prestigo/driver-demo-production')
    expect(before).toContain('никому не присылайте')
    expect(result.stdout).toContain('после следующей выкладки')
  })

  it('run again it makes a new code and closes a file that was left open', () => {
    const c = freshCase()
    expect(run(c, ['production'], `${MAILBOX}\n`).status).toBe(0)
    const file = loginFile(c, 'production')
    const first = readFileSync(file, 'utf8')
    chmodSync(file, 0o644)
    const again = run(c, ['production'], `${MAILBOX}\n`)
    expect(again.status, again.all).toBe(0)
    expect(readFileSync(file, 'utf8')).not.toBe(first)
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})

describe('setup-env.sh: input that is refused before anything is set', () => {
  const good = { key: SERVICE_KEY, url: UPSTASH_URL, token: UPSTASH_TOKEN, mail: MAILBOX }

  it.each<[string, Partial<typeof good>]>([
    ['an empty database key', { key: '' }],
    ['a database key with a space inside', { key: 'svc invented 444' }],
    ['an empty Upstash address', { url: '' }],
    ['an Upstash address that is not https', { url: 'http://invented-name-42.upstash.io' }],
    ['an Upstash address without a scheme', { url: 'invented-name-42.upstash.io' }],
    ['an empty Upstash token', { token: '' }],
    ['an empty demo address', { mail: '' }],
    ['an address at another domain', { mail: 'demo.driver@mail.example.com' }],
    ['a domain that only starts like ours', { mail: 'demo@rideprestigo.com.example.net' }],
    ['a domain that only ends like ours', { mail: 'demo@notrideprestigo.com' }],
    ['a secret pasted in place of the address', { mail: 'svc-invented-pasted-555' }],
  ])('%s', (_name, change) => {
    const c = freshCase()
    const v = { ...good, ...change }
    const result = run(c, ['staging'], [v.key, v.url, v.token, RESEND_KEY, v.mail, ''].join('\n'))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Ничего не изменено')
    expect(envAdds(c)).toEqual([])
    expect(existsSync(loginFile(c, 'staging'))).toBe(false)
    expect(readdirSync(c.tmp)).toEqual([])
    for (const value of Object.values(change)) {
      if (value) expect(result.all).not.toContain(value)
    }
  })

  it('production refuses a foreign address too', () => {
    const c = freshCase()
    const result = run(c, ['production'], 'demo@mail.example.com\n')
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Ничего не изменено')
    expect(envAdds(c)).toEqual([])
  })
})

describe('setup-env.sh: a call that fails', () => {
  it.each(['SUPABASE_SERVICE_ROLE_KEY', 'UPSTASH_REDIS_REST_URL', 'DRIVER_DEMO_CODE'])(
    'stops at %s with its name, never its value, and writes no login file',
    name => {
      const c = freshCase()
      const result = run(c, ['staging'], STAGING_INPUT, { FAKE_FAIL: `env add ${name}` })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(`Не получилось сохранить настройку ${name}`)
      expect(result.stderr).toContain('the service said no')
      expect(envAdds(c).at(-1)?.args[2]).toBe(name)
      expect(existsSync(loginFile(c, 'staging'))).toBe(false)
      expect(result.stdout).not.toContain('Готово')
      expectNowhere(c, result, [SERVICE_KEY, UPSTASH_URL, UPSTASH_TOKEN, RESEND_KEY, MAILBOX])
      expect(readdirSync(c.tmp)).toEqual([])
    },
  )

  it.each(['SUPABASE_SERVICE_ROLE_KEY', 'DRIVER_DEMO_CODE'])(
    'hides the answer of the program when it repeats the value of %s',
    name => {
      const c = freshCase()
      const result = run(c, ['staging'], STAGING_INPUT, { FAKE_FAIL: `env add ${name}`, FAKE_ECHO: '1' })
      expect(result.status).toBe(1)
      expect(result.stderr).toContain(`Не получилось сохранить настройку ${name}`)
      const value = settings(c)[name]
      expect(value.length).toBeGreaterThan(0)
      expect(result.all).not.toContain(value)
    },
  )
})
