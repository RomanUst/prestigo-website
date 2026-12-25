// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Phase 102 plan 102-01 (CERT-03, T-102-01..03): holds the owner's run procedure to the source.
// Reads files only; starts nothing, calls nothing.

const DOC_PATH = 'docs/gnet/GNET-ПРОЦЕДУРА-СЕРТИФИКАЦИИ.md'
// v6.0 was closed and archived on 2026-12-25: the requirements of that milestone live in the archive.
const REQUIREMENTS_PATH = '.planning/milestones/v6.0-REQUIREMENTS.md'
const PURGE_SCRIPT = 'scripts/gnet-test-purge.sh'
const POSITION_SCRIPT = 'scripts/gnet-position-check.sh'

const CHECK_IDS = [
  'FI-1', 'FI-2', 'FI-3', 'FI-4', 'FI-5', 'FI-6', 'FI-7', 'FI-8', 'FI-9', 'FI-10',
  'FI-11', 'FI-12', 'FI-13', 'FI-14', 'FI-15', 'FI-16', 'FI-17', 'FI-18', 'FI-19', 'FI-20',
  'FI-22', 'FI-23', 'FI-24', 'FI-26', 'FI-27', 'FI-30', 'CX-1', 'CX-3', 'LV-1',
]

const STEP_LABELS = ['**Что сделать:**', '**Где:**', '**Что должно быть видно:**', '**Если этого нет:**']

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8')
const exists = (path: string): boolean => existsSync(join(process.cwd(), path))
const doc = (): string => read(DOC_PATH)

/** The text between two machine lines; throws when one of them is missing or they are out of order. */
function between(text: string, name: string): string {
  const start = text.indexOf(`<!-- ${name}:start -->`)
  const end = text.indexOf(`<!-- ${name}:end -->`)
  if (start < 0 || end < start) throw new Error(`no ${name}:start / ${name}:end block`)
  return text.slice(start + `<!-- ${name}:start -->`.length, end)
}

function without(text: string, name: string): string {
  return text.replace(between(text, name), '\n')
}

/**
 * The text of the section with this code, or null. Only a heading line starts a section: two or three # signs, a space,
 * the code, a dot and a space. It runs to the next heading of the same or a higher level. Fenced blocks hold no heading.
 */
