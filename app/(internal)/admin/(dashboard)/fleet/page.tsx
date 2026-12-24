import FleetTable from '@/components/admin/fleet/FleetTable'

// Phase 98 (D-03, STAT-05): the admin Fleet section. Thin server page with no data access: FleetTable loads the vehicles
// through the admin API. Vehicles are entered by hand; nothing is imported (D-04).
export default function FleetPage() {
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
        Fleet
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
        The cars you drive. Pick a default car on each driver, and a car for every trip.
      </p>
      <div style={{ marginTop: '24px' }}>
        <FleetTable />
      </div>
    </div>
  )
}
