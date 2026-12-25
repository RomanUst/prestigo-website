# infra/chatwoot - Chatwoot configuration as code

Everything that configures the live Chatwoot instance (`https://chat.rideprestigo.com`,
account 1) lives here as JSON, and `sync.mjs` applies it. Git is the source of
truth (D-18): an edit made only in the Chatwoot UI is drift, and the next sync
will overwrite it for every resource listed below. The VPS side of Chatwoot
(compose, backups, smoke checks) is documented under `infra/vps/`.

## What lives here

| Path | Purpose |
|------|---------|
| `account.json` | Account-level settings (support email) |
| `labels.json` | The 11 labels: `ch-*` channel labels and topic labels |
| `teams.json` | Bookings and B2B teams (owner is a member) |
| `custom-attributes.json` | Conversation and contact attribute definitions |
| `canned-responses/*.json` | Canned responses, one short code per `<topic>-<locale>` |
| `inboxes.json` | The Website widget inbox (full config) and the owner-made inboxes (non-secret settings only) |
| `email-layouts/signature.html` | Template that adds the operator's signature to every reply from the info@ and bookings@ inboxes |
| `automation-rules.json` | Channel rules, one keyword rule per keyword, label routing |
| `telegram/` | Telegram bot profile (name, description) helper |
| `lib/client.mjs` | Shared API client (token handling, redaction) |
| `sync.mjs` | Idempotent config sync |
| `inspect.mjs` | Read-only views of the live instance |
| `webhooks.json` | The one account webhook to the site receiver (URL and four subscriptions) |
| `webhook.mjs` | Applies `webhooks.json`, hands over the signing secret through a pipe, rotates it, probes the live receiver |
| `dashboard-apps.json` | The "Bookings" Dashboard App (conversation sidebar tab): one frame item, URL without query or secret |

Templates must stay price-free. Canned responses are sent to customers verbatim,
so a baked-in amount would go stale and could contradict the real charge. The
pre-commit hook (`.husky/pre-commit`) fails the commit when any `.json` or `.md`
under this directory contains a currency symbol or code. Say "your fixed quote"
or point to the booking page instead of naming an amount.

## Running sync

```bash
node infra/chatwoot/sync.mjs --dry-run      # always first: prints the plan, issues GET requests only
node infra/chatwoot/sync.mjs                # apply
node infra/chatwoot/sync.mjs --only labels,canned
```

Output is one line per resource (`create/update/unchanged/skipped/deleted`) and a
summary. A second run right after a real run must show `create=0 update=0`. The
`skipped` count is the channel rules whose inbox does not exist yet: re-run sync
after the owner creates each inbox (the two email inboxes, later channels).
Only automation rules named `topic:*` are ever deleted; rules made by hand in the
UI are never touched.

## Email signature

The Chatwoot mobile app cannot add a signature, so the server does it. Sync takes the message signature from the
profile of the API token owner, puts it into `email-layouts/signature.html` and stores the result as the `branded_email_layout` of each managed inbox that names it in `email_layout` (info@ and bookings@). It is a
built-in Chatwoot feature: no patched files, nothing to redo on an upgrade. WhatsApp, Telegram and the website chat
are not affected.

The account feature flag `branded_email_templates` is off by default. Turn it on once; the command must print `true`:

```bash
ssh prestigo-vps "cd /opt/prestigo/chatwoot && sudo docker compose exec -T rails bundle exec rails runner 'puts Account.find(1).enable_features!(:branded_email_templates)'"
```

Then, from the workstation:

```bash
node infra/chatwoot/sync.mjs --dry-run --only inboxes
node infra/chatwoot/sync.mjs --only inboxes
```

- While the flag is off, sync prints `skipped: inbox ... email layout` and writes nothing.
- Replies from the browser already carry the signature. The layout recognises its image and does not add a second one.
- After changing the signature in the Chatwoot profile, run sync again. The signature must contain an image.
- Replies from the phone show without the signature inside Chatwoot; it is added when the email is sent.
- Conversation transcripts emailed from these inboxes carry it too.
- `{{ content_for_layout }}` must stay in the file: Chatwoot puts the reply there and rejects a layout without it.
- To remove it: save an empty `branded_email_layout` on the inbox through the API, or turn the flag off with
  `disable_features!`. Deleting `email_layout` from `inboxes.json` alone leaves the live signature in place.

## Dashboard Apps

`dashboard-apps.json` declares the one Dashboard App, "Bookings": a read-only booking history panel in the
conversation sidebar (Phase 84). `sync.mjs` registers it as the `dashboardApps` resource, matched by title. It
creates or updates that app only and never deletes; apps made by hand in the UI are left alone. The administrator
token is required to create or change it.

