#!/bin/sh
# Runs from the official nginx image entrypoint before nginx starts.
# Generates the runtime frontend config (API base URL) and adjusts the CSP
# connect-src directive when the API lives on a different origin.
set -eu

API_BASE="${API_BASE_URL:-}"

# Normalize trailing slashes.
while [ "$API_BASE" != "${API_BASE%/}" ]; do
  API_BASE="${API_BASE%/}"
done

if [ -n "$API_BASE" ]; then
  # Expect an origin such as https://api.example.com (no path, quotes or spaces).
  if ! printf '%s' "$API_BASE" | grep -Eq '^https?://[^/"[:space:]\\]+$'; then
    echo "[vgm] ERROR: API_BASE_URL must be empty or an http(s) origin without path/quotes/spaces (e.g. https://api.example.com)" >&2
    exit 1
  fi
fi

printf 'window.__VGM_CONFIG__ = { apiBaseUrl: "%s" };\n' "$API_BASE" > /usr/share/nginx/html/config.js

CONNECT_SRC="'self'"
if [ -n "$API_BASE" ]; then
  CONNECT_SRC="'self' $API_BASE"
fi

cat > /etc/nginx/snippets/vgm-security-headers.conf <<EOF
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;
add_header Content-Security-Policy "default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data: https://images.igdb.com https://images.launchbox-app.com; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src ${CONNECT_SRC}" always;
EOF

echo "[vgm] Frontend API base URL: ${API_BASE:-<same-origin /api>}"
