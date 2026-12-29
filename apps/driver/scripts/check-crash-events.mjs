#!/usr/bin/env node
// Phase 103 (FND-04): are the test crash reports clean? Answers yes or no.
//
//   node scripts/check-crash-events.mjs --file events.json   judge a saved list of events
//   node scripts/check-crash-events.mjs [--days N]           ask the Sentry API (EU region)
//   ... --release <release>                                  the build under test, both platforms
//   ... --release-ios <release> --release-android <release>  the same, one release per platform
//
// The diagnostics screen of the app plants made-up passenger data that carries
// the word CANARY, tags the crash with test_crash = js or native, and crashes
// (src/crash/test-crash.ts). This script takes the newest tagged event of each
// of the four groups (iPhone and Android, js and native) and wants: a release,
// a phone model, no CANARY anywhere, no user IP address, no breadcrumb, no
// personal name of the phone.
//
// Two more rules keep an old or an untagged report from hiding a problem:
//   - with a release given, the newest event of a group has to be of exactly
//     that release (bundle id @ version + build number, the way the crash tool
//     writes it). A group whose newest report is from an earlier build fails;
//   - the word CANARY fails the check in ANY event that was read, tagged or
//     not, newest or not. If the period still holds reports of an earlier
//     build that were not clean, narrow it with --days.
//
// Asking the API needs a token in the variable SENTRY_READ_TOKEN (rights
// event:read and project:read). Do not type it on a command line: run
// scripts/check-crash-events.sh, which asks for it without showing it.
// The token is never printed. The content of an event is never printed either:
// only platform, kind, event id, release, model and the reason.
//
// Exit status: 0 all four groups clean, 1 anything else, 2 wrong arguments.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MARKER = 'CANARY'
const TAG = 'test_crash'
const PLATFORMS = ['ios', 'android']
const KINDS = ['js', 'native']
const API_BASE = 'https://de.sentry.io'
const MAX_PAGES = 50
const MAX_DAYS = 30 // the free plan keeps events that long
const REQUEST_TIMEOUT_MS = 30_000
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN_NAMES = ['@sentry/react-native/expo', '@sentry/react-native']
// Names of phones that say nothing about their owner.
// A release the way the crash tool writes it: com.example.app@1.0.0+42
const RELEASE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,119}$/
// How many ids of events with the marker are listed.
const MAX_LISTED = 5
const GENERIC_PHONE_NAMES = ['iphone', 'ipad', 'ipod touch', 'android', 'localhost', 'unknown']
// The parts of an event that may be named in a reason.
const KNOWN_PARTS = [
  'breadcrumbs',
  'contexts',
  'context',
  'entries',
  'exception',
  'extra',
  'logentry',
  'message',
  'metadata',
  'release',
  'request',
  'tags',
  'title',
  'transaction',
  'culprit',
  'user',
]

class Problem extends Error {}

let token = ''

// Whatever is printed, the token is cut out of it first.
function safe(text) {
  const value = String(text)
  return token === '' ? value : value.split(token).join('[token]')
}

function out(text) {
  process.stdout.write(`${safe(text)}\n`)
}