function sectionText(text: string, code: string): string | null {
  const escaped = code.replace(/\./g, '\\.')
  const start = new RegExp(`^(#{2,3}) ${escaped}\\. `)
  let level = 0
  let fenced = false
  const body: string[] = []
  for (const line of text.split('\n')) {
    const isFence = /^\s*```/.test(line)
    if (level === 0) {
      const found = !fenced && line.match(start)
      if (found) {
        level = found[1].length
        body.push(line)
      }
    } else {
      const heading = !fenced && line.match(/^(#{1,6}) /)
      if (heading && heading[1].length <= level) break
      body.push(line)
    }
    if (isFence) fenced = !fenced
  }
  return level === 0 ? null : body.join('\n')
}

/** The source as the screen or the terminal can show it: with its comments taken out. */
function withoutComments(source: string, path: string): string {
  if (/\.(tsx?|mjs|js)$/.test(path)) {
    // Blocks first. "/*" inside a word or a path (image/*, routes/*) starts no block.
    // Then "//" to the end of the line, only at the start of a line or after a blank, so https:// stays.
    return source.replace(/(^|[ \t{(])\/\*[\s\S]*?\*\//gm, '$1').replace(/(^|[ \t])\/\/.*$/gm, '$1')
  }
  if (path.endsWith('.sh')) return source.replace(/^[ \t]*#.*$/gm, '')
  if (path.endsWith('.json')) return source
  throw new Error(`no comment rule for ${path}: add one before quoting a label from it`)
}

/** Word for word: the label may not be a piece of a longer word or identifier. */
function holdsLabel(source: string, label: string): boolean {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const before = /^\w/.test(label) ? '(?<!\\w)' : ''
  const after = /\w$/.test(label) ? '(?!\\w)' : ''
  return new RegExp(`${before}${escaped}${after}`).test(source)
}

function labelRows(text: string): { label: string; path: string }[] {
  const table = between(text, 'labels')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('|') && !/^\|[\s:|-]+\|$/.test(line))
  return table.slice(1).map((line) => {
    const row = line.match(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|$/)
    if (!row) throw new Error(`appendix B row is not "| \`label\` | \`path\` |": ${line}`)
    return { label: row[1], path: row[2] }
  })
}

const FORBIDDEN: { name: string; pattern: RegExp }[] = [
  { name: 'euro sign', pattern: /\u20ac/ },
  { name: 'amount with a currency code', pattern: /\d[\d\s.,]*(EUR|CZK|USD)(?!\w)/ },
  { name: 'JWT-looking string', pattern: /eyJ[\w-]{8,}\.[\w-]{8,}/ },
  { name: 'Bearer or Basic value', pattern: /\b(Bearer|Basic)[ \t]+[\w.~+/=-]{12,}/ },
  { name: 'phone-looking number', pattern: /\+[ \t]?\d([ \t().-]*\d){8,}/ },
  { name: 'real Supabase address', pattern: /https:\/\/[A-Za-z0-9-]+\.supabase\.co/ },
  { name: 'number with four or more decimals', pattern: /\d[.,]\d{4,}/ },
]

const ALLOWED_EMAIL = 'support@grdd.net'

function forbiddenIn(text: string): string[] {
  const found = FORBIDDEN.filter(({ pattern }) => pattern.test(text)).map(({ name }) => name)
  const emails = text.match(/[\w.%+-]+@[\w-]+(\.[\w-]+)*\.[A-Za-z]{2,}/g) ?? []
  if (emails.some((email) => email.toLowerCase() !== ALLOWED_EMAIL)) found.push('e-mail address')
  return found
}

describe('the helpers of this test', () => {
  it('finds a section on its heading line only, and never S10 for S1', () => {
    const sample = [
      '# Title',
      '- S1. a contents line',
      'S1. running text that repeats a code and a title',
      '## S10. Ten',
      'ten',
      '## S1. One',
      'one',
      '```bash',
      '# a comment inside a fenced block is no heading',
      '```',
      '### S1.1. Sub',
      'sub',
      '## S2. Two',
      'two',
    ].join('\n')
    const one = sectionText(sample, 'S1')
    expect(one).toContain('## S1. One')
    expect(one).toContain('sub')
    expect(one).not.toContain('ten')
    expect(one).not.toContain('two')
    expect(one).not.toContain('contents line')
    expect(sectionText(sample, 'S1.1')).toBe('### S1.1. Sub\nsub')
    expect(sectionText(sample, 'S3')).toBeNull()
  })

  it('does not find a label that stands only in a comment', () => {
    const lineComment = "const a = 1 // the button says Refresh log\n"
    const jsxComment = '<div>\n  {/* Refresh log: the button */}\n</div>\n'
    const withAddress = "const help = 'https://example.org Refresh log'\n"
    const afterPath = "const accept = 'image/*'\nconst label = 'Refresh log'\n/** later */\n"
    expect(holdsLabel(withoutComments(lineComment, 'a.ts'), 'Refresh log')).toBe(false)
    expect(holdsLabel(withoutComments(jsxComment, 'a.tsx'), 'Refresh log')).toBe(false)
    expect(holdsLabel(withoutComments(withAddress, 'a.ts'), 'Refresh log')).toBe(true)
    expect(holdsLabel(withoutComments(afterPath, 'a.ts'), 'Refresh log')).toBe(true)
    expect(holdsLabel(withoutComments('# Refresh log\n  # Refresh log\necho ok\n', 'a.sh'), 'Refresh log')).toBe(false)
  })

  it('does not take a piece of a longer word for a label', () => {
    expect(holdsLabel('const isActive = true', 'Active')).toBe(false)
    expect(holdsLabel("label: 'Active'", 'Active')).toBe(true)
  })

  it('catches each kind of forbidden content and lets the allowed forms pass', () => {
    // Built from pieces so that no sample looks like a real secret to the commit hook.
    const samples = [
      '\u20ac' + '10',
      '76.00 ' + 'EUR',
      'ey' + 'JabcdefghiJ.abcdefghij',
      'Bear' + 'er abcdefghijklmnop',
      'someone' + '@' + 'example.org',
      '+' + '420 000 000 000',
      'https://abcdefgh' + '.supabase.co',
      '50.' + '0755',
    ]
    for (const sample of samples) expect(forbiddenIn(sample), sample).toHaveLength(1)
    expect(forbiddenIn(`${ALLOWED_EMAIL} https://<project>.supabase.co 2026-12-14 1.15`)).toEqual([])
  })
})