```bash
node infra/chatwoot/sync.mjs --dry-run --only dashboardApps    # GET requests only
node infra/chatwoot/sync.mjs --only dashboardApps              # apply
```

The frame URL must stay free of query string, fragment and secrets. Operator setup (personal token, revocation),
troubleshooting and the go-live checklist: [infra/vps/runbooks/chatwoot-dashboard-app.md](../vps/runbooks/chatwoot-dashboard-app.md).

## Running inspect

All modes are read-only (GET only). Exit 0 ok, 1 expectation failed, 2 API or config error.

```bash
node infra/chatwoot/inspect.mjs --status
node infra/chatwoot/inspect.mjs --activity [--since ISO] [--limit N]
node infra/chatwoot/inspect.mjs --report --since ISO [--until ISO]
node infra/chatwoot/inspect.mjs --contact <email> --expect-identifier <uuid>
```

- `--status` prints label, team, attribute, canned and automation counts, the
  Website inbox key settings (`hmac_mandatory`, reply time, widget colour,
  whether the pre-chat email is required) and present or missing for every
  managed inbox.
- `--activity` prints one line per recent conversation: inbox, id, status,
  labels, whether the assignee is the owner, team and the status of the last
  outgoing message. Never names, emails or message bodies.
- `--report` prints conversations, average first response time and average
  resolution time per inbox and per `ch-*` label from Chatwoot's native reports
  API (INBOX-06). It uses `GET /api/v2/accounts/{id}/summary_reports/{inbox|label}`
  and falls back to `reports/summary` per entity if that path is missing.
  Averages are seconds; `null` means Chatwoot has no average yet.
- `--contact` prints only `contact_found` and `identifier_matches`, so an
  identity-validated widget contact can be checked without exposing the contact.
- `--print website-token|hmac-token` writes one Website inbox value to stdout and
  refuses to run when stdout is a terminal. It exists only to feed a pipe (see
  rotation below).

## WhatsApp tooling (Phase 78)

Three scripts cover the WhatsApp Cloud API channel (a manual Chatwoot inbox on a
dedicated number). None of them prints a credential: output is fixed `key=value`
lines, enums, counts and booleans. Meta values come from environment variables or
`~/.config/prestigo/meta-whatsapp.env` (mode 600): `META_WA_SYSTEM_USER_TOKEN`,
`META_WA_APP_SECRET`, `META_WA_WABA_ID`, `META_WA_PHONE_NUMBER_ID`, optional
`META_WA_GRAPH_VERSION`. The Chatwoot admin token comes from
`~/.config/prestigo/chatwoot-api.env` as for `sync.mjs`. Exit codes: 0 ok, 1
expectation failed or refused, 2 API or config error.

```bash
node infra/chatwoot/whatsapp-templates.mjs --validate | --dry-run | --status | --only <key> | --allow-edit
node infra/chatwoot/inspect.mjs --whatsapp [--expect-connected]
node infra/chatwoot/whatsapp-channel.mjs --probe
node infra/chatwoot/whatsapp-channel.mjs --harden [--dry-run]
node infra/chatwoot/whatsapp-channel.mjs --sync-templates
node infra/chatwoot/whatsapp-channel.mjs --register-webhook
node infra/chatwoot/whatsapp-channel.mjs --number [--expect-e164 <+420 and 9 digits>] [--expect-currency <ISO code>]
node infra/chatwoot/whatsapp-channel.mjs --register
```

- `whatsapp-templates.mjs` keeps the message templates in git and creates,
  re-submits or reports them on Meta. It never deletes a template.
- `inspect.mjs --whatsapp` is the read-only health view of the channel.
- `whatsapp-channel.mjs --probe` sends three message-less webhook POSTs to the
  inbox's own webhook URL (unsigned, wrong signature, correct signature) and
  prints `verdict=enforced` only for 401, 401, 200. It creates no conversation.
- `--harden` writes `app_secret` into the inbox `provider_config` (the full
  existing hash is merged in memory, then re-read to prove `source`, `api_key` and
  `phone_number_id` are unchanged). Idempotent; `--dry-run` only reads. If the
  Chatwoot API refuses the write, the fallback is a rails runner in the Chatwoot
  rails container (see the runbook).
- `--sync-templates` and `--register-webhook` call the Chatwoot inbox endpoints of
  the same names; they are the recovery levers named in the runbook.
