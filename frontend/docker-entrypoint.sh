#!/bin/sh
set -eu

api_url=${VITE_API_URL:-http://localhost:4000/api/v1}
if ! printf '%s\n' "$api_url" | grep -Eq '^(https://[A-Za-z0-9.-]+|http://(localhost|127\.0\.0\.1))(:[0-9]{1,5})?(/[A-Za-z0-9._/-]*)?$'; then
    echo 'Configura VITE_API_URL con una URL HTTPS válida (HTTP solo para localhost).' >&2
    exit 1
fi
api_origin=$(printf '%s\n' "$api_url" | sed -E 's@^(https?://[^/]+).*@\1@')

cat <<EOF >/usr/share/nginx/html/runtime-env.js
window.__APP_CONFIG__ = { VITE_API_URL: "$api_url" };
EOF

cat <<EOF >/etc/nginx/curiel-security.conf
add_header Content-Security-Policy "default-src 'self'; script-src 'self' https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' $api_origin https://res.cloudinary.com https://nominatim.openstreetmap.org https://fonts.googleapis.com https://fonts.gstatic.com https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none';" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "DENY" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
EOF
