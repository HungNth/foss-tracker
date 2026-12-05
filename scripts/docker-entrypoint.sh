#!/bin/sh
set -eu

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
CONFIG_PATH="${CONFIG_PATH:-/config/config.yaml}"
DB_PATH="${DB_PATH:-/data/foss-tracker.db}"

DB_DIR="$(dirname "$DB_PATH")"
CFG_DIR="$(dirname "$CONFIG_PATH")"

mkdir -p "$DB_DIR" "$CFG_DIR"

if [ "$(id -u)" = "0" ]; then
  chown -R "${PUID}:${PGID}" "$DB_DIR"
  # Only chown the mounted config directory itself (plus config.yaml if present) so sibling host files stay untouched.
  chown "${PUID}:${PGID}" "$CFG_DIR" 2>/dev/null || true
  if [ -e "$CONFIG_PATH" ]; then
    chown "${PUID}:${PGID}" "$CONFIG_PATH" 2>/dev/null || true
  fi
  exec su-exec "${PUID}:${PGID}" /foss-tracker "$@"
fi

exec /foss-tracker "$@"
