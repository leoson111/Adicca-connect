import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { takeToken } from '../lib/token';
import { useViewer } from '../lib/useViewer';

/**
 * Clean endpoint for OBS Browser Source. Options in the query string:
 *   ?bg=000000 (hex background or "transparent")  &fit=contain|cover|fill  &muted=1
 * Access requires a session-specific, expiring, revocable OBS token; the guest is told
 * on their page that a broadcast view is enabled and when it is connected.
 */
export default function ObsPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const [token] = useState(() => takeToken(id));
  const v = useViewer({ sessionId: id, token, enabled: Boolean(token), startMuted: params.get('muted') === '1' });
  const bgParam = params.get('bg') ?? '000000';
  const bg = bgParam === 'transparent' ? 'transparent' : /^[0-9a-fA-F]{3,8}$/.test(bgParam) ? `#${bgParam}` : '#000000';
  const fit = (['contain', 'cover', 'fill'] as const).find((f) => f === params.get('fit')) ?? 'contain';

  useEffect(() => {
    document.documentElement.style.background = bg;
    document.body.style.background = bg;
  }, [bg]);

  const message = !token || v.phase === 'invalid' ? 'OBS link invalid or expired' : v.phase === 'ended' ? 'Session ended' : null;
  return (
    <div className="relative h-full w-full overflow-hidden" style={{ background: bg }}>
      <video ref={v.videoRef} playsInline autoPlay className="h-full w-full" style={{ objectFit: fit, opacity: v.hasVideo ? 1 : 0 }} />
      {message && <div className="absolute bottom-2 left-2 rounded bg-black/60 px-2 py-1 font-sans text-xs text-white/80">{message}</div>}
    </div>
  );
}
