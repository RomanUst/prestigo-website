#!/usr/bin/env node
// Phase 103: is the app folder ready for a store build? Answers yes or no.
//
//   node scripts/check-release-config.mjs                  judges the app folder this script lies in
//   node scripts/check-release-config.mjs --root <folder>  judges another app folder (the tests do)
//
// Reads <folder>/app.json, <folder>/package.json, <folder>/src/crash/config.ts
// and <folder>/src/crash/init.ts and wants:
//   - a Sentry address that is https and in the EU region (host ends in .de.sentry.io);
//   - the Sentry plugin in app.json with organization and project;
//   - extra.eas.projectId (a UUID) and owner;
//   - both app ids;
//   - no background mode, no location key or permission written by hand, and the
//     plugin expo-location only with every background switch off (D-04);
//   - no package of a forbidden kind among the direct dependencies (D-04, D-05);
//     expo-location is the one location package allowed (Phase 105), and
//     expo-notifications is allowed without alerts in the background (Phase 106);
//   - the crash settings in src/crash/init.ts as they were reviewed: nothing
//     personal, no trail, no screenshot, no view tree, and every event sent
//     through scrubEvent of shared/crash-scrub (FND-04);
//   - no code under src/ that hands a user, a context, an extra value, a tag,
//     a trail entry, an attachment or a message to the crash tool (FND-04).
//     The one exception: src/crash/test-crash.ts sets the tag test_crash.
//
// The two source files are read as text. Comments are taken out first, so a
// line that is only a comment is never judged.
//
// Prints "OK release config" and exits 0, or "FAIL release config" with one
// line per problem on stderr and exits 1. No value of a setting is printed.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SENTRY_PLUGINS = ['@sentry/react-native/expo', '@sentry/react-native']
const FORBIDDEN_PLUGIN_WORDS = ['location', 'task-manager', 'background']
// The same list as in tests/driver-app-config.test.ts.
const FORBIDDEN_PACKAGE_WORDS = ['location', 'task-manager', 'notifications', 'maps', 'updates', 'background']
// Phase 105: the position while the trip screen is open. Allowed by its full name only.
const LOCATION_PACKAGE = 'expo-location'
// Phase 106: alerts the phone itself shows. Nothing of the app runs when one arrives.
const ALERTS_PACKAGE = 'expo-notifications'
const LOCATION_TEXT = 'locationWhenInUsePermission'
// Left out, most of these mean "yes" or "with a default text", so each has to be written.
const LOCATION_OFF = [
  'locationAlwaysAndWhenInUsePermission',
  'locationAlwaysPermission',
  'locationFullAccuracyPermission',
  'motionUsagePermission',
  'isIosBackgroundLocationEnabled',
  'isAndroidBackgroundLocationEnabled',
  'isAndroidForegroundServiceEnabled',
  'isAndroidMotionActivityEnabled',
]
const DEPENDENCY_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/
// The same rule as crashReportingState() in src/crash/config.ts.
const DSN_SHAPE = /^https:\/\/[^\s@/]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/\d+$/
// The line has to start a line: an example in a comment above it is not it.
const DSN_LINE = /^[ \t]*export\s+const\s+SENTRY_DSN\s*(?::\s*string\s*)?=\s*(['"`])([^'"`\n]*)\1/m
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const CRASH_TOOL_CALL = /\b(setUser|setContext|setExtras?|setTags?|addBreadcrumb|addAttachment|captureMessage|captureFeedback)\s*\(/g
// The only file that may call setTag, and nothing else from the list above.
const TAG_FILE = 'src/crash/test-crash.ts'
// The crash settings and the one value each of them may have.
const CRASH_SETTINGS = [
  ['sendDefaultPii', 'false'],
  ['maxBreadcrumbs', '0'],
  ['attachScreenshot', 'false'],
  ['attachViewHierarchy', 'false'],
]
// beforeSend: scrubEvent   or   beforeSend: event => scrubEvent(event)
const FILTER_VALUE = /^(?:scrubEvent|\(?\s*([A-Za-z_$][\w$]*)\s*\)?\s*=>\s*scrubEvent\(\s*\1\s*\))$/
const FILTER_IMPORT = /^[ \t]*import\s*\{[^}]*\bscrubEvent\b[^}]*\}\s*from\s*['"][^'"\n]*crash-scrub['"]/m

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function keysDeep(value) {
  if (Array.isArray(value)) return value.flatMap(keysDeep)
  if (!isObject(value)) return []
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)])
}

