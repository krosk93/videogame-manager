#!/bin/sh
set -eu

APP_DIR="/app"
TSX="$APP_DIR/apps/api/node_modules/.bin/tsx"
LAUNCHBOX_DB="${LAUNCHBOX_DB_PATH:-/data/launchbox/launchbox.db}"

# First boot: build the offline LaunchBox catalog inside the persistent volume.
# It is best-effort: if the download fails, the API starts and falls back to IGDB.
if [ "${LAUNCHBOX_AUTO_SYNC:-1}" = "1" ] && [ ! -f "$LAUNCHBOX_DB" ]; then
  echo "[entrypoint] LaunchBox catalog not found at $LAUNCHBOX_DB; starting one-time sync..."
  if ! "$TSX" "$APP_DIR/packages/launchbox/src/sync.ts"; then
    echo "[entrypoint] WARNING: LaunchBox sync failed; continuing without the offline catalog." >&2
  fi
fi

exec "$TSX" "$APP_DIR/apps/api/src/index.ts"