- `--number` prints the number's Meta status enums and whether it belongs to the
  WABA. `--expect-e164` prints `number_matches` without printing the number;
  `--expect-currency` checks the WABA billing currency (the code agreed with the
  owner is recorded in `infra/vps/runbooks/whatsapp.md`, "Owner onboarding
  checklist"; it is deliberately not written here).
- `--register` registers the number with the owner's own 6 digit two-step PIN. The
  PIN is only ever typed at the hidden prompt of this command, in the owner's own
  terminal: it refuses to run without a terminal, accepts no PIN argument, and
  never prints, logs or stores it. It reads the status first, does nothing when the
  number is already connected and makes at most one register call per run (Meta
  allows 10 per 72 hours).

## Token custody

No secret is ever committed, pasted into chat or written to a log. Names and
custody notes are listed (with empty values) in
`infra/vps/env/chatwoot-integration.env.example`, which also feeds the pre-commit
infra secret gate: a real value pasted next to one of these names in any tracked
file is blocked (`scripts/qa/secret_gate_probe.sh` proves it).

| Secret | Where the real value lives |
|--------|----------------------------|
| Chatwoot API token | Owner Mac, `~/.config/prestigo/chatwoot-api.env` (mode 600, also holds the base URL and account id). Read by `lib/client.mjs`; never a command-line argument. |
| Website widget HMAC secret | Chatwoot (Inboxes, Website, Configuration, Identity validation) and Vercel Production `CHATWOOT_WIDGET_HMAC_SECRET` (sensitive) |
| Website widget token | Public (shipped to browsers). Vercel Production `CHATWOOT_WEBSITE_TOKEN` |
| Chatwoot base URL | Not secret. Vercel Production `CHATWOOT_BASE_URL` |
| Telegram bot token | Owner Mac, `~/.config/prestigo/telegram-chat-bot.env` (mode 600) and inside the Chatwoot Telegram inbox |
| Inbound webhook signing secret | Chatwoot (generated there, account webhook) and Vercel Production `CHATWOOT_WEBHOOK_SECRET` (sensitive). Moved by a pipe only, see the inbound webhook section below |
| Previous inbound webhook secret | Vercel Production `CHATWOOT_WEBHOOK_SECRET_PREVIOUS` (sensitive), set only during a rotation |

The reverse proxy in front of Chatwoot drops request headers that contain an
underscore, so the API client sends `api-access-token` (hyphens), never
`api_access_token`. Do not use a raw `curl -H "api_access_token: ..."` against
production; it answers 401.

## Rotation

Rotate on suspicion of exposure, when a person with access leaves, and after any
incident. After each rotation run `node infra/chatwoot/inspect.mjs --status` to
confirm the API still answers.

**Chatwoot API token.** In Chatwoot open Profile settings, Access token, and
reset it. Put the new value in `~/.config/prestigo/chatwoot-api.env` (edit the
file in place, keep mode 600). Nothing else holds it. The old token stops working
immediately.

**Website HMAC secret.** Rotate it in Chatwoot (Inboxes, Website, Configuration,
Identity validation). If this Chatwoot version has no regenerate control there,
rotating means recreating the Website inbox (sync recreates it from the JSON, then
repeat this step) or an owner-run change on the VPS; confirm which applies before
you start. Then re-pipe the new value into Vercel without displaying it, and
redeploy so the identity route signs with the new secret:

```bash
vercel env rm CHATWOOT_WIDGET_HMAC_SECRET production --yes
node infra/chatwoot/inspect.mjs --print hmac-token | vercel env add CHATWOOT_WIDGET_HMAC_SECRET production --sensitive --yes
# then redeploy production (merge to main, or promote a fresh deployment)
```

Until the redeploy finishes, the identity route signs with the old secret and
Chatwoot rejects the identity, so do it in a quiet hour and check with
`inspect.mjs --contact` afterwards.

**Telegram bot token.** In Telegram, message BotFather with `/revoke`, choose the
bot and take the new token. Update the Telegram inbox in Chatwoot (Inboxes,
Telegram, Settings) and the local file `~/.config/prestigo/telegram-chat-bot.env`.
Send a test message to the bot and confirm it arrives in Chatwoot.

## Inbound webhook (Phase 83)

Chatwoot calls the site at `https://rideprestigo.com/api/webhooks/chatwoot` so a
conversation event can reach the CRM. The webhook is declared in `webhooks.json`
and applied by `webhook.mjs`; like everything else here, git is the source of
truth. It is an **account-level** webhook on purpose: in Chatwoot v4.18 only the
account webhook is signed (`X-Chatwoot-Signature`, HMAC-SHA256 over
`<X-Chatwoot-Timestamp>.<raw body>`). An API-inbox or agent-bot webhook is
unsigned and is never used. The URL is pinned to the canonical apex host
(`rideprestigo.com`): a host that redirects drops POST requests silently, so
`webhook.mjs` refuses any other host (`--allow-host` exists for tests only).

Subscriptions (all four are required):

| Event | Why |
|-------|-----|
| `message_created` | A new message in any conversation |
| `conversation_status_changed` | Open, resolved and snoozed transitions |
| `conversation_updated` | Needed for the no-lead label (D-20): a label change is delivered as this event, and the receiver filters for it |
| `contact_updated` | A contact edited in Chatwoot |

**Delivery is at most once.** Chatwoot never retries a failed account-webhook
delivery (a 5 second timeout, then the error is logged and dropped). A receiver
outage or a rejected request is a lost event; recovery is a replay from the
runbook (D-21), not a retry from Chatwoot.

Commands (all use the administrator token from `~/.config/prestigo/chatwoot-api.env`;
exit 0 ok, 1 refused or expectation failed, 2 API or config error):

```bash
node infra/chatwoot/webhook.mjs ensure          # create, update subscriptions, or unchanged (idempotent)
node infra/chatwoot/webhook.mjs list            # id, url, subscriptions (never the secret)
node infra/chatwoot/webhook.mjs delete <id>     # one webhook by numeric id
node infra/chatwoot/webhook.mjs rotate          # delete + recreate = a new secret (see the order below)
node infra/chatwoot/webhook.mjs probe           # live signed round trip against production
node infra/chatwoot/webhook.mjs --print secret  # the signing secret, only into a pipe
```

`ensure` finds the webhook by URL. Two webhooks with the same URL stop it with
`error=duplicate_webhooks`; delete one with `delete <id>`. Run it twice and the
second run must print `webhook=unchanged`.

**First setup.** Chatwoot generates the secret and no command prints it to a
terminal, a log or a file. Move it into Vercel with a pipe:

```bash
node infra/chatwoot/webhook.mjs ensure
node infra/chatwoot/webhook.mjs --print secret | vercel env add CHATWOOT_WEBHOOK_SECRET production --sensitive --yes
# then redeploy production (merge to main, or promote a fresh deployment)
node infra/chatwoot/webhook.mjs probe
```

`--print secret` refuses to run when stdout is a terminal, and it writes the value
without a trailing newline (a newline would become part of the stored value).

**Probe.** `probe` reads the secret itself and sends the production receiver
three synthetic requests, each a private outgoing note that the receiver ignores
(no database row is touched): correctly signed, the same signature over a changed
body, and a correctly signed request whose timestamp is 600 seconds old. It prints
`probe_status=<a>,<b>,<c>` and `verdict=ok` only for `200,401,401`. A redirect or a
wrong secret shows as a different first status. Run it after every deploy that
touches the receiver and after every rotation.

**Rotation.** Chatwoot has no rotate endpoint: `rotate` deletes the webhook and
creates it again, which generates a new secret. The receiver accepts
`CHATWOOT_WEBHOOK_SECRET` and `CHATWOOT_WEBHOOK_SECRET_PREVIOUS`, so keep the order:

1. Save the current secret as the previous one:
   `node infra/chatwoot/webhook.mjs --print secret | vercel env add CHATWOOT_WEBHOOK_SECRET_PREVIOUS production --sensitive --yes`
2. `node infra/chatwoot/webhook.mjs rotate` (prints the next steps, never a secret).
3. Replace the current one: `vercel env rm CHATWOOT_WEBHOOK_SECRET production --yes`, then
   `node infra/chatwoot/webhook.mjs --print secret | vercel env add CHATWOOT_WEBHOOK_SECRET production --sensitive --yes`.
4. Redeploy production, then run `node infra/chatwoot/webhook.mjs probe` until `verdict=ok`.
5. A day later remove the previous one: `vercel env rm CHATWOOT_WEBHOOK_SECRET_PREVIOUS production --yes`, and redeploy at the next release.

Chatwoot signs with the new secret from step 2, while Vercel keeps verifying with
the old one until the redeploy in step 4 is live. Deliveries in that window are
rejected and, because delivery is at most once, are not retried; keep steps 2 to 4
back to back in a quiet hour and recover anything missed from the runbook (D-21).

Names and custody notes for this secret and the EspoCRM webhook secrets are in
`infra/vps/env/inbound-webhooks.env.example`, which also feeds the pre-commit
infra secret gate.

## Adding a channel (Phases 78 and 79)

1. Add a `ch-<channel>` label to `labels.json` (same colour as the other `ch-*` labels).
2. Add the inbox to `inboxes.json` under `managed` (name, `channel_type`, non-secret
   settings). The owner creates the channel itself so credentials never touch git.
3. Add a `channelRules` entry to `automation-rules.json` (inbox, label, team) so new
   conversations are labelled and routed.
4. `node infra/chatwoot/sync.mjs --dry-run`, then `node infra/chatwoot/sync.mjs`,
   then `node infra/chatwoot/inspect.mjs --status` (the inbox must read `present`).
5. Extend the `ch-*` reporting check: `--report` picks up every `ch-*` label automatically.
