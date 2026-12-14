import GnetPartnersPanel from '@/components/admin/gnet/GnetPartnersPanel'

// Thin server page: no data access here. The panel loads partners through the admin API (plan 95-04).
export default function GnetPartnersPage() {
  return <GnetPartnersPanel />
}
