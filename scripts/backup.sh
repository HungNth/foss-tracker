#!/usr/bin/env bash
set -euo pipefail

# Ensure standard system and user binary directories are on PATH (important under cron).
export PATH="${PATH:-}:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${HOME:-/root}/.local/bin"

SCRIPT_SOURCE="${BASH_SOURCE[0]}"
SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_SOURCE")" && pwd)"
SCRIPT_ABS="${SCRIPT_DIR}/$(basename "$SCRIPT_SOURCE")"

# Support running either from repo (`scripts/backup.sh`) or deployed root (`./backup.sh`).
if [[ "$(basename "$SCRIPT_DIR")" == "scripts" ]] && {
  [[ -f "${SCRIPT_DIR}/../docker-compose.yml" ]] ||
  [[ -f "${SCRIPT_DIR}/../.env" ]] ||
  [[ -f "${SCRIPT_DIR}/../.env.example" ]]
}; then
  ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
else
  ROOT_DIR="$SCRIPT_DIR"
fi

BACKUP_DIR="${ROOT_DIR}/backups"
LOG_FILE="${BACKUP_DIR}/backup.log"
ENV_FILE="${ROOT_DIR}/.env"
CRON_TAG="# foss-tracker-backup:${ROOT_DIR}"

# Default BACKUP_* configuration values (overridden safely from .env).
BACKUP_TIME="02:00"
BACKUP_RCLONE_REMOTE=""
BACKUP_RCLONE_PATH="foss-tracker"
BACKUP_KEEP_LOCAL="7"
BACKUP_KEEP_REMOTE="30"
BACKUP_TELEGRAM_ENABLED="false"
BACKUP_TELEGRAM_BOT_TOKEN=""
BACKUP_TELEGRAM_CHAT_ID=""
BACKUP_TELEGRAM_THREAD_ID=""
BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS="false"

# Runtime state for cleanup and error reporting.
START_EPOCH="$(date +%s)"
STAGING_DIR=""
ARCHIVE_TMP=""
STOPPED_CONTAINER="false"
LOCK_DIR_HELD="false"
LOCK_DIR_PATH="${BACKUP_DIR}/.backup.lock.d"
COMPOSE_CMD=()
REMOTE_TARGET=""
CRON_HOUR=""
CRON_MIN=""
LOCAL_KEPT_COUNT=0
REMOTE_KEPT_COUNT=0

log_line() {
  local level="$1"
  shift
  local msg="$*"
  local ts line
  ts="$(date '+%Y-%m-%d %H:%M:%S')"
  line="[${ts}] [${level}] ${msg}"

  if [[ "$level" == "ERROR" ]]; then
    printf '%s\n' "$line" >&2
  else
    printf '%s\n' "$line"
  fi

  # Avoid duplicating lines when stdout is already redirected to LOG_FILE (e.g., cron).
  if [[ -d "$BACKUP_DIR" ]] && [[ ! "$LOG_FILE" -ef /dev/stdout ]] && [[ ! "$LOG_FILE" -ef /dev/stderr ]]; then
    printf '%s\n' "$line" >> "$LOG_FILE"
  fi
}

log_info() {
  log_line "INFO" "$@"
}

log_warn() {
  log_line "WARN" "$@"
}

log_error() {
  log_line "ERROR" "$@"
}

is_true() {
  local val="${1:-}"
  val="$(printf '%s' "$val" | tr '[:upper:]' '[:lower:]')"
  case "$val" in
    true|1|yes|on) return 0 ;;
    *) return 1 ;;
  esac
}

is_non_negative_int() {
  [[ "${1:-}" =~ ^[0-9]+$ ]]
}

trim_spaces() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

