// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * Phase 103 (FND-05, FND-06): the two lists the owner reads, in Russian.
 *   docs/driver-app/keys-inventory.md  every key, certificate and credential
 *   docs/driver-app/data-inventory.md  every piece of driver and passenger data
 *
 * The lists name places, roles and dates. They never hold a key, a token, an
 * e-mail address or a phone number, and the tests below fail when one appears.
 * The secret patterns are read from the pre-commit hook, so this file holds no
 * secret-shaped text itself and cannot fall behind the hook.
 */

const ROOT = path.resolve(__dirname, '..')

function readDoc(file: string): string {
  const full = path.join(ROOT, file)
  if (!existsSync(full)) throw new Error(`${file} does not exist`)
  return readFileSync(full, 'utf8')
}

// Cells of one markdown table line, without the outer bars.
function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim())
}

function tableLines(text: string): string[] {
  return text.split('\n').filter(line => line.trim().startsWith('|'))
}

// Rows whose first cell is an id of the given kind (K-01, P-07, ...).
function rowsById(text: string, id: RegExp): Map<string, string[][]> {
  const found = new Map<string, string[][]>()
  for (const line of tableLines(text)) {
    const row = cells(line)
    if (!id.test(row[0])) continue
    found.set(row[0], [...(found.get(row[0]) ?? []), row])
  }
  return found
}

// The header line of the table that holds the given first column name.
function headerOf(text: string, firstColumn: string): string[] {
  const line = tableLines(text).find(entry => cells(entry)[0] === firstColumn)
  if (line === undefined) throw new Error(`no table whose first column is "${firstColumn}"`)
  return cells(line)
}

function ids(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${String(index + 1).padStart(2, '0')}`)
}

const EMPTY_CELL = /^(|-|—|–|\?|\.\.\.|…|tbd|todo)$/i

function emptyCells(row: string[]): number[] {
  return row.flatMap((cell, index) => (EMPTY_CELL.test(cell) ? [index] : []))
}

// The text under a "## heading", up to the next heading of the same level.
function section(text: string, heading: string): string {
  const lines = text.split('\n')
  const start = lines.findIndex(line => line.trim() === `## ${heading}`)
  if (start === -1) throw new Error(`no section "${heading}"`)
  const rest = lines.slice(start + 1)
  const end = rest.findIndex(line => line.startsWith('## '))
  return (end === -1 ? rest : rest.slice(0, end)).join('\n')
}

