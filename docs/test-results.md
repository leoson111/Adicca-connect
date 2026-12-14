# Test results

## Automated (run with `npm test`)

27 API, security and signalling tests against PostgreSQL 16, all passing on 2026-12-14:

- Sign-in: wrong password rejected, lockout after repeated failures, login rate limit, CSRF header required on changes, sign-out revokes the cookie
- Roles: Staff cannot open admin endpoints, sees only own sessions, gets 404 (not 403) for other staff's sessions; last Super Admin cannot be demoted or disabled
- User management, password change and policy, settings validation, audit log entries
- Session creation returns distinct sender, viewer and OBS tokens and a QR code; tokens never appear in session data; open-session limit per staff
- Invalid token and unknown session give the identical response (no enumeration); a token from one session cannot join another
- WebSocket from a foreign origin is rejected; staff cookie can open a viewer only for permitted sessions
- Signalling relayed only inside one session; nothing starts before the guest presses Start Sharing; Live set only by the receiver's decoded-frames report
- OBS receiver alongside the viewer; disabling OBS disconnects it
- Ending a session notifies everyone and invalidates links; expired invitations rejected
- PIN required, wrong PINs counted, lockout after 5
- Link rotation disconnects and invalidates the old link
- Sessions, tokens and events survive an app restart

## End-to-end in real browsers (local, 2026-12-14)

Separate Chrome instances with real `getUserMedia` and real WebRTC through the app's
signalling. Chrome's built-in test camera was the input device because the build
machine has no webcam.

| Check | Result |
| --- | --- |
| Super Admin sign-in, 7-item sidebar, create Staff user | Pass |
| Create session with OBS enabled; links dialog with QR | Pass |
| Guest sees the OBS disclosure; token removed from the address bar | Pass |
| Viewer (signed-in staff, no token) shows no video before Start Sharing | Pass |
| Viewer goes Live; OBS page receives video at the same time; guest sees "Broadcast view (OBS) connected" | Pass |
| Statistics panel: resolution, FPS, bitrate, RTT, loss, route Direct | Pass |
| Dashboard cards: Active 1, Waiting 0, Connected 1, Today 1, Failures 0 | Pass |
| Live Sessions grid tile shows live video; full viewer yields with "Opened in another window" | Pass |
| Staff account: 4-item sidebar, 0 sessions, blocked from admin's session viewer | Pass |
| Stop Sharing releases all camera tracks | Pass |
| End session closes the guest and OBS pages | Pass |
| History shows the session with a 12-event timeline; Audit Log shows entries | Pass |
| Dark mode | Pass |

Earlier core-build checks (rotate, flip, Low quality gives 640x360, manual reconnect,
old link rejected after end) also passed.

Not verified on the build machine: the Docker image build (Docker Hub rate-limited
this machine). `nginx -t` and `docker compose config` pass.

## Real-device tests (to be filled in)

| Device / browser | Network | Direct | TURN | Notes |
| --- | --- | --- | --- | --- |
| Chrome, Windows | | | | |
| Safari, iPhone | | | | |
| Chrome, Android | | | | |
| Edge, Windows | | | | |
| Safari / Chrome, macOS | | | | |
| Firefox | | | | |
