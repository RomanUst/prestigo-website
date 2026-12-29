#!/usr/bin/env bash
# Phase 103 (FND-03): proves the website is the same with the driver app folder in the repository.
#   record <file>   write the site's state (type errors, compiled CSS) to <file>
#   compare <file>  check the current tree against it; exit 1 on any FAIL
#   list-hash       read type check output on stdin, print the fingerprint of its error list
# Run from the site root. Works in macOS bash 3.2.
#
# Type errors are compared twice: by their number, and by a fingerprint of the
# list (tsc_error_list_sha256), so that one error fixed and one new error do not
# pass as "the same number". A baseline that has no such line is compared by
# the number only.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
MODE=${1:-}
FILE=${2:-}

# sha256 of the sorted list of "file code" pairs, one line for each error. The
# line number and the wording are left out, so an edit that only moves an error
# down a file does not change the fingerprint.
error_list_hash() {
  sed -nE -e 's/^(.+)\([0-9]+,[0-9]+\): error (TS[0-9]+):.*$/\1 \2/p' -e 's/^error (TS[0-9]+):.*$/(no file) \1/p' \
    | LC_ALL=C sort \
    | node -e 'const h = require("crypto").createHash("sha256"); process.stdin.on("data", d => h.update(d)).on("end", () => console.log(h.digest("hex")))'
}

if [ "$MODE" = list-hash ]; then
  error_list_hash
  exit 0
fi

if [ -z "$MODE" ] || [ -z "$FILE" ]; then
  echo "usage: $0 record|compare <file>" >&2
  exit 2
fi

# The output of one type check run.
tsc_output() {
  local out
  out=$(npx tsc --noEmit --incremental false --pretty false 2>&1) && true
  local status=$?
  if [ "$status" -ne 0 ] && [ -z "$out" ]; then
    echo "tsc failed without output" >&2
    return 1
  fi
  printf '%s\n' "$out"
}

count_errors() {
  printf '%s\n' "$1" | grep -c 'error TS' || true
}

fingerprint() {
  node "$HERE/site-css-fingerprint.mjs"
}

case "$MODE" in
  record)
    tsc=$(tsc_output)
    errors=$(count_errors "$tsc")
    list=$(printf '%s\n' "$tsc" | error_list_hash)
    fp=$(fingerprint)
    {
      echo "site_commit=$(git rev-parse HEAD)"
      echo "tsc_errors=$errors"
      echo "tsc_error_list_sha256=$list"
      echo "css_sha256=${fp%% *}"
      echo "css_bytes=${fp##* }"
    } > "$FILE"
    cat "$FILE"
    ;;
  compare)
    if [ ! -f apps/driver/package.json ]; then
      echo "no app folder, nothing proven" >&2
      exit 1
    fi
    want_errors=$(grep -E '^tsc_errors=' "$FILE" | cut -d= -f2)
    want_list=$(grep -E '^tsc_error_list_sha256=' "$FILE" | cut -d= -f2 || true)
    want_css=$(grep -E '^css_sha256=' "$FILE" | cut -d= -f2)
    fail=0
    line() { if [ "$1" = ok ]; then echo "OK   $2"; else echo "FAIL $2"; fail=1; fi; }

    tsc=$(tsc_output)
    errors=$(count_errors "$tsc")
    if [ "$errors" = "$want_errors" ]; then line ok "type errors: $errors"; else line no "type errors: $errors, baseline $want_errors"; fi

    if [ -n "$want_list" ]; then
      list=$(printf '%s\n' "$tsc" | error_list_hash)
      if [ "$list" = "$want_list" ]; then
        line ok "type error list unchanged (same files, same error codes)"
      else
        line no "type error list changed (other files or other error codes than at the baseline)"
      fi
    else
      echo "note: the baseline has no tsc_error_list_sha256 line; type errors are compared by their number only" >&2
    fi

    fp=$(fingerprint)
    if [ "${fp%% *}" = "$want_css" ]; then line ok "compiled CSS unchanged"; else line no "compiled CSS changed"; fi

    # has <text> <pattern>: grep -c reads the whole input. With pipefail, grep -q
    # leaves at the first match, printf dies of a broken pipe on a long list
    # (tsc lists about 4000 files) and the check reads as "not found".
    has() { printf '%s\n' "$1" | grep -c -- "$2" >/dev/null; }

    files=$(npx tsc --listFilesOnly --incremental false 2>/dev/null || true)
    if has "$files" '/shared/driver-api/index.ts$' && ! has "$files" '/apps/'; then
      line ok "type check sees shared/driver-api and nothing under apps/"
    else
      line no "type check file list (needs shared/driver-api/index.ts, must not hold apps/)"
    fi

    tests=$(npx vitest list --filesOnly 2>/dev/null || true)
    if has "$tests" 'tests/driver-app-isolation.test.ts' && ! has "$tests" 'apps/'; then
      line ok "test run sees tests/driver-app-isolation.test.ts and nothing under apps/"
    else
      line no "test file list (needs tests/driver-app-isolation.test.ts, must not hold apps/)"
    fi

    exit "$fail"
    ;;
  *)
    echo "usage: $0 record|compare <file>" >&2
    exit 2
    ;;
esac
