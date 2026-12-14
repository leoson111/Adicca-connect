import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Camera, Mic, MicOff, ShieldCheck, Square, SwitchCamera, Video } from 'lucide-react';
import { QUALITY_PRESETS, type PublicSessionInfo, type QualityPreset, type ServerMessage } from '../../../shared/protocol';
import { SignalClient, type SocketStatus } from '../lib/signalling';
import { takeToken } from '../lib/token';
import { deviceInfo, mediaErrorMessage } from '../lib/device';
import { applyBitrate, audioConstraints, stopStream, videoConstraints } from '../lib/media';
import { Button, Logo, inputCls } from '../components/ui';

type Phase = 'connecting' | 'pin' | 'ready' | 'invalid' | 'ended';
const RESTART_DELAYS = [0, 2000, 4000, 8000, 16000, 30000];

export default function SharePage() {
  const { id = '' } = useParams();
  const [phase, setPhase] = useState<Phase>('connecting');
  const [info, setInfo] = useState<PublicSessionInfo | null>(null);
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [socket, setSocket] = useState<SocketStatus>('connecting');
  const [hasPreview, setHasPreview] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [muted, setMuted] = useState(false);
  const [viewerPresent, setViewerPresent] = useState(false);
  const [live, setLive] = useState(false);
  const [quality, setQuality] = useState<QualityPreset>('standard');
  const [cams, setCams] = useState<MediaDeviceInfo[]>([]);
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  const [camId, setCamId] = useState('');
  const [micId, setMicId] = useState('');
  const [facingUser, setFacingUser] = useState(true);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const genRef = useRef(0);
  const pending = useRef<RTCIceCandidateInit[]>([]);
  const iceRef = useRef<RTCIceServer[]>([]);
  const sharingRef = useRef(false);
  const qualityRef = useRef<QualityPreset>('standard');
  const micEnabledRef = useRef(true);
  const restartCount = useRef(0);
  const restartTimer = useRef<number | undefined>(undefined);
  const discTimer = useRef<number | undefined>(undefined);
  const relayOnly = useRef(false);
  const clientRef = useRef<SignalClient | null>(null);
  const tokenRef = useRef<string | null>(null);

  const send = (m: Parameters<SignalClient['send']>[0]) => clientRef.current?.send(m);

  const closePeer = useCallback(() => {
    clearTimeout(restartTimer.current);
    clearTimeout(discTimer.current);
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) { pc.onicecandidate = null; pc.oniceconnectionstatechange = null; pc.close(); }
    pending.current = [];
  }, []);

  const refreshDevices = useCallback(async () => {
    const list = await navigator.mediaDevices.enumerateDevices();
    setCams(list.filter((d) => d.kind === 'videoinput'));
    setMics(list.filter((d) => d.kind === 'audioinput'));
  }, []);

  const attachPreview = (s: MediaStream) => {
    if (videoRef.current) { videoRef.current.srcObject = s; videoRef.current.play().catch(() => {}); }
  };

  const watchTrack = (t: MediaStreamTrack) => {
    t.onended = () => {
      if (!sharingRef.current) return;
      setNotice('');
      setError('Your camera stopped (it may have been unplugged, used by another app, or paused by your phone). Press Start Sharing to continue.');
      stopSharing();
    };
  };

  const openCamera = useCallback(async (opts: { camId?: string; micId?: string } = {}) => {
    setError('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints(qualityRef.current, opts.camId, opts.camId ? undefined : 'user'),
        audio: micEnabledRef.current ? audioConstraints(opts.micId) : false,
      });
      stopStream(streamRef.current);
      streamRef.current = s;
      s.getTracks().forEach(watchTrack);
      s.getAudioTracks().forEach((t) => (t.enabled = !muted));
      attachPreview(s);
      setHasPreview(true);
      const vt = s.getVideoTracks()[0];
      setCamId(vt?.getSettings().deviceId ?? '');
      setFacingUser((vt?.getSettings().facingMode ?? 'user') !== 'environment');
      setMicId(s.getAudioTracks()[0]?.getSettings().deviceId ?? '');
      await refreshDevices();
      return s;
    } catch (e) {
      setError(mediaErrorMessage(e));
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshDevices, muted]);

  // ---------- WebRTC (sender is always the offerer) ----------
  const createPeer = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream || !sharingRef.current) return;
    closePeer();
    const gen = ++genRef.current;
    const pc = new RTCPeerConnection({ iceServers: iceRef.current, iceTransportPolicy: relayOnly.current ? 'relay' : 'all' });
    pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.onicecandidate = (e) => send({ type: 'signal', gen, candidate: e.candidate ? e.candidate.toJSON() : null });
    pc.oniceconnectionstatechange = () => onIceState(pc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    send({ type: 'signal', gen, description: pc.localDescription!.toJSON() });
    await applyBitrate(pc.getSenders().find((s) => s.track?.kind === 'video'), qualityRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closePeer]);

  const iceRestart = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc || !sharingRef.current) return;
    restartCount.current += 1;
    if (restartCount.current === 3 && !relayOnly.current) {
      relayOnly.current = true; // TURN fallback: retry through the relay only
      await createPeer();
      return;
    }
    try {
      pc.restartIce();
      const offer = await pc.createOffer({ iceRestart: true });
      await pc.setLocalDescription(offer);
      send({ type: 'signal', gen: genRef.current, description: pc.localDescription!.toJSON() });
    } catch { await createPeer(); }
  }, [createPeer]);

  const scheduleRestart = useCallback(() => {
    clearTimeout(restartTimer.current);
    const d = RESTART_DELAYS[Math.min(restartCount.current, RESTART_DELAYS.length - 1)];
    restartTimer.current = window.setTimeout(iceRestart, d);
  }, [iceRestart]);

  function onIceState(pc: RTCPeerConnection) {
    if (pc !== pcRef.current) return;
    const st = pc.iceConnectionState;
    if (st === 'connected' || st === 'completed') {
      clearTimeout(discTimer.current); clearTimeout(restartTimer.current);
      restartCount.current = 0;
      setNotice('');
    } else if (st === 'disconnected') {
      setNotice('Connection interrupted. Attempting to reconnect…');
      clearTimeout(discTimer.current);
      discTimer.current = window.setTimeout(() => { if (pc.iceConnectionState === 'disconnected') scheduleRestart(); }, 3000);
    } else if (st === 'failed') {
      setNotice('Connection interrupted. Attempting to reconnect…');
      scheduleRestart();
    }
  }

  const handleSignal = async (m: Extract<ServerMessage, { type: 'signal' }>) => {
    const pc = pcRef.current;
    if (!pc || m.gen !== genRef.current) return;
    if (m.description?.type === 'answer') {
      if (pc.signalingState !== 'have-local-offer') return;
      await pc.setRemoteDescription(m.description);
      for (const c of pending.current.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    } else if (m.candidate !== undefined) {
      if (m.candidate === null) return;
      if (pc.remoteDescription) await pc.addIceCandidate(m.candidate).catch(() => {});
      else pending.current.push(m.candidate);
    }
  };

  const applyQuality = useCallback(async (q: QualityPreset) => {
    qualityRef.current = q;
    setQuality(q);
    const vt = streamRef.current?.getVideoTracks()[0];
    if (vt) {
      const { deviceId, facingMode, ...rest } = videoConstraints(q);
      void deviceId; void facingMode;
      await vt.applyConstraints(rest).catch(() => {});
    }
    await applyBitrate(pcRef.current?.getSenders().find((s) => s.track?.kind === 'video'), q);
  }, []);

  // ---------- signalling ----------
  useEffect(() => {
    const token = takeToken(id);
    tokenRef.current = token;
    if (!token) { setPhase('invalid'); return; }
    const client = new SignalClient(async (m) => {
      switch (m.type) {
        case 'joined':
          setInfo(m.session);
          iceRef.current = m.iceServers;
          micEnabledRef.current = m.session.microphoneEnabled;
          qualityRef.current = m.session.quality;
          setQuality(m.session.quality);
          setViewerPresent(m.peerPresent);
          setPhase('ready');
          setPinError('');
          // Network recovery (socket re-joined while still sharing): resume. Never after an explicit stop.
          if (sharingRef.current && streamRef.current) send({ type: 'ready' });
          break;
        case 'error':
          if (m.code === 'pin_required') setPhase('pin');
          else if (m.code === 'pin_invalid') { setPhase('pin'); setPinError(m.message); }
          else if (m.code === 'pin_locked') { setPhase('invalid'); setError(m.message); }
          else if (m.code === 'invalid_link') setPhase('invalid');
          else if (m.code === 'role_conflict') { setPhase('invalid'); setError('This invitation was opened on another device or tab. Sharing stopped here.'); stopSharing(true); }
          break;
        case 'peer-joined': setViewerPresent(true); break;
        case 'peer-left': setViewerPresent(false); setLive(false); closePeer(); break;
        case 'start': relayOnly.current = Boolean(m.relayOnly); restartCount.current = 0; await createPeer(); break;
        case 'restart': scheduleRestart(); break;
        case 'signal': await handleSignal(m); break;
        case 'quality': await applyQuality(m.quality); break;
        case 'state': setLive(m.connectionState === 'live'); if (m.connectionState === 'live') setNotice(''); break;
        case 'session-ended': setPhase('ended'); stopSharing(true); client.close(); break;
      }
    }, setSocket);
    clientRef.current = client;
    client.connect({ type: 'join', sessionId: id, token, device: deviceInfo() });
    return () => { client.close(); closePeer(); stopStream(streamRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Socket problems while sharing are shown to the guest.
  useEffect(() => {
    if (sharing && socket === 'reconnecting') setNotice('Connection interrupted. Attempting to reconnect…');
  }, [socket, sharing]);

  // Phones pause the camera in the background; tell the guest.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'visible' && sharingRef.current) {
        const vt = streamRef.current?.getVideoTracks()[0];
        if (!vt || vt.readyState === 'ended') {
          setError('Your phone paused the camera while this page was in the background. Press Start Sharing to continue.');
          stopSharing();
        }
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  });

  const submitPin = () => {
    if (!tokenRef.current) return;
    clientRef.current?.rejoin({ type: 'join', sessionId: id, token: tokenRef.current, pin, device: deviceInfo() });
  };

  const startSharing = async () => {
    let s = streamRef.current;
    if (!s || s.getVideoTracks()[0]?.readyState !== 'live') s = await openCamera({ camId: camId || undefined, micId: micId || undefined });
    if (!s) return;
    setError('');
    sharingRef.current = true;
    setSharing(true);
    relayOnly.current = false;
    send({ type: 'ready' });
  };

  function stopSharing(silent = false) {
    sharingRef.current = false;
    setSharing(false);
    setLive(false);
    setNotice('');
    closePeer();
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setHasPreview(false);
    if (!silent) send({ type: 'stopped' });
  }

  const replaceVideo = async (deviceId?: string, facing?: 'user' | 'environment') => {
    const s = streamRef.current;
    if (!s) return;
    const old = s.getVideoTracks()[0];
    old?.stop(); // many phones can only open one camera at a time
    try {
      const ns = await navigator.mediaDevices.getUserMedia({ video: videoConstraints(qualityRef.current, deviceId, facing) });
      const nt = ns.getVideoTracks()[0];
      watchTrack(nt);
      if (old) s.removeTrack(old);
      s.addTrack(nt);
      await pcRef.current?.getSenders().find((x) => x.track?.kind === 'video' || (x.track === null && old))?.replaceTrack(nt);
      attachPreview(s);
      setCamId(nt.getSettings().deviceId ?? '');
      setFacingUser((nt.getSettings().facingMode ?? (facing ?? 'user')) !== 'environment');
      setError('');
    } catch (e) {
      setError(mediaErrorMessage(e));
    }
  };

  const switchCamera = async () => {
    if (cams.length > 2 || !cams.some((c) => c.label)) {
      const i = cams.findIndex((c) => c.deviceId === camId);
      const next = cams[(i + 1) % cams.length];
      await replaceVideo(next?.deviceId);
    } else {
      await replaceVideo(undefined, facingUser ? 'environment' : 'user');
    }
  };

  const changeMic = async (deviceId: string) => {
    const s = streamRef.current;
    if (!s) { setMicId(deviceId); return; }
    try {
      const ns = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints(deviceId) });
      const nt = ns.getAudioTracks()[0];
      nt.enabled = !muted;
      const old = s.getAudioTracks()[0];
      old?.stop();
      if (old) s.removeTrack(old);
      s.addTrack(nt);
      await pcRef.current?.getSenders().find((x) => x.track?.kind === 'audio' || x.track === null)?.replaceTrack(nt);
      setMicId(deviceId);
    } catch (e) { setError(mediaErrorMessage(e)); }
  };

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    streamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !m));
  };

  // ---------- render ----------
  if (phase === 'invalid' || phase === 'ended') {
    return (
      <Shell>
        <div className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
          <h2 className="text-lg font-semibold text-navy-900">{phase === 'ended' ? 'This session has ended' : 'This link is invalid or has expired'}</h2>
          <p className="mt-2 text-sm text-slate-600">{error || (phase === 'ended' ? 'Your camera is off. You can close this page.' : 'Please ask for a new invitation link.')}</p>
        </div>
      </Shell>
    );
  }

  if (phase === 'pin') {
    return (
      <Shell>
        <form className="mx-auto max-w-sm rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200" onSubmit={(e) => { e.preventDefault(); submitPin(); }}>
          <h2 className="text-lg font-semibold text-navy-900">Enter your PIN</h2>
          <p className="mt-1 text-sm text-slate-600">This invitation is protected with a PIN.</p>
          <input className={`${inputCls} mt-4 text-center text-lg tracking-[0.4em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoFocus />
          {pinError && <p className="mt-2 text-sm text-red-600">{pinError}</p>}
          <Button className="mt-4 w-full" disabled={pin.length < 4}>Continue</Button>
        </form>
      </Shell>
    );
  }

  return (
    <Shell>
      {sharing && (
        <div className="sticky top-0 z-10 -mx-4 mb-4 flex items-center justify-center gap-2 bg-red-600 px-4 py-2.5 text-sm font-semibold tracking-wide text-white shadow">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-white" /> YOUR CAMERA IS LIVE
        </div>
      )}
      <div className="mb-4 text-center">
        <div className="text-xs font-medium uppercase tracking-wider text-brand-500">Secure Live Camera Sharing</div>
        <h1 className="mt-1 text-xl font-semibold text-navy-900">{info?.name ?? 'Connecting…'}</h1>
        {info && <div className="text-sm text-slate-500">Requested by {info.organization}</div>}
      </div>

      <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-navy-950 shadow-lg ring-1 ring-black/5">
        <video ref={videoRef} playsInline muted autoPlay className={`h-full w-full object-contain ${facingUser ? '-scale-x-100' : ''}`} />
        {!hasPreview && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-slate-300">
            <div>
              <Camera className="mx-auto mb-3 h-10 w-10 opacity-70" />
              <p className="text-sm">Your camera is off. Nothing is shared until you press <b>Start Sharing</b>.</p>
              <Button variant="dark" className="mt-4" onClick={() => openCamera()}>Preview my camera</Button>
            </div>
          </div>
        )}
        <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/50 px-3 py-1 text-xs text-white backdrop-blur">
          <span className={`h-2 w-2 rounded-full ${live ? 'bg-emerald-400' : viewerPresent ? 'bg-amber-400' : 'bg-slate-400'}`} />
          {live ? 'Viewer connected' : viewerPresent ? 'Viewer waiting' : 'Viewer not connected'}
        </div>
      </div>

      {notice && <div className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">{notice}</div>}
      {error && <div className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">{error}</div>}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <select className={inputCls} value={camId} onChange={(e) => (hasPreview ? replaceVideo(e.target.value) : setCamId(e.target.value))} aria-label="Camera">
          {cams.length === 0 && <option value="">Camera</option>}
          {cams.map((c, i) => <option key={c.deviceId || i} value={c.deviceId}>{c.label || `Camera ${i + 1}`}</option>)}
        </select>
        <select className={inputCls} value={micId} disabled={!info?.microphoneEnabled} onChange={(e) => changeMic(e.target.value)} aria-label="Microphone">
          {!info?.microphoneEnabled && <option value="">Microphone off for this session</option>}
          {info?.microphoneEnabled && mics.length === 0 && <option value="">Microphone</option>}
          {info?.microphoneEnabled && mics.map((m, i) => <option key={m.deviceId || i} value={m.deviceId}>{m.label || `Microphone ${i + 1}`}</option>)}
        </select>
        <select className={inputCls} value={quality} onChange={(e) => applyQuality(e.target.value as QualityPreset)} aria-label="Video quality">
          {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => <option key={q} value={q}>{QUALITY_PRESETS[q].label}</option>)}
        </select>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {!sharing ? (
          <Button className="col-span-2 py-3.5 text-base" onClick={startSharing} disabled={phase !== 'ready'}><Video className="h-5 w-5" /> Start Sharing</Button>
        ) : (
          <Button variant="danger" className="col-span-2 py-3.5 text-base" onClick={() => stopSharing()}><Square className="h-5 w-5" /> Stop Sharing</Button>
        )}
        <Button variant="secondary" onClick={switchCamera} disabled={!hasPreview}><SwitchCamera className="h-4 w-4" /> Switch</Button>
        <Button variant="secondary" onClick={toggleMute} disabled={!info?.microphoneEnabled || !hasPreview}>
          {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />} {muted ? 'Unmute' : 'Mute'}
        </Button>
      </div>

      <p className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-slate-500">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
        Your video goes over an encrypted connection only to the authorised {info?.organization ?? ''} viewer for this session. It is not recorded. You can stop at any time. Keep this page open and your screen on while sharing.
      </p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-full bg-slate-50">
      <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-3xl items-center px-4 py-3"><Logo /></div></header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
    </div>
  );
}
