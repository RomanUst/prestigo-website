/**
 * Normalize the ChatGPT Ads pixel ID read from an env var. Same reason as
 * normalizeMetaPixelId: a stray newline or quote in the env value would break
 * the inline init script or the Conversions API URL. Only URL-safe ID
 * characters pass; anything else means "not configured".
 */
export function normalizeOpenAiPixelId(raw: string | undefined): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return /^[A-Za-z0-9_-]{6,64}$/.test(trimmed) ? trimmed : undefined
}
