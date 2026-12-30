// Where the rides are kept. On an iPhone the default folder of the database is
// in Documents, which iCloud copies; Library/Caches is not copied (D-12).

/** The folder in Library/Caches that belongs to the default one, or null when the default has another form. */
export function cachesFolder(defaultFolder: string): string | null {
  const match = /^(.*)\/Documents\/SQLite\/?$/.exec(defaultFolder)
  return match ? `${match[1]}/Library/Caches/SQLite` : null
}
