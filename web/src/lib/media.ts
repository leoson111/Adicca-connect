import { QUALITY_PRESETS, type QualityPreset } from '../../../shared/protocol';

export function videoConstraints(q: QualityPreset, deviceId?: string, facingMode?: 'user' | 'environment'): MediaTrackConstraints {
  const p = QUALITY_PRESETS[q];
  const c: MediaTrackConstraints = { width: { ideal: p.width }, height: { ideal: p.height }, frameRate: { ideal: p.fps, max: 30 } };
  if (deviceId) c.deviceId = { exact: deviceId };
  else if (facingMode) c.facingMode = facingMode;
  return c;
}

export const audioConstraints = (deviceId?: string): MediaTrackConstraints => ({
  echoCancellation: true, noiseSuppression: true, autoGainControl: true,
  ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
});

export async function applyBitrate(sender: RTCRtpSender | undefined, q: QualityPreset) {
  if (!sender) return;
  const params = sender.getParameters();
  if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
  params.encodings[0].maxBitrate = QUALITY_PRESETS[q].maxBitrate;
  try { await sender.setParameters(params); } catch { /* some browsers reject before negotiation */ }
}

export function stopStream(s: MediaStream | null | undefined) { s?.getTracks().forEach((t) => t.stop()); }

export const fmtDuration = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

const TZ = () => (window as unknown as { __tz?: string }).__tz ?? 'Asia/Kuala_Lumpur';
export const setDisplayTimezone = (tz: string) => { (window as unknown as { __tz?: string }).__tz = tz; };

export const fmtTime = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString('en-MY', { timeZone: TZ(), day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '—';
export const fmtDateTime = (iso: string | null | undefined) => iso
  ? new Date(iso).toLocaleString('en-MY', { timeZone: TZ(), day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })
  : '—';
export const fmtSecs = (s: number) => (s % 3600 === 0 ? `${s / 3600} h` : s % 60 === 0 ? `${s / 60} min` : `${s} s`);
