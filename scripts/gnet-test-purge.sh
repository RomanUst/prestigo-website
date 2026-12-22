#!/usr/bin/env bash
# Phase 100 plan 100-25 (CERT-01, D-15): the test reservations of GNet's certification. Run it yourself in the
# Terminal panel:
#
#   bash scripts/gnet-test-purge.sh <supabase-project-url>              lists, removes nothing
#   bash scripts/gnet-test-purge.sh <supabase-project-url> --delete     lists, then removes after a typed phrase
#
# Listing: it asks the database (gnet_test_purge_list, migration 122) which reservations a purge would remove, which
# are kept as evidence and which block a purge, and prints them. The rules live in the database: this script only shows
# their answer.
# A sender must be switched on to have its reservations listed. Reservations of a switched-off sender are counted in one
# line, not listed.
#
# Delete: the same listing first. Then, only when nothing blocks and the count is above 0, you type
# DELETE <count> TEST RESERVATIONS with the count just printed. The call (gnet_test_purge_delete) carries the count and
# the fingerprint of that very list, so the database refuses when the set has changed in the meantime. Delete mode is
# not used before GNet's sign-off (Phase 102).
#
# Delete mode must be run from a terminal: the key and the phrase cannot be piped in.
# Test-only switch of tests/gnet-test-purge-script.test.ts: GNET_TEST_PURGE_PIPED_INPUT=only-in-the-test-harness lets
# delete mode read a pipe, and only for a host that starts with not-a-real-project- (a project reference has no hyphen).
#
# It asks for the service role key of the project, typed hidden. The key reaches curl through a config on its standard
# input, so it is never in a command line, a process list, the shell history, a file or the output. The address must be
# https://<project>.supabase.co.
#
# The reservations of the sender "gnettest" that exist today are on hold as certification evidence: they are listed as
# kept as evidence, and nothing here can change that.
#
# Exit status: 0 listed, removed, or nothing to remove; 1 nothing was removed (refused, blocked, wrong phrase or no
# usable answer); 2 wrong arguments; 3 the delete was sent and its outcome is not known (no answer, HTTP 408, a 5xx or
# an unreadable answer: list again).
set -euo pipefail
# No tracing and no automatic export: either one would copy the key somewhere it must not be.
set +x +a
export LC_ALL=C

NL=$'\n'

usage() {
  echo "Usage: bash scripts/gnet-test-purge.sh <supabase-project-url> [--delete]" >&2
  exit 2
}

fail() {
  echo "${1:+$1 }Nothing was removed." >&2
  exit 1
}

# Only for a delete that may or may not have happened: the answer never arrived or cannot be read.
unknown() {
  echo "$1 The outcome of the delete is not known: run this script again without --delete to see what is left." >&2
  exit 3
}

# No argument is ever repeated in a message: it could be a key pasted in the wrong place.
MODE="list"
if [ "$#" -eq 2 ] && [ "$2" = "--delete" ]; then
  MODE="delete"
elif [ "$#" -ne 1 ]; then
  usage
fi
BASE_URL="${1%/}"
URL_RE='^https://[a-z0-9-]+\.supabase\.co$'
if ! [[ "$BASE_URL" =~ $URL_RE ]]; then
  echo "Refusing: the address must be https://<project>.supabase.co and nothing else." >&2
  usage
fi

# A delete is confirmed by a person: without a terminal there is nobody to type the phrase. The one exception is the
# test-only switch, and its second condition reads the address validated above, so a real project never passes by it.
if [ "$MODE" = "delete" ] && [ ! -t 0 ]; then
  if [ "${GNET_TEST_PURGE_PIPED_INPUT:-}" != "only-in-the-test-harness" ] ||
    [[ "$BASE_URL" != https://not-a-real-project-* ]]; then
    fail "Delete mode must be run from a terminal."
  fi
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

# send <address> <seconds> <json body>: one POST, never repeated, filling HTTP_STATUS and ANSWER. The key is only in
# the config on curl's standard input. -q comes first so that no curlrc file applies.
send() {
  local response
  HTTP_STATUS="000"
  ANSWER=""
  response="$(printf 'header = "apikey: %s"\nheader = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' \
    "$SERVICE_KEY" "$SERVICE_KEY" |
    curl -q --silent --max-time "$2" --config - --request POST --data "$3" --write-out '\n%{http_code}' "$1")" || return 0
  HTTP_STATUS="${response##*$NL}"
  ANSWER="${response%$NL*}"
}

# Every value of an answer is printed through show: a character outside printable ASCII appears as its code, so stored
# text cannot drive the terminal.
SHOW_JS='
const show = (v) => {
  const s = typeof v === "string" ? v : typeof v === "number" ? String(v) : "-"
  return s.slice(0, 80).replace(/[^\x20-\x7e]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))
}
'

