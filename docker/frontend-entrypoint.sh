#!/bin/sh
set -eu

: "${DOCKFLARE_BASIC_AUTH_USER:?DOCKFLARE_BASIC_AUTH_USER must be set}"
: "${DOCKFLARE_BASIC_AUTH_PASSWORD:?DOCKFLARE_BASIC_AUTH_PASSWORD must be set}"

HTPASSWD_FILE="${DOCKFLARE_HTPASSWD_FILE:-/etc/nginx/.htpasswd}"
ALLOWED_IPS_FILE="${DOCKFLARE_ALLOWED_IPS_FILE:-/etc/nginx/conf.d/allowed-ips.inc}"

printf "%s:%s\n" \
  "$DOCKFLARE_BASIC_AUTH_USER" \
  "$(openssl passwd -apr1 "$DOCKFLARE_BASIC_AUTH_PASSWORD")" \
  > "$HTPASSWD_FILE"

: > "$ALLOWED_IPS_FILE"
if [ -n "${DOCKFLARE_ALLOWED_IPS:-}" ]; then
  for raw_ip in $(printf '%s' "$DOCKFLARE_ALLOWED_IPS" | tr ',' ' '); do
    [ -n "$raw_ip" ] || continue
    case "$raw_ip" in
      *[!0-9a-fA-F.:/]*)
        echo "Invalid entry in DOCKFLARE_ALLOWED_IPS: $raw_ip" >&2
        exit 1
        ;;
    esac
    printf 'allow %s;\n' "$raw_ip" >> "$ALLOWED_IPS_FILE"
  done
fi

if [ "${DOCKFLARE_ENTRYPOINT_DRY_RUN:-0}" = "1" ]; then
  exit 0
fi

exec /docker-entrypoint.sh "$@"
