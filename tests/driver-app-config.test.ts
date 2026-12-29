// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * Phase 103 (FND-02, D-04, D-05, D-10): the settings of the driver app that a
 * later edit must not lose unnoticed. The app's files are read from disk as
 * JSON and never imported, so the app stays out of the site's type check.
 *
 * The list of plugins is not pinned on purpose: later plans add their own
 * (crash reporting, for one). Only the forbidden kinds are named here.
 */

const ROOT = path.resolve(__dirname, '..')
const APP_ID = 'com.rideprestigo.driver'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
type JsonObject = { [key: string]: Json }

function readJson(file: string): JsonObject {
  const value: Json = JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'))
  if (!isObject(value)) throw new Error(`${file} is not a JSON object`)
  return value
}

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function obj(parent: JsonObject, key: string): JsonObject {
  const value = parent[key]
  if (!isObject(value)) throw new Error(`"${key}" is missing or not an object`)
  return value
}

function list(value: Json | undefined): Json[] {
  return Array.isArray(value) ? value : []
}

// Every key of a JSON value, at any depth.
function keysDeep(value: Json): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep)
  if (!isObject(value)) return []
  return Object.entries(value).flatMap(([key, inner]) => [key, ...keysDeep(inner)])
}

// Release 1 has no position in the background, no map, no notifications and
// no over-the-air updates (D-04, D-05). A package of one of these kinds is
// found by its name.
const FORBIDDEN_WORDS = ['location', 'task-manager', 'notifications', 'maps', 'updates', 'background']

function forbiddenIn(names: string[]): string[] {
  return names.filter(name => FORBIDDEN_WORDS.some(word => name.toLowerCase().includes(word)))
}

// A plugin entry is a name or [name, options].
function pluginNames(plugins: Json | undefined): string[] {
  return list(plugins).map(entry => {
    const name = Array.isArray(entry) ? entry[0] : entry
    if (typeof name !== 'string') throw new Error(`plugin entry without a name: ${JSON.stringify(entry)}`)
    return name
  })
}

const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']

function dependencyNames(pkg: JsonObject): string[] {
  return DEPENDENCY_FIELDS.flatMap(field => {
    const group = pkg[field]
    return isObject(group) ? Object.keys(group) : []
  })
}

// A build profile with the values it inherits through "extends".
function profile(build: JsonObject, name: string, seen: string[] = []): JsonObject {
  if (seen.includes(name)) throw new Error(`profile loop: ${[...seen, name].join(' > ')}`)
  const own = obj(build, name)
  const parent = own.extends
  if (typeof parent !== 'string') return own
  return { ...profile(build, parent, [...seen, name]), ...own }
}

const appJson = readJson('apps/driver/app.json')
const expo = obj(appJson, 'expo')
const easJson = readJson('apps/driver/eas.json')
const appPkg = readJson('apps/driver/package.json')
const sitePkg = readJson('package.json')

describe('driver app: app.json', () => {
  it('has the same app id on iPhone and Android', () => {
    expect(obj(expo, 'ios').bundleIdentifier).toBe(APP_ID)
    expect(obj(expo, 'android').package).toBe(APP_ID)
  })

  it('blocks the three Android permissions the app never needs', () => {
    const blocked = list(obj(expo, 'android').blockedPermissions)
    for (const name of ['SYSTEM_ALERT_WINDOW', 'READ_EXTERNAL_STORAGE', 'WRITE_EXTERNAL_STORAGE']) {
      expect(blocked).toContain(`android.permission.${name}`)
    }
  })

  it('declares no own encryption and no tablet layout', () => {
    const ios = obj(expo, 'ios')
    expect(obj(ios, 'config').usesNonExemptEncryption).toBe(false)
    expect(ios.supportsTablet).toBe(false)
  })

  it('has no background mode and no position key anywhere (D-04)', () => {
    const bad = keysDeep(appJson).filter(key => key === 'UIBackgroundModes' || key.startsWith('NSLocation'))
    expect(bad, `keys that must not be in app.json: ${bad.join(', ')}`).toEqual([])
  })

  it('asks for no Android position or background permission (D-04)', () => {
    const asked = list(obj(expo, 'android').permissions).map(String)
    const bad = asked.filter(name => /LOCATION|FOREGROUND_SERVICE|BACKGROUND/i.test(name))
    expect(bad, `permissions that must not be asked: ${bad.join(', ')}`).toEqual([])
  })

  it('has no plugin of a forbidden kind (D-04, D-05)', () => {
    const names = pluginNames(expo.plugins)
    expect(names).toContain('expo-router')
    const bad = forbiddenIn(names)
    expect(bad, `forbidden plugins: ${bad.join(', ')}`).toEqual([])
  })

  it('the forbidden list catches what it is meant to catch', () => {
    const wanted = [
      'expo-location',
      'expo-task-manager',
      'expo-notifications',
      'react-native-maps',
      'expo-maps',
      'expo-updates',
      'expo-background-task',
      '@react-native-community/geolocation',
    ]
    expect(forbiddenIn(wanted)).toEqual(wanted)
    expect(pluginNames([['expo-location', { isIosBackgroundLocationEnabled: true }], 'expo-router'])).toEqual([
      'expo-location',
      'expo-router',
    ])
    expect(forbiddenIn(['expo-router', 'expo-application', '@sentry/react-native/expo', 'expo-dev-client'])).toEqual([])
  })
})

describe('driver app: package.json', () => {
  it('has no dependency of a forbidden kind (D-04, D-05)', () => {
    const names = dependencyNames(appPkg)
    expect(names).toContain('expo')
    const bad = forbiddenIn(names)
    expect(bad, `forbidden packages: ${bad.join(', ')}`).toEqual([])
  })

  it('pins zod to one exact version, the same as the site (D-10)', () => {
    const appZod = obj(appPkg, 'dependencies').zod
    expect(appZod).toMatch(/^\d+\.\d+\.\d+$/)
    expect(appZod).toBe(obj(sitePkg, 'dependencies').zod)
  })

  it('is not a workspace, and neither is the site (D-10)', () => {
    expect(Object.keys(appPkg)).not.toContain('workspaces')
    expect(Object.keys(sitePkg)).not.toContain('workspaces')
  })

  it('has its own lockfile', () => {
    expect(existsSync(path.join(ROOT, 'apps/driver/package-lock.json'))).toBe(true)
  })
})

describe('driver app: eas.json', () => {
  const cli = obj(easJson, 'cli')
  const build = obj(easJson, 'build')

  it('builds only from committed files and keeps build numbers on the build service', () => {
    expect(cli.requireCommit).toBe(true)
    expect(cli.appVersionSource).toBe('remote')
  })

  it('gives every build profile the same Node version and build image', () => {
    const names = Object.keys(build).filter(name => name !== 'base')
    expect(names).toEqual(expect.arrayContaining(['development', 'preview', 'production']))
    for (const name of names) {
      const resolved = profile(build, name)
      expect(resolved.node, `node of profile ${name}`).toBe('24.14.1')
      expect(resolved.image, `image of profile ${name}`).toBe('sdk-58')
    }
  })

  it('production counts the build number up and is not a development build', () => {
    const production = profile(build, 'production')
    expect(production.autoIncrement).toBe(true)
    expect(Object.keys(production)).not.toContain('developmentClient')
  })
})
