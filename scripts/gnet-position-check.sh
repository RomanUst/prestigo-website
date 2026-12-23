#!/usr/bin/env bash
# Phase 101 plan 101-10 (STAT-08, D-25): the owner's check before driver position sharing is switched on. It answers
# one question that no document can: does GNet's location service accept the token of our login? Run it yourself in
# the Terminal panel:
#
#   bash scripts/gnet-position-check.sh <transactionId> [--read-only]
#
# It signs in ONCE at GNet's Core login, sends ONE position for the reservation named by the transaction id and reads
# it back up to three times. The position is a fixed public point in the centre of Prague, never anybody's position.
# Use a TEST reservation only: on a real trip the partner would see the test point for about two minutes, so the
# script asks you to type the word test first. With --read-only it sends nothing and only reads.
#
# The sign-in uses the same login as the live status push, and GNet refuses that login after 10 sign-ins in 15
# minutes. Do not run the script many times in a row.
#
# It asks for the GNet username and password (typed hidden, never stored). They reach curl only on its standard input
# and the token of the login answer stays in a shell variable, so none of them is in a command line, a process list,
# the shell history, a file or the output. No coordinate and nothing about a chauffeur is printed.
#
# The transaction id is part of the address of the read-back request, in both modes, because GNet's read call takes
# it in its path and nowhere else. It is GNet's own id of a reservation and not a secret, but whatever is passed as
# the first argument and passes the id pattern goes to GNet in that address after the sign-in: pass nothing but the
# transaction id as the first argument.
# An argument that does not look like a transaction id is never repeated; an id that passes is shown once, in the
# question before a save.
#
# Verdict lines, one per step:
#   LOGIN_FAILED      no sign-in (wrong login, 429: wait 15 minutes, e-mail verification asked, no answer)
#   SAVE_OK           GNet accepted the test position
#   SAVE_REFUSED      401: GNet does not accept this login's token at the location service (a question for GNet);
#                     403: this user may not report for this reservation; 404: unknown transaction id;
#                     400: GNet's reason
#   SAVE_FAILED       any other answer, or none
#   READBACK_OK       GNet holds a position for the reservation and gave it back
#   READBACK_EMPTY    three reads without a position (GNet keeps one for about two minutes)
#   READBACK_REFUSED  this login may not read the position (401 or 403)
# After a save that was not SAVE_OK there is no read-back.
#
# Exit status: 0 when the save (unless --read-only) and the read-back both succeeded, 1 otherwise.
# At most five requests per run: one sign-in, one save, three reads.
set -euo pipefail
# No trace even when started with bash -x, nothing exported by assignment, and no export mark inherited from the
# caller: the secrets must not reach the screen or the environment of curl and node.
set +x +a
unset LOGIN_NAME LOGIN_PW TOKEN RESPONSE ANSWER LOGIN_RESULT
export LC_ALL=C

LOGIN_URL="https://core.grdd.net/api/token"
LOCATION_URL="https://location.grdd.net/api/GGPS.svc"

USAGE="Usage: bash scripts/gnet-position-check.sh <transactionId> [--read-only]"

# The one way out to the terminal for text that may hold something from outside: printable characters, cut short.
say() {
  local clean
  clean="$(printf '%s' "$1" | tr -cd ' -~')"
  printf '%s\n' "${clean:0:400}"
}

refuse() {
  say "$1"
  exit 1
}

# Everything that the arguments decide is decided here, before any question. An argument that does not look like a
# transaction id is never repeated: it could be a password pasted in the wrong place. An id that passes the pattern
# below is shown once, in the question before a save.
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then refuse "$USAGE"; fi
TX="$1"
MODE="save"
if [ "$#" -eq 2 ]; then
  if [ "$2" != "--read-only" ]; then refuse "$USAGE"; fi
  MODE="read"
fi
TX_PATTERN='^[A-Za-z0-9][A-Za-z0-9-]{7,63}$'
if ! [[ "$TX" =~ $TX_PATTERN ]]; then
  say "Refusing: the transaction id must be 8 to 64 letters, digits and hyphens, starting with a letter or digit."
  refuse "$USAGE"
fi
if ! command -v curl >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
  refuse "curl and node are required. Nothing was sent."
fi

if [ "$MODE" = "save" ]; then
  say "Transaction ${TX}: a test position is about to be sent to GNet. The reservation must be a TEST reservation. Type the word test to go on:"
  CONFIRM=""
  IFS= read -r CONFIRM || CONFIRM=""
  if [ "$CONFIRM" != "test" ]; then
    refuse "Nothing was sent: the word test was not typed."
  fi
fi

