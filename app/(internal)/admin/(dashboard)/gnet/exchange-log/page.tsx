import AdminSectionBoundary from '@/components/admin/AdminSectionBoundary'
import GnetExchangeLogPanel from '@/components/admin/gnet/GnetExchangeLogPanel'

// Thin server page: no data access here. The panel reads the log through the admin API (plan 100-22); the admin session
// is required by the dashboard layout and again by every one of those routes.
export default function GnetExchangeLogPage() {
  return (
    <AdminSectionBoundary>
      <GnetExchangeLogPanel />
    </AdminSectionBoundary>
  )
}
