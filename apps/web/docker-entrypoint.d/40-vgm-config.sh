#!/bin/sh
# Runs from the official nginx image entrypoint before nginx starts.
# Generates the runtime frontend config (API base URL) and adjusts the CSP
# connect-src directive when the API lives on a different origin.
#
# Default: "/api" (the external reverse proxy strips /api and forwards to the
# API container, whose routes are served at "/"). Set API_BASE_URL="/" to call
# the API at the origin root, or an absolute URL such as
# "https://api.example.com/api".
set -eu

API_BASE="${API_BASE_URL:-/api}"

# Normalize trailing slashes ("/api/" -> "/api", "/" -> "").
while [ "$API_BASE" != "${API_BASE%/}" ]; do
  API_BASE="${API_BASE%/}"
done

if ! printf '%s' "$API_BASE" | grep -Eq '^(/[A-Za-z0-9._~/-]*|https?://[^/"[:space:]\\]+(/[^"[:space:]\\]*)?)?$'; then
  echo "[vgm] ERROR: API_BASE_URL must be a relative path like /api or an http(s) URL without quotes/spaces (e.g. https://api.example.com/api)" >&2
  exit 1
fi

printf 'window.__VGM_CONFIG__ = { apiBaseUrl: "%s" };\n' "$API_BASE" > /usr/share/nginx/html/config.js

CONNECT_SRC="'self'"
case "$API_BASE" in
  http://*|https://*)
    API_ORIGIN="$(printf '%s' "$API_BASE" | sed -E 's#^(https?://[^/]+).*#\1#')"
    CONNECT_SRC="'self' $API_ORIGIN"
    ;;
esac

cat > /etc/nginx/snippets/vgm-security-headers.conf <<EOF
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: https://images.igdb.com https://images.launchbox-app.com; font-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src ${CONNECT_SRC}" always;
EOF

echo "[vgm] Frontend API base URL: ${API_BASE:-<origin root>}"
