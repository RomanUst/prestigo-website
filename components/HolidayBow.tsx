/**
 * Seasonal decoration: a large satin bow tied to the bottom edge of the header,
 * its ribbon tails hanging over the first block of every page and swaying
 * gently (sway disabled for prefers-reduced-motion, see globals.css).
 * Decorative only: aria-hidden, pointer-events:none so nothing underneath is
 * blocked. Remove the <HolidayBow /> line in Nav.tsx after the holidays.
 *
 * The knot centre sits at (80, 46) in the viewBox; the parent positions the
 * svg so that point lands on the header's bottom edge.
 */
export default function HolidayBow({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 160 230"
      aria-hidden="true"
      focusable="false"
      className={`pointer-events-none select-none ${className}`}
    >
      <defs>
        <linearGradient id="bow-satin" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#D8344B" />
          <stop offset="0.45" stopColor="#A8172D" />
          <stop offset="1" stopColor="#6E0A19" />
        </linearGradient>
        <linearGradient id="bow-satin-rev" x1="1" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#D8344B" />
          <stop offset="0.45" stopColor="#A8172D" />
          <stop offset="1" stopColor="#6E0A19" />
        </linearGradient>
        <linearGradient id="bow-tail" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8E1226" />
          <stop offset="0.5" stopColor="#B81F36" />
          <stop offset="1" stopColor="#7A0D1F" />
        </linearGradient>
        <linearGradient id="bow-knot" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#E04A5F" />
          <stop offset="1" stopColor="#8A1124" />
        </linearGradient>
        <filter id="bow-shadow" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="3" stdDeviation="3" floodColor="#000" floodOpacity="0.45" />
        </filter>
      </defs>

      <g filter="url(#bow-shadow)" stroke="#BFA06A" strokeWidth="1.1" strokeLinejoin="round">
        {/* ribbon tails — sway around the knot */}
        <g className="holiday-bow-tails">
          <path
            d="M72 54 C64 92 58 128 48 162 C42 184 36 200 30 218 L46 208 L56 224 C62 196 68 170 74 142 C79 112 82 84 82 56 Z"
            fill="url(#bow-tail)"
          />
          <path
            d="M88 54 C96 92 102 128 112 162 C118 184 124 200 130 218 L114 208 L104 224 C98 196 92 170 86 142 C81 112 78 84 78 56 Z"
            fill="url(#bow-tail)"
          />
        </g>

        {/* loops */}
        <path d="M80 46 C62 12 18 2 10 26 C4 46 30 64 80 46 Z" fill="url(#bow-satin)" />
        <path d="M80 46 C98 12 142 2 150 26 C156 46 130 64 80 46 Z" fill="url(#bow-satin-rev)" />

        {/* inner fold shading */}
        <path d="M80 46 C64 28 36 22 30 32 C28 42 50 50 80 46 Z" fill="#6E0A19" fillOpacity="0.55" stroke="none" />
        <path d="M80 46 C96 28 124 22 130 32 C132 42 110 50 80 46 Z" fill="#6E0A19" fillOpacity="0.55" stroke="none" />

        {/* satin highlights */}
        <path d="M22 20 C34 12 52 16 64 28" fill="none" stroke="#F2A0AC" strokeOpacity="0.7" strokeWidth="2" strokeLinecap="round" />
        <path d="M138 20 C126 12 108 16 96 28" fill="none" stroke="#F2A0AC" strokeOpacity="0.5" strokeWidth="2" strokeLinecap="round" />

        {/* knot */}
        <rect x="68" y="33" width="24" height="27" rx="8" fill="url(#bow-knot)" />
        <path d="M72 40 C76 37 84 37 88 40" fill="none" stroke="#F2A0AC" strokeOpacity="0.7" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </svg>
  )
}
