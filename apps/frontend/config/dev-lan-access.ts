import { networkInterfaces } from 'node:os';
import { isIP } from 'node:net';

function v4Number(address: string): number | null {
  if (isIP(address) !== 4) return null;
  const bytes = address.split('.').map(Number);
  return (bytes[0] * 0x1000000 + bytes[1] * 0x10000 + bytes[2] * 0x100 + bytes[3]) >>> 0;
}

export function isLocalSubnetClient(
  remote: string | undefined,
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): boolean {
  if (!remote) return false;
  if (remote === '::1') return true;
  const client = remote.startsWith('::ffff:') ? remote.slice(7) : remote;
  if (client === '127.0.0.1') return true;
  const clientBits = v4Number(client);
  if (clientBits === null) return false;
  return Object.values(interfaces).some(addresses => addresses?.some(iface => {
    if (iface.family !== 'IPv4' || iface.internal) return false;
    const local = v4Number(iface.address);
    const mask = v4Number(iface.netmask);
    if (local === null || mask === null || mask === 0) return false;
    // Private-address LAN interfaces only: no accidental public network exposure.
    const [first, second] = iface.address.split('.').map(Number);
    const privateNetwork = first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
    return privateNetwork && (clientBits & mask) === (local & mask);
  })) ?? false;
}
