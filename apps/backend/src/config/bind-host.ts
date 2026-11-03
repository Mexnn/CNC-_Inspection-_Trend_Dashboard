import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os';
import { isIP } from 'node:net';

type Interfaces = Record<string, NetworkInterfaceInfo[] | undefined>;

function privateV4(address: string): boolean {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * API_BIND_HOST is the *local listener*, not a public domain or proxy address.
 * Prefer loopback whenever all trusted ingress peers are on the same machine.
 * For a remote trusted ingress, auto-select only when the server has exactly one
 * active private IPv4 interface. Refuse ambiguous multi-NIC routing instead
 * of exposing all interfaces or guessing the wrong network.
 */
export function resolveApiBindHost(
  requested: string,
  trustedProxyIps: readonly string[],
  interfaces: Interfaces = networkInterfaces(),
): string {
  if (requested !== 'auto') return requested;
  const remoteIngress = trustedProxyIps.some(ip => !['127.0.0.1', '::1'].includes(ip));
  if (!remoteIngress) return '127.0.0.1';
  const local = new Set<string>();
  for (const adapters of Object.values(interfaces)) {
    for (const nic of adapters ?? []) {
      if (!nic.internal && nic.family === 'IPv4' && privateV4(nic.address)) local.add(nic.address);
    }
  }
  if (local.size !== 1) {
    throw new Error('Automatic API bind requires one private IPv4 interface for a remote trusted proxy; configure a private API_BIND_HOST if the server has multiple networks');
  }
  return [...local][0];
}

export function isPrivateApiBindHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' ||
    privateV4(host) || (isIP(host) === 6 && /^(?:fc|fd)[0-9a-f:]+$/i.test(host));
}
