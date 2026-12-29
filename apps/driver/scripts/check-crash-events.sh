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
#
# Потом скрипт спрашивает номер сборки для iPhone и для Android. Номер показан
# в самом приложении: экран Diagnostics, строка Build number. Проверка примет
# только отчёты именно этой сборки, старый отчёт от прошлой сборки не пройдёт.
# Версию приложения скрипт берёт сам из app.json. Номер сборки считает сервис
# сборок, в файлах его нет, поэтому его нужно ввести.
#
# Ответ: четыре строки OK (iPhone и Android, сбой JS и нативный сбой) или
# строки FAIL с причиной. Слово CANARY в любом отчёте за период тоже даёт FAIL.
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

# --- От какой сборки должны быть отчёты --------------------------------------
# Если сборка уже названа в команде (--release ...), вопросов нет.
RELEASE_GIVEN=0
for ARGUMENT in "$@"; do
  case "$ARGUMENT" in
    --release | --release-ios | --release-android) RELEASE_GIVEN=1 ;;
  esac
done

ask_build() {
  # $1: для чего сборка (iPhone или Android). Ответ остаётся в BUILD.
  BUILD=""
  printf 'Номер сборки для %s (только цифры) и Enter: ' "$1" >&2
  read -r BUILD || true
  case "$BUILD" in
    '' | *[!0-9]*)
      echo "Номер сборки для $1 не введён или в нём есть что-то кроме цифр. Ничего не проверено." >&2
      exit 1
      ;;
  esac
  if [ "${#BUILD}" -gt 10 ]; then
    echo "Номер сборки для $1 слишком длинный. Ничего не проверено." >&2
    exit 1
  fi
}

if [ "$RELEASE_GIVEN" -eq 0 ]; then
  # Имена приложения и версия из app.json. Номера сборок берутся оттуда только
  # если eas.json прямо говорит, что их ведёт app.json (appVersionSource: local).
  APP_FACTS=$(node -e '
    const fs = require("fs");
    const expo = JSON.parse(fs.readFileSync("app.json", "utf8")).expo;
    let local = false;
    try {
      local = (JSON.parse(fs.readFileSync("eas.json", "utf8")).cli || {}).appVersionSource === "local";
    } catch {}
    const id = /^[A-Za-z][A-Za-z0-9_.-]{1,99}$/;
    const version = /^[0-9][0-9A-Za-z.-]{0,29}$/;
    const number = /^[0-9]{1,10}$/;
    const ios = expo.ios || {};
    const android = expo.android || {};
    if (!id.test(ios.bundleIdentifier) || !id.test(android.package) || !version.test(expo.version)) process.exit(1);
    const own = value => (local && number.test(String(value)) ? String(value) : "");
    console.log([ios.bundleIdentifier, android.package, expo.version, own(ios.buildNumber), own(android.versionCode)].join("|"));
  ' 2>/dev/null) || APP_FACTS=""

  if [ -z "$APP_FACTS" ]; then
    echo "Не удалось прочитать имя и версию приложения из app.json. Ничего не проверено. Напишите ассистенту." >&2
    exit 1
  fi
  IFS='|' read -r IOS_ID ANDROID_ID APP_VERSION IOS_BUILD ANDROID_BUILD <<FACTS
$APP_FACTS
FACTS

  if [ -z "$IOS_BUILD" ] || [ -z "$ANDROID_BUILD" ]; then
    echo "Проверяются отчёты только той сборки, которая сейчас стоит на телефонах." >&2
    echo "Номер сборки показан в приложении: экран Diagnostics, строка Build number." >&2
  fi
  if [ -z "$IOS_BUILD" ]; then
    ask_build "iPhone"
    IOS_BUILD="$BUILD"
  fi
  if [ -z "$ANDROID_BUILD" ]; then
    ask_build "Android"
    ANDROID_BUILD="$BUILD"
  fi

  IOS_RELEASE="${IOS_ID}@${APP_VERSION}+${IOS_BUILD}"
  ANDROID_RELEASE="${ANDROID_ID}@${APP_VERSION}+${ANDROID_BUILD}"
  echo "Сборка iPhone: $IOS_RELEASE" >&2
  echo "Сборка Android: $ANDROID_RELEASE" >&2
  set -- "$@" --release-ios "$IOS_RELEASE" --release-android "$ANDROID_RELEASE"
fi

STATUS=0
node scripts/check-crash-events.mjs "$@" || STATUS=$?

if [ "$STATUS" -eq 0 ]; then
  echo "Готово: все четыре отчёта чистые." >&2
else
  echo "Проверка не пройдена (код $STATUS). Пришлите строки выше, без токена." >&2
  echo "Причина another release значит: последний отчёт пришёл от другой сборки. Сделайте тестовый сбой в нужной сборке и запустите проверку ещё раз." >&2
fi
exit "$STATUS"
