#!/usr/bin/env bash
# Phase 100 plan 100-25 (CERT-01, D-15): the test reservations of GNet's certification. Run it yourself in the
# Terminal panel:
#
#   bash scripts/gnet-test-purge.sh <supabase-project-url>
#
# It asks the database (gnet_test_purge_list, migration 119) which reservations a purge would remove, which are kept
# as evidence and which block a purge, prints them and removes nothing. The rules live in the database: this script
# only shows their answer.
#
# It asks for the service role key of the project, typed hidden. The key reaches curl through a config on its standard
# input, so it is never in a command line, a process list, the shell history, a file or the output. The address must be
# https://<project>.supabase.co.
#
# The reservations of the sender "gnettest" that exist today are on hold as certification evidence: they are listed as
# kept as evidence, and nothing here can change that.
#
# Exit status: 0 listed, 1 nothing was removed (refused, blocked or no usable answer), 2 wrong arguments.
set -euo pipefail
# No tracing and no automatic export: either one would copy the key somewhere it must not be.
set +x +a
export LC_ALL=C

NL=$'\n'

usage() {
  echo "Usage: bash scripts/gnet-test-purge.sh <supabase-project-url>" >&2
  exit 2
}

fail() {
  echo "$1 Nothing was removed." >&2
  exit 1
}

# No argument is ever repeated in a message: it could be a key pasted in the wrong place.
[ "$#" -eq 1 ] || usage
BASE_URL="${1%/}"
URL_RE='^https://[a-z0-9-]+\.supabase\.co$'
if ! [[ "$BASE_URL" =~ $URL_RE ]]; then
  echo "Refusing: the address must be https://<project>.supabase.co and nothing else." >&2
  usage
fi

command -v curl >/dev/null 2>&1 || fail "curl is required."
command -v node >/dev/null 2>&1 || fail "node is required."

# unset first: a variable of this name that the caller had exported would otherwise stay exported.
unset SERVICE_KEY
read -rs -p "Supabase service role key: " SERVICE_KEY || true
echo >&2
KEY_RE='^[A-Za-z0-9._-]+$'
if ! [[ "${SERVICE_KEY:-}" =~ $KEY_RE ]]; then
  fail "No usable key was typed."
fi

# send <address> <seconds>: one POST, filling HTTP_STATUS and ANSWER. The key is only in the config on curl's standard
# input. -q comes first so that no curlrc file applies.
send() {
  local response
  HTTP_STATUS="000"
  ANSWER=""
  response="$(printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\n' "$SERVICE_KEY" "$SERVICE_KEY" |
    curl -q --silent --max-time "$2" --config - --request POST --write-out '\n%{http_code}' "$1")" || return 0
  HTTP_STATUS="${response##*$NL}"
  ANSWER="${response%$NL*}"
}

# Reads the listing on standard input and prints the report. Only the five listed fields of a reservation are printed,
# and every character outside printable ASCII is shown as its code, so stored text cannot drive the terminal.
RENDER_JS='
let a
try { a = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch { process.exit(1) }
const lists = ["removable", "kept_as_evidence", "blocked"]
if (!a || (a.status !== "ok" && a.status !== "blocked") || !lists.every((k) => Array.isArray(a[k]))) process.exit(1)
const show = (v) => {
  const s = typeof v === "string" ? v : typeof v === "number" ? String(v) : "-"
  return s.slice(0, 80).replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
}
const lines = []
const table = (title, rows, fields, heads) => {
  lines.push("", title + " (" + rows.length + "):")
  if (rows.length === 0) return lines.push("  (none)")
  lines.push("  " + heads)
  for (const r of rows) lines.push("  " + fields.map((f) => show(r && r[f])).join(" | "))
}
const five = ["reference", "partner", "status", "pickup_date", "created_on"]
const fiveHeads = "reference | partner account | status | pickup date | created"
table("Removable", a.removable, five, fiveHeads)
table("Kept as evidence", a.kept_as_evidence, five, fiveHeads)
table("Blocked", a.blocked, ["reference", "reason"], "reference | reason")
lines.push("", "Removable count: " + show(a.count))
if (a.status === "blocked") {
  lines.push("BLOCKED: the database refuses a purge. Reason: " + show(a.reason))
  if (a.detail) lines.push("Detail: " + show(a.detail))
}
console.log(lines.join("\n"))
'

# Reads the same listing and prints three lines: status, count, fingerprint. A value of the wrong type is left empty.
META_JS='
const a = JSON.parse(require("fs").readFileSync(0, "utf8"))
const agrees = a.status !== "ok" || a.count === a.removable.length
const count = typeof a.count === "number" && agrees ? String(a.count) : ""
const fingerprint = typeof a.fingerprint === "string" && /^[0-9a-f]{32}$/.test(a.fingerprint) ? a.fingerprint : ""
console.log([a.status, count, fingerprint].join("\n"))
'

send "${BASE_URL}/rest/v1/rpc/gnet_test_purge_list" 60
[ "$HTTP_STATUS" != "000" ] || fail "The listing got no answer."
[ "$HTTP_STATUS" = "200" ] || fail "The listing request failed (HTTP ${HTTP_STATUS//[!0-9]/})."
printf '%s' "$ANSWER" | node -e "$RENDER_JS" 2>/dev/null || fail "The listing answer is not readable."

META="$(printf '%s' "$ANSWER" | node -e "$META_JS" 2>/dev/null)" || fail "The listing answer is not readable."
{
  IFS= read -r LIST_STATUS || true
  IFS= read -r LIST_COUNT || true
  IFS= read -r LIST_FINGERPRINT || true
} <<<"$META"

if [ "$LIST_STATUS" != "ok" ]; then
  echo
  echo "Nothing was removed."
  exit 1
fi

COUNT_RE='^(0|[1-9][0-9]{0,8})$'
FINGERPRINT_RE='^[0-9a-f]{32}$'
if ! [[ "$LIST_COUNT" =~ $COUNT_RE ]] || ! [[ "$LIST_FINGERPRINT" =~ $FINGERPRINT_RE ]]; then
  fail "The listing has no usable count and fingerprint."
fi

echo
echo "Nothing was removed. This was a listing."
