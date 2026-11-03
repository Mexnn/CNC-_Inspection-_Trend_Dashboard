import type { Request } from 'express';

export interface PublicRequestConfig {
  origin: string;
  secure: boolean;
  autoPublicOrigin?: boolean;
  trustedProxyIps?: string[];
  allowProxyHttp?: boolean;
}
export type PublicRequestContext = { origin: string; secure: boolean };

/** Resolve the browser-facing scheme and host, never the internal HTTP hop.
 * Only a named, trusted proxy connection may supply forwarded headers.
 */
export function resolvePublicRequest(request: Request, config: PublicRequestConfig): PublicRequestContext | null {
  if (!config.autoPublicOrigin) return { origin: config.origin, secure: config.secure };
  const peer = (request.socket.remoteAddress ?? '').replace(/^::ffff:/i, '');
  const trusted = config.trustedProxyIps ?? ['127.0.0.1', '::1'];
  if (!trusted.includes(peer) && !trusted.includes(request.socket.remoteAddress ?? '')) return null;
  const protocol = request.get('x-forwarded-proto');
  const forwardedHost = request.get('x-forwarded-host');
  const host = request.get('host');
  if (!protocol || !['http', 'https'].includes(protocol) ||
      (protocol === 'http' && config.allowProxyHttp === false) ||
      !forwardedHost || !host) return null;

  // Reject multiple forwarded values and host/path/userinfo injection.
  if (!( /^[A-Za-z0-9.:-]+$/.test(forwardedHost) || /^\[[0-9A-Fa-f:]+\](?::[0-9]+)?$/.test(forwardedHost) ) || forwardedHost.length > 255) return null;
  try {
    const url = new URL(`${protocol}://${forwardedHost}`);
    if (!url.hostname || url.username || url.password || url.pathname !== '/' ||
        url.search || url.hash) return null;
    return { origin: url.origin, secure: protocol === 'https' };
  } catch { return null; }
}
