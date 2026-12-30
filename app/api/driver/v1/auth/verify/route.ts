import { NextResponse } from 'next/server'

// Phase 104 plan 104-03: placeholder while the end-to-end test is red.
export const dynamic = 'force-dynamic'

export async function POST(_request: Request) {
  return NextResponse.json({ error: 'not_implemented' }, { status: 501 })
}
