// Placeholder of the RED commit of plan 104-08: the readers answer "not demo" and the sentence is empty.
type ServiceClient = { from: (table: string) => unknown }

export const DEMO_DRIVER_RULE_MESSAGE: string = ''

export async function loadBookingIsDemo(supabase: ServiceClient, bookingId: string): Promise<boolean> {
  void supabase
  void bookingId
  return false
}

export async function loadDriverIsDemo(supabase: ServiceClient, driverId: string): Promise<boolean> {
  void supabase
  void driverId
  return false
}
