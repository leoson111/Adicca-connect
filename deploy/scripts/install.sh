#!/usr/bin/env bash
# One-time install of ADICCA Connect on a fresh Ubuntu 24.04+ server.
# Usage (as root, from the repo's deploy/ folder):
#   APP_DOMAIN=connect.example.com TURN_DOMAIN=turn.example.com LETSENCRYPT_EMAIL=you@example.com ./scripts/install.sh
# Both domains must already have DNS A records pointing at this server.
set -euo pipefail
cd "$(dirname "$0")/.."

: "${APP_DOMAIN:?set APP_DOMAIN}"; : "${TURN_DOMAIN:?set TURN_DOMAIN}"; : "${LETSENCRYPT_EMAIL:?set LETSENCRYPT_EMAIL}"
ADMIN_EMAIL="${ADMIN_EMAIL:-$LETSENCRYPT_EMAIL}"
PUBLIC_IP="${PUBLIC_IP:-$(curl -4 -fsS https://api.ipify.org || hostname -I | awk '{print $1}')}"

echo "==> Checking DNS"
for d in "$APP_DOMAIN" "$TURN_DOMAIN"; do
  got="$(getent ahostsv4 "$d" 2>/dev/null | awk '{print $1; exit}' || true)"
  if [ "$got" != "$PUBLIC_IP" ]; then
    echo "!! $d points to '${got:-nothing}' but this server is $PUBLIC_IP."
    echo "   Add or fix the DNS A record, wait a few minutes, then run this again."
    exit 1
  fi
done

echo "==> Installing Docker and firewall"
if ! command -v docker >/dev/null; then curl -fsSL https://get.docker.com | sh; fi
apt-get install -y ufw >/dev/null
# On a server shared with other software, SKIP_FIREWALL=1 leaves an inactive firewall
# inactive (so nothing else gets blocked). An active firewall always gets our rules added.
if ufw status | grep -q "Status: active" || [ "${SKIP_FIREWALL:-0}" != "1" ]; then
  ufw allow OpenSSH
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 3478/tcp
  ufw allow 3478/udp
  ufw allow 5349/tcp
  ufw allow 49160:59999/udp
fi
if [ "${SKIP_FIREWALL:-0}" != "1" ]; then ufw --force enable; else echo "   Firewall state left unchanged (SKIP_FIREWALL=1)"; fi

echo "==> Writing .env"
if [ ! -f .env ]; then
  ADMIN_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"
  POSTGRES_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '/+=')"
  TURN_SECRET="$(head -c 48 /dev/urandom | base64 | tr -d '/+=')"
  cat > .env <<ENV
APP_DOMAIN=${APP_DOMAIN}
TURN_DOMAIN=${TURN_DOMAIN}
PUBLIC_IP=${PUBLIC_IP}
LETSENCRYPT_EMAIL=${LETSENCRYPT_EMAIL}
PUBLIC_URL=https://${APP_DOMAIN}
ORGANIZATION_NAME="${ORGANIZATION_NAME:-CIDB KYC}"
SUPER_ADMIN_EMAIL=${ADMIN_EMAIL}
SUPER_ADMIN_PASSWORD=${ADMIN_PASSWORD}
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
TURN_SECRET=${TURN_SECRET}
STUN_URLS=stun:${TURN_DOMAIN}:3478
TURN_URLS=turn:${TURN_DOMAIN}:3478?transport=udp,turn:${TURN_DOMAIN}:3478?transport=tcp,turns:${TURN_DOMAIN}:443?transport=tcp
TURN_CREDENTIAL_TTL_SEC=7200
ENV
  chmod 600 .env
fi
set -a; . ./.env; set +a

echo "==> Rendering coturn config"
mkdir -p data/certbot-www
apt-get install -y gettext-base >/dev/null
envsubst '${PUBLIC_IP} ${TURN_DOMAIN} ${TURN_SECRET}' < coturn/turnserver.conf.template > data/turnserver.conf
chmod 600 data/turnserver.conf

echo "==> Obtaining certificates (port 80 must be free)"
docker compose down 2>/dev/null || true
for d in "$APP_DOMAIN" "$TURN_DOMAIN"; do
  if [ ! -f "/etc/letsencrypt/live/$d/fullchain.pem" ]; then
    docker run --rm -p 80:80 -v /etc/letsencrypt:/etc/letsencrypt certbot/certbot certonly --standalone \
      --non-interactive --agree-tos -m "$LETSENCRYPT_EMAIL" -d "$d"
  fi
done

echo "==> Certificate renewal (twice daily)"
cat > /etc/cron.d/adicca-connect-certs <<CRON
17 3,15 * * * root docker run --rm -v /etc/letsencrypt:/etc/letsencrypt -v $(pwd)/data/certbot-www:/var/www/certbot certbot/certbot renew --webroot -w /var/www/certbot --quiet && cd $(pwd) && docker compose exec -T nginx nginx -s reload && docker compose restart coturn
CRON

echo "==> Daily database backup (03:30, keeps 14 daily + 8 weekly)"
cat > /etc/cron.d/adicca-connect-backup <<CRON
30 3 * * * root $(pwd)/scripts/backup.sh >> /var/log/adicca-connect-backup.log 2>&1
CRON

echo "==> Starting"
docker compose up -d --build
sleep 5
docker compose ps
echo
echo "============================================================"
echo " CIDB KYC is running at https://${APP_DOMAIN}/admin"
echo " Sign in as:     ${SUPER_ADMIN_EMAIL}"
echo " Password:       ${SUPER_ADMIN_PASSWORD}"
echo " (stored in $(pwd)/.env)"
echo "============================================================"
