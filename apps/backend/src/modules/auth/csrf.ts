import { randomBytes } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';
import cookieParser from 'cookie-parser';
import { Router, type Request } from 'express';
import { createCsrfToken, verifyCsrfToken } from './security.js';
import { resolvePublicRequest, type PublicRequestConfig } from './public-request.js';

interface CsrfConfig extends PublicRequestConfig { secret: string; allowLanOrigins?: boolean }

function privateIpv4(host: string): boolean {
  if (isIP(host) !== 4) return false;
  const octets = host.split('.').map(Number);
  return octets[0] === 10 ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168);
}

function currentLanAddress(host: string): boolean {
  if (!privateIpv4(host)) return false;
  return Object.values(networkInterfaces()).some(addresses =>
    addresses?.some(address => address.family === 'IPv4' && !address.internal && address.address === host));
}

function permittedOrigin(request: Request, config: CsrfConfig): boolean {
  const origin = request.get('origin');
  let claimedOrigin = origin;
  if (!claimedOrigin) {
    const referer = request.get('referer');
    if (!referer) return false;
    try { claimedOrigin = new URL(referer).origin; } catch { return false; }
  }
  const publicRequest = resolvePublicRequest(request, config);
  if (!publicRequest) return false;
  if (claimedOrigin === publicRequest.origin) return true;
  if (config.autoPublicOrigin || !config.allowLanOrigins || config.secure) return false;
  try {
    const expected = new URL(config.origin);
    const claimed = new URL(claimedOrigin);
    // Only an actual IPv4 address on this PC, same configured web port,
    // and a matching Host header is accepted; arbitrary LAN/Internet origins fail.
    return claimed.origin === claimedOrigin &&
      claimed.protocol === 'http:' &&
      claimed.port === expected.port &&
      currentLanAddress(claimed.hostname) &&
      (request.get('host') === claimed.host ||
       // Vite's localhost /api proxy can forward the original Host separately.
       (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') &&
        request.get('x-forwarded-host') === claimed.host));
  } catch { return false; }
}

export function csrfProtection(config: CsrfConfig, sessionBinding: (request: Request) => string) {
  const router = Router();
  router.use(cookieParser());
  router.get('/api/v1/auth/csrf', (request, response) => {
    const publicRequest = resolvePublicRequest(request, config);
    if (!publicRequest) { response.status(403).json({ error: { code: 'UNTRUSTED_PROXY', message: 'Request rejected' } }); return; }
    const existing: unknown = request.cookies?.csrf_nonce;
    const nonce = typeof existing === 'string' && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : randomBytes(32).toString('base64url');
    response.cookie('csrf_nonce', nonce, { httpOnly: true, secure: publicRequest.secure, sameSite: 'lax', path: '/api/v1' });
    response.set('Cache-Control', 'no-store').json({ csrfToken: createCsrfToken(nonce, sessionBinding(request), config.secret) });
  });
  router.use((request, response, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next();
    const nonce: unknown = request.cookies?.csrf_nonce;
    const token = request.get('x-csrf-token');
    if (!permittedOrigin(request, config) || typeof nonce !== 'string' || !token || !verifyCsrfToken(token, nonce, sessionBinding(request), config.secret)) {
      response.status(403).json({ error: { code: 'CSRF_REJECTED', message: 'Request rejected' } });
      return;
    }
    next();
  });
  return router;
}
