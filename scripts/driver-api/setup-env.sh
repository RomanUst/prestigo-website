#!/usr/bin/env bash
# Phase 104 (API-08, O-2; D-08 фазы 103): секреты тестовой копии сайта и демо-вход.
# Запускает владелец в своём Терминале, из папки проекта:
#
#   bash scripts/driver-api/setup-env.sh staging      # тестовая копия: ключи и демо-вход
#   bash scripts/driver-api/setup-env.sh production   # настоящий сайт: только демо-вход
#
# Что делает:
#   1. проверяет вход в Vercel и то, что проект уже есть (сама проект не создаёт);
#   2. привязывает к проекту временную пустую папку и в конце удаляет её.
#      Папки с кодом эта программа ни к какому проекту не привязывает;
#   3. спрашивает значения (секретные при вводе не видны) и передаёт каждое
#      программе Vercel через стандартный ввод, не через командную строку;
#   4. придумывает код демо-входа из 8 цифр и записывает адрес и код в файл
#      ~/.config/prestigo/driver-demo-staging или driver-demo-production.
#      Читать файл может только владелец компьютера. Код на экран не выводится.
#
# В этом файле нет ни одного пароля или ключа. Запускать можно повторно:
# значения перезаписываются, код демо-входа каждый раз новый.
set -euo pipefail

say() {
  printf '%s\n' "$*"
}

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

usage() {
  {
    say "Запуск: bash scripts/driver-api/setup-env.sh staging"
    say "   или: bash scripts/driver-api/setup-env.sh production"
    say "staging    - тестовая копия сайта (проект prestigo-staging): ключи и демо-вход."
    say "production - настоящий сайт (проект prestigo-site): только демо-вход."
  } >&2
  exit 2
}

[ "$#" -eq 1 ] || usage
MODE=$1
case "$MODE" in
  staging) PROJECT=prestigo-staging ;;
  production) PROJECT=prestigo-site ;;
  *) usage ;;
esac

NOTHING="Ничего не изменено."

command -v node >/dev/null 2>&1 || fail "Не найден node. Установите Node.js 24 и запустите программу ещё раз. $NOTHING"
command -v vercel >/dev/null 2>&1 || fail "Не найдена программа Vercel. Установите её: npm install -g vercel. $NOTHING"

# Проект, заданный в настройках этого окна, оказался бы главнее привязки ниже.
unset VERCEL_ORG_ID VERCEL_PROJECT_ID
# Чтобы введённые значения не унаследовали другие программы.
unset VALUE SERVICE_KEY UPSTASH_URL UPSTASH_TOKEN MAIL_KEY MAILBOX DEMO_CODE

WORK=""
PARTIAL=""
cleanup() {
  if [ -n "$WORK" ]; then rm -rf "$WORK"; fi
  if [ -n "$PARTIAL" ]; then rm -f "$PARTIAL"; fi
  # Если ввод прервали на скрытом значении, вернуть показ набираемого текста.
  if [ -t 0 ]; then stty echo 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

WORK=$(mktemp -d "${TMPDIR:-/tmp}/driver-env.XXXXXX")
mkdir "$WORK/bin" "$WORK/link"
# Привязывая папку, программа Vercel сама скачивает через npx и ставит своё
# дополнение для помощников по коду. Здесь это не нужно, поэтому npx для неё
# заменён пустышкой.
printf '#!/bin/sh\nexit 1\n' >"$WORK/bin/npx"
chmod 700 "$WORK/bin/npx"

# Все обращения к программе Vercel идут через эту функцию.
vc() {
  PATH="$WORK/bin:$PATH" vercel "$@"
}

say "Проверяю вход в Vercel и проект $PROJECT."
vc whoami </dev/null || fail "Вход в Vercel не выполнен. Выполните vercel login и запустите программу ещё раз. $NOTHING"

# Привязка с ключом --yes создала бы новый пустой проект, если такого нет.
if ! OUT=$(vc project inspect "$PROJECT" </dev/null 2>&1); then
  printf '%s\n' "$OUT" >&2
  fail "Проект $PROJECT не найден. Возможно, в Vercel выбрана другая команда (меняется через vercel switch). Пришлите текст выше ассистенту. $NOTHING"
fi

# Пустой ввод (</dev/null) не даёт программе выгрузить настройки проекта в файл.
if ! OUT=$(vc link --yes --project "$PROJECT" --cwd "$WORK/link" </dev/null 2>&1); then
  printf '%s\n' "$OUT" >&2
  fail "Не получилось привязать временную папку к проекту $PROJECT. Пришлите текст выше ассистенту. $NOTHING"
fi

# --- Значения ----------------------------------------------------------------

# Ответ остаётся в VALUE. ask_secret не показывает набранное.
ask_secret() {
  printf '%s' "$1"
  VALUE=""
  read -rs VALUE || true
  printf '\n'
}

ask_line() {
  printf '%s' "$1"
  VALUE=""
  read -r VALUE || true
}

# $1: имя настройки. Само значение в сообщения не попадает.
check_value() {
  [ -n "$VALUE" ] || fail "Значение $1 не введено. $NOTHING"
  case "$VALUE" in
    *[[:space:]]* | *[[:cntrl:]]*)
      fail "В значении $1 есть пробел или посторонний знак: похоже, вставлено не то. $NOTHING"
      ;;
  esac
}

