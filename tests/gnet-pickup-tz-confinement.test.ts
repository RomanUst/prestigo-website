// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

// D-11, D-14: the zone a pickup was judged in is a record for the past check only. No admin screen, driver
// screen, trip sheet or email may show a timezone label, offset or converted time for a GNet pickup.
const ROOT = process.cwd()
const DIRS = ['components', 'app/(internal)', 'app/api/admin']
const FILES = ['lib/email.ts']
const FORBIDDEN = ['pickup_tz', 'pickup_tz_source']

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = statSync(full)
    if (st.isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(full)
  }
  return out
}

describe('pickup zone confinement (RECV-03, D-11, D-14)', () => {
  const files = [...DIRS.flatMap((d) => walk(join(ROOT, d))), ...FILES.map((f) => join(ROOT, f))]

  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files.some((f) => f.endsWith('lib/email.ts'))).toBe(true)
  })

  it.each(FORBIDDEN)('no file under components/, app/(internal)/, app/api/admin/ or lib/email.ts contains "%s"', (needle) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(needle)).map((f) => f.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
})
