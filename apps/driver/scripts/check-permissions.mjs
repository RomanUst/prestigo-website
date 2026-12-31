#!/usr/bin/env node
// Phase 103 (FND-02, D-04): what the driver app asks of a phone.
//
// Asks Expo for the native settings it would generate from app.json and the
// installed plugins (no native build, nothing is written) and fails when:
//   - Android asks for a permission outside the allow list below,
//   - Android may copy the app's data into a backup,
//   - the iPhone settings hold a background mode, a motion text or a position
//     text other than the one for "while the app is in use",
//   - an app id is not the expected one,
//   - a part of the answer is missing or empty.
//
// Run from apps/driver:  node scripts/check-permissions.mjs
// Prints "OK permissions" and what it saw, or "FAIL permissions" and why.
//
// Limit: this is what Expo generates. Permissions that a library's own Android
// manifest adds while Gradle builds are seen only in the built app.
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const APP_ID = 'com.rideprestigo.chauffeur'

// Release 1 needs the network and, since Phase 105, the position while the app is
// in use (never in the background, D-04). Expo adds VIBRATE; the last two come
// from libraries.
const ANDROID_ALLOWED = new Set([
  'android.permission.INTERNET',
  'android.permission.VIBRATE',
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CHANGE_WIFI_MULTICAST_STATE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
])

// The one position question of the iPhone, asked while the app is in use.
const IOS_LOCATION_KEY = 'NSLocationWhenInUseUsageDescription'

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function introspect() {
  const run = spawnSync('npx', ['--no-install', 'expo', 'config', '--type', 'introspect', '--json'], {
    cwd: APP_DIR,
    encoding: 'utf8',
    env: { ...process.env, EXPO_NO_TELEMETRY: '1' },
    maxBuffer: 64 * 1024 * 1024,
  })
  if (run.error) throw new Error(`could not start expo: ${run.error.message}`)
  if (run.status !== 0) {
    throw new Error(`expo config ended with status ${run.status}\n${(run.stderr || run.stdout || '').trim()}`)
  }
  const start = run.stdout.indexOf('{')
  if (start === -1) throw new Error('expo config printed no JSON')
  try {
    return JSON.parse(run.stdout.slice(start))
  } catch (error) {
    throw new Error(`expo config printed unreadable JSON: ${error.message}`)
  }
}

// Returns { problems, report }: problems is empty when everything is as expected.
function check(config) {
  const problems = []
  const report = []
  const results = isObject(config?._internal) ? config._internal.modResults : undefined

  // Android
  const manifest = results?.android?.manifest?.manifest
  if (!isObject(manifest)) {
    problems.push('the Android manifest is missing from the answer')
  } else {
    const entries = [manifest['uses-permission'], manifest['uses-permission-sdk-23']]
      .filter(Array.isArray)
      .flat()
      .map(entry => ({ name: entry?.$?.['android:name'], removed: entry?.$?.['tools:node'] === 'remove' }))
    const asked = entries.filter(entry => !entry.removed).map(entry => String(entry.name))
    const removed = entries.filter(entry => entry.removed).map(entry => String(entry.name))
    if (!Array.isArray(manifest['uses-permission'])) {
      problems.push('the Android permission list is missing from the answer')
    } else if (asked.length === 0) {
      problems.push('the Android permission list is empty (not even INTERNET): the answer cannot be trusted')
    }
    for (const name of asked) {
      if (!ANDROID_ALLOWED.has(name)) problems.push(`Android permission outside the allow list: ${name}`)
    }
    report.push(`Android permissions (${asked.length}): ${asked.join(', ') || 'none'}`)
    report.push(`Android permissions removed (${removed.length}): ${removed.join(', ') || 'none'}`)

    // Passenger data of the rides kept on the phone must not go into a backup.
    const backup = manifest.application?.[0]?.$?.['android:allowBackup']
    if (backup !== 'false') problems.push(`Android backup is not switched off (allowBackup = ${backup})`)
    else report.push('Android backup: off')

    const manifestId = manifest.$?.package
    if (manifestId !== undefined && manifestId !== APP_ID) {
      problems.push(`Android manifest package is ${manifestId}, expected ${APP_ID}`)
    }
  }
  if (config?.android?.package !== APP_ID) {
    problems.push(`Android app id is ${config?.android?.package}, expected ${APP_ID}`)
  }
  report.push(`Android app id: ${config?.android?.package}`)

  // iPhone
  const infoPlist = results?.ios?.infoPlist
  if (!isObject(infoPlist) || Object.keys(infoPlist).length === 0) {
    problems.push('the iPhone settings (infoPlist) are missing from the answer')
  } else {
    const keys = Object.keys(infoPlist)
    if (keys.includes('UIBackgroundModes')) {
      problems.push(`iPhone background modes are set: UIBackgroundModes = ${JSON.stringify(infoPlist.UIBackgroundModes)}`)
    } else {
      report.push('iPhone background modes: none')
    }
    for (const key of keys.filter(name => /^NS(Location|Motion)/.test(name) && name !== IOS_LOCATION_KEY)) {
      problems.push(`iPhone position or motion text that is not allowed is set: ${key}`)
    }
    const reason = infoPlist[IOS_LOCATION_KEY]
    if (typeof reason !== 'string' || !reason.includes('trip screen is open')) {
      problems.push(`${IOS_LOCATION_KEY} has to say that the position is used while the trip screen is open`)
    }
    const usage = keys.filter(name => /^NS.*UsageDescription$/.test(name))
    report.push(`iPhone usage texts (${usage.length}): ${usage.join(', ') || 'none'}`)
  }
  if (config?.ios?.bundleIdentifier !== APP_ID) {
    problems.push(`iPhone app id is ${config?.ios?.bundleIdentifier}, expected ${APP_ID}`)
  }
  report.push(`iPhone app id: ${config?.ios?.bundleIdentifier}`)

  return { problems, report }
}

let outcome
try {
  outcome = check(introspect())
} catch (error) {
  outcome = { problems: [error.message], report: [] }
}

if (outcome.problems.length > 0) {
  console.error('FAIL permissions')
  for (const problem of outcome.problems) console.error(`  - ${problem}`)
  for (const line of outcome.report) console.error(`  ${line}`)
  process.exit(1)
}

console.log('OK permissions')
for (const line of outcome.report) console.log(`  ${line}`)