say ""
if [ "$MODE" = staging ]; then
  say "Ключи при вводе не видны, это нормально: вставьте и нажмите Enter."

  ask_secret "1 из 5. Секретный ключ Supabase ветки staging (service_role или secret): "
  check_value SUPABASE_SERVICE_ROLE_KEY
  SERVICE_KEY=$VALUE

  ask_line "2 из 5. Адрес Upstash (блок REST API, строка URL): "
  check_value UPSTASH_REDIS_REST_URL
  case "$VALUE" in
    https://?*) ;;
    *) fail "Адрес Upstash должен начинаться с https://. $NOTHING" ;;
  esac
  UPSTASH_URL=$VALUE

  ask_secret "3 из 5. Токен Upstash (блок REST API, строка Token): "
  check_value UPSTASH_REDIS_REST_TOKEN
  UPSTASH_TOKEN=$VALUE

  ask_secret "4 из 5. Ключ Resend (если его нет, просто нажмите Enter): "
  if [ -n "$VALUE" ]; then check_value RESEND_API_KEY; fi
  MAIL_KEY=$VALUE

  ask_line "5 из 5. Адрес демо-ящика на rideprestigo.com: "
else
  ask_line "Адрес демо-ящика на rideprestigo.com: "
fi

MAILBOX=$(printf '%s' "$VALUE" | tr '[:upper:]' '[:lower:]')
printf '%s' "$MAILBOX" | LC_ALL=C grep -Eq '^[a-z0-9._+-]+@rideprestigo\.com$' ||
  fail "Нужен адрес на rideprestigo.com вида имя@rideprestigo.com. $NOTHING"

DEMO_CODE=$(node -e 'process.stdout.write(String(require("node:crypto").randomInt(0, 100000000)).padStart(8, "0"))')
[ "${#DEMO_CODE}" -eq 8 ] || fail "Не получилось придумать код демо-входа. $NOTHING"

# Папка для файла входа готовится заранее: если это не выйдет, настройки не тронуты.
SECRETS_DIR="$HOME/.config/prestigo"
LOGIN_FILE="$SECRETS_DIR/driver-demo-$MODE"
(umask 077 && mkdir -p "$SECRETS_DIR") && chmod 700 "$SECRETS_DIR" ||
  fail "Не получилось подготовить папку $SECRETS_DIR. $NOTHING"

# --- Сохранение --------------------------------------------------------------

# $1: имя настройки, $2: значение. printf встроен в bash, поэтому значение не
# видно в списке программ и уходит только на стандартный ввод.
save() {
  local out
  if ! out=$(printf '%s' "$2" | vc env add "$1" production --force --sensitive --cwd "$WORK/link" 2>&1); then
    case "$out" in
      *"$2"*) ;; # ответ программы повторяет значение: на экран он не выводится
      *) printf '%s\n' "$out" >&2 ;;
    esac
    fail "Не получилось сохранить настройку $1. Пришлите текст выше ассистенту. Программу можно запустить ещё раз, вреда не будет."
  fi
  say "Сохранено: $1"
}

say ""
if [ "$MODE" = staging ]; then
  save SUPABASE_SERVICE_ROLE_KEY "$SERVICE_KEY"
  save UPSTASH_REDIS_REST_URL "$UPSTASH_URL"
  save UPSTASH_REDIS_REST_TOKEN "$UPSTASH_TOKEN"
  if [ -n "$MAIL_KEY" ]; then
    save RESEND_API_KEY "$MAIL_KEY"
  else
    say "Ключ Resend не задан: письма с кодом с копии не уходят, работает демо-вход."
  fi
fi
save DRIVER_DEMO_EMAIL "$MAILBOX"
save DRIVER_DEMO_CODE "$DEMO_CODE"

# --- Файл входа --------------------------------------------------------------

PARTIAL="$LOGIN_FILE.new.$$"
(umask 077 && printf '%s\n%s\n' "$MAILBOX" "$DEMO_CODE" >"$PARTIAL") && chmod 600 "$PARTIAL" &&
  mv -f "$PARTIAL" "$LOGIN_FILE" ||
  fail "Настройки сохранены, но файл $LOGIN_FILE записать не получилось. Запустите программу ещё раз."
PARTIAL=""

say ""
if [ "$MODE" = production ]; then
  say "Новый код начнёт действовать после следующей выкладки сайта."
fi
say "Адрес и код демо-входа записаны в файл $LOGIN_FILE, никому не присылайте его содержимое."
say "Готово"