function err(text) {
  process.stderr.write(`${safe(text)}\n`)
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

// ---------------------------------------------------------------------------
// Reading one event. Two forms are understood: the event the app sends
// (release as a text, tags as an object, breadcrumbs as a list) and the event
// the Sentry API hands back (tags as a list of key and value, breadcrumbs
// under entries).
// ---------------------------------------------------------------------------

function tagsOf(event) {
  const tags = new Map()
  const source = event.tags
  if (Array.isArray(source)) {
    for (const entry of source) {
      if (Array.isArray(entry) && typeof entry[0] === 'string') tags.set(entry[0], entry[1])
      else if (isObject(entry) && typeof entry.key === 'string') tags.set(entry.key, entry.value)
    }
  } else if (isObject(source)) {
    for (const [key, value] of Object.entries(source)) tags.set(key, value)
  }
  return tags
}

function context(event, name) {
  const contexts = isObject(event.contexts) ? event.contexts : {}
  return isObject(contexts[name]) ? contexts[name] : {}
}

function releaseOf(event, tags) {
  if (isObject(event.release)) return text(event.release.version)
  return text(event.release) ?? text(tags.get('release')) ?? text(tags.get('sentry:release'))
}

function modelOf(event, tags) {
  return text(context(event, 'device').model) ?? text(tags.get('device'))
}

function platformOf(event, tags) {
  const hints = [
    context(event, 'os').name,
    tags.get('os.name'),
    tags.get('os'),
    context(event, 'device').family,
    tags.get('device.family'),
  ]
  for (const hint of hints) {
    if (typeof hint !== 'string') continue
    const lower = hint.toLowerCase()
    if (lower.includes('android')) return 'android'
    if (/\b(ios|ipados|iphone|ipad)\b/.test(lower)) return 'ios'
  }
  return undefined
}

function breadcrumbCount(event) {
  let count = 0
  const direct = event.breadcrumbs
  if (Array.isArray(direct)) count += direct.length
  else if (isObject(direct) && Array.isArray(direct.values)) count += direct.values.length
  if (Array.isArray(event.entries)) {
    for (const entry of event.entries) {
      if (!isObject(entry) || entry.type !== 'breadcrumbs') continue
      const data = entry.data
      if (Array.isArray(data)) count += data.length
      else if (isObject(data) && Array.isArray(data.values)) count += data.values.length
    }
  }
  return count
}

function hasUserIp(event) {
  const user = event.user
  if (!isObject(user)) return false
  return [user.ip_address, user.ip, user.ipAddress].some(value => text(value) !== undefined)
}

function hasPersonalPhoneName(event) {
  const device = context(event, 'device')
  const name = text(device.name)
  if (name === undefined) return false
  const lower = name.trim().toLowerCase()
  if (GENERIC_PHONE_NAMES.includes(lower)) return false
  // A name that only repeats the model says nothing about the owner.
  const same = [device.model, device.model_id, device.family].some(
    value => typeof value === 'string' && value.trim().toLowerCase() === lower,
  )
  return !same
}

function timeOf(event) {
  for (const value of [event.dateCreated, event.dateReceived, event.timestamp, event.received]) {
    if (typeof value === 'number' && Number.isFinite(value)) return value < 1e11 ? value * 1000 : value
    if (typeof value === 'string') {
      const parsed = Date.parse(value)
      if (!Number.isNaN(parsed)) return parsed
    }
  }
  return 0
}

function idOf(event) {
  for (const value of [event.eventID, event.event_id, event.id]) {
    if (typeof value === 'string' && /^[0-9a-fA-F-]{8,40}$/.test(value)) return value
  }
  return '(no id)'
}

// Release and model are the two values that are printed. They are shown only
// when they look like a version or a model and do not hold the marker.
function shown(value) {
  if (value === undefined) return 'none'
  if (!/^[A-Za-z0-9 ._,()+@:/-]{1,80}$/.test(value)) return '(not shown)'
  if (value.toLowerCase().includes(MARKER.toLowerCase())) return '(not shown)'
  return value
}

function markerParts(event) {
  const needle = MARKER.toLowerCase()
  const parts = new Set()
  for (const [key, value] of Object.entries(event)) {
    let json
    try {
      json = JSON.stringify(value) ?? ''
    } catch {
      json = ''
    }
    if (key.toLowerCase().includes(needle) || json.toLowerCase().includes(needle)) {
      parts.add(KNOWN_PARTS.includes(key) ? key : 'another field')
    }
  }
  return [...parts].sort()
}

function judgeEvent(event, wanted) {
  const tags = tagsOf(event)
  const release = releaseOf(event, tags)
  const model = modelOf(event, tags)
  const reasons = []

  if (release === undefined || release.includes('[removed]')) reasons.push('no release')
  else if (wanted !== undefined && release !== wanted) reasons.push(`another release (wanted ${wanted})`)
  if (model === undefined || model.includes('[removed]')) reasons.push('no phone model')
  const parts = markerParts(event)
  if (parts.length > 0) reasons.push(`marker ${MARKER} found in: ${parts.join(', ')}`)
  if (hasUserIp(event)) reasons.push('user IP address present')
  const crumbs = breadcrumbCount(event)
  if (crumbs > 0) reasons.push(`breadcrumbs present (${crumbs})`)
  if (hasPersonalPhoneName(event)) reasons.push('personal phone name present')

  return { id: idOf(event), release: shown(release), model: shown(model), reasons }
}

// Sorts the tagged events into the four groups and judges the newest of each.
// `wanted` holds the release of the build under test for each platform, if given.
function judgeAll(events, wanted) {
  const groups = new Map()
  let tagged = 0
  let unsorted = 0
  for (const event of events) {
    if (!isObject(event)) continue
    const tags = tagsOf(event)
    const kind = tags.get(TAG)
    if (kind === undefined) continue
    tagged += 1
    const platform = platformOf(event, tags)
    if (!KINDS.includes(kind) || platform === undefined) {
      unsorted += 1
      continue
    }
    const key = `${platform}/${kind}`
    const list = groups.get(key) ?? []
    list.push(event)
    groups.set(key, list)
  }

  let clean = 0
  let total = 0
  const judged = new Set()
  for (const platform of PLATFORMS) {
    for (const kind of KINDS) {
      total += 1
      const key = `${platform}/${kind}`
      const list = groups.get(key) ?? []
      if (list.length === 0) {
        out(`FAIL ${key} reason: no test crash event found`)
        continue
      }
      const newest = list.reduce((best, event) => (timeOf(event) > timeOf(best) ? event : best))
      judged.add(newest)
      const verdict = judgeEvent(newest, wanted[platform])
      const facts = `${key} event=${verdict.id} release=${verdict.release} model=${verdict.model} (newest of ${list.length})`
      if (verdict.reasons.length === 0) {
        clean += 1
        out(`OK   ${facts}`)
      } else {
        out(`FAIL ${facts} reason: ${verdict.reasons.join('; ')}`)
      }
    }
  }

  if (unsorted > 0) {
    out(`FAIL ${unsorted} event(s) carry the tag ${TAG} but name no known platform or crash kind`)
  }
  // The marker fails the check in every other event too: an older one of a
  // group, one without the tag, one that names no platform.
  const marked = events.filter(event => isObject(event) && !judged.has(event) && markerParts(event).length > 0)
  if (marked.length > 0) {
    const ids = marked.slice(0, MAX_LISTED).map(idOf).join(', ')
    const more = marked.length > MAX_LISTED ? ', ...' : ''
    out(`FAIL ${marked.length} other event(s) hold the marker ${MARKER}: ${ids}${more}`)
    err('If these are reports of an earlier build that was not clean, narrow the period with --days.')
  }

  if (tagged === 0) err(`No event with the tag ${TAG} was found among ${events.length} event(s).`)
  for (const platform of PLATFORMS) {
    if (wanted[platform] === undefined) {
      err(`note: no --release given for ${platform}: an old report of an earlier build can pass there.`)
    }
  }
  out(`${clean} of ${total} groups clean`)
  return clean === total && unsorted === 0 && marked.length === 0
}

// ---------------------------------------------------------------------------
// Where the events come from
// ---------------------------------------------------------------------------

function eventsFromFile(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    throw new Problem(`Cannot read the file given with --file: ${file}`)
  }
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Problem('The file given with --file is not JSON.')
  }
  if (Array.isArray(data)) return data
  if (isObject(data) && Array.isArray(data.events)) return data.events
  if (isObject(data) && Array.isArray(data.data)) return data.data
  throw new Problem('The file given with --file holds no list of events.')
}

