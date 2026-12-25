import type { Metadata } from 'next'
import { loadNameSignByToken } from '@/lib/name-sign'
import NameSignView from './NameSignView'

// The name sign of one assignment (Backlog 999.15). A read-only page behind an unguessable link: it shows the text of
// the sign, the wordmark and the site address, and nothing else about the booking. Never indexed, never cached.
export const metadata: Metadata = {
  title: 'Name sign',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'

interface PageProps {
  params: Promise<{ token: string }>
}

export default async function NameSignPage({ params }: PageProps) {
  const { token } = await params
  const sign = await loadNameSignByToken(token)
  return <NameSignView text={sign?.text ?? null} />
}
