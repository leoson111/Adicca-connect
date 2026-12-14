# ADICCA Connect

Private, real-time remote camera streaming. A guest opens a secure invitation link,
previews their camera, and presses **Start Sharing**. An authorised viewer sees the
live video and audio through a direct, encrypted WebRTC connection, with a
self-hosted TURN relay as fallback. Nothing is installed on the guest's device and
nothing is recorded.

This repository is completely separate from the ADICCA management system.

## What is in this build (core build, Dec 2026)

| Area | Included |
| --- | --- |
| Guest sender page `/share/:id` | Camera preview, camera / microphone / quality selection, Start, Stop, Switch camera, Mute, “YOUR CAMERA IS LIVE” bar, viewer-connected indicator, PIN entry, clear error messages |
| Live viewer `/view/:id` | Live video + audio, fit / actual size, rotate ±90° and 180°, horizontal and vertical flip, reset, digital zoom, volume and mute, full screen, clean view (C), reconnect, end session, live statistics from `getStats()` (resolution, FPS, bitrate, RTT, packet loss, direct vs TURN), request quality from sender |
| Dashboard `/admin` | Sign in, summary cards, sessions table with search and filter, **+ New Camera Session** (all spec fields), sender link + QR + WhatsApp share, open viewer, issue new links (rotation), end session |
| Signalling | WebSocket `/ws`, fixed offerer (sender), ICE candidate buffering, heartbeat, ICE restart with backoff, relay-only fallback, manual reconnect, refresh handling, never restarts the camera after the guest presses Stop |
| Security | Random 256-bit role tokens (hashed at rest, sent in the URL fragment so they never reach logs), separate sender and viewer tokens, expiry, revocation, maximum duration, PIN with lockout, WebSocket origin check, per-message schema validation and rate limits, HttpOnly SameSite cookie + CSRF header, login lockout, CSP and security headers, time-limited TURN credentials, TURN blocked from private networks |
| Deployment | Docker Compose (app, Nginx, Coturn), Let's Encrypt, TURN over UDP, TCP and TLS on 443, firewall rules, health checks, restart policies, install / update / rollback scripts |

**Not yet included** (next phase): PostgreSQL storage (sessions are in memory and a
restart clears them), individual staff accounts and roles, session history, 2/4/9
camera grids, user management, OBS mode, OpenAPI document.

## Try it free in GitHub Codespaces

1. On this repository's GitHub page, click **Code → Codespaces → Create codespace on main**. Wait about 2 minutes for setup to finish.
2. In the terminal at the bottom, run:
   ```bash
   ./scripts/trial.sh
   ```
3. It prints the **Dashboard** address and an **Admin password**. Open the address, sign in, and create a session.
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
4. It prints the dashboard address and the admin password (stored in `deploy/.env`).

Details: [docs/deployment.md](docs/deployment.md). Upgrades: `deploy/scripts/update.sh`.

## Develop

```bash
npm install
ADMIN_PASSWORD=dev-password-123 npm run dev:server   # API + signalling on :8080
npm run dev:web                                        # UI on :5173
npm test                                               # backend + security tests
```
