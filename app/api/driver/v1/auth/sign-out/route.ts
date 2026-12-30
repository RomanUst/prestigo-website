import { NextResponse } from 'next/server'

// Phase 104 plan 104-03: placeholder while the sign-out tests are red.
export const dynamic = 'force-dynamic'

export async function POST(_request: Request) {
  return NextResponse.json({ error: 'not_implemented' }, { status: 501 })
}
