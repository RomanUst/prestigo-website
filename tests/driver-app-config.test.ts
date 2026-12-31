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
const APP_ID = 'com.rideprestigo.chauffeur'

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

// Release 1 has no position in the background, no map and no over-the-air
// updates (D-04, D-05). A package of one of these kinds is
// found by its name. Since Phase 105 the app reads the position while it is in
// use, and since Phase 106 it gets alerts: these two are allowed by their full
// names, and their options are pinned.
const LOCATION_PACKAGE = 'expo-location'
const ALERTS_PACKAGE = 'expo-notifications'
const ALLOWED = [LOCATION_PACKAGE, ALERTS_PACKAGE]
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
  // Like the build service: the platform blocks are merged key by key, so a
  // profile that sets android.buildType keeps the parent's android.image.
  const base = profile(build, parent, [...seen, name])
  const merged: JsonObject = { ...base, ...own }
  for (const platform of ['android', 'ios']) {
    if (platform in base || platform in own) {
      merged[platform] = { ...platformBlock(base, platform), ...platformBlock(own, platform) }
    }
  }
  return merged
}

function platformBlock(source: JsonObject, platform: string): JsonObject {
  return platform in source ? obj(source, platform) : {}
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
    const bad = forbiddenIn(names).filter(name => !ALLOWED.includes(name))
    expect(bad, `forbidden plugins: ${bad.join(', ')}`).toEqual([])
  })

  it('asks for the position only while the app is in use (D-04)', () => {
    const entry = list(expo.plugins).find(plugin => Array.isArray(plugin) && plugin[0] === LOCATION_PACKAGE)
    const { locationWhenInUsePermission: reason, ...switches } = (entry as [string, JsonObject])[1]
    expect(reason).toContain('while the trip screen is open')
    expect(switches).toEqual({
      locationAlwaysAndWhenInUsePermission: false,
      locationAlwaysPermission: false,
      locationFullAccuracyPermission: false,
      motionUsagePermission: false,
      isIosBackgroundLocationEnabled: false,
      isAndroidBackgroundLocationEnabled: false,
      isAndroidForegroundServiceEnabled: false,
      isAndroidMotionActivityEnabled: false,
    })
  })

  it('says why it needs the camera and the microphone: without the texts the iPhone closes the app', () => {
    const texts = obj(obj(expo, 'ios'), 'infoPlist')
    expect(Object.keys(texts).sort()).toEqual(['NSCameraUsageDescription', 'NSMicrophoneUsageDescription'])
    for (const text of Object.values(texts)) expect(text).toContain('to send to the office in the chat')
  })

  it('gets alerts that the phone itself shows: nothing runs in the background or after a restart', () => {
    const entry = list(expo.plugins).find(plugin => Array.isArray(plugin) && plugin[0] === ALERTS_PACKAGE)
    const options = (entry as [string, JsonObject])[1]
    expect(options.enableBackgroundRemoteNotifications).toBe(false)
    expect(pngHeader(appFile(options.icon))).toEqual({ width: 96, height: 96, colourType: 6 })
    expect(list(obj(expo, 'android').blockedPermissions)).toContain('android.permission.RECEIVE_BOOT_COMPLETED')
  })

  it('takes the Firebase file from the build service only, and changes nothing else', () => {
    expect(JSON.stringify(appJson)).not.toMatch(/googleServicesFile/i)
    const code = readFileSync(path.join(ROOT, 'apps/driver/app.config.js'), 'utf8')
    const holder = { exports: (_given: { config: JsonObject }): JsonObject => ({}) }
    const run = (env: Record<string, string>) => {
      new Function('module', 'process', code)(holder, { env })
      return holder.exports({ config: expo })
    }
    expect(run({})).toEqual(expo)
    expect(run({ GOOGLE_SERVICES_JSON: '/tmp/file.json' })).toEqual({
      ...expo, android: { ...obj(expo, 'android'), googleServicesFile: '/tmp/file.json' },
    })
  })

  it('keeps the rides on the phone out of the Android backup, and has one light look', () => {
    expect(obj(expo, 'android').allowBackup).toBe(false)
    expect(expo.userInterfaceStyle).toBe('light')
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
    const bad = forbiddenIn(names).filter(name => !ALLOWED.includes(name))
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

  it('holds the web view at the version the Expo SDK was made for', () => {
    expect(obj(appPkg, 'dependencies')['react-native-webview']).toBe('14.0.1')
  })

  it('has its own lockfile', () => {
    expect(existsSync(path.join(ROOT, 'apps/driver/package-lock.json'))).toBe(true)
  })
})

