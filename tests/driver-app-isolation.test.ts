// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import tailwind from '@tailwindcss/postcss'
import { ESLint } from 'eslint'
import postcss from 'postcss'
import { afterAll, describe, expect, it } from 'vitest'
import { configDefaults } from 'vitest/config'

import vitestConfig from '../vitest.config'

/**
 * Phase 103 (FND-03, D-06, D-11, D-14): the driver app lives in apps/driver of
 * the website's repository. These tests prove that the website's tools do not
 * see that folder and that a deployment is skipped only when nothing but the
 * app folder changed.
 *
 * Everything that needs files runs in throwaway folders under os.tmpdir();
 * nothing is written into the repository. Probe class names are put together
 * from pieces at run time, because the site's CSS build reads this file too.
 */

const ROOT = path.resolve(__dirname, '..')
const TMP = realpathSync(tmpdir())
const made: string[] = []
const links: string[] = []

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(TMP, prefix))
  made.push(dir)
  return dir
}

function put(dir: string, file: string, text = 'x\n'): void {
  const target = path.join(dir, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, text)
}

// The child processes must not inherit the git settings of a running hook or
// of this machine's user.
function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_')) delete env[key]
  }
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extra }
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

afterAll(() => {
  // Remove the links first, so nothing can ever follow one into the repository.
  for (const link of links) if (existsSync(link)) unlinkSync(link)
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

describe('the website tools leave apps/ alone', () => {
  it('the type checker excludes node_modules and apps', () => {
    const tsconfig = JSON.parse(readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8'))
    expect(tsconfig.exclude).toEqual(expect.arrayContaining(['node_modules', 'apps']))
    // shared/ must stay inside the site's type check
    expect(tsconfig.exclude).not.toContain('shared')
  })

  it('nothing that the site build type-checks imports from apps/, which is not there on Vercel', () => {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '*.ts', '*.tsx', '*.mts'], {
      cwd: ROOT,
      env: childEnv(),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    }).split('\n')
    // next build skips the type errors of *.test.* files only
    const checked = files.filter(
      (file) => file && !file.startsWith('apps/') && !/\.(test|spec)\.\w+$/.test(file) && existsSync(path.join(ROOT, file)),
    )
    expect(checked).toContain('tests/fixtures/driver-app/core.ts')
    const importsApp = /(?:from|import|import\(|require\()\s*['"](?:@\/|(?:\.\.?\/)+)apps\//
    expect(checked.filter((file) => importsApp.test(readFileSync(path.join(ROOT, file), 'utf8')))).toEqual([])
  })

  it('the test runner keeps its default excludes and adds apps/**', () => {
    const exclude = vitestConfig.test?.exclude ?? []
    for (const pattern of configDefaults.exclude) expect(exclude).toContain(pattern)
    expect(exclude).toContain('apps/**')
    expect(exclude.some((pattern) => pattern.includes('shared'))).toBe(false)
  })

  it('the linter ignores the app and still lints the shared contract', async () => {
    const eslint = new ESLint({ cwd: ROOT })
    expect(await eslint.isPathIgnored(path.join(ROOT, 'apps/driver/src/app/index.tsx'))).toBe(true)
    expect(await eslint.isPathIgnored(path.join(ROOT, 'shared/driver-api/index.ts'))).toBe(false)
  }, 60_000)

  it('a class used only under apps/ does not enter the compiled CSS', async () => {
    const base = tempDir('driver-app-css-')
    const from = path.join(base, 'app', 'globals.css')
    mkdirSync(path.dirname(from), { recursive: true })
    cpSync(path.join(ROOT, 'app', 'globals.css'), from)
    const link = path.join(base, 'node_modules')
    symlinkSync(path.join(ROOT, 'node_modules'), link, 'dir')
    links.push(link)

    // Two widths that exist nowhere on the site, each assembled from pieces.
    const siteWidth = ['43', '21', 'px'].join('')
    const appWidth = ['87', '65', 'px'].join('')
    const widthClass = (value: string) => ['w-', '[', value, ']'].join('')
    const markup = (value: string) => `export const Probe = () => <div className="${widthClass(value)}" />\n`
    put(base, 'components/Probe.tsx', markup(siteWidth))
    put(base, 'apps/driver/src/app/index.tsx', markup(appWidth))

    const result = await postcss([tailwind({ base, optimize: false })]).process(readFileSync(from, 'utf8'), { from })

    expect(result.css).toContain(`width: ${siteWidth}`)
    expect(result.css).not.toContain(appWidth)
  }, 60_000)
})

describe('the Vercel ignored-build step', () => {
  const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'))
  const ignoreCommand: unknown = vercel.ignoreCommand

  type Previous = 'parent' | 'base' | 'head' | 'unknown' | 'empty'

  // Builds a repository with a base commit, an optional commit in between and
  // one change commit, then runs the real command string with the given "commit
  // of the previous deployment". Exit 0 means "skip the deployment", 1 "build".
  function exitFor(
    shell: 'bash' | 'sh',
    files: string[],
    previous: Previous = 'parent',
    between: string[] | null = null,
  ): number | null {
    if (typeof ignoreCommand !== 'string') throw new Error('vercel.json has no ignoreCommand')
    const cwd = tempDir('driver-app-ignore-')
    git(cwd, 'init', '-q')
    put(cwd, 'app/page.tsx', 'base\n')
    put(cwd, 'apps/driver/app.json', 'base\n')
    put(cwd, 'shared/driver-api/index.ts', 'base\n')
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-q', '-m', 'base')
    const base = git(cwd, 'rev-parse', 'HEAD').trim()
    if (between) {
      for (const file of between) put(cwd, file, 'between\n')
      git(cwd, 'add', '-A')
      git(cwd, 'commit', '-q', '--allow-empty', '-m', 'between')
    }
    for (const file of files) put(cwd, file, 'changed\n')
    git(cwd, 'add', '-A')
    git(cwd, 'commit', '-q', '--allow-empty', '-m', 'change')

    let sha = ''
    if (previous === 'parent') sha = git(cwd, 'rev-parse', 'HEAD^').trim()
    if (previous === 'base') sha = base
    if (previous === 'head') sha = git(cwd, 'rev-parse', 'HEAD').trim()
    if (previous === 'unknown') sha = '0123456789abcdef0123456789abcdef01234567'
    return spawnSync(shell, ['-c', ignoreCommand], { cwd, env: childEnv({ VERCEL_GIT_PREVIOUS_SHA: sha }) }).status
  }

  it('is a command of at most 256 characters', () => {
    expect(typeof ignoreCommand).toBe('string')
    expect(String(ignoreCommand).length).toBeLessThanOrEqual(256)
  })

  it('leaves the rest of vercel.json as it was', () => {
    expect(vercel.framework).toBe('nextjs')
    expect(vercel.regions).toEqual(['dub1'])
    expect(vercel.crons.map((cron: { path: string }) => cron.path)).toEqual([
      '/api/cron/flight-refresh',
      '/api/cron/reminder-24h',
      '/api/cron/indexnow',
      '/api/cron/outbox-sweep',
      '/api/cron/payment-tick',
    ])
  })

  describe.each(['bash', 'sh'] as const)('run by %s', (shell) => {
    it('skips (0) when only apps/ changed', () => {
      expect(exitFor(shell, ['apps/driver/app.json', 'apps/driver/src/app/index.tsx'])).toBe(0)
    })

    it('builds (1) when the variable is empty, even if the tip commit is app-only', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'empty')).toBe(1)
    })

    it('builds (1) when the variable is empty and a site commit sits under an app-only tip', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'empty', ['app/page.tsx'])).toBe(1)
    })

    it('builds (1) when a site commit and an app-only commit arrive in one push', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'base', ['app/page.tsx'])).toBe(1)
    })

    it('skips (0) when two app-only commits arrive in one push', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'base', ['apps/driver/src/app/index.tsx'])).toBe(0)
    })

    it('builds (1) when shared/ changed', () => {
      expect(exitFor(shell, ['shared/driver-api/index.ts'])).toBe(1)
    })

    it('builds (1) when apps/ and the site changed together', () => {
      expect(exitFor(shell, ['apps/driver/app.json', 'app/page.tsx'])).toBe(1)
    })

    it('builds (1) when the previous deployment is the same commit (a redeploy)', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'head')).toBe(1)
    })

    it('builds (1) when the previous commit is unknown to the clone', () => {
      expect(exitFor(shell, ['apps/driver/app.json'], 'unknown')).toBe(1)
    })

    it('builds (1) on an empty commit', () => {
      expect(exitFor(shell, [])).toBe(1)
    })

    it('builds (1) when a folder whose name only starts with apps changed', () => {
      expect(exitFor(shell, ['appsx/readme.md'])).toBe(1)
    })
  })
})

