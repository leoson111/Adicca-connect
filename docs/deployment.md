# Deployment

## Architecture

```
Browser (guest)  ──HTTPS/WSS──▶  Nginx :443 ──▶ app :8080 (API + signalling, in Docker)
      │                            │ SNI turn.<domain>
      │                            └──▶ Coturn :5349 (TURN over TLS)
      └──────── media, DTLS-SRTP ────────▶ Browser (viewer)   direct when possible
                 or via Coturn :3478 UDP/TCP, relay ports 49160–59999/UDP
```

Nginx and Coturn use host networking. The app listens on 127.0.0.1:8080 only.

## Requirements

- Ubuntu 24.04 LTS or newer, 2 vCPU, 4 GB RAM, public IPv4
- DNS A records for `APP_DOMAIN` and `TURN_DOMAIN` pointing at the server
- Ports: 22/tcp, 80/tcp, 443/tcp, 3478/tcp+udp, 5349/tcp, 49160–59999/udp (install.sh configures UFW; also open them in the cloud provider's firewall if it has one)

## Install

See the README. `deploy/scripts/install.sh` installs Docker, configures the firewall,
generates `deploy/.env` with random secrets (mode 600), renders the Coturn config,
obtains Let's Encrypt certificates for both names, installs a renewal cron job, and
starts the stack.

## Configuration (`deploy/.env`)

| Variable | Meaning |
| --- | --- |
| `APP_DOMAIN`, `PUBLIC_URL` | Public name and origin of the app. WebSocket origin checks use `PUBLIC_URL`. |
| `TURN_DOMAIN`, `PUBLIC_IP` | TURN server name and the server's public IP. |
| `ADMIN_PASSWORD` | Dashboard password (core build has one operator account). |
| `TURN_SECRET` | Shared secret between the app and Coturn; browsers only get 2-hour credentials. |
| `STUN_URLS`, `TURN_URLS` | ICE servers given to browsers. |
| `ORGANIZATION_NAME` | Shown to guests. |

Change a value, then `docker compose up -d` in `deploy/`.

## Operations

- Status: `cd deploy && docker compose ps` · Logs: `docker compose logs -f app`
- Health: `https://APP_DOMAIN/api/health`
- Upgrade: `./scripts/update.sh` (pulls, rebuilds, rolls back automatically if the build fails)
- Rollback to a version: `git checkout <commit> && ./scripts/update.sh`
- Restarting the app ends all active sessions (in-memory store in this build).
- Backups: this build stores nothing persistent except `deploy/.env` and `/etc/letsencrypt`; back those up. Database backups arrive with PostgreSQL in the next phase.

## Testing TURN

In the viewer, open the statistics panel: **Route** shows `Direct` or `TURN relay`.
To force TURN, test from a network that blocks UDP, or use
https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/ with a
credential from the app (see `server/src/crypto.ts`).
