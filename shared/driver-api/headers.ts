// Phase 104 (API-07): header names of the driver API, read by the site and sent or read by the app.
// Rules for everything under shared/: imports are relative or from 'zod' only.

// The app tells the server which build is talking. A missing or malformed value never refuses a request.
export const APP_PLATFORM_HEADER = 'x-prestigo-app-platform' as const
export const APP_VERSION_HEADER = 'x-prestigo-app-version' as const
export const APP_BUILD_HEADER = 'x-prestigo-app-build' as const

// The server tells every installed app the oldest version it still supports.
export const MIN_APP_IOS_HEADER = 'x-prestigo-min-app-ios' as const
export const MIN_APP_ANDROID_HEADER = 'x-prestigo-min-app-android' as const
