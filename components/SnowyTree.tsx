/**
 * Seasonal mark next to the header wordmark: a small snow-covered fir with a
 * gold star. Decorative only (aria-hidden); remove the <SnowyTree /> line in
 * Nav.tsx after the holidays.
 */
export default function SnowyTree({ className = '' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 30"
      width="22"
      height="28"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      {/* trunk */}
      <rect x="10.5" y="25" width="3" height="4" rx="0.5" fill="#6B4A2E" />
      {/* fir tiers, bottom to top */}
      <path d="M2 26 L12 14 L22 26 Z" fill="#24493A" />
      <path d="M4.5 19.5 L12 9.5 L19.5 19.5 Z" fill="#2B5644" />
      <path d="M7 13.5 L12 6 L17 13.5 Z" fill="#33644F" />
      {/* snow caps */}
      <path d="M12 14 L8.2 18.6 Q10 17.6 11 18.6 Q12.5 17.2 14 18.4 Q15 17.4 15.8 18.6 Z" fill="#F4F1EA" />
      <path d="M12 9.5 L9.2 13.2 Q10.6 12.4 11.4 13.3 Q12.6 12.1 13.8 13.1 Q14.4 12.5 14.8 13.2 Z" fill="#F4F1EA" />
      <path d="M12 6 L10 9 Q11 8.4 12 9 Q13 8.4 14 9 Z" fill="#F4F1EA" />
      <path d="M2 26 Q7 24.4 12 25.6 Q17 24.4 22 26 Q17 27.2 12 26.6 Q7 27.2 2 26 Z" fill="#F4F1EA" />
      {/* gold star */}
      <path
        d="M12 0.6 L13.1 3.3 L16 3.5 L13.8 5.3 L14.5 8.1 L12 6.6 L9.5 8.1 L10.2 5.3 L8 3.5 L10.9 3.3 Z"
        fill="var(--copper, #BFA06A)"
      />
    </svg>
  )
}