// The text without its comments. "//" right after a colon is left alone, so
// that an address (https://...) inside a text stays whole.
function withoutComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

// Every value the text gives to a setting: what stands between "name:" and
// the comma, the closing brace or the end of the line.
function valuesOf(source, name) {
  const pattern = new RegExp(`(?:^|[\\s{,])${name}\\s*:([^\\n]*)`, 'g')
  return [...source.matchAll(pattern)].map(match => match[1].trim().replace(/[,}]\s*$/, '').trim())
}

function codeFiles(dir) {
  if (!existsSync(dir)) return []
  const found = []
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) found.push(...codeFiles(full))
    else if (CODE_FILE.test(name)) found.push(full)
  }
  return found
}

function checkSentryAddress(root, problems) {
  const file = path.join(root, 'src', 'crash', 'config.ts')
  if (!existsSync(file)) {
    problems.push('Sentry address: src/crash/config.ts was not found')
    return
  }
  const line = DSN_LINE.exec(withoutComments(readFileSync(file, 'utf8')))
  if (line === null) {
    problems.push('Sentry address: the line "export const SENTRY_DSN = ..." was not found in src/crash/config.ts')
    return
  }
  const address = line[2].trim()
  if (address === '') {
    problems.push('Sentry address is not set (SENTRY_DSN in src/crash/config.ts is empty): crash reporting is off')
    return
  }
  if (!address.startsWith('https://')) {
    problems.push('Sentry address has to start with https:// (SENTRY_DSN in src/crash/config.ts)')
    return
  }
  const shape = DSN_SHAPE.exec(address)
  if (shape === null) {
    problems.push('Sentry address does not have the form https://key@host/number (SENTRY_DSN in src/crash/config.ts)')
    return
  }
  if (!shape[1].toLowerCase().endsWith('.de.sentry.io')) {
    problems.push('Sentry address is not in the EU region: its host has to end in .de.sentry.io')
  }
}

function checkSentryPlugin(expo, problems) {
  const plugins = Array.isArray(expo.plugins) ? expo.plugins : []
  const entry = plugins.find(plugin => SENTRY_PLUGINS.includes(Array.isArray(plugin) ? plugin[0] : plugin))
  if (entry === undefined) {
    problems.push(`Sentry plugin is not in app.json (plugins needs ["${SENTRY_PLUGINS[0]}", { organization, project }])`)
    return
  }
  const options = Array.isArray(entry) && isObject(entry[1]) ? entry[1] : {}
  if (text(options.organization) === undefined) problems.push('Sentry plugin has no organization (app.json, plugins)')
  if (text(options.project) === undefined) problems.push('Sentry plugin has no project (app.json, plugins)')
}

function checkExpoAccount(expo, problems) {
  const extra = isObject(expo.extra) ? expo.extra : {}
  const eas = isObject(extra.eas) ? extra.eas : {}
  if (typeof eas.projectId !== 'string' || !UUID.test(eas.projectId)) {
    problems.push('Expo project id is not set or is not a UUID (app.json, extra.eas.projectId)')
  }
  if (text(expo.owner) === undefined) problems.push('Expo owner is not set (app.json, owner)')
}

