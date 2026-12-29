#!/usr/bin/env bash
# Phase 103 (D-08): разовая настройка облачных сборок приложения водителя.
# Запускает владелец в своём Терминале (из любой папки):
#
#   bash ~/Desktop/Prestigo-wt-driver-app/apps/driver/scripts/setup-eas.sh
#
# Что делает:
#   1. вход в Expo (почту, пароль и код спрашивает сама программа Expo);
#   2. привязка этой папки к проекту Expo в вашей организации
#      (в app.json появляются номер проекта и имя организации);
#   3. сохранение токена Sentry в сервисе сборок Expo, с видимостью Secret.
#
# В этом файле нет ни одного пароля или токена, и он их не читает: всё
# секретное вы вводите в окне программы Expo. Значение токена никогда не
# попадает в командную строку. Запускать можно повторно, вреда не будет.
set -euo pipefail

cd "$(dirname "$0")/.."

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
  exit 1
}

# Номер проекта Expo из app.json или пустая строка. Он не секретный.
project_id() {
  node -e '
    const expo = JSON.parse(require("fs").readFileSync("app.json", "utf8")).expo || {}
    const id = expo.extra && expo.extra.eas && expo.extra.eas.projectId
    process.stdout.write(typeof id === "string" ? id : "")
  ' 2>/dev/null || true
}

command -v node >/dev/null 2>&1 || fail "Не найден node. Установите Node.js 24 и запустите программу ещё раз."
command -v npx >/dev/null 2>&1 || fail "Не найден npx. Установите Node.js 24 и запустите программу ещё раз."
[ -f app.json ] || fail "Не найден файл app.json. Программа должна лежать в папке apps/driver/scripts."

say "Настройка облачных сборок приложения Prestigo Chauffeur."
say ""

# --- 1. Вход в Expo ---------------------------------------------------------
say "Шаг 1 из 3. Вход в Expo."
if eas whoami; then
  say "Вход в Expo уже выполнен (имя аккаунта строкой выше)."
else
  say "Сейчас программа Expo спросит почту и пароль или откроет браузер."
  say "Вводите их только в этом окне."
  eas login || fail "Войти в Expo не получилось. Пришлите текст выше."
fi
say ""

# --- 2. Проект Expo ---------------------------------------------------------
say "Шаг 2 из 3. Проект Expo."
ID=$(project_id)
if [ -n "$ID" ]; then
  say "Эта папка уже привязана к проекту Expo. Шаг пропущен."
else
  say "Нужно короткое имя вашей организации в Expo. Оно видно на сайте expo.dev"
  say "в адресе после слова accounts: expo.dev/accounts/ИМЯ"
  printf 'Введите короткое имя организации и нажмите Enter: '
  ORG=""
  read -r ORG || true
  ORG=$(printf '%s' "$ORG" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')
  if ! printf '%s' "$ORG" | LC_ALL=C grep -Eq '^[A-Za-z0-9][A-Za-z0-9_-]*$'; then
    fail "Имя организации должно состоять из латинских букв, цифр и дефисов, без пробелов. Запустите программу ещё раз."
  fi
  say ""
  say "Сейчас программа Expo спросит, создать ли проект (Would you like to create a project ...?)."
  say "Ответьте Yes: клавиша Y, затем Enter."
  eas init --account "$ORG" || fail "Привязать проект не получилось. Пришлите текст выше."
  ID=$(project_id)
  [ -n "$ID" ] || fail "Проект не привязан: в app.json не появился номер проекта. Пришлите текст выше."
fi
say ""

# --- 3. Токен Sentry --------------------------------------------------------
say "Шаг 3 из 3. Токен Sentry для сборок."
say "Где его взять: сайт Sentry → Settings → Auth Tokens → Create Organization Token."
say "Токен показывается один раз. Никому его не присылайте."
say "Сейчас программа Expo попросит значение (value). Вставьте токен и нажмите Enter."
say "Ввод не отображается, это нормально. Если токена ещё нет, нажмите Ctrl+C"
say "и запустите программу снова, когда он будет."
SAVED=yes
eas env:set production --name SENTRY_AUTH_TOKEN --visibility secret --type string --scope project || SAVED=no
say ""

say "Номер проекта Expo: $ID"
say "Файл apps/driver/app.json изменился, так и должно быть. Делать с ним ничего не нужно."

if [ "$SAVED" = no ]; then
  say ""
  say "Программа Expo не сохранила токен Sentry. Добавьте его на сайте:"
  say "  expo.dev → ваш проект → Environment variables → Add"
  say "  Name: SENTRY_AUTH_TOKEN"
  say "  Value: токен из Sentry"
  say "  Visibility: Secret"
  say "  Environment: production"
  say "Почти готово: сделано всё, кроме токена Sentry. Когда добавите его на сайте,"
  say "напишите: «Готово, токен добавлен на сайте»."
  exit 0
fi

say "Готово"
