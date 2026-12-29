#!/usr/bin/env node
// Phase 103: is the app folder ready for a store build? Answers yes or no.
//
//   node scripts/check-release-config.mjs                  judges the app folder this script lies in
//   node scripts/check-release-config.mjs --root <folder>  judges another app folder (the tests do)
//
// Reads <folder>/app.json and <folder>/src/crash/config.ts and wants:
//   - a Sentry address that is https and in the EU region (host ends in .de.sentry.io);
//   - the Sentry plugin in app.json with organization and project;
//   - extra.eas.projectId (a UUID) and owner;
//   - both app ids;
//   - no background mode, no location key, permission or plugin (D-04);
//   - no code under src/ that hands a user, a context, an extra value or a
//     trail entry to the crash tool (FND-04).
//
// Prints "OK release config" and exits 0, or "FAIL release config" with one
// line per problem on stderr and exits 1. No value of a setting is printed.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SENTRY_PLUGINS = ['@sentry/react-native/expo', '@sentry/react-native']
const FORBIDDEN_PLUGIN_WORDS = ['location', 'task-manager', 'background']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const APP_ID = /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)+$/
// The same rule as crashReportingState() in src/crash/config.ts.
const DSN_SHAPE = /^https:\/\/[^\s@/]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\/\d+$/
const DSN_LINE = /export\s+const\s+SENTRY_DSN\s*(?::\s*string\s*)?=\s*(['"`])([^'"`\n]*)\1/
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|cjs)$/
const CRASH_TOOL_CALL = /\b(setUser|setContext|setExtras?|addBreadcrumb)\s*\(/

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
  const line = DSN_LINE.exec(readFileSync(file, 'utf8'))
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
    if (FORBIDDEN_PLUGIN_WORDS.some(word => name.toLowerCase().includes(word))) {
      problems.push(`A plugin that is not allowed is listed (app.json, plugins: ${name})`)
    }
  }
}

// FND-04: a native crash is not filtered, so nothing may be handed over at all.
function checkNoDataForCrashTool(root, problems) {
  for (const file of codeFiles(path.join(root, 'src'))) {
    const match = CRASH_TOOL_CALL.exec(readFileSync(file, 'utf8'))
    if (match !== null) {
      const name = path.relative(root, file).split(path.sep).join('/')
      problems.push(`${name} hands data to the crash tool (${match[1]}): not allowed, a native crash report is not filtered`)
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
      '  No background mode, no location, nothing handed to the crash tool',
      ...notes.map(note => `  ${note}`),
    ].join('\n') + '\n',
  )
}

main()