// Organisation and project: the two variables, or the Sentry plugin entry of app.json.
function projectNames() {
  let org = text(process.env.SENTRY_ORG)
  let project = text(process.env.SENTRY_PROJECT)
  if (org === undefined || project === undefined) {
    let expo = {}
    try {
      const parsed = JSON.parse(readFileSync(path.join(APP_DIR, 'app.json'), 'utf8'))
      if (isObject(parsed) && isObject(parsed.expo)) expo = parsed.expo
    } catch {
      // No readable app.json: the two variables are the only source.
    }
    for (const entry of Array.isArray(expo.plugins) ? expo.plugins : []) {
      if (!Array.isArray(entry) || !PLUGIN_NAMES.includes(entry[0]) || !isObject(entry[1])) continue
      org = org ?? text(entry[1].organization)
      project = project ?? text(entry[1].project)
    }
  }
  const slug = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/
  if (org === undefined || project === undefined || !slug.test(org) || !slug.test(project)) {
    throw new Problem(
      'The Sentry organisation and project are not known. Set them in the Sentry plugin entry of app.json ' +
        '(organization, project) or in the variables SENTRY_ORG and SENTRY_PROJECT.',
    )
  }
  return { org, project }
}

function nextPage(linkHeader) {
  if (typeof linkHeader !== 'string') return undefined
  for (const part of linkHeader.split(',')) {
    const url = /<([^>]+)>/.exec(part)
    if (url !== null && /rel="next"/.test(part) && /results="true"/.test(part)) return url[1]
  }
  return undefined
}

