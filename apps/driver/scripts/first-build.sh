#!/usr/bin/env bash
# Phase 103 (D-08, D-12): сборка приложения водителя в облаке Expo.
# Запускается только из свежей копии репозитория (отдельная папка, не рабочая):
#
#   bash ~/Desktop/prestigo-driver-build-ios/apps/driver/scripts/first-build.sh ios
#   bash ~/Desktop/prestigo-driver-build-android/apps/driver/scripts/first-build.sh android
#
# Перед сборкой программа сама проверяет и останавливается, если:
#   - в папке есть несохранённые изменения;
#   - настройки приложения не готовы (check-release-config.mjs);
#   - папка скачана не из репозитория сайта на GitHub (RomanUst/prestigo-website);
#   - код не входит в основную ветку main на GitHub;
#   - приложение запрашивает лишние разрешения (check-permissions.mjs);
#   - в Expo никто не вошёл (тогда сначала setup-eas.sh).
#
# android: сборка для Google Play. Программа Expo один раз спросит, создать ли
#          новый ключ подписи. Ответ: Yes.
# ios:     сборка для iPhone с отправкой в TestFlight. Apple ID, пароль и код
#          с телефона спрашивает сама программа Expo.
#
# В этом файле нет ни одного пароля или ключа, он их не читает и не пишет.
set -euo pipefail

# Одна точная версия программы сборок, из утверждённого списка пакетов.
EAS_CLI="eas-cli@28.5.0"

eas() {
  npx --yes "$EAS_CLI" "$@"
}

say() {
  printf '%s\n' "$*"
}

fail() {
  printf '%s\n' "$*" >&2
  printf '%s\n' "Сборка не запущена." >&2
  exit 1
}

PLATFORM="${1:-}"
if [ "$#" -ne 1 ] || { [ "$PLATFORM" != android ] && [ "$PLATFORM" != ios ]; }; then
  printf '%s\n' "Укажите, для чего сборка: android или ios. Например:" >&2
  printf '%s\n' "  bash apps/driver/scripts/first-build.sh ios" >&2
  printf '%s\n' "Сборка не запущена." >&2
  exit 2
fi

cd "$(dirname "$0")/.."

command -v git >/dev/null 2>&1 || fail "Не найден git."
command -v node >/dev/null 2>&1 || fail "Не найден node. Установите Node.js 24 и запустите программу ещё раз."
command -v npx >/dev/null 2>&1 || fail "Не найден npx. Установите Node.js 24 и запустите программу ещё раз."
git rev-parse --is-inside-work-tree >/dev/null 2>&1 || fail "Эта папка не копия репозитория. Сборка делается только из свежей копии."

# --- 1. Только сохранённый код (T-103-18) -----------------------------------
CHANGES=$(git status --porcelain)
if [ -n "$CHANGES" ]; then
  printf '%s\n' "В папке есть несохранённые изменения или посторонние файлы:" >&2
  printf '%s\n' "$CHANGES" | sed -n '1,10p' >&2
  fail "Сборка делается только из свежей копии репозитория, без изменений. Напишите ассистенту."
fi

# --- 2. Пакеты и настройки приложения ---------------------------------------
[ -d node_modules/expo ] || fail "В этой папке не установлены пакеты приложения. Напишите ассистенту: он готовит папку для сборки."

say "Проверка настроек приложения."
node scripts/check-release-config.mjs || fail "Настройки приложения не готовы к сборке (строки выше). Пришлите их ассистенту."

# --- 3. Только код из основной ветки (T-103-18) -----------------------------
say "Проверка, что код входит в основную ветку."
# Основная ветка берётся только из репозитория сайта на GitHub. Адрес читается
# так, как его видит сам git (с учётом подмен адреса в настройках), сравнивается
# целиком и не печатается: в нём может быть пароль.
ORIGIN_URL=$(git remote get-url origin 2>/dev/null | tr '[:upper:]' '[:lower:]' || true)
ORIGIN_SHAPE='^(https://([^@/]+@)?github\.com/|git@github\.com:|ssh://git@github\.com(:22)?/)romanust/prestigo-website(\.git)?/?$'
if ! [[ "$ORIGIN_URL" =~ $ORIGIN_SHAPE ]]; then
  fail "Эта папка скачана не из репозитория сайта на GitHub (RomanUst/prestigo-website). Сборка делается только из его свежей копии. Напишите ассистенту."
fi
git fetch --quiet origin '+refs/heads/main:refs/remotes/origin/main' || fail "Не удалось получить основную ветку с GitHub. Проверьте интернет и запустите программу ещё раз."
git merge-base --is-ancestor HEAD refs/remotes/origin/main || fail "Код в этой папке не входит в основную ветку (main). Сборка делается только из неё. Напишите ассистенту."

# --- 4. Разрешения -----------------------------------------------------------
say "Проверка разрешений приложения."
EXPO_NO_TELEMETRY=1 node scripts/check-permissions.mjs || fail "Проверка разрешений не пройдена (строки выше). Пришлите их ассистенту."

# --- 5. Вход в Expo ----------------------------------------------------------
say "Проверка входа в Expo."
eas whoami || fail "В Expo никто не вошёл. Сначала запустите setup-eas.sh, потом эту программу ещё раз."

# --- 6. Сборка ---------------------------------------------------------------
say ""
say "Проверки пройдены. Сборка из сохранённого кода: $(git rev-parse --short HEAD)"
STATUS=0
if [ "$PLATFORM" = ios ]; then
  say "Сборка для iPhone с отправкой в TestFlight."
  say "Программа Expo спросит Apple ID, пароль и код с телефона. Вводите их только в этом окне."
  say "На вопросы про сертификат, профиль и ключ App Store Connect отвечайте Yes."
  say ""
  eas build --platform ios --profile production --auto-submit || STATUS=$?
else
  say "Сборка для Android."
  say "Программа Expo один раз спросит, создать ли новый ключ подписи"
  say "(Generate a new Android Keystore?). Ответьте Yes: клавиша Y, затем Enter."
  say ""
  eas build --platform android --profile production || STATUS=$?
fi

say ""
if [ "$STATUS" -ne 0 ]; then
  printf '%s\n' "Сборка не удалась или была прервана (код $STATUS). Пришлите текст выше, без паролей и кодов." >&2
  exit "$STATUS"
fi
say "Готово: сборка сделана. Напишите ассистенту «Готово»."
