'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// Tab links of the admin "GNet" section. These are route links (nav + aria-current), not an ARIA tablist:
// each tab is its own page.

const TABS = [
  { href: '/admin/gnet/partners', label: 'Partners' },
  { href: '/admin/gnet/vehicle-types', label: 'Vehicle types' },
  { href: '/admin/gnet/exchange-log', label: 'Exchange log' },
] as const

export default function GnetTabs() {
  const pathname = usePathname() ?? ''
  return (
    <nav
      aria-label="GNet sections"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '8px',
        borderBottom: '1px solid var(--admin-border)',
      }}
    >
      {TABS.map((tab) => {
        const active = pathname.startsWith(tab.href)
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            onMouseEnter={(e) => {
              if (!active) e.currentTarget.style.color = 'var(--admin-text)'
            }}
            onMouseLeave={(e) => {
              if (!active) e.currentTarget.style.color = 'var(--admin-text-muted)'
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              minHeight: '44px',
              padding: '0 16px',
              textDecoration: 'none',
              fontFamily: 'var(--font-montserrat)',
              fontSize: 'var(--admin-fs-body)',
              lineHeight: 1.5,
              fontWeight: active ? 'var(--admin-fw-strong)' : 400,
              color: active ? 'var(--admin-text)' : 'var(--admin-text-muted)',
              borderBottom: active ? '2px solid var(--admin-accent)' : '2px solid transparent',
              marginBottom: '-1px',
            }}
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}
