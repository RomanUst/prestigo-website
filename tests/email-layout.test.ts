import { describe, it, expect, vi } from 'vitest'
import { tableizeEmailHtml, withEmailLayout } from '@/lib/email-layout'

/**
 * The last step before an email leaves: blocks become tables, because several mail apps keep the look of tables
 * only. The text, the links and existing tables stay as they are.
 */

const LETTER = `<!DOCTYPE html>
<html lang="en">
<head><title>T</title></head>
<body style="margin: 0; padding: 0; background-color: #EFE8DA;">
  <div style="display: none; max-height: 0; overflow: hidden;">Preheader</div>
  <div style="background-color: #EFE8DA; padding: 24px 12px; margin: 0; font-family: 'Inter', Arial, sans-serif;">
    <div style="max-width: 600px; margin: 0 auto; background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">
      <h1 style="font-size: 24px; color: #16202A; text-align: center; margin: 0 0 32px;">Hello &amp; welcome</h1>
      <div style="background-color: #EFE8DA; padding: 24px; margin: 0 32px 24px;">
        <div style="font-size: 9px; letter-spacing: 3px;">REFERENCE</div>
      </div>
      <table style="width: 100%;"><tr><td style="padding: 8px 0;">Kept</td></tr></table>
      <p style="margin: 0; color: #4F5B64;">Text with <a href="https://rideprestigo.com/x?a=1&amp;b=2" style="color: #16202A;">a link</a></p>
      <div style="height: 1px; background-color: #D6CAB4; margin: 0 32px 24px;"></div>
    </div>
  </div>
</body>
</html>`

describe('tableizeEmailHtml', () => {
  const out = tableizeEmailHtml(LETTER)

  it('leaves no block outside a table, keeps the text, the link and the existing table', () => {
    expect(out).not.toMatch(/<(div|h1|p)\b(?![^>]*display: none)/)
    expect(out).toContain('Hello &amp; welcome')
    expect(out).toContain('<a href="https://rideprestigo.com/x?a=1&amp;b=2" style="color: #16202A;">a link</a>')
    expect(out).toContain('<table style="width: 100%;"><tr><td style="padding: 8px 0;">Kept</td></tr></table>')
    expect(out.match(/<table/g)?.length).toBe(out.match(/<\/table>/g)?.length)
    expect(out.match(/<td/g)?.length).toBe(out.match(/<\/td>/g)?.length)
  })

  it('keeps the hidden preheader as it is', () => {
    expect(out).toContain('<div style="display: none; max-height: 0; overflow: hidden;">Preheader</div>')
  })

  it('puts the panel in a centred fixed-width table on the padded paper', () => {
    expect(out).toContain('<body bgcolor="#EFE8DA"')
    expect(out).toContain('<td bgcolor="#EFE8DA" align="center" style="background-color: #EFE8DA; padding: 24px 12px;">')
    expect(out).toContain('width="600" align="center" style="width: 100%; max-width: 600px;')
    expect(out).toContain('<td bgcolor="#F7F4EF" style="background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;">')
  })

  it('turns margins into the padding of an outer cell and frames a tinted box', () => {
    expect(out).toContain('<td style="padding: 0 32px 24px 32px;">')
    expect(out).toContain('<td bgcolor="#EFE8DA" style="background-color: #EFE8DA; padding: 24px; border: 1px solid #D6CAB4; border-radius: 8px;">')
    expect(out).toContain('<td align="center" style="font-size: 24px; color: #16202A; text-align: center; font-weight: 400;">Hello &amp; welcome</td>')
  })

  it('draws a thin rule as a cell of that height', () => {
    expect(out).toContain('height="1" style="height: 1px; background-color: #D6CAB4; font-size: 0; line-height: 0;">&nbsp;</td>')
  })

  it('gives a letter without a panel colour the same panel', () => {
    const plain = tableizeEmailHtml('<body><div style="max-width: 600px; margin: 0 auto; padding: 32px;">Hi</div></body>')
    expect(plain).toContain('background-color: #F7F4EF; border: 1px solid #D6CAB4; border-radius: 12px;')
    expect(plain).toContain('padding: 24px 12px;')
    expect(plain).toContain('>Hi</td>')
  })

  it('returns plain text and odd markup without breaking them', () => {
    expect(tableizeEmailHtml('just text')).toBe('just text')
    const odd = tableizeEmailHtml('<p>one</div><div>two')
    expect(odd).toContain('one')
    expect(odd).toContain('two')
    expect(odd).toContain('</div>')
  })
})

describe('withEmailLayout', () => {
  it('converts the html of a message and passes everything else through', async () => {
    const send = vi.fn().mockResolvedValue({ data: { id: '1' }, error: null })
    const client = withEmailLayout({ emails: { send } })
    await client.emails.send({ to: ['a@example.com'], subject: 'S', html: '<div style="padding: 8px;">x</div>' } as never)
    const sent = send.mock.calls[0][0]
    expect(sent.to).toEqual(['a@example.com'])
    expect(sent.subject).toBe('S')
    expect(sent.html).toContain('<td style="padding: 8px;">x</td>')
    await client.emails.send({ to: ['a@example.com'], subject: 'S', text: 'plain' } as never)
    expect(send.mock.calls[1][0]).toEqual({ to: ['a@example.com'], subject: 'S', text: 'plain' })
  })
})
