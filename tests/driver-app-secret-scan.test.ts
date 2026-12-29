// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

/**
 * Phase 103 (FND-05, T-103-09): a key, a certificate or a store credential
 * file must never reach git, even when the file is binary and the content
 * scan cannot read it.
 *
 * Each case runs a copy of .husky/pre-commit in a throwaway repository under
 * os.tmpdir(). Secret-shaped text is put together from pieces at run time, so
 * this file itself passes the hook.
 */

const ROOT = path.resolve(__dirname, '..')
const TMP = realpathSync(tmpdir())
const made: string[] = []

function childEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) delete env[key]
  }
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    'git',
    [
      '-c', 'user.email=probe@example.invalid',
      '-c', 'user.name=probe',
      '-c', 'core.hooksPath=/dev/null',
      '-c', 'commit.gpgsign=false',
      ...args,
    ],
    { cwd, env: childEnv(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  )
}

function put(dir: string, file: string, content: string | Buffer): void {
  const target = path.join(dir, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
}

function repo(prefix: string): string {
  const cwd = mkdtempSync(path.join(TMP, prefix))
  made.push(cwd)
  git(cwd, 'init', '-q')
  git(cwd, 'commit', '-q', '--allow-empty', '-m', 'base')
  return cwd
}

// Stages the given files in a new repository and runs the real hook on them.
function runHook(files: Record<string, string | Buffer>): { status: number | null; output: string } {
  const cwd = repo('driver-app-hook-')
  cpSync(path.join(ROOT, '.husky', 'pre-commit'), path.join(cwd, 'pre-commit.sh'))
  for (const [file, content] of Object.entries(files)) put(cwd, file, content)
  git(cwd, 'add', '--', ...Object.keys(files))
  const result = spawnSync('sh', ['pre-commit.sh'], { cwd, env: childEnv(), encoding: 'utf8' })
  return { status: result.status, output: `${result.stdout}${result.stderr}` }
}

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

// Bytes that are not text: the content scan sees nothing in such a file.
const BINARY = Buffer.from([0x30, 0x82, 0x00, 0x00, 0xff, 0xfe, 0x00, 0x01, 0x02, 0x03])
const NAME_GATE = 'ERROR: key / certificate / store credential file(s) staged:'
const CONTENT_GATE = 'ERROR: Possible secret in staged changes'
const ENV_GATE = 'ERROR: .env file(s) staged for commit:'

// Assembled at run time, never a literal in a tracked file.
const KEY_HEADER = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ')
const SERVICE_ACCOUNT_LINE = ['"type":', ['"service', 'account"'].join('_')].join(' ')
const sentryToken = (kind: 's' | 'u') => ['sntry', kind, '_', 'aB3'.repeat(8)].join('')

describe('pre-commit: key and certificate file names', () => {
  it.each([
    'x.p12',
    'x.p8',
    'x.pfx',
    'x.pem',
    'x.key',
    'x.jks',
    'x.keystore',
    'x.mobileprovision',
    'x.cer',
    'credentials.json',
    'google-services.json',
    'GoogleService-Info.plist',
    'play-service-account.json',
  ])('blocks a staged %s and names it', (name) => {
    const file = `apps/driver/${name}`
    const { status, output } = runHook({ [file]: BINARY })
    expect(status).toBe(1)
    expect(output).toContain(NAME_GATE)
    expect(output).toContain(file)
  })

  it('blocks such a file at the root of the repository too', () => {
    const { status, output } = runHook({ 'x.p12': BINARY })
    expect(status).toBe(1)
    expect(output).toContain(NAME_GATE)
  })

  // git prints a name with letters outside ASCII in quotes and with escapes
  // ("\321\201....p12"), so a pattern that ends in the extension did not fit it.
  it.each(['Сертификаты.p12', 'Schlüssel.jks', 'ключ подписи.keystore'])(
    'blocks a staged %s, a name with letters outside ASCII',
    (name) => {
      const file = `apps/driver/${name}`
      const { status, output } = runHook({ [file]: BINARY })
      expect(status).toBe(1)
      expect(output).toContain(NAME_GATE)
      expect(output.normalize('NFC')).toContain(file.normalize('NFC'))
    },
  )

  // A double quote or a backslash in a name is quoted by git in every setting.
  it.each(['x".p12', 'x\\y.pem'])('blocks a staged %s, a name git always quotes', (name) => {
    const { status, output } = runHook({ [`apps/driver/${name}`]: BINARY })
    expect(status).toBe(1)
    expect(output).toContain(NAME_GATE)
  })

  it.each(['apps/driver/секрет.env', 'apps/driver/Schlüssel.env', 'настройки/x".env'])(
    'blocks a staged %s by the .env name gate',
    (file) => {
      const { status, output } = runHook({ [file]: 'FAKE=placeholder-value\n' })
      expect(status).toBe(1)
      expect(output).toContain(ENV_GATE)
    },
  )

  it('lets an ordinary file with letters outside ASCII through', () => {
    const { status, output } = runHook({ 'docs/Заметки водителя.md': '# заметки\n' })
    expect(output).toBe('')
    expect(status).toBe(0)
  })

  it('lets an ordinary file through', () => {
    const { status, output } = runHook({ 'notes.md': '# notes\nnothing secret here\n' })
    expect(output).toBe('')
    expect(status).toBe(0)
  })

  it('lets ordinary app files through', () => {
    const { status } = runHook({
      'apps/driver/app.json': '{ "expo": { "name": "Prestigo Chauffeur" } }\n',
      'apps/driver/keys-inventory.md': '# where each key lives\n',
    })
    expect(status).toBe(0)
  })
})

describe('pre-commit: content scan around the app', () => {
  it('does not scan the app lockfile', () => {
    const { status, output } = runHook({ 'apps/driver/package-lock.json': `{ "integrity": "${KEY_HEADER}" }\n` })
    expect(output).toBe('')
    expect(status).toBe(0)
  })

  it('blocks the same line in an app source file', () => {
    const { status, output } = runHook({ 'apps/driver/a.ts': `export const leaked = '${KEY_HEADER}'\n` })
    expect(status).toBe(1)
    expect(output).toContain(CONTENT_GATE)
    expect(output).toContain('apps/driver/a.ts')
  })

  it('blocks the body of a Google service account file under any name', () => {
    const { status, output } = runHook({ 'apps/driver/play.txt': `{\n  ${SERVICE_ACCOUNT_LINE},\n  "project_id": "x"\n}\n` })
    expect(status).toBe(1)
    expect(output).toContain(CONTENT_GATE)
  })

  it.each(['s', 'u'] as const)('blocks a Sentry token of kind %s', (kind) => {
    const { status, output } = runHook({ 'apps/driver/eas-notes.md': `token ${sentryToken(kind)}\n` })
    expect(status).toBe(1)
    expect(output).toContain(CONTENT_GATE)
  })

  // The content scan reads the file name from the "+++" line of the diff, which
  // git quotes the same way; a quoted name must not hide the hit.
  it.each(['apps/driver/Заметки.md', 'apps/driver/x"y.md'])('blocks a Sentry token in %s', (file) => {
    const { status, output } = runHook({ [file]: `token ${sentryToken('s')}\n` })
    expect(status).toBe(1)
    expect(output).toContain(CONTENT_GATE)
  })

  it('names the file with letters outside ASCII that holds the secret', () => {
    const file = 'apps/driver/Заметки.md'
    const { output } = runHook({ [file]: `token ${sentryToken('u')}\n` })
    expect(output.normalize('NFC')).toContain(file.normalize('NFC'))
  })

  it('does not print the secret itself', () => {
    const token = sentryToken('s')
    const { output } = runHook({ 'apps/driver/eas-notes.md': `token ${token}\n` })
    expect(output).not.toContain(token)
  })
})

describe('.gitignore: key files are ignored before they can be staged', () => {
  it.each([
    'apps/driver/x.p8',
    'apps/driver/x.p12',
    'apps/driver/x.pfx',
    'apps/driver/x.pem',
    'apps/driver/x.key',
    'apps/driver/x.jks',
    'apps/driver/x.keystore',
    'apps/driver/x.mobileprovision',
    'apps/driver/x.cer',
    'apps/driver/credentials.json',
    'apps/driver/google-services.json',
    'apps/driver/GoogleService-Info.plist',
    'apps/driver/play-service-account.json',
    'apps/driver/.expo/settings.json',
    'apps/driver/dist/ios/metadata.json',
    'apps/driver/ios/Podfile',
    'apps/driver/android/build.gradle',
    'apps/driver/build.apk',
    'apps/driver/build.aab',
    'apps/driver/build.ipa',
  ])('ignores %s', (file) => {
    const cwd = repo('driver-app-gitignore-')
    cpSync(path.join(ROOT, '.gitignore'), path.join(cwd, '.gitignore'))
    put(cwd, file, BINARY)
    expect(git(cwd, 'status', '--porcelain', '--untracked-files=all', '--', file)).toBe('')
  })

  it('still tracks the app config and the shared contract', () => {
    const cwd = repo('driver-app-gitignore-')
    cpSync(path.join(ROOT, '.gitignore'), path.join(cwd, '.gitignore'))
    put(cwd, 'apps/driver/app.json', '{}\n')
    put(cwd, 'shared/driver-api/index.ts', 'export {}\n')
    const seen = git(cwd, 'status', '--porcelain', '--untracked-files=all')
    expect(seen).toContain('apps/driver/app.json')
    expect(seen).toContain('shared/driver-api/index.ts')
  })
})