function checkAppIds(expo, problems) {
  const ios = isObject(expo.ios) ? expo.ios : {}
  const android = isObject(expo.android) ? expo.android : {}
  if (typeof ios.bundleIdentifier !== 'string' || !APP_ID.test(ios.bundleIdentifier)) {
    problems.push('iPhone app id is not set (app.json, ios.bundleIdentifier)')
  }
  if (typeof android.package !== 'string' || !APP_ID.test(android.package)) {
    problems.push('Android app id is not set (app.json, android.package)')
  }
}

// D-04: no position in the background, in any form.
function checkNoBackgroundOrLocation(appJson, expo, problems) {
  for (const key of new Set(keysDeep(appJson))) {
    if (key === 'UIBackgroundModes') problems.push('A background mode is set (app.json, UIBackgroundModes)')
    else if (key.startsWith('NSLocation')) problems.push(`A location key is set (app.json, ${key})`)
  }
  const android = isObject(expo.android) ? expo.android : {}
  for (const permission of Array.isArray(android.permissions) ? android.permissions : []) {
    if (/LOCATION|FOREGROUND_SERVICE|BACKGROUND/i.test(String(permission))) {
      problems.push(`An Android permission that is not allowed is asked (app.json, android.permissions: ${permission})`)
    }
  }
  for (const plugin of Array.isArray(expo.plugins) ? expo.plugins : []) {
    const name = String(Array.isArray(plugin) ? plugin[0] : plugin)
    if (name === LOCATION_PACKAGE) {
      const options = Array.isArray(plugin) && isObject(plugin[1]) ? plugin[1] : {}
      for (const option of LOCATION_OFF.filter(key => options[key] !== false)) {
        problems.push(`The plugin ${name} has to switch off ${option} (app.json, plugins)`)
      }
      if (text(options[LOCATION_TEXT]) === undefined) {
        problems.push(`The plugin ${name} has no text for the driver (app.json, plugins: ${LOCATION_TEXT})`)
      }
      continue
    }
    if (name === ALERTS_PACKAGE && !(Array.isArray(plugin) && isObject(plugin[1]) && plugin[1].enableBackgroundRemoteNotifications === false)) {
      problems.push(`The plugin ${name} has to switch off enableBackgroundRemoteNotifications (app.json, plugins)`)
    }
    if (FORBIDDEN_PLUGIN_WORDS.some(word => name.toLowerCase().includes(word))) {
      problems.push(`A plugin that is not allowed is listed (app.json, plugins: ${name})`)
    }
  }
}

// D-04, D-05: a package of a forbidden kind, even when no plugin names it yet.
function checkNoForbiddenPackage(root, problems) {
  const file = path.join(root, 'package.json')
  if (!existsSync(file)) {
    problems.push('package.json was not found: the packages of the app cannot be checked')
    return
  }
  let packages
  try {
    packages = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    problems.push('package.json is not valid JSON')
    return
  }
  for (const section of DEPENDENCY_SECTIONS) {
    const listed = isObject(packages) && isObject(packages[section]) ? Object.keys(packages[section]) : []
    for (const name of listed) {
      if ((name === LOCATION_PACKAGE || name === ALERTS_PACKAGE) && section === 'dependencies') continue
      if (FORBIDDEN_PACKAGE_WORDS.some(word => name.toLowerCase().includes(word))) {
        problems.push(`A package that is not allowed is listed (package.json, ${section}: ${name})`)
      }
    }
  }
}

