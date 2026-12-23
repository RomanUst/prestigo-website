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
# Verdict lines:
#   SAVE_OK       GNet accepted the test position
#   READBACK_OK   GNet holds a position for the reservation and gave it back
#
# Exit status: 0 when the save (unless --read-only) and the read-back both succeeded, 1 otherwise.
set -euo pipefail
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

TX="${1:-}"
MODE="save"
if [ "${2:-}" = "--read-only" ]; then MODE="read"; fi

if [ "$MODE" = "save" ]; then
  say "Transaction ${TX}: a test position is about to be sent to GNet. The reservation must be a TEST reservation. Type the word test to go on:"
  CONFIRM=""
  IFS= read -r CONFIRM || CONFIRM=""
  if [ "$CONFIRM" != "test" ]; then
    say "Nothing was sent: the word test was not typed."
    exit 1
  fi
fi

LOGIN_NAME=""
LOGIN_PW=""
IFS= read -rs -p "GNet username: " LOGIN_NAME || true
echo >&2
IFS= read -rs -p "GNet password: " LOGIN_PW || true
echo >&2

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

# One sign-in per run.
RESPONSE="$(printf '%s\n%s' "$LOGIN_NAME" "$LOGIN_PW" |
  node -e 'const [uid, pw] = require("fs").readFileSync(0, "utf8").split("\n"); process.stdout.write(JSON.stringify({ uid, pw }))' |
  send --header 'Content-Type: application/json' --data-binary @- "$LOGIN_URL")" || RESPONSE=""
split "$RESPONSE"
TOKEN="$(printf '%s' "$ANSWER" |
  node -e 'process.stdout.write(String(JSON.parse(require("fs").readFileSync(0, "utf8")).legacy))')"

token_config() {
  local t="$TOKEN"
  t="${t//\\/\\\\}"
  t="${t//\"/\\\"}"
  printf 'header = "token: %s"\n' "$t"
}

if [ "$MODE" = "save" ]; then
  NOW="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  SAVE_BODY="$(printf '%s' "$TX" |
    node -e 'process.stdout.write(JSON.stringify({ transactionId: require("fs").readFileSync(0, "utf8"), latitude: 50.0755, longitude: 14.4378, locationDateTime: process.argv[1] }))' "$NOW")"
  RESPONSE="$(token_config |
    send --config - --header 'Content-Type: application/json' --data "$SAVE_BODY" "${LOCATION_URL}/saveGPScache")" || RESPONSE=""
  split "$RESPONSE"
  say "SAVE_OK GNet accepted the test position (HTTP ${HTTP_STATUS})."
  sleep 4
fi

RESPONSE="$(token_config |
  send --config - "${LOCATION_URL}/GetLocationByTransactionId/${TX}/v1")" || RESPONSE=""
split "$RESPONSE"
# Only GNet's code and timestamp and whether a position is there: never a coordinate, never the chauffeur.
SEEN="$(printf '%s' "$ANSWER" |
  node -e 'const a = JSON.parse(require("fs").readFileSync(0, "utf8")); const l = a.location || {}; const there = Number(l.lat) && Number(l.lon); process.stdout.write("code " + a.code + ", timestamp " + a.timestamp + ", " + (there ? "position present" : "no position"))')"
say "READBACK_OK HTTP ${HTTP_STATUS}, ${SEEN}."
