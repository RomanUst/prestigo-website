/** Phase 105 plan 02 (D-07, D-15): what the logic of the app may import and do. The words come from strings.ts (D-07). */
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = path.resolve(__dirname, '../apps/driver/src')
const CORE = path.join(SRC, 'core')
const ASSETS = path.resolve(__dirname, '../apps/driver/assets')
const SHARED = path.resolve(__dirname, '../shared')

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(path.join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [path.join(dir, entry.name)] : [],
  )
}
const importsOf = (text: string) => [...text.matchAll(/(?:from|import|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1])
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

describe('src/core', () => {
  it.each(files(CORE).map(file => [path.relative(CORE, file), file]))('%s stays pure', (_name, file) => {
    const text = readFileSync(file, 'utf8')
    for (const name of importsOf(text)) {
      if (name === 'zod') continue
      expect(name, 'only relative imports').toMatch(/^\./)
      const target = path.resolve(path.dirname(file), name)
      const strings = target === path.join(SRC, 'strings')
      expect(strings || target.startsWith(CORE + path.sep) || target.startsWith(SHARED + path.sep), name).toBe(true)
    }
    expect(withoutComments(text)).not.toMatch(/\bconsole\b/)
  })
})

describe('the whole app', () => {
  it.each(files(SRC).map(file => [path.relative(SRC, file), file]))('%s takes nothing from the site', (_name, file) => {
    for (const name of importsOf(readFileSync(file, 'utf8'))) {
      if (!name.startsWith('.')) {
        expect(name).not.toMatch(/^(@\/)?(lib|components|app)\//)
        continue
      }
      const target = path.resolve(path.dirname(file), name)
      expect(target.startsWith(ASSETS + path.sep) || target.startsWith(SRC + path.sep) || target.startsWith(SHARED + path.sep), name).toBe(true)
    }
  })
})