// The secret patterns of the pre-commit hook, as one expression.
function hookSecretPattern(): RegExp {
  const hook = readFileSync(path.join(ROOT, '.husky/pre-commit'), 'utf8')
  const line = /^SECRET_RE='(.+)'$/m.exec(hook)
  if (line === null) throw new Error('SECRET_RE was not found in .husky/pre-commit')
  return new RegExp(line[1])
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/
const DATE = /\b\d{4}-\d{2}-\d{2}\b|\b\d{1,2}\.\d{1,2}\.\d{4}\b/g
// Seven or more digits, alone or split by blanks, dots, dashes or brackets: a
// phone number, and also the nine digits of a D-U-N-S number. Dates are taken out first.
const PHONE = /\+?\d(?:[\s().-]{0,2}\d){6,}/
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
// What a key id, a token or a hash looks like: a long run without blanks that
// mixes letters and digits, or ten capitals and digits (an Apple key or team id).
const LONG_MIXED = /(?=[A-Za-z0-9+/_=-]*[0-9])(?=[A-Za-z0-9+/_=-]*[A-Za-z])[A-Za-z0-9+/_=-]{20,}/
const APPLE_ID_SHAPE = /\b(?=[A-Z0-9]*\d)(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10}\b/
// A named key file (AuthKey_X.p8, upload.jks). The bare type ".p8" may be named.
const KEY_FILE_NAME = /[A-Za-z0-9_-]+\.(p8|p12|pfx|pem|jks|keystore|mobileprovision|cer)\b/i

function privateFindings(text: string): string[] {
  const found: string[] = []
  const check = (name: string, pattern: RegExp, source: string): void => {
    const match = pattern.exec(source)
    if (match !== null) found.push(`${name}: ${match[0].slice(0, 12)}…`)
  }
  check('secret-shaped text (pre-commit patterns)', hookSecretPattern(), text)
  check('e-mail address', EMAIL, text)
  check('phone number or other long number', PHONE, text.replace(DATE, ' '))
  check('UUID', UUID, text)
  check('long mixed run (token, hash, id)', LONG_MIXED, text)
  check('Apple key or team id shape', APPLE_ID_SHAPE, text)
  check('named key file', KEY_FILE_NAME, text)
  return found
}

describe('the checks of this file find what they are meant to find', () => {
  it.each<[string, string]>([
    ['an e-mail address', ['office', 'example.com'].join('@')],
    ['a phone number', ['+420', '777', '123', '456'].join(' ')],
    ['nine digits in groups', ['12', '345', '6789'].join('-')],
    ['a UUID', ['11111111', '2222', '4333', '8444', '555555555555'].join('-')],
    ['a token', ['sntrys', 'abcdefghij0123456789abcd'].join('_')],
    ['an Apple key id', ['AB12', 'CD34EF'].join('')],
    ['a named key file', ['AuthKey_example', 'p8'].join('.')],
  ])('%s', (_name, text) => {
    expect(privateFindings(`где лежит: ${text} и дальше`)).not.toEqual([])
  })

  it('plain Russian text with plan numbers, a date and type names passes', () => {
    const text = 'ещё не создан, появится в плане 103-08; срок до 2027-02-01; файл типа .p8, google-services.json, Phase 106'
    expect(privateFindings(text)).toEqual([])
  })
})

describe('keys-inventory.md: keys, certificates and credentials (FND-05)', () => {
  const FILE = 'docs/driver-app/keys-inventory.md'
  const COLUMNS = ['№', 'что это', 'для чего', 'где лежит', 'кто может заменить', 'когда истекает', 'запасная копия']
  const text = (): string => readDoc(FILE)
  const rows = (): Map<string, string[][]> => rowsById(text(), /^K-\d{2}$/)

  it('has its title and an opening that says the keys themselves are never written here', () => {
    expect(text().split('\n')[0]).toBe('# Ключи, сертификаты и доступы приложения')
    expect(text()).toContain('самих ключей')
  })

  it('has the seven columns, in order', () => {
    expect(headerOf(text(), '№').map(name => name.toLowerCase())).toEqual(COLUMNS)
  })

  it('has every row from K-01 to K-16 exactly once', () => {
    const found = rows()
    expect([...found.keys()].sort()).toEqual(ids('K', 16))
    for (const [id, same] of found) expect(same.length, `${id} appears ${same.length} times`).toBe(1)
  })

  it('has all seven cells of every row filled', () => {
    for (const [id, [row]] of rows()) {
      expect(row.length, `${id} has ${row.length} cells`).toBe(COLUMNS.length)
      expect(emptyCells(row), `${id}: empty cells at ${emptyCells(row).join(', ')}`).toEqual([])
    }
  })

  it('a key that does not exist yet names the plan or the phase where it appears', () => {
    for (const [id, [row]] of rows()) {
      for (const cell of row.filter(entry => entry.includes('ещё не создан'))) {
        expect(cell, `${id}: ${cell}`).toMatch(/ещё не создан[а-я]*, появится в (плане 103-\d{2}|фазе \d{3})/)
      }
    }
  })

  it('says where the offline copies are kept as a place: outside the repository', () => {
    expect(text()).toContain('вне репозитория')
    for (const [id, [row]] of rows()) expect(row[6].length, `${id}: copy cell`).toBeGreaterThan(3)
  })

  it('tells what happens when a key is lost or a date is missed', () => {
    const part = section(text(), 'Что будет, если потерять или пропустить срок')
    for (const id of ['K-01', 'K-04', 'K-05', 'K-08', 'K-09']) expect(part, id).toContain(id)
  })

  it('has a section of dates for the office calendar', () => {
    expect(section(text(), 'Напоминания').trim().length).toBeGreaterThan(50)
  })

  it('holds no secret, no e-mail address, no phone number, no id of a key', () => {
    expect(privateFindings(text())).toEqual([])
  })
})

describe('data-inventory.md: driver and passenger data (FND-06)', () => {
  const FILE = 'docs/driver-app/data-inventory.md'
  const COLUMNS = [
    '№',
    'данные',
    'чьи',
    'зачем',
    'где хранятся',
    'кому передаются',
    'сколько хранятся',
    'apple privacy label',
    'google data safety',
    'с какого выпуска',
  ]
  const WHOSE = 2
  const SENT_TO = 5
  const KEPT_FOR = 6
  const SINCE = 9
  const NOBODY = 'никому'
  // What the code of the app handles, by the phase that built it. The help chat,
  // the deletion request and the alerts are still planned.
  const BUILT: Record<string, string> = { 'P-07': '103', 'P-08': '103' }
  for (const n of [1, 2, 3, 4, 5, 9, 10, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22]) BUILT[`P-${String(n).padStart(2, '0')}`] = '105'

  const text = (): string => readDoc(FILE)
  const rows = (): Map<string, string[][]> => rowsById(text(), /^P-\d{2}$/)

  // First cells of the table under a heading, without the header and the ruler line.
  function firstCells(heading: string): string[] {
    return tableLines(section(text(), heading))
      .slice(2)
      .map(line => cells(line)[0].replace(/`/g, ''))
  }

  function tableRows(heading: string): string[][] {
    return tableLines(section(text(), heading))
      .slice(2)
      .map(line => cells(line))
  }

  function dependencies(): string[] {
    const pkg: { dependencies?: Record<string, string> } = JSON.parse(readDoc('apps/driver/package.json'))
    return Object.keys(pkg.dependencies ?? {})
  }

  it('has its title', () => {
    expect(text().split('\n')[0]).toBe('# Данные водителей и пассажиров в приложении')
  })

  it('has the ten columns, in order', () => {
    expect(headerOf(text(), '№').map(name => name.toLowerCase())).toEqual(COLUMNS)
  })

  it('has every row from P-01 to P-22 exactly once, with all ten cells filled', () => {
    const found = rows()
    expect([...found.keys()].sort()).toEqual(ids('P', 22))
    for (const [id, same] of found) {
      expect(same.length, `${id} appears ${same.length} times`).toBe(1)
      expect(same[0].length, `${id} has ${same[0].length} cells`).toBe(COLUMNS.length)
      expect(emptyCells(same[0]), `${id}: empty cells at ${emptyCells(same[0]).join(', ')}`).toEqual([])
    }
  })

  it('says whose each piece of data is: the driver’s up to P-15, the passenger’s from P-16', () => {
    for (const [id, [row]] of rows()) {
      expect(row[WHOSE], id).toBe(Number(id.slice(2)) <= 15 ? 'водитель' : 'пассажир')
    }
  })

  it('marks every row as planned with its phase, except what the app handles today', () => {
    for (const [id, [row]] of rows()) {
      if (id in BUILT) expect(row[SINCE], id).toMatch(new RegExp(`^фаза ${BUILT[id]}(?![\\d.])`))
      else expect(row[SINCE], id).toMatch(/^запланировано, фаза (104|105|106|107|107\.1)(?![\d.])/)
    }
  })

  it('never leaves a retention open without saying so', () => {
    for (const [id, [row]] of rows()) {
      const open = /не задан|неизвест|уточнить|проверить/.test(row[KEPT_FOR])
      if (open) expect(row[KEPT_FOR], id).toContain('срок не задан, решить до фазы 107')
    }
  })

  it('names every recipient of the data table in the table of recipients, and the other way round', () => {
    const recipients = firstCells('Кому передаются данные')
    expect(recipients.length).toBeGreaterThanOrEqual(11)
    expect(new Set(recipients).size).toBe(recipients.length)
    const named = new Set<string>()
    for (const [id, [row]] of rows()) {
      for (const name of row[SENT_TO].split(',').map(part => part.trim())) {
        if (name === NOBODY) continue
        expect(recipients, `${id} names "${name}"`).toContain(name)
        named.add(name)
      }
    }
    expect(recipients.filter(name => !named.has(name)), 'recipients no data row names').toEqual([])
  })

  it('gives every recipient a line that says what it gets, why and where', () => {
    for (const row of tableRows('Кому передаются данные')) {
      expect(row.length, row[0]).toBe(4)
      expect(emptyCells(row), row[0]).toEqual([])
    }
  })

  it('has one row in the package table for every dependency of the app, and no other row', () => {
    const listed = firstCells('Пакеты приложения')
    const wanted = dependencies()
    expect(wanted.length).toBeGreaterThan(5)
    for (const name of wanted) expect(listed, `package without a row in the data list: ${name}`).toContain(name)
    expect(listed.filter(name => !wanted.includes(name)), 'rows of packages the app no longer has').toEqual([])
    expect(new Set(listed).size).toBe(listed.length)
  })

  it('says for every package whether it sends data and which rows it touches', () => {
    const known = [...rows().keys()]
    for (const row of tableRows('Пакеты приложения')) {
      expect(row.length, row[0]).toBe(4)
      expect(row[1], `${row[0]}: sends data`).toMatch(/^(да|нет)$/)
      expect(emptyCells(row), row[0]).toEqual([])
      const touched = row[3].match(/P-\d{2}/g) ?? []
      if (touched.length === 0) expect(row[3], `${row[0]}: rows`).toBe('нет')
      for (const id of touched) expect(known, `${row[0]} names ${id}`).toContain(id)
      if (row[1] === 'да') expect(touched.length, `${row[0]} sends data but names no row`).toBeGreaterThan(0)
    }
  })

  it('states the rule for changes and what is not data of the app', () => {
    expect(text()).toContain('в том же коммите')
    expect(text()).toContain('цену клиента')
    expect(text()).toContain('источник заказа')
  })

  it('says that the store categories are confirmed in the consoles in Phase 107', () => {
    expect(text()).toMatch(/фазе 107/)
  })

  it('holds no secret, no e-mail address, no phone number, no real person’s id', () => {
    expect(privateFindings(text())).toEqual([])
  })
})
