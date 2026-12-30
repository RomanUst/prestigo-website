import { NextResponse } from 'next/server'
import type { DriverStep } from '@/lib/booking-status'

export interface AppStep {
  kind: 'step' | 'request_no_show'
  step: DriverStep | null
  tappedAt: string
  receivedAt: string
}

export async function GET(_request: Request, _context: { params: Promise<{ id: string }> }) {
  return NextResponse.json({ steps: [] as AppStep[] })
}
