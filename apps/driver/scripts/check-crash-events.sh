#!/usr/bin/env bash
# Phase 103 (FND-04): проверка тестовых отчётов о сбоях приложения водителя.
# Запускает владелец в своём Терминале (из любой папки):
#
#   bash apps/driver/scripts/check-crash-events.sh            # отчёты за 30 дней
#   bash apps/driver/scripts/check-crash-events.sh --days 7   # за последние 7 дней
#
# Скрипт спрашивает токен Sentry (права event:read и project:read), ввод не
# показывается. Токен передаётся проверке только через окружение, не пишется
# в командную строку, на диск или на экран и забывается при выходе.
# Ответ: четыре строки OK (iPhone и Android, сбой JS и нативный сбой) или
# строки FAIL с причиной.
set -euo pipefail

cd "$(dirname "$0")/.."

forget_token() {
  unset SENTRY_READ_TOKEN TOKEN
}
trap forget_token EXIT

if ! command -v node >/dev/null 2>&1; then
  echo "Не найден node. Установите Node.js 24 и запустите скрипт ещё раз." >&2
  exit 1
fi

echo "Проверка отчётов о сбоях (Sentry, регион ЕС)." >&2
echo "Нужен токен Sentry с правами event:read и project:read." >&2
printf 'Вставьте токен и нажмите Enter (ввод не отображается): ' >&2
TOKEN=""
read -rs TOKEN || true
echo >&2

if [ -z "$TOKEN" ]; then
  echo "Токен не введён. Ничего не проверено." >&2
  exit 1
fi

export SENTRY_READ_TOKEN="$TOKEN"
unset TOKEN

STATUS=0
node scripts/check-crash-events.mjs "$@" || STATUS=$?

if [ "$STATUS" -eq 0 ]; then
  echo "Готово: все четыре отчёта чистые." >&2
else
  echo "Проверка не пройдена (код $STATUS). Пришлите строки выше, без токена." >&2
fi
exit "$STATUS"
