// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { DRIVER_API_VERSION, clientInfoSchema } from '@/shared/driver-api'

/**
 * Phase 103 (FND-03, D-10): shared/ is read by two sides. The site imports it
 * as '@/shared/...' (this file does), the driver app bundles it with Metro.
 * So a file under shared/ may import its own neighbours and zod, nothing else,
 * and may not read the environment: an import of site code would carry that
 * code, and the names of its settings, into the app.
 */

const ROOT = path.resolve(__dirname, '..')
const SHARED = path.join(ROOT, 'shared')
const CODE_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'])
const ENV_READ = 'process.env'

function rel(file: string): string {
  return path.relative(ROOT, file).split(path.sep).join('/')
}

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walk(full))
    else if (CODE_EXT.has(path.extname(entry.name))) out.push(full)
  }
  return out
}

// Every module name a file asks for: import, export ... from, import() and require().
function specifiers(source: string): string[] {
  const patterns = [
    /\bfrom\s*(['"])([^'"\n]+)\1/g,
    /\bimport\s*(['"])([^'"\n]+)\1/g,
    /\b(?:import|require)\s*\(\s*(['"`])([^'"`\n]+)\1/g,
  ]
  return patterns.flatMap(pattern => [...source.matchAll(pattern)].map(match => match[2]))
}

function isRelative(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../')
}

const files = walk(SHARED)

describe('shared driver contract, as the site sees it', () => {
  const good = { platform: 'ios', appVersion: '1.0.0', buildNumber: '42' }

  it('is version v1', () => {
    expect(DRIVER_API_VERSION).toBe('v1')
  })

  it('accepts a well-formed client info, for both platforms', () => {
    expect(clientInfoSchema.parse(good)).toEqual(good)
    expect(clientInfoSchema.safeParse({ ...good, platform: 'android' }).success).toBe(true)
  })

  it.each([
    ['an extra key', { ...good, deviceName: 'phone' }],
    ['a two-part version', { ...good, appVersion: '1.0' }],
    ['letters in the build number', { ...good, buildNumber: '42a' }],
    ['an unknown platform', { ...good, platform: 'web' }],
    ['a build number sent as a number', { ...good, buildNumber: 42 }],
    ['a missing platform', { appVersion: good.appVersion, buildNumber: good.buildNumber }],
  ])('refuses %s', (_name, value) => {
    expect(clientInfoSchema.safeParse(value).success).toBe(false)
  })
})

describe('import rules of shared/', () => {
  it('the scan sees the contract files', () => {
    const seen = files.map(rel)
    expect(seen).toContain('shared/driver-api/index.ts')
    expect(seen).toContain('shared/driver-api/version.ts')
  })

  it('finds module names in every form of import', () => {
    const sample = [
      "import { z } from 'zod'",
      'import type { A } from "./a"',
      "export { b } from '../b'",
      "import '@/lib/side-effect'",
      "const c = await import('next/headers')",
      "const d = require('node:fs')",
    ].join('\n')
    expect(specifiers(sample).sort()).toEqual(['../b', './a', '@/lib/side-effect', 'next/headers', 'node:fs', 'zod'])
  })

  it('each file imports only its neighbours and zod', () => {
    const bad: string[] = []
    for (const file of files) {
      for (const specifier of specifiers(readFileSync(file, 'utf8'))) {
        if (specifier === 'zod') continue
        if (!isRelative(specifier)) {
          bad.push(`${rel(file)}: ${specifier}`)
          continue
        }
        // A relative import may not leave shared/ either.
        const target = path.resolve(path.dirname(file), specifier)
        if (target !== SHARED && !target.startsWith(SHARED + path.sep)) bad.push(`${rel(file)}: ${specifier}`)
      }
    }
    expect(bad, `imports that are not allowed under shared/:\n${bad.join('\n')}`).toEqual([])
  })

  it('no file reads the environment', () => {
    const bad = files.filter(file => readFileSync(file, 'utf8').includes(ENV_READ)).map(rel)
    expect(bad, `files under shared/ that read the environment: ${bad.join(', ')}`).toEqual([])
  })
})
