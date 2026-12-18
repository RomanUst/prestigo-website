/**
 * /services/<slug> must answer a real HTTP 404 for an unknown slug.
 *
 * A route-level loading.tsx makes Next.js start streaming a 200 response
 * before the page runs, so the later notFound() can only swap the body: the
 * visitor sees the 404 page under status 200 (a soft 404). Search engines and
 * ad platforms then treat a dead URL as live — an ad once pointed at
 * /services/day-trips this way. Keep this segment free of a loading file.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'

const segment = join(process.cwd(), 'app', '[locale]', 'services', '[slug]')

describe('/services/[slug] answers a real 404', () => {
  it('has no loading file that would commit a 200 status before notFound()', () => {
    for (const name of ['loading.tsx', 'loading.ts', 'loading.jsx', 'loading.js']) {
      expect(existsSync(join(segment, name)), name).toBe(false)
    }
  })

  it('still calls notFound() for a slug that is neither a landing page nor a tour', () => {
    expect(readFileSync(join(segment, 'page.tsx'), 'utf8')).toMatch(/notFound\(\)/)
  })
})
