import GnetVehicleTypesPanel from '@/components/admin/gnet/GnetVehicleTypesPanel'

// Thin server page: no data access here. The panel loads the mappings through the admin API (plan 95-04).
export default function GnetVehicleTypesPage() {
  return <GnetVehicleTypesPanel />
}