describe(DOC_PATH, () => {
  it('states the commit it describes', () => {
    expect(doc()).toMatch(/<!-- describes-commit: [0-9a-f]{7,40} -->/)
  })

  it('lists every robot check exactly once in the check table, with its section', () => {
    const rows = between(doc(), 'checks')
      .split('\n')
      .filter((line) => line.startsWith('|'))
      .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()))
    for (const id of CHECK_IDS) {
      const mine = rows.filter((cells) => cells[0] === id)
      expect(mine, id).toHaveLength(1)
      expect(mine[0][mine[0].length - 1], id).toMatch(/^S\d+(\.\d)?$/)
    }
    expect(rows.filter((cells) => /^(FI|CX|LV)-\d+$/.test(cells[0]))).toHaveLength(CHECK_IDS.length)
  })

  it('knows the same check ids as the requirements table, while that file holds it', () => {
    if (!exists(REQUIREMENTS_PATH)) return
    const table = read(REQUIREMENTS_PATH).split('## Robot check coverage')[1]
    if (table === undefined) return
    const ids = [...table.split('\n## ')[0].matchAll(/^\| ((?:FI|CX|LV)-\d+) /gm)].map((row) => row[1])
    expect(ids).toEqual(CHECK_IDS)
  })

  it('has no unwritten section: every section of the procedure has its heading', () => {
    const text = doc()
    const codes = [
      ...Array.from({ length: 15 }, (_, i) => `S${i}`),
      ...Array.from({ length: 6 }, (_, i) => `S6.${i + 1}`),
    ]
    expect(text).not.toContain('<!-- UNWRITTEN ')
    expect(codes.filter((code) => sectionText(text, code) === null)).toEqual([])
  })

  it('handles every check in the section its row names, once that section is written', () => {
    const text = doc()
    const table = between(text, 'checks')
    for (const id of CHECK_IDS) {
      const row = table.split('\n').find((line) => line.startsWith(`| ${id} |`))
      const code = row?.split('|').slice(1, -1).pop()?.trim() ?? ''
      const section = sectionText(text, code)
      expect(section, `${id}: section ${code}`).not.toBeNull()
      if (section!.includes('<!-- UNWRITTEN ')) continue
      expect(section!.includes(`**[${id}]**`), `${id} has no marker in ${code}`).toBe(true)
    }
  })

  it('names only scripts that exist, with flags those scripts know', () => {
    const text = doc()
    for (const script of new Set(text.match(/scripts\/[\w.-]+\.sh/g) ?? [])) {
      expect(exists(script), script).toBe(true)
    }
    if (text.includes('--delete')) expect(read(PURGE_SCRIPT)).toContain('--delete')
    if (text.includes('--read-only')) expect(read(POSITION_SCRIPT)).toContain('--read-only')
  })

  it('has every appendix B label in its source file as text, not as a comment', () => {
    const rows = labelRows(doc())
    expect(rows.length).toBeGreaterThan(0)
    for (const { label, path } of rows) {
      expect(exists(path), path).toBe(true)
      expect(holdsLabel(withoutComments(read(path), path), label), `«${label}» in ${path}`).toBe(true)
    }
  })

  it('registers every quoted label in appendix B', () => {
    const text = doc()
    const registered = new Set(labelRows(text).map((row) => row.label))
    const quoted = [...without(text, 'labels').matchAll(/«`([^`]+)`»/g)].map((match) => match[1])
    expect(quoted.length).toBeGreaterThan(0)
    expect([...new Set(quoted)].filter((label) => !registered.has(label))).toEqual([])
  })

  it('defines every assumption it uses in appendix A, and uses every one it defines', () => {
    const text = doc()
    const defined = [...between(text, 'assumptions').matchAll(/^\*\*(RB-\d{2})\.\*\*/gm)].map((match) => match[1])
    const used = new Set(without(text, 'assumptions').match(/RB-\d{2}/g) ?? [])
    expect(defined.length).toBeGreaterThan(0)
    expect(new Set(defined).size, 'a number is defined twice').toBe(defined.length)
    expect([...used].filter((id) => !defined.includes(id))).toEqual([])
    expect(defined.filter((id) => !used.has(id))).toEqual([])
  })

  it('gives every step the same four parts', () => {
    const text = doc()
    const counts = STEP_LABELS.map((label) => text.split(label).length - 1)
    expect(counts[0]).toBeGreaterThan(0)
    expect(counts).toEqual(STEP_LABELS.map(() => counts[0]))
  })

  it('holds no price, credential, contact detail or coordinate', () => {
    expect(forbiddenIn(doc())).toEqual([])
  })
})
