/**
 * The one link a partner note may carry: the name sign file a GNet partner sends (`namesignURL`). The mapper writes it
 * as its own line with a fixed prefix; the screens turn exactly that line into a link and leave every other partner
 * text as plain text. PURE and client-safe.
 */

export const NAME_SIGN_LINK_PREFIX = 'Name sign file from the partner: '
export const NAME_SIGN_URL_MAX = 500

/** True for an http(s) address without spaces, quotes or angle brackets, short enough to store. */
export function isNameSignUrl(value: string): boolean {
  return value.length <= NAME_SIGN_URL_MAX && /^https?:\/\/[^\s<>"']+$/i.test(value)
}

export type NotePart = { text: string; href?: string }

/** A note body as parts in order: plain text, and the name sign address as a link part. Joined, the parts equal the body. */
export function noteParts(body: string): NotePart[] {
  const parts: NotePart[] = []
  const push = (text: string) => {
    if (text === '') return
    const last = parts[parts.length - 1]
    if (last && last.href === undefined) last.text += text
    else parts.push({ text })
  }
  const lines = body.split('\n')
  lines.forEach((line, index) => {
    const url = line.startsWith(NAME_SIGN_LINK_PREFIX) ? line.slice(NAME_SIGN_LINK_PREFIX.length) : null
    if (url !== null && isNameSignUrl(url)) {
      push(NAME_SIGN_LINK_PREFIX)
      parts.push({ text: url, href: url })
    } else {
      push(line)
    }
    if (index < lines.length - 1) push('\n')
  })
  return parts
}