// Review L4: the same number of type errors can hide one error fixed and one
// new. The site check also keeps a fingerprint of the list itself.
describe('the site check script: the fingerprint of the type error list', () => {
  const SCRIPT = path.join(ROOT, 'scripts', 'qa', 'driver-app-site-check.sh')

  function listHash(output: string): string {
    const done = spawnSync('bash', [SCRIPT, 'list-hash'], { cwd: ROOT, env: childEnv(), input: output, encoding: 'utf8' })
    expect(done.status, done.stderr).toBe(0)
    return done.stdout.trim()
  }

  const error = (file: string, place: string, code: string, text = 'Something is wrong.') =>
    `${file}(${place}): error ${code}: ${text}`
  const BASE = [
    error('tests/a.test.ts', '5,83', 'TS2322'),
    "  Type 'number | undefined' is not assignable to type 'number'.",
    error('tests/b.test.tsx', '99,3', 'TS2739'),
    error('tests/b.test.tsx', '120,3', 'TS2739'),
  ]
  const text = (lines: string[]) => `${lines.join('\n')}\n`

  it('is a sha256 value', () => {
    expect(listHash(text(BASE))).toMatch(/^[0-9a-f]{64}$/)
  })

  it('stays the same when an error only moves to another line or its wording changes', () => {
    const moved = [
      error('tests/a.test.ts', '9,1', 'TS2322', 'Other words.'),
      error('tests/b.test.tsx', '140,7', 'TS2739'),
      error('tests/b.test.tsx', '161,7', 'TS2739'),
    ]
    expect(listHash(text(moved))).toBe(listHash(text(BASE)))
  })

  it('stays the same when the errors come in another order', () => {
    expect(listHash(text([...BASE].reverse()))).toBe(listHash(text(BASE)))
  })

  it.each<[string, string[]]>([
    ['an error moves to another file', [error('tests/c.test.ts', '5,83', 'TS2322'), ...BASE.slice(1)]],
    ['an error gets another code', [error('tests/a.test.ts', '5,83', 'TS2345'), ...BASE.slice(1)]],
    ['one more error of the same kind in the same file', [...BASE, error('tests/b.test.tsx', '130,3', 'TS2739')]],
    ['one error less', BASE.slice(0, 3)],
    ['an error that names no file', [...BASE.slice(0, 3), 'error TS5023: Unknown compiler option.']],
  ])('changes when %s', (_name, lines) => {
    expect(listHash(text(lines))).not.toBe(listHash(text(BASE)))
  })

  it('reads a file name with brackets in it', () => {
    const one = listHash(text([error('app/(site)/page.tsx', '3,4', 'TS2322')]))
    const other = listHash(text([error('app/(admin)/page.tsx', '3,4', 'TS2322')]))
    expect(one).not.toBe(other)
  })

  it('still wants a file for record and compare', () => {
    for (const mode of ['record', 'compare']) {
      expect(spawnSync('bash', [SCRIPT, mode], { cwd: ROOT, env: childEnv() }).status).toBe(2)
    }
  })
})

