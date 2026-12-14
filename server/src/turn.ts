import type { Config } from './config.js';
import { splitList } from './config.js';
import { turnCredentials } from './crypto.js';

/** ICE servers for one session: public STUN plus our own TURN with short-lived credentials. */
export function iceServersFor(config: Config, sessionId: string): RTCIceServer[] {
  const servers: RTCIceServer[] = [];
  const stun = splitList(config.STUN_URLS);
  if (stun.length) servers.push({ urls: stun });
  const turn = splitList(config.TURN_URLS);
  if (turn.length && config.TURN_SECRET) {
    const { username, credential } = turnCredentials(config.TURN_SECRET, sessionId, config.TURN_CREDENTIAL_TTL_SEC);
    servers.push({ urls: turn, username, credential });
  }
  return servers;
}
