// The words and the look of the driver app: one home each, and nothing in them that a driver must not see.
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

import { BUSINESS_PHONE_DISPLAY, BUSINESS_PHONE_E164, BUSINESS_TEL_URL } from '@/lib/contact-channels'
import { OFFICE_PHONE, OFFICE_PHONE_DISPLAY, OFFICE_TEL_URL } from '@/apps/driver/src/config'
import { S } from '@/apps/driver/src/strings'
import { textPairs, tone } from '@/apps/driver/src/ui/theme'

const SRC = path.join(process.cwd(), 'apps/driver/src')
const files = (readdirSync(SRC, { recursive: true }) as string[]).filter(file => /\.tsx?$/.test(file))
const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8')
const withoutComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

/** Every text of the app, the functions called with examples. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value === 'function') {
    const call = value as (...values: unknown[]) => string
    return [call(1, '10:00'), call(2, '10:00'), call('Example', '10:00')]
  }
  return Object.values(value as object).flatMap(texts)
}
const all = texts(S)

describe('words', () => {
  it('say nothing of a price in euros or of where an order came from', () => {
    for (const text of all) expect(text).not.toMatch(/€|\beur\b|gnet|griddnet|booking\.com|mozio|client price/i)
  })

  it('are English, plain and not empty', () => {
    for (const text of all) {
      expect(text.trim()).not.toBe('')
      expect(text).not.toMatch(/[\u0400-\u04FF]|!|undefined|\[object/)
    }
  })

  it('stand in strings.ts only', () => {
    for (const file of files.filter(name => name.endsWith('.tsx'))) {
      const code = withoutComments(read(file))
      const inTags = [...code.matchAll(/<\/?[A-Za-z.]+[^<>{}=]*>\s*([A-Za-z][^<>{}]*?)\s*<\//g)].map(match => match[1])
      const inProps = [...code.matchAll(/\b(?:label|title|name|hint|yes|no|placeholder|accessibility(?:Label|Hint))="([^"]+)"/g)].map(match => match[1])
      const routes = new Set(['index', 'update', '(tabs)', 'ride/[id]', 'sign/[id]', 'sign-in', 'diagnostics', 'offers', 'you', 'help'])
      expect([...inTags, ...inProps].filter(text => !routes.has(text)), file).toEqual([])
    }
  })

  it('the number of the office is the one of the site', () => {
    expect([OFFICE_PHONE, OFFICE_PHONE_DISPLAY, OFFICE_TEL_URL]).toEqual([BUSINESS_PHONE_E164, BUSINESS_PHONE_DISPLAY, BUSINESS_TEL_URL])
  })
})

describe('look', () => {
  function luminance(hex: string): number {
    const [r, g, b] = [1, 3, 5]
      .map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map(part => (part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  it.each(textPairs)('%s on %s can be read', (text, ground) => {
    const [light, dark] = [luminance(text), luminance(ground)].sort((a, b) => b - a)
    expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5)
  })

  it('has every tone among the checked pairs', () => {
    expect(textPairs).toEqual(expect.arrayContaining(Object.values(tone).map(pair => [pair.text, pair.ground])))
  })

  it('has its colours in theme.ts only', () => {
    for (const file of files.filter(name => name !== path.join('ui', 'theme.ts'))) {
      expect(withoutComments(read(file)), file).not.toMatch(/#[0-9a-f]{6}\b|rgba?\(/i)
    }
  })
})

describe('limits of the code', () => {
  it('asks for no position in the background and has no map', () => {
    for (const file of files) {
      expect(withoutComments(read(file)), file).not.toMatch(
        /BackgroundPermission|startLocationUpdates|startGeofencing|react-native-maps|expo-maps/,
      )
    }
  })

  it('has one web view, the help chat: it keeps nothing and gets no key of the session', () => {
    const holders = files.filter(file => /react-native-webview/.test(withoutComments(read(file))))
    expect(holders).toEqual([path.join('app', 'help.tsx')])
    const code = withoutComments(read(holders[0]))
    expect(code).toMatch(/^\s+incognito$/m)
    expect(code).not.toMatch(/token|session|Authorization|sharedCookies|headers|webviewDebugging|allowFileAccess/i)
  })

  it('draws no icon that needs a package the app does not have', () => {
    // The router throws while drawing, and neither the type check nor the bundle notices.
    expect(read('app/(tabs)/_layout.tsx')).not.toMatch(/\bmd=/)
  })

  it('writes nothing to a log outside the test crash', () => {
    for (const file of files.filter(name => name !== path.join('crash', 'test-crash.ts'))) {
      expect(withoutComments(read(file)), file).not.toMatch(/\bconsole\./)
    }
  })
})
