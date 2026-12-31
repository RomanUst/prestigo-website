// Phase 105 plan 09: the help chat opens as the signed-in driver, or it does not open.
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'

import { createDriverApp } from '@/apps/driver/src/core/driver-app'
import { chatPage, chatSignal, identityScript, linkTarget, type HelpChat } from '@/apps/driver/src/core/help-chat'
import type { FetchPort } from '@/apps/driver/src/core/ports'

import { RIDE_ID, fakeStore, quietPhone } from './fixtures/driver-app/core'

const PREFIX = 'chatwoot-widget:'
// A name that would break out of a script when it is not written as a value.
const NAME = `Ana "O'Neil" </script>\u2028 (driver)`
const chat: HelpChat = {
  enabled: true,
  baseUrl: 'https://chat.example.com',
  websiteToken: 'in box',
  user: { identifier: 'driver:1', identifierHash: 'signature', name: NAME, email: null, phone: null },
  conversation: { chat_role: 'driver', driver_trip_ref: 'PRG-1' },
}
const PAGE = 'https://chat.example.com/widget?website_token=in%20box&locale=en'

describe('the page', () => {
  it('is the page of the chat server, in English', () => expect(chatPage(chat)).toBe(PAGE))

  it.each(['http://chat.example.com', 'https://chat.example.com/x', 'https://a@chat.example.com', 'javascript:alert(1)', ''])(
    'is not opened at %s', baseUrl => expect(chatPage({ ...chat, baseUrl })).toBeNull(),
  )
})

describe('the script', () => {
  async function run(answer: () => Promise<{ ok: boolean }>) {
    vi.useFakeTimers()
    try {
      const told: string[] = []
      const posted: [event: { event: string }, origin: string][] = []
      const fetch = vi.fn((_url: string, _init: { method: string; headers: Record<string, string>; body: string }) => answer())
      const window = {
        authToken: 'visitor',
        location: { search: '?website_token=in%20box&locale=en', origin: 'https://chat.example.com' },
        ReactNativeWebView: { postMessage: (word: string) => void told.push(word) },
        postMessage: (text: string, origin: string) => {
          expect(text.startsWith(PREFIX)).toBe(true)
          posted.push([JSON.parse(text.slice(PREFIX.length)), origin])
        },
      }
      runInNewContext(identityScript(chat), { window, fetch, setTimeout })
      await vi.advanceTimersByTimeAsync(10_000)
      return { told: told.map(word => chatSignal(chat, PAGE, word)), posted, fetch }
    } finally {
      vi.useRealTimers()
    }
  }

  it('has the server take the driver first, then tells the page', async () => {
    const { told, posted, fetch } = await run(async () => ({ ok: true }))
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('/api/v1/widget/contact/set_user?website_token=in%20box&locale=en')
    expect(init).toMatchObject({ method: 'PATCH', headers: { 'X-Auth-Token': 'visitor' } })
    expect(JSON.parse(init.body)).toEqual({ identifier: 'driver:1', name: NAME, identifier_hash: 'signature' })
    expect(told).toEqual(['ready'])
    const trip = { event: 'set-conversation-custom-attributes', customAttributes: chat.conversation }
    expect(posted.map(([event]) => event)).toEqual([
      { event: 'set-user', identifier: 'driver:1', user: { name: NAME, identifier_hash: 'signature' } }, trip, trip,
    ])
    expect(new Set(posted.map(([, origin]) => origin))).toEqual(new Set(['https://chat.example.com']))
  })

  it.each([
    ['the server refuses the driver', async () => ({ ok: false })],
    ['there is no connection', () => Promise.reject(new Error('offline'))],
  ])('never opens the chat when %s', async (_name, answer) => {
    const { told, posted } = await run(answer)
    expect(told).toEqual(['failed'])
    expect(posted).toEqual([])
  })

  it('cannot be left by a name', () => expect(identityScript(chat)).not.toMatch(/<\/script|\u2028/))
})

describe('messages of the web view', () => {
  const loaded = `${PREFIX}${JSON.stringify({ event: 'loaded', config: {} })}`

  it('are read from the page of the chat server only', () => {
    expect(chatSignal(chat, PAGE, loaded)).toBe('loaded')
    for (const url of ['https://chat.example.com.evil.example/widget', 'https://other.example/', 'about:blank']) {
      expect(chatSignal(chat, url, loaded)).toBeNull()
      expect(chatSignal(chat, url, 'prestigo-help:ready')).toBeNull()
    }
  })

  it.each([`${PREFIX}{"event":"setAuthCookie"}`, `${PREFIX}not json`, `${PREFIX}null`, 'ready', ''])('mean nothing: %s', data =>
    expect(chatSignal(chat, PAGE, data)).toBeNull())
})

describe('links', () => {
  it.each([
    [PAGE, 'stay'],
    ['about:blank', 'stay'],
    ['https://chat.example.com/files/photo.jpg', 'outside'],
    ['https://rideprestigo.com/', 'outside'],
    ['tel:+420000', 'outside'],
    ['http://plain.example/', 'nowhere'],
    ['intent://x#Intent;end', 'nowhere'],
    ['javascript:alert(1)', 'nowhere'],
    ['file:///etc/hosts', 'nowhere'],
  ])('%s: %s', (url, target) => expect(linkTarget(chat, url)).toBe(target))
})

describe('the app asks for the chat', () => {
  function app(...answers: [status: number, body: unknown][]) {
    const paths: string[] = []
    const fetch = vi.fn<FetchPort>(async url => {
      paths.push(url.split('/v1')[1])
      const [status, body] = answers.shift() ?? [500, {}]
      return { status, headers: new Headers(), text: async () => JSON.stringify(body) }
    })
    const driver = createDriverApp({
      fetch, baseUrl: 'https://site.example', client: null, newId: () => 'id', now: Date.now,
      secure: fakeStore(), plain: fakeStore(), rides: fakeStore(), alerts: quietPhone(), clock: Date.now,
    })
    return { driver, paths }
  }

  it('about the ride', async () => {
    const { driver, paths } = app([200, chat])
    expect(await driver.helpChat(RIDE_ID)).toEqual(chat)
    expect(paths).toEqual([`/help?assignmentId=${RIDE_ID}`])
  })

  it('without the ride when it is no longer the driver\'s', async () => {
    const { driver, paths } = app([409, { error: 'not_available' }], [200, chat])
    expect(await driver.helpChat(RIDE_ID)).toEqual(chat)
    expect(paths).toEqual([`/help?assignmentId=${RIDE_ID}`, '/help'])
  })

  it.each<[string, number, unknown]>([
    ['is not set up', 200, { enabled: false }],
    ['cannot be reached', 503, { error: 'unavailable' }],
  ])('and gets none when it %s', async (_name, status, body) => {
    expect(await app([status, body]).driver.helpChat(null)).toBeNull()
  })
})