LOGIN_NAME=""
LOGIN_PW=""
IFS= read -rs -p "GNet username: " LOGIN_NAME || true
echo >&2
IFS= read -rs -p "GNet password: " LOGIN_PW || true
echo >&2
if [ -z "$LOGIN_NAME" ] || [ -z "$LOGIN_PW" ]; then
  refuse "Both the username and the password are required. Nothing was sent."
fi

# The one place that calls curl. Its standard input is the login body or the token line.
send() {
  curl -q --silent --proto '=https' --max-time 20 --write-out '\n%{http_code}' "$@"
}

# split <answer of send>: fills HTTP_STATUS (000 when there was no answer) and ANSWER.
split() {
  HTTP_STATUS="${1##*$'\n'}"
  ANSWER="${1%$'\n'*}"
  case "$HTTP_STATUS" in
    [0-9][0-9][0-9]) ;;
    *) HTTP_STATUS="000" ;;
  esac
  if [ "$HTTP_STATUS" = "000" ]; then ANSWER=""; fi
}

# ── Sign in, once per run ──────────────────────────────────────────────────────
# Prints "ok" and the legacy token, or one word that says why there is none. The same test as the server makes.
READ_LOGIN='
const status = Number(process.argv[1])
const say = (s) => process.stdout.write(s)
let body = null
try { body = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch {}
if (status === 429) say("limit")
else if (body && body.mfaRequired) say("mfa")
else if (status < 200 || status > 299) say("status")
else if (body === null || typeof body !== "object") say("unreadable")
else if (body.success !== true) say("unsuccessful")
else if (typeof body.legacy !== "string" || !/^[\x21-\x7e]{1,4096}$/.test(body.legacy)) say("notoken")
else say("ok\n" + body.legacy)
'

login_failed() {
  refuse "LOGIN_FAILED $1 No position was sent."
}

RESPONSE="$(printf '%s\n%s' "$LOGIN_NAME" "$LOGIN_PW" |
  node -e 'const [uid, pw] = require("fs").readFileSync(0, "utf8").split("\n"); process.stdout.write(JSON.stringify({ uid, pw }))' |
  send --header 'Content-Type: application/json' --data-binary @- "$LOGIN_URL")" || RESPONSE=""
split "$RESPONSE"
if [ "$HTTP_STATUS" = "000" ]; then
  login_failed "no answer from GNet's login (network error or timeout)."
fi
LOGIN_RESULT="$(printf '%s' "$ANSWER" | node -e "$READ_LOGIN" "$HTTP_STATUS")"
case "${LOGIN_RESULT%%$'\n'*}" in
  ok) TOKEN="${LOGIN_RESULT#*$'\n'}" ;;
  limit) login_failed "429: GNet refuses more sign-ins for this user for now. Wait 15 minutes before the next run." ;;
  mfa) login_failed "GNet asks for an e-mail code. Switch e-mail verification off for this user or give it the GATEWAY role." ;;
  status) login_failed "${HTTP_STATUS}: GNet refused the sign-in. Check the username and the password." ;;
  unreadable) login_failed "GNet's login answer was not readable (HTTP ${HTTP_STATUS})." ;;
  unsuccessful) login_failed "GNet's login answered HTTP ${HTTP_STATUS} but did not report success." ;;
  *) login_failed "GNet's login answer holds no legacy token." ;;
esac

token_config() {
  local t="$TOKEN"
  t="${t//\\/\\\\}"
  t="${t//\"/\\\"}"
  printf 'header = "token: %s"\n' "$t"
}

