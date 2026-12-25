/**
 * The last step before an email leaves: turn the block layout into tables.
 *
 * Several mail apps keep the look of tables only. A `<div>`, `<h1>` or `<p>` outside a table loses its padding,
 * background, frame, alignment and letter spacing there and the letter reads as plain text. So every such block
 * becomes a one-cell table that carries the same style: margins become the padding of an outer cell, a centred
 * `max-width` block becomes a centred fixed-width table, the rest of the style moves to the cell.
 *
 * It also gives every letter the same frame: the paper background with a padded, framed, rounded panel.
 *
 * Pure text in, text out. It never touches text content, links, existing tables or hidden preheaders.
 */

const PAPER = '#EFE8DA'
const PANEL = '#F7F4EF'
const LINE = '#D6CAB4'

const TABLE_ATTRS = 'role="presentation" cellpadding="0" cellspacing="0" border="0"'

type Style = Array<[string, string]>

function parseStyle(text: string): Style {
  const out: Style = []
  for (const part of text.split(';')) {
    const i = part.indexOf(':')
    if (i < 0) continue
    const prop = part.slice(0, i).trim().toLowerCase()
    const value = part.slice(i + 1).trim()
    if (prop && value) out.push([prop, value])
  }
  return out
}

function styleText(style: Style): string {
  return style.map(([p, v]) => `${p}: ${v};`).join(' ')
}

function get(style: Style, prop: string): string | null {
  for (let i = style.length - 1; i >= 0; i--) if (style[i][0] === prop) return style[i][1]
  return null
}

/** top, right, bottom, left of the margin, each as written ('0' when not set). */
function marginOf(style: Style): [string, string, string, string] {
  let box: [string, string, string, string] = ['0', '0', '0', '0']
  for (const [prop, value] of style) {
    if (prop === 'margin') {
      const p = value.split(/\s+/)
      if (p.length === 1) box = [p[0], p[0], p[0], p[0]]
      else if (p.length === 2) box = [p[0], p[1], p[0], p[1]]
      else if (p.length === 3) box = [p[0], p[1], p[2], p[1]]
      else box = [p[0], p[1], p[2], p[3]]
    } else if (prop === 'margin-top') box[0] = value
    else if (prop === 'margin-right') box[1] = value
    else if (prop === 'margin-bottom') box[2] = value
    else if (prop === 'margin-left') box[3] = value
  }
  return box
}

