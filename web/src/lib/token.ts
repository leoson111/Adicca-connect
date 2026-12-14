// Role tokens travel in the URL fragment (#t=...), which browsers never send to
// servers, so they stay out of logs and Referer headers. We keep a copy in
// sessionStorage so a page refresh still works, then strip it from the address bar.
export function takeToken(sessionId: string): string | null {
  const key = `adicca:t:${sessionId}`;
  const m = /[#&]t=([A-Za-z0-9_-]{20,128})/.exec(window.location.hash);
  if (m) {
    sessionStorage.setItem(key, m[1]);
    history.replaceState(null, '', window.location.pathname);
    return m[1];
  }
  return sessionStorage.getItem(key);
}
