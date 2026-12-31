// Pure display helpers for the Outbox admin page (and the daily digest). English literals only,
// like every admin surface. No imports: safe to use from client components.

/** Human name of an outbox event type. Unknown types are shown as-is. */
export function outboxEventLabel(eventType: string): string {
  if (eventType.startsWith('lead.')) return 'Lead'
  switch (eventType) {
    case 'sync.booking':
      return 'Booking sync'
    case 'sync.signup':
      return 'Signup sync'
    case 'sync.espo':
      return 'EspoCRM update'
    case 'sync.chatwoot':
      return 'Chatwoot update'
    case 'erase.person':
      return 'Erasure'
    case 'hook.chat_intake':
      return 'Chat intake'
    case 'hook.chat_resolve':
      return 'Chat resolved'
    case 'hook.chat_label':
      return 'Chat no-lead label'
    case 'hook.chat_contact':
      return 'Chatwoot contact edit'
    case 'hook.espo_contact':
      return 'EspoCRM contact edit'
    case 'alert.no_show':
      return 'No-show alert'
    case 'alert.custom_tour':
      return 'Custom tour alert'
    case 'alert.contact_inquiry':
      return 'Contact form to Chatwoot'
    case 'alert.change_request':
      return 'Change request to Chatwoot'
    case 'alert.driver_deletion':
      return 'Driver account deletion'
    case 'gnet.price':
      return 'GNet price'
    case 'gnet.push':
      return 'GNet push'
    default:
      return eventType
  }
}

const NETWORK_PREFIXES = ['crm_network', 'crm_timeout', 'cw_network', 'cw_timeout']

/** One-line explanation for a known last_error code; null for unknown or missing codes. */
export function outboxErrorHint(code: string | null): string | null {
  if (!code) return null
  if (code === 'crm_unconfigured' || code === 'chatwoot_unconfigured') {
    return 'Credentials are missing in Vercel settings.'
  }
  if (code === 'cw_ambiguous') {
    return 'Chatwoot has several matching contacts. Merge them by hand, then retry.'
  }
  if (code === 'email_owned_elsewhere') {
    return 'This email already belongs to another person. Nothing was changed; merge or split them by hand on /admin/identities.'
  }
  if (code === 'hooks_off') {
    return 'Chat capture is switched off (no chat_hooks_start in the config). Nothing is wrong; switch it on when ready.'
  }
  if (code === 'contact_pending') {
    return 'The contact is still being created in the CRM. This retries automatically.'
  }
  if (code === 'cw_unprocessable') {
    return 'Chatwoot refused the change (for example a malformed value). Fix the field in Chatwoot or EspoCRM by hand.'
  }
  if (code === 'price_unavailable') {
    return 'Distance service did not answer after 5 tries; enter the partner price in the booking.'
  }
  if (code === 'no_waypoint') {
    return 'The partner sent no usable pickup or drop-off place, so no distance could be measured; enter the partner price in the booking.'
  }
  if (code === 'price_locked') {
    return 'The price was already agreed or confirmed, so nothing was changed. If the booking has no price, enter the partner price in the booking.'
  }
  if (code === 'reference_superseded') {
    return 'A newer partner change replaced this calculation. Nothing to do.'
  }
  if (code === 'push_exhausted') {
    return 'GNet did not accept the status after the first try and five retries. Use the re-send button on the booking.'
  }
  if (code === 'push_refused') {
    return 'GNet refused the cancellation. It will not be retried; check the reservation with GNet.'
  }
  if (code === 'push_failed' || code === 'push_busy') {
    return 'The status is retried automatically every minute.'
  }
  if (code.startsWith('mail_failed')) {
    return 'The mail to the office was not sent. The request is marked at the driver on /admin/drivers.'
  }
  if (code === 'unsupported_event') {
    return 'This event type is not handled. Ask for a code fix.'
  }
  if (NETWORK_PREFIXES.some((p) => code.startsWith(p)) || code.endsWith('_timeout')) {
    return 'The CRM server did not answer. It will retry automatically.'
  }
  return null
}