# Parse only recognized BACKUP_* keys from .env without executing shell expansions or globs.
load_env_file() {
  local file="$1"
  local raw line key val

  while IFS= read -r raw || [[ -n "$raw" ]]; do
    raw="${raw%$'\r'}"
    line="$(trim_spaces "$raw")"

    [[ -z "$line" || "$line" == \#* ]] && continue

    if [[ "$line" == export[[:space:]]* ]]; then
      line="$(trim_spaces "${line#export}")"
    fi

    [[ "$line" != *=* ]] && continue

    key="$(trim_spaces "${line%%=*}")"
    val="${line#*=}"

    [[ ! "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] && continue

    val="$(trim_spaces "$val")"
    if [[ ${#val} -ge 2 && "${val:0:1}" == '"' && "${val: -1}" == '"' ]]; then
      val="${val:1:${#val}-2}"
    elif [[ ${#val} -ge 2 && "${val:0:1}" == "'" && "${val: -1}" == "'" ]]; then
      val="${val:1:${#val}-2}"
    else
      if [[ "$val" =~ ^(.*[^[:space:]])[[:space:]]+#.*$ ]]; then
        val="$(trim_spaces "${BASH_REMATCH[1]}")"
      elif [[ "$val" == \#* ]]; then
        val=""
      fi
    fi

    case "$key" in
      BACKUP_TIME) BACKUP_TIME="$val" ;;
      BACKUP_RCLONE_REMOTE) BACKUP_RCLONE_REMOTE="$val" ;;
      BACKUP_RCLONE_PATH) BACKUP_RCLONE_PATH="$val" ;;
      BACKUP_KEEP_LOCAL) BACKUP_KEEP_LOCAL="$val" ;;
      BACKUP_KEEP_REMOTE) BACKUP_KEEP_REMOTE="$val" ;;
      BACKUP_TELEGRAM_ENABLED) BACKUP_TELEGRAM_ENABLED="$val" ;;
      BACKUP_TELEGRAM_BOT_TOKEN) BACKUP_TELEGRAM_BOT_TOKEN="$val" ;;
      BACKUP_TELEGRAM_CHAT_ID) BACKUP_TELEGRAM_CHAT_ID="$val" ;;
      BACKUP_TELEGRAM_THREAD_ID) BACKUP_TELEGRAM_THREAD_ID="$val" ;;
      BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS) BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS="$val" ;;
    esac
  done < "$file"
}

parse_backup_time() {
  local t="$1"
  if [[ ! "$t" =~ ^([01][0-9]|2[0-3]):([0-5][0-9])$ ]]; then
    return 1
  fi
  CRON_HOUR="$((10#${BASH_REMATCH[1]}))"
  CRON_MIN="$((10#${BASH_REMATCH[2]}))"
  return 0
}

normalize_remote_target() {
  local remote="${1%:}"
  local rpath="$2"
  # Trim leading and trailing slashes from remote path.
  while [[ "$rpath" == /* ]]; do rpath="${rpath#/}"; done
  while [[ "$rpath" == */ ]]; do rpath="${rpath%/}"; done

  if [[ -n "$rpath" ]]; then
    printf '%s:%s' "$remote" "$rpath"
  else
    printf '%s:' "$remote"
  fi
}

remote_file_path() {
  local target="$1"
  local filename="$2"
  if [[ "$target" == *: ]]; then
    printf '%s%s' "$target" "$filename"
  else
    printf '%s/%s' "$target" "$filename"
  fi
}

sanitize_message() {
  local msg="$1"
  if [[ -n "$BACKUP_TELEGRAM_BOT_TOKEN" ]]; then
    msg="${msg//"$BACKUP_TELEGRAM_BOT_TOKEN"/[REDACTED]}"
  fi
  if [[ ${#msg} -gt 1200 ]]; then
    msg="${msg:0:1200}...(truncated)"
  fi
  printf '%s' "$msg"
}

send_telegram() {
  local status="$1"
  local message="$2"

  if ! is_true "$BACKUP_TELEGRAM_ENABLED"; then
    return 0
  fi

  if [[ "$status" == "success" ]] && ! is_true "$BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS"; then
    return 0
  fi

  if [[ -z "$BACKUP_TELEGRAM_BOT_TOKEN" || -z "$BACKUP_TELEGRAM_CHAT_ID" ]]; then
    log_warn "Telegram notification skipped: BACKUP_TELEGRAM_BOT_TOKEN or BACKUP_TELEGRAM_CHAT_ID is empty."
    return 0
  fi

  if ! command -v curl >/dev/null 2>&1; then
    log_warn "Telegram notification skipped: curl command not found."
    return 0
  fi

  local clean_msg
  clean_msg="$(sanitize_message "$message")"

  local curl_args=(
    -fsS
    --max-time 15
    -K -
    --data-urlencode "chat_id=${BACKUP_TELEGRAM_CHAT_ID}"
    --data-urlencode "text=${clean_msg}"
  )
  if [[ -n "$BACKUP_TELEGRAM_THREAD_ID" ]]; then
    curl_args+=(--data-urlencode "message_thread_id=${BACKUP_TELEGRAM_THREAD_ID}")
  fi

  local err_out
  if ! err_out="$(printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$BACKUP_TELEGRAM_BOT_TOKEN" | curl "${curl_args[@]}" 2>&1 >/dev/null)"; then
    err_out="$(sanitize_message "$err_out")"
    log_warn "Failed to send Telegram notification: ${err_out}"
  fi
  return 0
}

format_duration() {
  local secs="$1"
  if [[ "$secs" -lt 60 ]]; then
    printf '%ss' "$secs"
  else
    printf '%sm%ss' "$((secs / 60))" "$((secs % 60))"
  fi
}

detect_compose_cmd() {
  if command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD=(docker-compose)
  else
    COMPOSE_CMD=()
  fi
}

cleanup() {
  if [[ "$STOPPED_CONTAINER" == "true" && ${#COMPOSE_CMD[@]} -gt 0 && -f "${ROOT_DIR}/docker-compose.yml" ]]; then
    "${COMPOSE_CMD[@]}" -f "${ROOT_DIR}/docker-compose.yml" start foss-tracker >/dev/null 2>&1 || true
    STOPPED_CONTAINER="false"
  fi
  if [[ -n "$ARCHIVE_TMP" && -f "$ARCHIVE_TMP" ]]; then
    rm -f "$ARCHIVE_TMP" || true
  fi
  if [[ -n "$STAGING_DIR" && -d "$STAGING_DIR" ]]; then
    rm -rf "$STAGING_DIR" || true
  fi
  if [[ "$LOCK_DIR_HELD" == "true" && -d "$LOCK_DIR_PATH" ]]; then
    rmdir "$LOCK_DIR_PATH" >/dev/null 2>&1 || true
  fi
}

fail_backup() {
  local step="$1"
  local detail="$2"
  local elapsed host msg clean_detail

  elapsed="$(format_duration "$(( $(date +%s) - START_EPOCH ))")"
  host="$(hostname -s 2>/dev/null || hostname 2>/dev/null || printf 'unknown')"
  clean_detail="$(sanitize_message "$detail")"

  log_error "Backup failed at [${step}]: ${clean_detail}"

  msg=$(printf '[FOSS Tracker] Backup FAILED\nHost: %s\nStep: %s\nRemote: %s\nDuration: %s\nError: %s' \
    "$host" "$step" "${REMOTE_TARGET:-not configured}" "$elapsed" "$clean_detail")
  send_telegram "failure" "$msg"
  exit 1
}

acquire_lock() {
  if command -v flock >/dev/null 2>&1; then
    exec 9>"${BACKUP_DIR}/.backup.lock"
    if ! flock -n 9; then
      log_error "Another backup process is already running (lock: ${BACKUP_DIR}/.backup.lock)."
      exit 1
    fi
  else
    if ! mkdir "$LOCK_DIR_PATH" 2>/dev/null; then
      log_error "Another backup process is already running (lock: ${LOCK_DIR_PATH})."
      exit 1
    fi
    LOCK_DIR_HELD="true"
  fi
}

copy_data_dir() {
  local src_dir="${ROOT_DIR}/data"
  local dst_dir="${STAGING_DIR}/data"
  local db_file="${src_dir}/foss-tracker.db"
  local err_out

  if [[ ! -d "$src_dir" ]]; then
    log_warn "Directory ${src_dir} does not exist; skipping data backup."
    return 0
  fi

  mkdir -p "$dst_dir"

  if [[ ! -f "$db_file" ]]; then
    if ! err_out="$(cp -a "${src_dir}/." "${dst_dir}/" 2>&1)"; then
      fail_backup "stage data" "$err_out"
    fi
    return 0
  fi

  if command -v sqlite3 >/dev/null 2>&1; then
    log_info "Snapshotting SQLite database via sqlite3 .backup."
    local item base escaped_dest
    shopt -s dotglob nullglob
    for item in "${src_dir}"/*; do
      base="$(basename "$item")"
      case "$base" in
        foss-tracker.db|foss-tracker.db-wal|foss-tracker.db-shm) continue ;;
      esac
      if ! err_out="$(cp -a "$item" "${dst_dir}/" 2>&1)"; then
        shopt -u dotglob nullglob
        fail_backup "stage data" "$err_out"
      fi
    done
    shopt -u dotglob nullglob

    escaped_dest="${dst_dir//\'/\'\'}/foss-tracker.db"
    if ! err_out="$(sqlite3 "$db_file" ".timeout 10000" ".backup '${escaped_dest}'" 2>&1)"; then
      fail_backup "sqlite3 snapshot" "$err_out"
    fi
    return 0
  fi

  detect_compose_cmd
  local running="false"
  if [[ ${#COMPOSE_CMD[@]} -gt 0 && -f "${ROOT_DIR}/docker-compose.yml" ]]; then
    if "${COMPOSE_CMD[@]}" -f "${ROOT_DIR}/docker-compose.yml" ps --status running --services 2>/dev/null | grep -qx "foss-tracker"; then
      running="true"
    fi
  fi

  if [[ "$running" == "true" ]]; then
    log_info "sqlite3 not found; stopping foss-tracker temporarily for consistent SQLite copy."
    if ! err_out="$("${COMPOSE_CMD[@]}" -f "${ROOT_DIR}/docker-compose.yml" stop foss-tracker 2>&1)"; then
      fail_backup "docker stop" "$err_out"
    fi
    STOPPED_CONTAINER="true"

    if ! err_out="$(cp -a "${src_dir}/." "${dst_dir}/" 2>&1)"; then
      fail_backup "stage data" "$err_out"
    fi

    if ! err_out="$("${COMPOSE_CMD[@]}" -f "${ROOT_DIR}/docker-compose.yml" start foss-tracker 2>&1)"; then
      fail_backup "docker start" "$err_out"
    fi
    STOPPED_CONTAINER="false"
  else
    if ! err_out="$(cp -a "${src_dir}/." "${dst_dir}/" 2>&1)"; then
      fail_backup "stage data" "$err_out"
    fi
  fi
}

prune_local_backups() {
  local keep="$1"

  if [[ "$keep" -eq 0 ]]; then
    local existing=()
    shopt -s nullglob
    existing=("${BACKUP_DIR}"/foss-tracker-backup-*.tar.gz)
    shopt -u nullglob
    LOCAL_KEPT_COUNT="${#existing[@]}"
    return 0
  fi

  local files=()
  local f
  shopt -s nullglob
  local raw_files=("${BACKUP_DIR}"/foss-tracker-backup-*.tar.gz)
  shopt -u nullglob

  if [[ ${#raw_files[@]} -gt 0 ]]; then
    while IFS= read -r f; do
      [[ -n "$f" ]] && files+=("$f")
    done < <(printf '%s\n' "${raw_files[@]}" | LC_ALL=C sort)
  fi

  local total="${#files[@]}"
  if [[ "$total" -gt "$keep" ]]; then
    local remove_count=$((total - keep))
    local i
    for ((i = 0; i < remove_count; i++)); do
      rm -f "${files[$i]}"
      log_info "Removed old local backup: $(basename "${files[$i]}")"
    done
    LOCAL_KEPT_COUNT="$keep"
  else
    LOCAL_KEPT_COUNT="$total"
  fi
}

prune_remote_backups() {
  local target="$1"
  local keep="$2"
  local list_out err_out
  local files=()
  local line

  if ! list_out="$(rclone lsf --files-only --include "foss-tracker-backup-*.tar.gz" "$target" 2>&1)"; then
    fail_backup "remote retention" "$list_out"
  fi

  if [[ -n "$list_out" ]]; then
    while IFS= read -r line; do
      line="${line%/}"
      [[ -n "$line" ]] && files+=("$line")
    done < <(printf '%s\n' "$list_out" | LC_ALL=C sort)
  fi

  local total="${#files[@]}"
  if [[ "$keep" -eq 0 ]]; then
    REMOTE_KEPT_COUNT="$total"
    return 0
  fi

  if [[ "$total" -gt "$keep" ]]; then
    local remove_count=$((total - keep))
    local i file_target
    for ((i = 0; i < remove_count; i++)); do
      file_target="$(remote_file_path "$target" "${files[$i]}")"
      if ! err_out="$(rclone deletefile "$file_target" 2>&1)"; then
        fail_backup "remote retention" "$err_out"
      fi
      log_info "Removed old remote backup: ${files[$i]}"
    done
    REMOTE_KEPT_COUNT="$keep"
  else
    REMOTE_KEPT_COUNT="$total"
  fi
}

run_backup() {
  mkdir -p "$BACKUP_DIR"
  acquire_lock
  trap cleanup EXIT

  if [[ ! -f "$ENV_FILE" ]]; then
    fail_backup "configuration" "Missing ${ENV_FILE}"
  fi
  load_env_file "$ENV_FILE"

  if [[ -z "$BACKUP_RCLONE_REMOTE" ]]; then
    fail_backup "configuration" "BACKUP_RCLONE_REMOTE is not set in ${ENV_FILE}"
  fi
  REMOTE_TARGET="$(normalize_remote_target "$BACKUP_RCLONE_REMOTE" "$BACKUP_RCLONE_PATH")"

  if ! is_non_negative_int "$BACKUP_KEEP_LOCAL"; then
    fail_backup "configuration" "BACKUP_KEEP_LOCAL must be a non-negative integer (got: ${BACKUP_KEEP_LOCAL})"
  fi
  if ! is_non_negative_int "$BACKUP_KEEP_REMOTE"; then
    fail_backup "configuration" "BACKUP_KEEP_REMOTE must be a non-negative integer (got: ${BACKUP_KEEP_REMOTE})"
  fi

  if ! command -v tar >/dev/null 2>&1; then
    fail_backup "prerequisites" "tar command not found"
  fi
  if ! command -v rclone >/dev/null 2>&1; then
    fail_backup "prerequisites" "rclone command not found"
  fi

  log_info "Starting backup (root: ${ROOT_DIR}, remote: ${REMOTE_TARGET})."

  STAGING_DIR="$(mktemp -d "${TMPDIR:-/tmp}/foss-tracker-backup.XXXXXX")"
  local err_out

  if ! err_out="$(cp -a "$ENV_FILE" "${STAGING_DIR}/.env" 2>&1)"; then
    fail_backup "stage .env" "$err_out"
  fi

  if [[ -f "${ROOT_DIR}/docker-compose.yml" ]]; then
    if ! err_out="$(cp -a "${ROOT_DIR}/docker-compose.yml" "${STAGING_DIR}/docker-compose.yml" 2>&1)"; then
      fail_backup "stage docker-compose.yml" "$err_out"
    fi
  else
    log_warn "File ${ROOT_DIR}/docker-compose.yml does not exist; skipping."
  fi

  if [[ -d "${ROOT_DIR}/config" ]]; then
    if ! err_out="$(cp -a "${ROOT_DIR}/config" "${STAGING_DIR}/config" 2>&1)"; then
      fail_backup "stage config" "$err_out"
    fi
  else
    log_warn "Directory ${ROOT_DIR}/config does not exist; skipping."
  fi

  copy_data_dir

  local timestamp archive_name archive_path archive_size
  timestamp="$(date +%Y%m%d-%H%M%S)"
  archive_name="foss-tracker-backup-${timestamp}.tar.gz"
  archive_path="${BACKUP_DIR}/${archive_name}"
  ARCHIVE_TMP="${archive_path}.tmp"

  if ! err_out="$(tar -czf "$ARCHIVE_TMP" -C "$STAGING_DIR" . 2>&1)"; then
    fail_backup "archive" "$err_out"
  fi
  chmod 600 "$ARCHIVE_TMP"
  mv "$ARCHIVE_TMP" "$archive_path"
  ARCHIVE_TMP=""

  archive_size="$(du -h "$archive_path" | awk '{print $1}')"
  log_info "Created local archive: ${archive_name} (${archive_size})."

  if ! err_out="$(rclone copy "$archive_path" "$REMOTE_TARGET" 2>&1)"; then
    log_warn "Local archive preserved at ${archive_path}; skipping retention after upload failure."
    fail_backup "rclone upload" "$err_out"
  fi
  log_info "Uploaded ${archive_name} to ${REMOTE_TARGET}."

  prune_local_backups "$BACKUP_KEEP_LOCAL"
  prune_remote_backups "$REMOTE_TARGET" "$BACKUP_KEEP_REMOTE"

  local elapsed host summary_msg
  elapsed="$(format_duration "$(( $(date +%s) - START_EPOCH ))")"
  host="$(hostname -s 2>/dev/null || hostname 2>/dev/null || printf 'unknown')"

  log_info "Backup completed in ${elapsed} (local kept: ${LOCAL_KEPT_COUNT}, remote kept: ${REMOTE_KEPT_COUNT})."

  summary_msg=$(printf '[FOSS Tracker] Backup SUCCEEDED\nHost: %s\nArchive: %s (%s)\nRemote: %s\nRetention: local=%s, remote=%s\nDuration: %s' \
    "$host" "$archive_name" "$archive_size" "$REMOTE_TARGET" "$LOCAL_KEPT_COUNT" "$REMOTE_KEPT_COUNT" "$elapsed")
  send_telegram "success" "$summary_msg"
}

install_cron() {
  if [[ ! -f "$ENV_FILE" ]]; then
    printf 'Error: missing %s\n' "$ENV_FILE" >&2
    exit 1
  fi
  load_env_file "$ENV_FILE"

  if ! parse_backup_time "$BACKUP_TIME"; then
    printf 'Error: BACKUP_TIME must be 24-hour HH:MM (00:00..23:59), got: %s\n' "$BACKUP_TIME" >&2
    exit 1
  fi

  if ! command -v crontab >/dev/null 2>&1; then
    printf 'Error: crontab command not found.\n' >&2
    exit 1
  fi

  mkdir -p "$BACKUP_DIR"

  local existing filtered new_line
  existing="$(crontab -l 2>/dev/null || true)"
  filtered="$(printf '%s\n' "$existing" | grep -Fv "$CRON_TAG" || true)"
  new_line="${CRON_MIN} ${CRON_HOUR} * * * \"${SCRIPT_ABS}\" >> \"${LOG_FILE}\" 2>&1 ${CRON_TAG}"

  if [[ -n "$filtered" ]]; then
    printf '%s\n%s\n' "$filtered" "$new_line" | crontab -
  else
    printf '%s\n' "$new_line" | crontab -
  fi

  printf 'Installed cron schedule (%s daily): %s\n' "$BACKUP_TIME" "$new_line"
}

uninstall_cron() {
  if ! command -v crontab >/dev/null 2>&1; then
    printf 'Error: crontab command not found.\n' >&2
    exit 1
  fi

  local existing filtered
  existing="$(crontab -l 2>/dev/null || true)"
  if ! printf '%s\n' "$existing" | grep -Fq "$CRON_TAG"; then
    printf 'No cron entry found for %s\n' "$ROOT_DIR"
    return 0
  fi

  filtered="$(printf '%s\n' "$existing" | grep -Fv "$CRON_TAG" || true)"
  if [[ -n "$filtered" ]]; then
    printf '%s\n' "$filtered" | crontab -
  else
    printf '' | crontab -
  fi

  printf 'Removed cron entry for %s\n' "$ROOT_DIR"
}

print_usage() {
  cat <<'EOF'
Usage: backup.sh [OPTION]

Back up .env, docker-compose.yml, ./data, and ./config into ./backups/*.tar.gz,
upload via rclone, enforce local/remote retention, and send Telegram alerts.

Options:
  (no arguments)    Run backup immediately
  --install-cron    Install/update daily cron job using BACKUP_TIME (HH:MM) in .env
  --uninstall-cron  Remove the cron job for this deployment
  -h, --help        Show this help message

Relevant .env variables:
  BACKUP_TIME, BACKUP_RCLONE_REMOTE, BACKUP_RCLONE_PATH,
  BACKUP_KEEP_LOCAL, BACKUP_KEEP_REMOTE,
  BACKUP_TELEGRAM_ENABLED, BACKUP_TELEGRAM_BOT_TOKEN,
  BACKUP_TELEGRAM_CHAT_ID, BACKUP_TELEGRAM_THREAD_ID,
  BACKUP_TELEGRAM_NOTIFY_ON_SUCCESS
EOF
}

main() {
  case "${1:-}" in
    "")
      run_backup
      ;;
    --install-cron)
      if [[ $# -gt 1 ]]; then
        printf 'Error: unexpected argument: %s\n' "$2" >&2
        exit 1
      fi
      install_cron
      ;;
    --uninstall-cron)
      if [[ $# -gt 1 ]]; then
        printf 'Error: unexpected argument: %s\n' "$2" >&2
        exit 1
      fi
      uninstall_cron
      ;;
    -h|--help)
      print_usage
      ;;
    *)
      printf 'Error: unknown option: %s\n\n' "$1" >&2
      print_usage >&2
      exit 1
      ;;
  esac
}

main "$@"
