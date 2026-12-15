import GnetTabs from '@/components/admin/gnet/GnetTabs'

// Shell of the admin "GNet" section (D-10): heading, subtitle and the tab links. Later phases append tabs to GnetTabs.
// Server component with no data access: each tab page loads its own data through the admin API.
export default function GnetLayout({ children }: { children: React.ReactNode }) {
  return (
    <div>
      <h1
        style={{
          fontFamily: 'var(--admin-font-heading)',
          fontSize: 'var(--admin-fs-display)',
          fontWeight: 'var(--admin-fw-heading)',
          color: 'var(--admin-text)',
          lineHeight: 1.2,
          margin: 0,
        }}
      >
        GNet
      </h1>
      <p
        style={{
          fontFamily: 'var(--font-montserrat)',
          fontSize: 'var(--admin-fs-body)',
          fontWeight: 400,
          lineHeight: 1.5,
          color: 'var(--admin-text-muted)',
          margin: '4px 0 0',
        }}
      >
        Partner accounts and vehicle types for reservations that arrive from GNet.
      </p>
      <div style={{ marginTop: '24px' }}>
        <GnetTabs />
      </div>
      <div style={{ marginTop: '24px' }}>{children}</div>
    </div>
  )
}
