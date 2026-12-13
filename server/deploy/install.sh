#!/usr/bin/env bash
# Ubuntu 22.04/24.04: sudo bash server/deploy/install.sh [domain email]
# Without a domain, access the service using an SSH tunnel.
set -euo pipefail
umask 027

DOMAIN="${1:-}"
EMAIL="${2:-}"
APP_DIR=/opt/overpitted
DATA_DIR=/var/lib/overpitted
SOURCE_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
ASSET_MANIFEST="$SOURCE_DIR/dist/card-assets-manifest.json"
LEGACY_CARDS="$APP_DIR/dist/cards"
PACKAGED_CARDS="$SOURCE_DIR/dist/cards"
DELTA_CARDS="$SOURCE_DIR/card-assets/cards"

if [ "$EUID" -ne 0 ]; then echo 'Run this installer with sudo.' >&2; exit 1; fi
if [ "$SOURCE_DIR" = "$APP_DIR" ]; then echo 'Extract the deployment package elsewhere before installing.' >&2; exit 1; fi
for required in dist/index.html server/start.mjs server/package.json server/deploy/overpitted.service; do
  if [ ! -f "$SOURCE_DIR/$required" ]; then echo "Missing package file: $required" >&2; exit 1; fi
done
if [ -n "$DOMAIN" ]; then
  if [[ ! "$DOMAIN" =~ ^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$ ]] || [[ "$DOMAIN" != *.* ]]; then
    echo 'Supply a hostname, without https:// or a path.' >&2; exit 1
  fi
  if [[ "$EMAIL" != *@*.* ]]; then echo 'Supply your certificate contact email as the second argument.' >&2; exit 1; fi
fi

echo '==> Installing Node.js 24 and deployment tools'
apt-get update
apt-get install -y curl ca-certificates rsync
if ! command -v node >/dev/null || [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 24 ]; then
  setup_file="$(mktemp)"
  trap 'rm -f -- "$setup_file"' EXIT
  curl --fail --show-error --silent --location --retry 3 https://deb.nodesource.com/setup_24.x -o "$setup_file"
  bash "$setup_file"
  apt-get install -y nodejs
fi
node --version

echo '==> Creating service user and persistent data directory'
id -u overpitted >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin overpitted
install -d -m 0755 "$APP_DIR" "$APP_DIR/server" "$APP_DIR/dist"
install -d -m 0700 -o overpitted -g overpitted "$DATA_DIR" "$DATA_DIR/cache" "$DATA_DIR/cards"
if [ -f "$ASSET_MANIFEST" ]; then
  echo '==> Verifying available cards before stopping the service'
  # This is the exact overlay order used below: a corrupt new file must fail,
  # even when an older fallback happens to match the requested manifest.
  node "$SOURCE_DIR/server/lib/card-assets.mjs" verify "$ASSET_MANIFEST" "$DELTA_CARDS" "$PACKAGED_CARDS" "$DATA_DIR/cards" "$LEGACY_CARDS"
else
  echo 'Card manifest is absent; retaining legacy deployment compatibility.'
fi

# Stop before replacing files; persistent account data is never copied or deleted.
if systemctl is-active --quiet overpitted; then systemctl stop overpitted; fi
echo '==> Preserving the card library before replacing executable files'
# Seed only missing legacy files. New resources overlay by checksum, not mtime;
# keep old cards for saved collections, including cards absent from the new pool.
if [ -d "$LEGACY_CARDS" ]; then rsync -a --ignore-existing "$LEGACY_CARDS/" "$DATA_DIR/cards/"; fi
if [ -d "$PACKAGED_CARDS" ]; then rsync -a --checksum "$PACKAGED_CARDS/" "$DATA_DIR/cards/"; fi
if [ -d "$DELTA_CARDS" ]; then rsync -a --checksum "$DELTA_CARDS/" "$DATA_DIR/cards/"; fi
if [ -f "$ASSET_MANIFEST" ]; then
  node "$SOURCE_DIR/server/lib/card-assets.mjs" verify "$ASSET_MANIFEST" "$DATA_DIR/cards"
  install -o overpitted -g overpitted -m 0644 "$ASSET_MANIFEST" "$DATA_DIR/cards-manifest.json"
fi
chown -R overpitted:overpitted "$DATA_DIR/cards"
chmod -R a+rX "$DATA_DIR/cards"

rsync -a --delete --exclude node_modules/ --chown=root:root "$SOURCE_DIR/server/" "$APP_DIR/server/"
rsync -a --delete --chown=root:root "$SOURCE_DIR/dist/" "$APP_DIR/dist/"
chmod -R a+rX "$APP_DIR/server" "$APP_DIR/dist"
cd "$APP_DIR/server"
npm install --omit=dev --ignore-scripts --no-audit --no-fund
chmod -R a+rX "$APP_DIR/server/node_modules"
# Use same-origin API calls for both SSH-tunnel and future HTTPS access.
printf '{"serverUrl":""}\n' > "$APP_DIR/dist/client-config.json"
chmod 0644 "$APP_DIR/dist/client-config.json"

echo '==> Starting service (127.0.0.1:5185)'
install -m 0644 "$APP_DIR/server/deploy/overpitted.service" /etc/systemd/system/overpitted.service
systemctl daemon-reload
systemctl enable overpitted
systemctl restart overpitted
ready=false
for attempt in {1..20}; do
  if curl --fail --silent --max-time 2 http://127.0.0.1:5185/api/health >/dev/null; then ready=true; break; fi
  sleep 1
done
if [ "$ready" != true ]; then
  journalctl -u overpitted -n 40 --no-pager
  echo 'Service health check failed.' >&2
  exit 1
fi
curl --fail --silent http://127.0.0.1:5185/api/health
echo

if [ -n "$DOMAIN" ]; then
  echo '==> Configuring Nginx and HTTPS (DNS and ports 80/443 must already be ready)'
  apt-get install -y nginx certbot python3-certbot-nginx
  sed "s/ovp.example.com/$DOMAIN/g" "$APP_DIR/server/deploy/nginx.conf" > /etc/nginx/sites-available/overpitted
  ln -sf /etc/nginx/sites-available/overpitted /etc/nginx/sites-enabled/overpitted
  nginx -t
  systemctl enable --now nginx
  systemctl reload nginx
  # Failure is an error: do not claim HTTPS is ready if certificate issuance fails.
  certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --redirect -m "$EMAIL"
  printf '{"serverUrl":"https://%s"}\n' "$DOMAIN" > "$DATA_DIR/public-origin.json"
  chown overpitted:overpitted "$DATA_DIR/public-origin.json"
  chmod 0600 "$DATA_DIR/public-origin.json"
  echo "Admin: https://$DOMAIN/?page=admin"
else
  echo 'No domain: service is reachable only on the server or through an SSH tunnel.'
  echo 'On your PC: ssh -N -L 15185:127.0.0.1:5185 USER@SERVER_IP'
  echo 'Then open: http://127.0.0.1:15185/?page=admin'
fi
echo 'To display the admin key locally: sudo cat /var/lib/overpitted/admin-key.txt'
echo 'Persistent data and card images: /var/lib/overpitted (back up this directory while the service is stopped).'
echo 'Firewall and cloud security-group rules were not changed.'