describe('what is uploaded where', () => {
  const rules = (file: string) =>
    readFileSync(path.join(ROOT, file), 'utf8')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.startsWith('#'))

  it('.vercelignore leaves the app out of the site deployment and never names shared/', () => {
    const lines = rules('.vercelignore')
    expect(lines).toContain('/apps')
    expect(lines.filter((line) => line.includes('shared'))).toEqual([])
  })

  it('.easignore uploads the app and the shared contract and nothing else', () => {
    const cwd = tempDir('driver-app-upload-')
    git(cwd, 'init', '-q')
    const keep = ['apps/driver/app.json', 'apps/driver/src/app/index.tsx', 'shared/driver-api/index.ts']
    const drop = [
      'app/page.tsx',
      'package.json',
      'apps/driver/node_modules/x',
      '.env.local',
      'apps/driver/.env',
      'apps/driver/dist/ios/metadata.json',
      'apps/driver/.expo/settings.json',
      'apps/driver/ios/Podfile',
      'apps/driver/android/build.gradle',
      // one file of each key, certificate and store credential type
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
    ]
    for (const file of [...keep, ...drop]) put(cwd, file)

    // Only the rules of .easignore apply: the upload tool uses it instead of every .gitignore.
    const kept = git(cwd, 'ls-files', '--others', `--exclude-from=${path.join(ROOT, '.easignore')}`)
      .split('\n')
      .filter(Boolean)
      .sort()

    expect(kept).toEqual([...keep].sort())
  })

  it('.easignore lets the two folders back in by a rule that also fits the bare folder name', () => {
    // A rule ending in a slash fits "apps/" but not the bare name "apps"; a tool
    // that asks about the folder by its bare name would then drop the whole app.
    const lines = rules('.easignore')
    expect(lines[0]).toBe('/*')
    expect(lines).toContain('!/apps')
    expect(lines).toContain('!/shared')
  })
})