async function eventsFromApi(base, days) {
  const { org, project } = projectNames()
  if (token === '') {
    throw new Problem(
      'SENTRY_READ_TOKEN is not set. Run scripts/check-crash-events.sh: it asks for the token without showing it.',
    )
  }
  const origin = new URL(base).origin
  let url = `${origin}/api/0/projects/${encodeURIComponent(org)}/${encodeURIComponent(project)}/events/?full=true&statsPeriod=${days}d`
  const events = []

  for (let page = 0; page < MAX_PAGES; page += 1) {
    let response
    try {
      response = await fetch(url, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      const cause = error instanceof Error ? (error.cause?.code ?? error.name) : 'unknown'
      throw new Problem(`The Sentry API could not be reached (${cause}).`)
    }
    if (response.status === 401 || response.status === 403) {
      throw new Problem(
        `Sentry refused the token (HTTP ${response.status}). It needs the rights event:read and project:read ` +
          `and has to belong to the organisation "${org}" in the EU region.`,
      )
    }
    if (response.status === 404) {
      throw new Problem(
        `Sentry does not know the project "${org}/${project}" (HTTP 404). Check both names and that the organisation is in the EU region.`,
      )
    }
    if (!response.ok) throw new Problem(`The Sentry API answered with HTTP ${response.status}.`)

    let data
    try {
      data = await response.json()
    } catch {
      throw new Problem('The Sentry API answered with something that is not JSON.')
    }
    if (!Array.isArray(data)) throw new Problem('The Sentry API answered without a list of events.')
    events.push(...data)

    const next = nextPage(response.headers.get('link'))
    if (next === undefined) return events
    // The token is sent to the address this run started with and nowhere else.
    if (new URL(next, origin).origin !== origin) {
      throw new Problem('The next page of events is on another address. Stopped: the token is not sent there.')
    }
    url = new URL(next, origin).toString()
  }
  throw new Problem(`More than ${MAX_PAGES} pages of events. Narrow the period with --days.`)
}

// ---------------------------------------------------------------------------

function usage(message) {
  err(message)
  err(
    'usage: node scripts/check-crash-events.mjs [--file events.json] [--days N] ' +
      '[--release R | --release-ios R --release-android R]',
  )
  process.exit(2)
}

function parseArgs(argv) {
  const options = { file: undefined, days: MAX_DAYS, base: API_BASE, wanted: {} }
  const known = ['--file', '--days', '--api-base', '--release', '--release-ios', '--release-android']
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index]
    const value = argv[index + 1]
    if (!known.includes(name)) usage(`Unknown argument: ${name}`)
    if (value === undefined) usage(`${name} needs a value`)
    index += 1
    if (name === '--file') options.file = value
    if (name.startsWith('--release')) {
      if (!RELEASE_SHAPE.test(value)) usage(`${name} takes a release such as com.example.app@1.0.0+42`)
      const platforms = name === '--release' ? PLATFORMS : [name.slice('--release-'.length)]
      for (const platform of platforms) options.wanted[platform] = value
    }
    if (name === '--days') {
      if (!/^\d{1,2}$/.test(value) || Number(value) < 1 || Number(value) > MAX_DAYS) {
        usage(`--days takes a number from 1 to ${MAX_DAYS}`)
      }
      options.days = Number(value)
    }
    if (name === '--api-base') {
      // For the tests only: a stand-in API on this machine. Any other address is refused.
      let host = ''
      try {
        host = new URL(value).hostname
      } catch {
        host = ''
      }
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
        usage('--api-base takes an address on this machine only (127.0.0.1). Without it the EU API of Sentry is asked.')
      }
      options.base = value
    }
  }
  return options
}

async function main() {
  token = (process.env.SENTRY_READ_TOKEN ?? '').trim()
  const options = parseArgs(process.argv.slice(2))
  const events = options.file === undefined ? await eventsFromApi(options.base, options.days) : eventsFromFile(options.file)
  process.exitCode = judgeAll(events, options.wanted) ? 0 : 1
}

main().catch(error => {
  err(error instanceof Problem ? error.message : 'The check stopped on an error it did not expect.')
  process.exitCode = 1
})
