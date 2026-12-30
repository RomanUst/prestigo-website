// Phase 104 plan 104-11 (API-08; O-2, O-3): the sign-in of the store reviewers. Placeholder of the RED step.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ServiceClient = { from: (table: string) => any; rpc: (name: string, args: Record<string, unknown>) => any }

export interface DemoCredentials {
  email: string
  code: string
}

export function demoCredentials(): DemoCredentials | null {
  return null
}

export function isDemoAddress(_email: string): boolean {
  return false
}

export async function verifyDemoCode(
  _supabase: ServiceClient,
  _input: { email: string; code: string },
): Promise<{ driverId: string } | null> {
  return null
}

export async function ensureDemoRides(_supabase: ServiceClient, _options: { full: boolean }): Promise<void> {}