// FND-04: the settings that keep personal data, the trail and pictures of the
// screen out of a crash report, and the filter every event is sent through.
function checkCrashSettings(root, problems) {
  const file = path.join(root, 'src', 'crash', 'init.ts')
  if (!existsSync(file)) {
    problems.push('Crash settings: src/crash/init.ts was not found')
    return
  }
  const source = withoutComments(readFileSync(file, 'utf8'))
  for (const [name, wanted] of CRASH_SETTINGS) {
    // A plain value ends at the first comma or closing brace.
    const values = valuesOf(source, name).map(value => value.split(/[,}]/)[0].trim())
    if (values.length === 0) {
      problems.push(`Crash setting ${name} is missing in src/crash/init.ts (it has to be ${name}: ${wanted})`)
    } else if (values.some(value => value !== wanted)) {
      problems.push(`Crash setting ${name} was changed in src/crash/init.ts (it has to be ${name}: ${wanted})`)
    } else if (values.length > 1) {
      problems.push(`Crash setting ${name} is set more than once in src/crash/init.ts (it has to be there once)`)
    }
  }
  const filters = valuesOf(source, 'beforeSend')
  if (filters.length !== 1 || !FILTER_VALUE.test(filters[0])) {
    problems.push(
      'Crash setting beforeSend does not send every event through scrubEvent in src/crash/init.ts (it has to be beforeSend: event => scrubEvent(event), once)',
    )
  } else if (!FILTER_IMPORT.test(source)) {
    problems.push(
      'Crash setting beforeSend: scrubEvent is not imported from the shared crash-scrub file in src/crash/init.ts',
    )
  }
}

// FND-04: a native crash is not filtered, so nothing may be handed over at all.
function checkNoDataForCrashTool(root, problems) {
  for (const file of codeFiles(path.join(root, 'src'))) {
    const name = path.relative(root, file).split(path.sep).join('/')
    const calls = new Set([...readFileSync(file, 'utf8').matchAll(CRASH_TOOL_CALL)].map(match => match[1]))
    if (name === TAG_FILE) calls.delete('setTag')
    for (const call of calls) {
      problems.push(`${name} hands data to the crash tool (${call}): not allowed, a native crash report is not filtered`)
    }
  }
}

function judge(root) {
  const problems = []
  const notes = []
  const appFile = path.join(root, 'app.json')
  if (!existsSync(appFile)) return { problems: [`app.json was not found in ${root}`], notes }

  let appJson
  try {
    appJson = JSON.parse(readFileSync(appFile, 'utf8'))
  } catch {
    return { problems: ['app.json is not valid JSON'], notes }
  }
  const expo = isObject(appJson) && isObject(appJson.expo) ? appJson.expo : undefined
  if (expo === undefined) return { problems: ['app.json has no "expo" section'], notes }

  checkSentryAddress(root, problems)
  checkSentryPlugin(expo, problems)
  checkExpoAccount(expo, problems)
  checkAppIds(expo, problems)
  checkNoBackgroundOrLocation(appJson, expo, problems)
  checkNoForbiddenPackage(root, problems)
  checkCrashSettings(root, problems)
  checkNoDataForCrashTool(root, problems)

  if (isObject(expo.extra) && expo.extra.testCrash === true) {
    notes.push('note: the test crash buttons are on (extra.testCrash). Turn them off before the store release.')
  }
  return { problems, notes }
}

function main() {
  const args = process.argv.slice(2)
  let root = path.resolve(HERE, '..')
  if (args.length > 0) {
    if (args.length !== 2 || args[0] !== '--root') {
      process.stderr.write('usage: node scripts/check-release-config.mjs [--root <app folder>]\n')
      process.exit(2)
    }
    root = path.resolve(args[1])
  }

  const { problems, notes } = judge(root)
  if (problems.length > 0) {
    process.stderr.write(`FAIL release config\n${problems.map(problem => `  - ${problem}`).join('\n')}\n`)
    process.exit(1)
  }
  process.stdout.write(
    [
      'OK release config',
      '  Sentry address: set, EU region',
      '  Sentry plugin: organization and project set',
      '  Expo project id and owner: set',
      '  App ids: set for iPhone and Android',
      '  No background mode, position only while the app is in use, no package of a forbidden kind',
      '  Crash settings: nothing personal, no trail, no screenshot, every event filtered',
      '  Nothing handed to the crash tool by the app code',
      ...notes.map(note => `  ${note}`),
    ].join('\n') + '\n',
  )
}

main()
