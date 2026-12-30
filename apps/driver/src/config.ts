// Fixed values of the app. Nothing here is secret.

// The site this build talks to, set per build in eas.json. Without it nothing
// can be loaded: the address below does not exist anywhere.
export const API_ADDRESS = process.env.EXPO_PUBLIC_DRIVER_API_URL || 'https://not-set.invalid'

// The section of the site's privacy policy that covers this app.
// Google Play wants the policy to be reachable from inside the app.
export const PRIVACY_URL = 'https://rideprestigo.com/privacy#app'

// The number of the office, the same as in the site's lib/contact-channels.ts;
// a test holds the two equal.
export const OFFICE_PHONE = '+420725986855'
export const OFFICE_PHONE_DISPLAY = OFFICE_PHONE.replace(/^(\+\d{3})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4')
export const OFFICE_TEL_URL = `tel:${OFFICE_PHONE}`

// The app's page in Google Play. The iPhone link is not known until the app is
// in the App Store (Phase 107): until then the update screen says to use the
// office's link.
export const STORE_URL: { ios: string | null; android: string | null } = {
  ios: null,
  android: 'https://play.google.com/store/apps/details?id=com.rideprestigo.chauffeur',
}
