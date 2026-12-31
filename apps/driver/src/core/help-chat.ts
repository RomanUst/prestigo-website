// The help chat: the chat server's own page in a web view, opened as the signed-in driver.
//
// The page gets the signed identity of the driver and nothing else: never the token of the session. It starts as a
// nameless visitor, so nothing may be written in it before the chat server took the identity (signal 'ready').
import type { HelpResponse } from '../../../../shared/driver-api'

export type HelpChat = Extract<HelpResponse, { enabled: true }>

/** Longer than this and the driver is told to call the office. */
export const CHAT_WAIT_MS = 25_000

const HTTPS_ORIGIN = /^https:\/\/[a-z0-9.-]+$/i
/** The prefix of every message to and from the chat page (Chatwoot). */
const CHAT = 'chatwoot-widget:'
const READY = 'prestigo-help:ready'
const FAILED = 'prestigo-help:failed'

/** The address of the chat page, or null when the chat is not at a plain https address. */
export function chatPage(chat: HelpChat): string | null {
  if (!HTTPS_ORIGIN.test(chat.baseUrl)) return null
  return `${chat.baseUrl}/widget?website_token=${encodeURIComponent(chat.websiteToken)}&locale=en`
}

/** A value as it can stand in a script. */
const literal = (value: unknown) =>
  JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

const event = (value: object) => literal(`${CHAT}${JSON.stringify(value)}`)

/**
 * Run in the chat page once it is loaded. The page does not tell whether the server took an identity, so the script
 * asks the server itself first. Then the page is told too: that is what makes it show the earlier messages.
 */
export function identityScript(chat: HelpChat): string {
  const { identifier, identifierHash, name } = chat.user
  const user = { name, identifier_hash: identifierHash }
  const trip = event({ event: 'set-conversation-custom-attributes', customAttributes: chat.conversation })
  return `(function () {
  var tell = function (word) { window.ReactNativeWebView.postMessage(word) };
  var post = function (text) { window.postMessage(text, window.location.origin) };
  fetch('/api/v1/widget/contact/set_user' + window.location.search, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'X-Auth-Token': window.authToken },
    body: ${literal(JSON.stringify({ identifier, ...user }))}
  }).then(function (answer) {
    if (!answer.ok) return tell(${literal(FAILED)});
    post(${event({ event: 'set-user', identifier, user })});
    post(${trip});
    setTimeout(function () { post(${trip}) }, 5000);
    tell(${literal(READY)});
  }).catch(function () { tell(${literal(FAILED)}) });
})();
true;`
}

export type ChatSignal = 'loaded' | 'ready' | 'failed'

/** What a message of the web view means. Only the chat server's own page is listened to. */
export function chatSignal(chat: HelpChat, url: string, data: string): ChatSignal | null {
  if (!url.startsWith(`${chat.baseUrl}/`)) return null
  if (data === READY) return 'ready'
  if (data === FAILED) return 'failed'
  if (!data.startsWith(CHAT)) return null
  try {
    const message: unknown = JSON.parse(data.slice(CHAT.length))
    return (message as { event?: unknown } | null)?.event === 'loaded' ? 'loaded' : null
  } catch {
    return null
  }
}

/** Where an address goes: the chat page stays, a link opens outside the app, anything else does nothing. */
export function linkTarget(chat: HelpChat, url: string): 'stay' | 'outside' | 'nowhere' {
  if (url === 'about:blank' || url === chatPage(chat)) return 'stay'
  return /^(https:\/\/|mailto:|tel:)/i.test(url) ? 'outside' : 'nowhere'
}
