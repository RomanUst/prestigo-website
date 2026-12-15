import { redirect } from 'next/navigation'

// /admin/gnet has no content of its own: the Partners tab is the entry point.
export default function GnetIndexPage() {
  redirect('/admin/gnet/partners')
}
