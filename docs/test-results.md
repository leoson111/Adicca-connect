# Test results

## Automated (run with `npm test`, also run during every Docker build)

13 backend and security tests, all passing on 2026-12-14:

- Login required; wrong password rejected; CSRF header required on changes
- Session creation returns distinct sender and viewer tokens and a QR code; tokens never appear in session data
- Input validation
- Invalid token and unknown session give the identical response (no enumeration)
- A token from one session cannot join another session
- WebSocket from a foreign origin is rejected
- Signalling is relayed only between the two peers of one session; nothing starts before the guest presses Start Sharing; viewers cannot send sender-only messages; Live is set only by the viewer's media report
- Ending a session notifies both sides and invalidates the links
- Expired invitations are rejected
- PIN required, wrong PINs counted, lockout after 5
- Rotating the sender link disconnects and invalidates the old one

## End-to-end in real browsers (local, 2026-12-14)

Two separate Chrome instances (sender in a phone-sized window, viewer on desktop),
real `getUserMedia` and real WebRTC through the app's signalling. Chrome's built-in
test camera was the input device because the build machine has no webcam.

| Check | Result |
| --- | --- |
| Admin sign-in, create session, QR shown | Pass |
| Sender token removed from the address bar after load | Pass |
| Viewer shows no video before the guest presses Start Sharing | Pass |
| Live video received, status Live, sender sees "Viewer connected" | Pass |
| Statistics: resolution, FPS, bitrate, RTT, loss, route Direct | Pass |
| Rotate 90° and flip applied on viewer display only | Pass |
| Viewer requests Low quality → sender track changes to 640×360 | Pass |
| Manual Reconnect restores video | Pass |
| Stop Sharing releases all tracks; viewer returns to waiting; camera does not restart | Pass |
| End session from dashboard closes both sides; old link rejected | Pass |

## Real-device tests (to be filled in)

| Device / browser | Network | Direct | TURN | Notes |
| --- | --- | --- | --- | --- |
| Chrome, Windows | | | | |
| Safari, iPhone | | | | |
| Chrome, Android | | | | |
| Edge, Windows | | | | |
| Safari / Chrome, macOS | | | | |
| Firefox | | | | |