# ── Send the one test position ─────────────────────────────────────────────────
# GNet's own words about a refusal: its "error" text, else the answer itself, as one short line. The token, the
# username and the password come first on standard input, so that a text which repeats one of them is blanked.
# As the server does for the token (withoutToken in lib/gnet-position.ts), in ANY letter case. Every secret is taken
# literally, as typed and as JSON writes it, the longest first so that none leaves a part of another behind.
READ_REASON='
const [token, name, pw, ...rest] = require("fs").readFileSync(0, "utf8").split("\n")
const raw = rest.join("\n")
let body = null
try { body = JSON.parse(raw) } catch {}
let reason = body && typeof body.error === "string" ? body.error : raw
const forms = [token, name, pw].filter(Boolean).flatMap((s) => [s, JSON.stringify(s).slice(1, -1)])
forms.sort((a, b) => b.length - a.length)
const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
if (forms.length) reason = reason.replace(new RegExp(forms.map(literal).join("|"), "gi"), "[hidden]")
process.stdout.write(reason.replace(/\s+/g, " ").trim().slice(0, 200))
'
# Delivered by the server's own rule (saysOk in lib/gnet-position.ts): a JSON object whose status is OK in any case.
READ_SAVE='
let body = null
try { body = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch {}
const object = Boolean(body) && typeof body === "object" && !Array.isArray(body)
const ok = object && typeof body.status === "string" && body.status.toUpperCase() === "OK"
process.stdout.write(ok ? "yes" : "no")
'
OFF="Keep position sharing switched off."

if [ "$MODE" = "save" ]; then
  NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  SAVE_BODY="$(printf '%s' "$TX" |
    node -e 'process.stdout.write(JSON.stringify({ transactionId: require("fs").readFileSync(0, "utf8"), latitude: 50.0755, longitude: 14.4378, locationDateTime: process.argv[1] }))' "$NOW")"
  RESPONSE="$(token_config |
    send --config - --header 'Content-Type: application/json' --data "$SAVE_BODY" "${LOCATION_URL}/saveGPScache")" || RESPONSE=""
  split "$RESPONSE"
  if [ "$HTTP_STATUS" = "000" ]; then
    refuse "SAVE_FAILED no answer from GNet's location service (network error or timeout). ${OFF}"
  fi
  REASON="$(printf '%s\n%s\n%s\n%s' "$TOKEN" "$LOGIN_NAME" "$LOGIN_PW" "$ANSWER" | node -e "$READ_REASON")"
  case "$HTTP_STATUS" in
    200)
      if [ "$(printf '%s' "$ANSWER" | node -e "$READ_SAVE")" != "yes" ]; then
        refuse "SAVE_FAILED HTTP 200 but GNet did not answer status OK: ${REASON}"
      fi
      say "SAVE_OK GNet accepted the test position (HTTP 200, status OK)."
      ;;
    400) refuse "SAVE_REFUSED 400: GNet refused the position: ${REASON}" ;;
    401) refuse "SAVE_REFUSED 401: the location service does not accept this login's token: a question for GNet, not a fault of the phone. ${OFF}" ;;
    403) refuse "SAVE_REFUSED 403: this user may not report a position for this reservation. Ask GNet which user may. ${OFF}" ;;
    404) refuse "SAVE_REFUSED 404: GNet does not know this transaction id. Check the id of the test reservation." ;;
    *) refuse "SAVE_FAILED HTTP ${HTTP_STATUS}: ${REASON}" ;;
  esac
  sleep 4
fi

# ── Read it back, up to three times ────────────────────────────────────────────
# Only GNet's code and timestamp and whether a position is there: never a coordinate, never the chauffeur. The code
# is shown only when it is words, the timestamp only when it has the form of a time, so neither field can carry a
# number that is a coordinate or a phone.
READ_BACK='
let body = null
try { body = JSON.parse(require("fs").readFileSync(0, "utf8")) } catch {}
const a = body && typeof body === "object" ? body : {}
const l = a.location && typeof a.location === "object" ? a.location : {}
const there = process.argv[1] === "200" && Boolean(Number(l.lat)) && Boolean(Number(l.lon))
const WORDS = /^[A-Za-z][A-Za-z_ -]{0,39}$/
const TIME = /^(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,7})?)?(Z|[+-]\d{2}:?\d{2})?|1\d{9}|1\d{12}|\/Date\(1\d{12}([+-]\d{4})?\)\/)$/
const show = (value, form) => (/^(string|number)$/.test(typeof value) && form.test(String(value)) ? String(value) : "not shown")
process.stdout.write((there ? "yes" : "no") + "\ncode " + show(a.code, WORDS) + ", timestamp " + show(a.timestamp, TIME))
'

ATTEMPT=1
while :; do
  RESPONSE="$(token_config |
    send --config - "${LOCATION_URL}/GetLocationByTransactionId/${TX}/v1")" || RESPONSE=""
  split "$RESPONSE"
  case "$HTTP_STATUS" in
    401 | 403)
      refuse "READBACK_REFUSED ${HTTP_STATUS}: this login may not read the position back. Ask GNet before you switch position sharing on."
      ;;
  esac
  SEEN="$(printf '%s' "$ANSWER" | node -e "$READ_BACK" "$HTTP_STATUS")"
  DETAIL="${SEEN#*$'\n'}"
  if [ "${SEEN%%$'\n'*}" = "yes" ]; then
    say "Read ${ATTEMPT} of 3: HTTP ${HTTP_STATUS}, ${DETAIL}, position present."
    break
  fi
  say "Read ${ATTEMPT} of 3: HTTP ${HTTP_STATUS}, ${DETAIL}, no position."
  if [ "$ATTEMPT" -ge 3 ]; then
    refuse "READBACK_EMPTY no position in three reads. GNet keeps a position for about two minutes."
  fi
  ATTEMPT=$((ATTEMPT + 1))
  sleep 4
done

say "READBACK_OK GNet holds a position for this reservation and gave it back."
if [ "$MODE" = "save" ]; then
  say "Both steps succeeded: GNet takes a position from this login. Position sharing may be switched on."
fi
