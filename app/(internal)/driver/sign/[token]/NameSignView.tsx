'use client'

import { useEffect, useState, type CSSProperties } from 'react'

// The sign itself: light, the wordmark on top, the name as large as the screen allows, the site address at the bottom.
// The bar at the very bottom ("Send to tablet", "Hide buttons") is the only control; a tap on the sign brings it back.
const INK = '#16202A'
const GOLD = '#6F5224'
const PAPER = '#F7F4EF'
const LINE = '#D6CAB4'

const barButton: CSSProperties = {
  appearance: 'none',
  border: `1px solid ${LINE}`,
  background: '#FFFFFF',
  color: INK,
  borderRadius: 8,
  minHeight: 44,
  padding: '10px 16px',
  fontSize: 14,
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
}

/** Shorter text gets larger letters; the clamp keeps it readable on a phone and bounded on a tablet. */
function nameFontSize(text: string): string {
  const longest = Math.max(...text.split(/\s+/).map((w) => w.length), 1)
  const perChar = Math.min(18, Math.max(5, 110 / Math.max(longest, text.length / 2)))
  return `clamp(36px, ${perChar.toFixed(1)}vw, 220px)`
}

export default function NameSignView({ text }: { text: string | null }) {
  const [controls, setControls] = useState(true)
  const [panel, setPanel] = useState(false)
  const [message, setMessage] = useState('')

  // Keep the screen on while the sign is shown, where the browser allows it.
  useEffect(() => {
    if (!text) return
    let lock: { release: () => Promise<void> } | null = null
    let gone = false
    const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } }
    const take = () => {
      if (gone || document.visibilityState !== 'visible' || !nav.wakeLock) return
      nav.wakeLock.request('screen').then(
        (l) => {
          if (gone) void l.release().catch(() => {})
          else lock = l
        },
        () => {},
      )
    }
    take()
    document.addEventListener('visibilitychange', take)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', take)
      void lock?.release().catch(() => {})
    }
  }, [text])

  async function share() {
    const url = window.location.href
    setMessage('')
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: 'Name sign', url })
        return
      }
    } catch {
      // The driver closed the share sheet: nothing to say.
      return
    }
    await copy()
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setMessage('Link copied. Open it on the tablet.')
    } catch {
      setMessage('Copy the address of this page and open it on the tablet.')
    }
  }

  if (!text) {
    return (
      <main
        style={{
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: PAPER,
          color: INK,
          fontFamily: 'var(--font-montserrat), Arial, sans-serif',
          textAlign: 'center',
        }}
      >
        <p style={{ margin: 0, fontSize: 18, lineHeight: 1.5 }}>This name sign is not available.</p>
      </main>
    )
  }

  return (
    <main
      onClick={() => setControls(true)}
      style={{
        boxSizing: 'border-box',
        minHeight: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 24,
        padding: 'max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom))',
        background: PAPER,
        color: INK,
        fontFamily: 'var(--font-montserrat), Arial, sans-serif',
        textAlign: 'center',
      }}
    >
      <div
        aria-label="Prestigo"
        style={{
          fontFamily: "var(--font-cormorant), Georgia, 'Times New Roman', serif",
          fontSize: 'clamp(20px, 4vw, 44px)',
          letterSpacing: '0.3em',
          paddingLeft: '0.3em',
          lineHeight: 1,
        }}
      >
        PRESTIGO
      </div>

      <h1
        data-testid="name-sign-text"
        style={{
          margin: 0,
          flex: '1 1 auto',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: nameFontSize(text),
          fontWeight: 600,
          lineHeight: 1.1,
          overflowWrap: 'anywhere',
          maxWidth: '100%',
        }}
      >
        {text}
      </h1>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, width: '100%' }}>
        <div style={{ fontSize: 'clamp(14px, 2.4vw, 26px)', letterSpacing: '0.12em', color: GOLD }}>rideprestigo.com</div>

        {controls ? (
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, width: '100%', maxWidth: 520 }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
              <button type="button" style={barButton} onClick={() => setPanel((v) => !v)} aria-expanded={panel}>
                Send to tablet
              </button>
              <button
                type="button"
                style={barButton}
                onClick={() => {
                  setPanel(false)
                  setMessage('')
                  setControls(false)
                }}
              >
                Hide buttons
              </button>
            </div>
            {panel ? (
              <div
                style={{
                  boxSizing: 'border-box',
                  width: '100%',
                  border: `1px solid ${LINE}`,
                  borderRadius: 12,
                  background: '#FFFFFF',
                  padding: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                  fontSize: 14,
                  lineHeight: 1.5,
                }}
              >
                <p style={{ margin: 0 }}>
                  Send this page to the tablet and open it there. The link shows only this sign.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 12 }}>
                  <button type="button" style={barButton} onClick={() => void share()}>
                    Share link
                  </button>
                  <button type="button" style={barButton} onClick={() => void copy()}>
                    Copy link
                  </button>
                </div>
                <p role="status" aria-live="polite" style={{ margin: 0, minHeight: 21 }}>
                  {message}
                </p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </main>
  )
}