const isZero = (v: string) => /^0(px|em|rem|%)?$/.test(v)
const hexOf = (v: string | null) => (v && /^#[0-9a-fA-F]{6}$/.test(v.trim()) ? v.trim() : null)

interface Converted {
  open: string
  close: string
}

function convert(tag: string, styleAttr: string, topLevelCard: boolean): Converted {
  const style = parseStyle(styleAttr)
  const maxWidth = get(style, 'max-width')
  const [mt, mr, mb, ml] = marginOf(style)
  const centred = mr === 'auto' || ml === 'auto'
  const isCard = Boolean(maxWidth)

  // Every letter gets the same panel: light, framed, rounded.
  if (isCard) {
    if (!get(style, 'background-color') && !get(style, 'background')) style.push(['background-color', PANEL])
    if (!get(style, 'border')) style.push(['border', `1px solid ${LINE}`])
    if (!get(style, 'border-radius')) style.push(['border-radius', '12px'])
  }

  // A tinted box inside the panel always has the hairline frame and soft corners.
  const tinted = (get(style, 'background-color') ?? get(style, 'background')) === PAPER
  if (!isCard && tinted && get(style, 'padding') && !get(style, 'border') && !get(style, 'border-left')) {
    style.push(['border', `1px solid ${LINE}`])
    if (!get(style, 'border-radius')) style.push(['border-radius', '8px'])
  }

  const cell: Style = style.filter(([p]) => !p.startsWith('margin') && p !== 'max-width' && p !== 'width' && p !== 'display')
  if (tag === 'h1' && !get(cell, 'font-weight')) cell.push(['font-weight', '400'])
  const background = hexOf(get(style, 'background-color') ?? get(style, 'background'))
  const align = get(style, 'text-align')
  const height = get(style, 'height')
  const rule = height !== null && /^\d+px$/.test(height) && parseInt(height, 10) <= 4
  if (rule) cell.push(['font-size', '0'], ['line-height', '0'])

  const px = maxWidth && /^\d+px$/.test(maxWidth) ? maxWidth.slice(0, -2) : null
  const tableStyle = px
    ? `width: 100%; max-width: ${maxWidth}; border-collapse: separate; border-spacing: 0;`
    : 'width: 100%; border-collapse: separate; border-spacing: 0;'
  const tableAttrs = px ? `${TABLE_ATTRS} width="${px}" align="center"` : `${TABLE_ATTRS} width="100%"`
  const cellAttrs =
    (background ? ` bgcolor="${background}"` : '') +
    (align === 'center' || align === 'right' || align === 'left' ? ` align="${align}"` : '') +
    (rule ? ` height="${parseInt(height as string, 10)}"` : '')

  let open = `<table ${tableAttrs} style="${tableStyle}"><tr><td${cellAttrs} style="${styleText(cell)}">`
  let close = `</td></tr></table>`

  // The outer cell: the paper around a top-level panel, else the block's own margins.
  const top = centred && !isZero(mt) && topLevelCard ? '0' : mt
  const bottom = centred && !isZero(mb) && topLevelCard ? '0' : mb
  const side = (v: string) => (v === 'auto' ? '0' : v)
  const hasMargin = ![top, side(mr), bottom, side(ml)].every(isZero)
  if (topLevelCard) {
    open =
      `<table ${TABLE_ATTRS} width="100%" style="width: 100%; border-collapse: collapse;"><tr>` +
      `<td bgcolor="${PAPER}" align="center" style="background-color: ${PAPER}; padding: 24px 12px;">` +
      open
    close = `${close}</td></tr></table>`
  } else if (hasMargin || centred) {
    open =
      `<table ${TABLE_ATTRS} width="100%" style="width: 100%; border-collapse: collapse;"><tr>` +
      `<td${centred ? ' align="center"' : ''} style="padding: ${top} ${side(mr)} ${bottom} ${side(ml)};">` +
      open
    close = `${close}</td></tr></table>`
  }
  return { open, close: (rule ? '&nbsp;' : '') + close }
}

const TOKEN = /<(div|h1|p)\b([^>]*)>|<\/(div|h1|p)>/gi

/** The whole email with its blocks as tables. A text without a `<body>` (a fragment) is converted the same way. */
export function tableizeEmailHtml(html: string): string {
  if (typeof html !== 'string' || html.indexOf('<') < 0) return html
  let out = ''
  let last = 0
  // One entry per open block: the closing text, or null for a block left as it is.
  const stack: Array<{ tag: string; close: string | null; paperWrapper: boolean }> = []
  let cardDone = false
  TOKEN.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = TOKEN.exec(html)) !== null) {
    out += html.slice(last, m.index)
    last = TOKEN.lastIndex
    if (m[1]) {
      const tag = m[1].toLowerCase()
      const attrs = m[2] ?? ''
      const styleMatch = /\sstyle="([^"]*)"/i.exec(attrs)
      const styleAttr = styleMatch ? styleMatch[1] : ''
      const style = parseStyle(styleAttr)
      // A hidden preheader and an inline block stay what they are.
      const display = get(style, 'display')
      if (display === 'none' || display === 'inline-block' || display === 'inline') {
        stack.push({ tag, close: null, paperWrapper: false })
        out += m[0]
        continue
      }
      // A full-width wrapper that only paints the paper and pads: it becomes the paper cell itself.
      const maxWidth = get(style, 'max-width')
      const isPaperWrapper = !cardDone && !maxWidth && stack.every((s) => s.paperWrapper) && tag === 'div' && get(style, 'background-color') === PAPER
      if (isPaperWrapper) {
        // Its typography is kept on a plain cell; the padding comes with the panel's own paper cell.
        const cell = style.filter(([p]) => p.startsWith('font') || p === 'color' || p === 'line-height')
        out += `<table ${TABLE_ATTRS} width="100%" style="width: 100%; border-collapse: collapse;"><tr><td bgcolor="${PAPER}" style="background-color: ${PAPER}; ${styleText(cell)}">`
        stack.push({ tag, close: `</td></tr></table>`, paperWrapper: true })
        continue
      }
      const topLevelCard = !cardDone && Boolean(maxWidth) && stack.every((s) => s.paperWrapper)
      if (topLevelCard) cardDone = true
      const { open, close } = convert(tag, styleAttr, topLevelCard)
      out += open
      stack.push({ tag, close, paperWrapper: false })
    } else {
      const tag = (m[3] as string).toLowerCase()
      const top = stack.length > 0 ? stack[stack.length - 1] : null
      if (!top || top.tag !== tag) {
        // Unbalanced markup: leave the closing tag alone.
        out += m[0]
        continue
      }
      stack.pop()
      out += top.close ?? m[0]
    }
  }
  out += html.slice(last)
  // The paper behind everything, for apps that read the attribute only.
  return out.replace(/<body\b(?![^>]*\bbgcolor=)([^>]*)>/i, `<body bgcolor="${PAPER}"$1>`)
}

/** Wraps a Resend client so every `html` it sends goes through `tableizeEmailHtml`. */
export function withEmailLayout<T extends { emails: { send: (...args: never[]) => unknown } }>(client: T): T {
  const send = client.emails.send.bind(client.emails) as (...args: unknown[]) => unknown
  const wrapped = {
    emails: {
      send: (message: unknown, ...rest: unknown[]) => {
        const m = message as { html?: unknown } | null
        const next = m && typeof m.html === 'string' ? { ...m, html: tableizeEmailHtml(m.html) } : message
        return send(next, ...rest)
      },
    },
  }
  return wrapped as unknown as T
}
