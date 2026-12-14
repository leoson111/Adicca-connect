import { HEARTBEAT_INTERVAL_MS, type ClientMessage, type ServerMessage } from '../../../shared/protocol';

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

const FINAL_CODES = new Set([4000, 4003, 4009]);
const BACKOFF = [1000, 2000, 4000, 8000, 15000];

/** WebSocket to /ws with heartbeat and controlled reconnection. Re-sends the join message after reconnecting. */
export class SignalClient {
  private ws: WebSocket | null = null;
  private attempt = 0;
  private heartbeat: number | undefined;
  private retryTimer: number | undefined;
  private stopped = false;
  private joinMsg: ClientMessage | null = null;

  constructor(private onMessage: (m: ServerMessage) => void, private onStatus: (s: SocketStatus) => void) {}

  connect(join: ClientMessage) {
    this.joinMsg = join;
    this.stopped = false;
    this.open();
  }

  private open() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    this.onStatus(this.attempt === 0 ? 'connecting' : 'reconnecting');
    ws.onopen = () => {
      this.attempt = 0;
      this.onStatus('open');
      if (this.joinMsg) ws.send(JSON.stringify(this.joinMsg));
      clearInterval(this.heartbeat);
      this.heartbeat = window.setInterval(() => this.send({ type: 'ping' }), HEARTBEAT_INTERVAL_MS);
    };
    ws.onmessage = (ev) => {
      try { this.onMessage(JSON.parse(ev.data)); } catch { /* ignore malformed */ }
    };
    ws.onclose = (ev) => {
      clearInterval(this.heartbeat);
      if (this.ws !== ws) return;
      if (this.stopped || FINAL_CODES.has(ev.code)) { this.onStatus('closed'); return; }
      const delay = BACKOFF[Math.min(this.attempt, BACKOFF.length - 1)];
      this.attempt += 1;
      this.onStatus('reconnecting');
      this.retryTimer = window.setTimeout(() => this.open(), delay);
    };
  }

  /** Update the stored join message (e.g. with a PIN) and send it now. */
  rejoin(join: ClientMessage) {
    this.joinMsg = join;
    this.send(join);
  }

  send(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Force a fresh socket now (manual reconnect). */
  reconnectNow() {
    clearTimeout(this.retryTimer);
    this.attempt = 0;
    const old = this.ws;
    this.ws = null;
    old?.close();
    this.open();
  }

  close() {
    this.stopped = true;
    clearInterval(this.heartbeat);
    clearTimeout(this.retryTimer);
    this.ws?.close(1000);
  }
}
