#!/usr/bin/env bash
# Phase 95 plan 95-13 (RECV-02): time the first requests to the GNet Farm In webhook right after a production
# deploy (a cold start is the slowest the endpoint ever is; GNet gives a request 3 seconds). Run it yourself in
# the Terminal panel from anywhere:
#
#   bash scripts/gnet-farmin-latency-check.sh [webhook-url]
#
# The URL defaults to https://rideprestigo.com/api/gnet/farmin. It asks for the webhook key and secret (typed
# hidden, never echoed). They reach curl through a config on its standard input, so they are never in a command
# line, a process list, the shell history or a file.
#
# Calls:  1) GET health check            expects HTTP 200
#         2-4) three POSTs               expect HTTP 200, "success":false and "is not offered"
#
# The three POSTs ask for the vehicle type ZZZ_UNMAPPED_PROBE, which no mapping row has. The webhook looks the
# type up and refuses it BEFORE it writes anything, so the probe never creates, changes or cancels a booking.
# Every POST uses a fresh random transaction id. The refusal path is the same code a real NEW starts with
# (auth, parse, lookups), so its time shows the cold-start cost. The real FI-1 grade comes from the GNet robot.
#
# Exit status: 0 when every call is correct and under 3 seconds, 1 otherwise.
set -euo pipefail

URL="${1:-https://rideprestigo.com/api/gnet/farmin}"
LIMIT_SECONDS="3.0"
export LC_ALL=C

case "$URL" in
  https://*|http://localhost*|http://127.0.0.1*) ;;
  *)
    echo "Refusing to send credentials to ${URL}: use an https:// URL (or localhost)." >&2
    exit 1
    ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "curl is required." >&2
  exit 1
fi

read -rs -p "GNet webhook key: " WEBHOOK_KEY
echo >&2
read -rs -p "GNet webhook secret: " WEBHOOK_PASS
echo >&2
if [ -z "$WEBHOOK_KEY" ] || [ -z "$WEBHOOK_PASS" ]; then
  echo "Both the key and the secret are required." >&2
  exit 1
fi

# Escape for a double-quoted curl config value.
escape_cfg() {
  local v="$1"
  v="${v//\\/\\\\}"
  v="${v//\"/\\\"}"
  printf '%s' "$v"
}
CREDENTIALS="$(escape_cfg "$WEBHOOK_KEY"):$(escape_cfg "$WEBHOOK_PASS")"
unset WEBHOOK_KEY WEBHOOK_PASS

BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT

FAILED=0
LAST_STATUS=""
LAST_TIME=""

# call <label> [curl options...]: sends the request, fills LAST_STATUS / LAST_TIME and BODY_FILE.
call() {
  local out
  out="$(printf 'user = "%s"\n' "$CREDENTIALS" | curl --silent --show-error --max-time 15 --config - \
    --output "$BODY_FILE" --write-out '%{http_code} %{time_total}' "${@:2}")" || {
    echo "  $1: request failed (network error or timeout)" >&2
    LAST_STATUS="000"
    LAST_TIME="99.0"
    : > "$BODY_FILE"
    return 0
  }
  LAST_STATUS="${out%% *}"
  LAST_TIME="${out##* }"
}

too_slow() {
  awk -v t="$1" -v limit="$LIMIT_SECONDS" 'BEGIN { exit !(t + 0 >= limit + 0) }'
}

report() {
  local label="$1" verdict="$2"
  printf '%-22s HTTP %s  %ss  %s\n' "$label" "$LAST_STATUS" "$LAST_TIME" "$verdict"
}

future_time="2099-01-01T12:00:00"

echo "Target: ${URL}"
echo "Limit:  ${LIMIT_SECONDS} s per call"
echo

# 1) GET health check
call "GET health" --request GET "$URL"
VERDICT="ok"
if [ "$LAST_STATUS" != "200" ]; then VERDICT="FAIL (expected HTTP 200)"; FAILED=1; fi
if too_slow "$LAST_TIME"; then VERDICT="FAIL (3 s or more)"; FAILED=1; fi
report "GET health" "$VERDICT"

# 2-4) POST probes: unmapped vehicle type, refused before any write
for N in 1 2 3; do
  TX="latency-probe-$(date +%s)-$(od -An -N6 -tx1 /dev/urandom | tr -d ' \n')"
  PAYLOAD="{\"transactionId\":\"${TX}\",\"preferredVehicleType\":\"ZZZ_UNMAPPED_PROBE\",\"reservationType\":\"REGULAR\",\"locations\":{\"pickup\":{\"address\":\"Prague\",\"time\":\"${future_time}\"},\"dropOff\":{\"address\":\"Dresden\"}}}"
  call "POST probe ${N}" --request POST --header 'Content-Type: application/json' --data "$PAYLOAD" "$URL"
  VERDICT="ok"
  if [ "$LAST_STATUS" != "200" ]; then
    VERDICT="FAIL (expected HTTP 200)"; FAILED=1
  elif ! grep -q '"success":false' "$BODY_FILE" || ! grep -q 'is not offered' "$BODY_FILE"; then
    VERDICT="FAIL (expected a refusal 'is not offered')"; FAILED=1
  fi
  if too_slow "$LAST_TIME"; then VERDICT="FAIL (3 s or more)"; FAILED=1; fi
  report "POST probe ${N}" "$VERDICT"
done

echo
if [ "$FAILED" -eq 0 ]; then
  echo "PASS: every call answered correctly in under ${LIMIT_SECONDS} s."
  exit 0
fi
echo "FAIL: at least one call was wrong or too slow (see above)." >&2
exit 1