# Reads the listing on standard input and prints the report. Only the five listed fields of a reservation are printed.
RENDER_JS='
let a
try { a = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch { process.exit(1) }
const lists = ["removable", "kept_as_evidence", "blocked"]
if (!a || (a.status !== "ok" && a.status !== "blocked") || !lists.every((k) => Array.isArray(a[k]))) process.exit(1)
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
const off = a.sender_off_count
if (Number.isInteger(off) && off > 0) {
  const one = off === 1
  lines.push("Not listed: " + show(off) + (one ? " test reservation of a sender that is" : " test reservations of senders that are") +
    " switched off. " + (one ? "It" : "They") + " cannot be removed. Switch the sender on to list " + (one ? "it" : "them") +
    ". Restore " + (one ? "it" : "them") + " to real in the admin only if that sender was marked test by mistake, never for the certification test sender.")
}
if (a.status === "blocked") {
  lines.push("BLOCKED: the database refuses a purge. Reason: " + show(a.reason))
  if (a.detail) lines.push("Detail: " + show(a.detail))
}
console.log(lines.join("\n"))
'

# Reads the same listing and prints three lines: status, count, fingerprint. A value of the wrong type is left empty, and
# so is the count of an "ok" answer that contradicts its own lists.
META_JS='
const a = JSON.parse(require("fs").readFileSync(0, "utf8"))
const agrees = a.status !== "ok" || (a.count === a.removable.length && a.blocked.length === 0)
const count = typeof a.count === "number" && agrees ? String(a.count) : ""
const fingerprint = typeof a.fingerprint === "string" && /^[0-9a-f]{32}$/.test(a.fingerprint) ? a.fingerprint : ""
console.log([a.status, count, fingerprint].join("\n"))
'

# Builds the body of the delete call from three lines on standard input: count, fingerprint, actor.
BODY_JS='
const [count, fingerprint, actor] = require("fs").readFileSync(0, "utf8").split("\n")
console.log(JSON.stringify({ p_expected_count: Number(count), p_fingerprint: fingerprint, p_actor: actor }))
'

# Reads the answer of the delete. Exit status: 0 removed, 4 the database removed nothing, anything else unreadable.
OUTCOME_JS='
const a = JSON.parse(require("fs").readFileSync(0, "utf8"))
let code = 4
if (a.status === "purged") {
  code = 0
  console.log("Removed " + show(a.count) + " test reservations. Run id: " + show(a.run_id))
} else if (a.status === "mismatch") {
  console.log("The database answered mismatch: the set changed since the listing (it holds " + show(a.count) + " now). Run the script again and read the new list.")
} else if (a.status === "blocked") {
  console.log("The database refuses the purge. Reason: " + show(a.reason))
  if (a.detail) console.log("Detail: " + show(a.detail))
} else if (a.status === "nothing") {
  console.log("The database found no removable reservation.")
} else if (a.status === "invalid") {
  console.log("The database refused the request as invalid.")
} else {
  code = 1
}
process.exitCode = code
'

send "${BASE_URL}/rest/v1/rpc/gnet_test_purge_list" 60 '{}'
[ "$HTTP_STATUS" != "000" ] || fail "The listing got no answer."
[ "$HTTP_STATUS" = "200" ] || fail "The listing request failed (HTTP ${HTTP_STATUS//[!0-9]/})."
printf '%s' "$ANSWER" | node -e "$SHOW_JS$RENDER_JS" 2>/dev/null || fail "The listing answer is not readable."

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
if [ "$MODE" = "list" ]; then
  echo "Nothing was removed. This was a listing."
  exit 0
fi

if [ "$LIST_COUNT" = "0" ]; then
  echo "There is nothing to remove. Nothing was removed."
  exit 0
fi

PHRASE="DELETE ${LIST_COUNT} TEST RESERVATIONS"
echo "This removes the reservations listed as removable, for good."
echo "Type exactly: ${PHRASE}"
# A line that was never ended (end of input) does not count as typed.
if ! IFS= read -r TYPED; then TYPED=""; fi
[ "$TYPED" = "$PHRASE" ] || fail "The phrase did not match."

ACTOR="gnet-test-purge:$(id -un 2>/dev/null || echo unknown)"
ACTOR="${ACTOR:0:200}"
BODY="$(printf '%s\n%s\n%s\n' "$LIST_COUNT" "$LIST_FINGERPRINT" "$ACTOR" | node -e "$BODY_JS")" ||
  fail "The request could not be built."

send "${BASE_URL}/rest/v1/rpc/gnet_test_purge_delete" 180 "$BODY"
case "$HTTP_STATUS" in
  200) ;;
  # A gateway sends 408 when it stopped waiting, while the database may still be working. It stands before the 4xx
  # branch because the first matching pattern wins.
  408) unknown "The delete request ended with HTTP 408." ;;
  # Any other 4xx comes from the API layer or from a refused request: nothing ran, or everything was rolled back.
  4[0-9][0-9]) fail "The delete request failed (HTTP ${HTTP_STATUS})." ;;
  000) unknown "The delete got no answer." ;;
  # Everything else, 5xx included: a gateway can answer without knowing what the database did.
  *) unknown "The delete request ended with HTTP ${HTTP_STATUS//[!0-9]/}." ;;
esac

OUTCOME=0
printf '%s' "$ANSWER" | node -e "$SHOW_JS$OUTCOME_JS" 2>/dev/null || OUTCOME=$?
case "$OUTCOME" in
  0) exit 0 ;;
  4) fail "" ;;
  *) unknown "The answer to the delete is not readable." ;;
esac
