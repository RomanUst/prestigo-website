// app.json holds every setting. This file adds the one thing that is not in the
// repository: the Firebase file for alerts on Android. The build service keeps
// it as a file variable and gives its place in GOOGLE_SERVICES_JSON.
// Without it the app works, but an Android phone gets no push token.
module.exports = ({ config }) => {
  const file = process.env.GOOGLE_SERVICES_JSON
  return file ? { ...config, android: { ...config.android, googleServicesFile: file } } : config
}
