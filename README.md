# CIDB KYC (ADICCA Connect)

Private, real-time remote camera streaming. A guest opens a secure invitation link,
previews their camera, and presses **Start Sharing**. An authorised viewer sees the
live video and audio through a direct, encrypted WebRTC connection, with a
self-hosted TURN relay as fallback. Nothing is installed on the guest's device and
nothing is recorded.

This repository is completely separate from the ADICCA management system.

## What is in this build (full spec, Dec 2026)

| Area | Included |
| --- | --- |
| Guest sender page `/share/:id` | Camera preview, camera / microphone / quality selection, Start, Stop, Switch camera, Mute, “YOUR CAMERA IS LIVE” bar, viewer-connected and OBS-connected indicators, OBS disclosure, PIN entry, clear error messages |
| Live viewer `/view/:id` | Live video + audio, fit / actual size, rotate, flip, zoom, volume, full screen, clean view (C), reconnect, end session (staff), live `getStats()` panel (resolution, FPS, bitrate, RTT, loss, direct vs TURN), request quality from sender |
| OBS page `/obs/:id` | Video-only browser source with its own revocable link (`?bg=`, `?fit=`, `?muted=`); one camera can feed the viewer and OBS at the same time |
| Dashboard `/admin` | Email + password sign-in, Super Admin and Staff roles, summary cards, sessions table (search, filter, sort, pages), **+ New Camera Session** (all spec fields), link + QR + WhatsApp share, link rotation, OBS enable/disable, end, session detail with event timeline |
| Live Sessions | 1 / 2 / 4 / 9 camera grid with automatic lower resolution for small tiles |
| Session History | Ended and expired sessions with date filter (Malaysia time) |
| Admin pages | User Management (create, roles, disable, unlock, reset password, sign out), System Health (database, TURN, live counts), Audit Log, Settings (organisation, defaults, limits, retention) |
| Storage | PostgreSQL + Prisma: users, sign-in sessions, camera sessions, hashed tokens, participants, events, audit log, settings. Sessions survive an app restart |
| API | REST under `/api`, OpenAPI document at `/api/openapi.json`, WebSocket signalling at `/ws` |
| Security | 256-bit role tokens (hashed at rest, in the URL fragment so they never reach logs), expiry, revocation, maximum duration, PIN with lockout, Argon2id passwords, login lockout and rate limit, HttpOnly SameSite cookie + CSRF header, WebSocket origin check, message validation and rate limits, CSP, time-limited TURN credentials, TURN blocked from private networks, staff see only their own sessions |
| Deployment | Docker Compose (PostgreSQL, app, Nginx, Coturn), Let's Encrypt, TURN over UDP/TCP/TLS on 443, firewall, health checks, daily database backups, restore, install / update / rollback scripts |

Nothing is recorded: no video, audio or frames are stored anywhere.

## Try it free in GitHub Codespaces

1. On this repository's GitHub page, click **Code → Codespaces → Create codespace on main**. Wait about 3 minutes for setup to finish. (If you made a codespace before Dec 15, 2026, delete it and create a new one.)
2. In the terminal at the bottom, run:
   ```bash
   ./scripts/trial.sh
   ```
3. It prints the **Dashboard** address, an **Email** and a **Password**. Open the address, sign in, and create a session.
4. Open the sender link (or scan the QR code) on a phone, and the viewer on your computer.

If the phone cannot open the link, open the **PORTS** tab, right-click port 8080 →
**Port Visibility → Public**.

**Trial limits:** Codespaces cannot run the TURN relay (it needs UDP ports), so the
trial relies on a direct connection using public STUN. It works on most home Wi-Fi and
mobile data. It may fail between two strict corporate networks, which the real
server's TURN relay solves. The codespace stops after 30 minutes idle.

## Deploy to your own server (DigitalOcean or any Ubuntu VPS)

1. Create an Ubuntu 24.04 droplet (2 vCPU, 4 GB, Singapore).
2. Point two DNS A records at it, for example `connect.yourdomain.com` and `turn.yourdomain.com`.
3. On the server, as root:
   ```bash
   git clone https://github.com/leoson111/adicca-connect.git /opt/adicca-connect
   cd /opt/adicca-connect/deploy
   APP_DOMAIN=connect.yourdomain.com TURN_DOMAIN=turn.yourdomain.com LETSENCRYPT_EMAIL=you@yourdomain.com ./scripts/install.sh
   ```
4. It prints the dashboard address, the Super Admin email (your Let's Encrypt email unless you set `ADMIN_EMAIL`) and password (stored in `deploy/.env`).

Details: [docs/deployment.md](docs/deployment.md). Upgrades: `deploy/scripts/update.sh`.

## Develop

```bash
npm install                       # needs PostgreSQL 16 on localhost
export DATABASE_URL=postgresql://postgres@localhost:5432/adicca
(cd server && npx prisma migrate deploy)
SUPER_ADMIN_EMAIL=admin@adicca.local SUPER_ADMIN_PASSWORD=dev-password-123 npm run dev:server   # :8080
npm run dev:web                   # UI on :5173
npm test                          # 27 API, security and signalling tests (uses database adicca_test)
```