// Packages with native code that nobody lists by hand come in as peers, and npm
// takes their newest version. `expo install --check` looks at direct packages
// only, so a mismatch shows up first as a failed cloud build (2026-12-30:
// react-native-worklets 0.15.0 with an SDK made for 0.13.3).
describe('driver app: versions the Expo SDK was made for', () => {
  const NATIVE_PEERS: Record<string, string> = {
    'react-native-gesture-handler': '3.3.0',
    'react-native-reanimated': '4.7.1',
    'react-native-worklets': '0.13.3',
  }
  const locked = obj(readJson('apps/driver/package-lock.json'), 'packages')

  it.each(Object.entries(NATIVE_PEERS))('%s is held at %s', (name, version) => {
    expect(obj(appPkg, 'overrides')[name]).toBe(version)
    const copies = Object.keys(locked).filter(key => key.endsWith(`node_modules/${name}`))
    expect(copies).toEqual([`node_modules/${name}`])
    expect(obj(locked, copies[0]).version).toBe(version)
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
      // The build service takes the image per platform only: a profile-level
      // "image" makes eas.json invalid ("build.base.image" is not allowed).
      expect(Object.keys(resolved), `profile ${name}`).not.toContain('image')
      for (const platform of ['android', 'ios']) {
        expect(platformBlock(resolved, platform).image, `${platform} image of profile ${name}`).toBe('sdk-58')
      }
    }
  })

  it('production counts the build number up and is not a development build', () => {
    const production = profile(build, 'production')
    expect(production.autoIncrement).toBe(true)
    expect(Object.keys(production)).not.toContain('developmentClient')
  })

  it('a store build talks to the live site, every other build to staging', () => {
    const address = (name: string) => obj(profile(build, name), 'env').EXPO_PUBLIC_DRIVER_API_URL
    expect(address('production')).toBe('https://rideprestigo.com')
    for (const name of ['development', 'preview']) {
      expect(address(name), name).toMatch(/^https:\/\/[a-z0-9.-]*staging[a-z0-9.-]*$/)
    }
    // Any other profile that names an address names a staging one.
    for (const name of Object.keys(build).filter(n => n !== 'production')) {
      const env = profile(build, name).env
      if (!isObject(env) || env.EXPO_PUBLIC_DRIVER_API_URL === undefined) continue
      expect(env.EXPO_PUBLIC_DRIVER_API_URL, name).toMatch(/^https:\/\/[a-z0-9.-]*staging[a-z0-9.-]*$/)
    }
  })
})

// The first bytes of a PNG file: an 8 byte signature, then the IHDR block with
// width and height (4 bytes each, from byte 16) and the colour type (byte 25).
// Colour type 2 is RGB without an alpha channel, 6 is RGB with one.
type PngHeader = { width: number; height: number; colourType: number }

function pngHeader(file: string): PngHeader {
  const bytes = readFileSync(file)
  const signature = bytes.subarray(0, 8).toString('hex')
  if (signature !== '89504e470d0a1a0a' || bytes.subarray(12, 16).toString('latin1') !== 'IHDR') {
    throw new Error(`${file} is not a PNG file`)
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colourType: bytes[25] }
}

// A path written in app.json is relative to the app folder.
function appFile(value: Json | undefined): string {
  if (typeof value !== 'string' || !value.startsWith('./')) {
    throw new Error(`not a path inside the app folder: ${JSON.stringify(value)}`)
  }
  return path.join(ROOT, 'apps/driver', value)
}

describe('driver app: icon', () => {
  const adaptive = obj(obj(expo, 'android'), 'adaptiveIcon')

  it('app.json points to icon files that exist', () => {
    expect(expo.icon).toBe('./assets/icon.png')
    expect(adaptive.foregroundImage).toBe('./assets/adaptive-foreground.png')
    expect(existsSync(appFile(expo.icon))).toBe(true)
    expect(existsSync(appFile(adaptive.foregroundImage))).toBe(true)
  })

  it('the icon is 1024x1024 and has no alpha channel (Apple refuses transparency)', () => {
    expect(pngHeader(appFile(expo.icon))).toEqual({ width: 1024, height: 1024, colourType: 2 })
  })

  it('the Android foreground is 1024x1024 with a transparent ground, on the navy of the brand', () => {
    expect(pngHeader(appFile(adaptive.foregroundImage))).toEqual({ width: 1024, height: 1024, colourType: 6 })
    expect(adaptive.backgroundColor).toBe('#0F1D2C')
  })

  it('no icon key of app.json points outside the app folder or to another address', () => {
    const ios = obj(expo, 'ios')
    const android = obj(expo, 'android')
    const paths = [expo.icon, ios.icon, android.icon, adaptive.foregroundImage, adaptive.backgroundImage, adaptive.monochromeImage]
    for (const value of paths.filter(value => value !== undefined)) {
      expect(typeof value === 'string' && /^\.\/assets\/[a-z0-9-]+\.png$/.test(value), JSON.stringify(value)).toBe(true)
    }
  })
})

describe('driver app: privacy policy link (Google Play wants it inside the app)', () => {
  it('sign-in and the profile open the app section of the policy', () => {
    expect(readFileSync(appFile('./src/config.ts'), 'utf8')).toContain("PRIVACY_URL = 'https://rideprestigo.com/privacy#app'")
    for (const screen of ['sign-in.tsx', '(tabs)/you.tsx']) {
      const code = readFileSync(appFile(`./src/app/${screen}`), 'utf8')
      expect(code, screen).toMatch(/label=\{S\.common\.privacy\} onPress=\{\(\) => void openLink\(PRIVACY_URL\)\}/)
    }
  })
})
