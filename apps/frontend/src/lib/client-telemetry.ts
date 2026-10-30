type SafeCode = 'CLIENT_RUNTIME_ERROR' | 'CLIENT_UNHANDLED_REJECTION' | 'CLIENT_API_FAILURE';
type SafeComponent = 'app' | 'dashboard' | 'auth' | 'users' | 'user_import' | 'system_errors';

let windowStarted = 0;
let sentInWindow = 0;
const recent = new Set<string>();
function safeRoute() {
  const path = window.location.pathname;
  return /^\/[a-z/-]{0,100}$/.test(path) ? path : '/';
}
export function reportClientError(code: SafeCode, component: SafeComponent = 'app') {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - windowStarted > 60_000) { windowStarted = now; sentInWindow = 0; recent.clear(); }
  const dedupeKey = code + ':' + component;
  if (sentInWindow >= 5 || recent.has(dedupeKey)) return;
  sentInWindow++;
  recent.add(dedupeKey);
  void (async () => {
    try {
      const csrf = await fetch('/api/v1/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (!csrf.ok) return;
      const token = await csrf.json() as { csrfToken: string };
      if (typeof token.csrfToken !== 'string') return;
      await fetch('/api/v1/telemetry/client-errors', { method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token.csrfToken },
        body: JSON.stringify({ code, route: safeRoute(), component }),
      });
    } catch { /* Telemetry is best-effort. Do not surface/log raw errors recursively. */ }
  })();
}
export function installClientTelemetry() {
  window.addEventListener('error', () => reportClientError('CLIENT_RUNTIME_ERROR'));
  window.addEventListener('unhandledrejection', () => reportClientError('CLIENT_UNHANDLED_REJECTION'));
}
