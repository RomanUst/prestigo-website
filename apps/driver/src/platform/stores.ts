// Where the app keeps things on the phone (D-11, D-12).
import * as SecureStore from 'expo-secure-store'
import { defaultDatabaseDirectory, openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite'
import Storage from 'expo-sqlite/kv-store'
import { Platform } from 'react-native'

import { cachesFolder } from '@/core/folders'
import type { ListedTextStore, TextStore } from '@/core/ports'

// Readable after the first unlock, on this phone only: not in a backup, not on the next phone.
const PROTECTED: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
}

/** The session and the actions that were not sent yet. */
export const secureStore: TextStore = {
  get: key => SecureStore.getItemAsync(key, PROTECTED),
  set: (key, value) => SecureStore.setItemAsync(key, value, PROTECTED),
  remove: key => SecureStore.deleteItemAsync(key, PROTECTED),
}

/** Holds nothing but the mark that the app was opened before. */
export const plainStore: TextStore = {
  get: key => Storage.getItemAsync(key),
  set: (key, value) => Storage.setItemAsync(key, value),
  async remove(key) {
    await Storage.removeItemAsync(key)
  },
}

/** The folder of the rides. On an iPhone the default one goes into iCloud, so without the other folder nothing is kept. */
function ridesFolder(): string | undefined {
  if (Platform.OS !== 'ios') return undefined
  const folder = cachesFolder(String(defaultDatabaseDirectory))
  if (folder === null) throw new Error('PD-RIDES-FOLDER')
  return folder
}

let opening: Promise<SQLiteDatabase> | null = null

function database(): Promise<SQLiteDatabase> {
  opening ??= (async () => {
    const db = await openDatabaseAsync('rides.db', {}, ridesFolder())
    // secure_delete: a deleted ride is overwritten, not only marked as free.
    await db.execAsync(
      'PRAGMA secure_delete = ON; CREATE TABLE IF NOT EXISTS texts (name TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);',
    )
    return db
  })().catch(error => {
    opening = null
    throw error
  })
  return opening
}

export const ridesTextStore: ListedTextStore = {
  async get(key) {
    const row = await (await database()).getFirstAsync<{ value: string }>('SELECT value FROM texts WHERE name = ?', key)
    return row?.value ?? null
  },
  async set(key, value) {
    await (await database()).runAsync('INSERT OR REPLACE INTO texts (name, value) VALUES (?, ?)', key, value)
  },
  async remove(key) {
    await (await database()).runAsync('DELETE FROM texts WHERE name = ?', key)
  },
  async keys() {
    const rows = await (await database()).getAllAsync<{ name: string }>('SELECT name FROM texts')
    return rows.map(row => row.name)
  },
}
