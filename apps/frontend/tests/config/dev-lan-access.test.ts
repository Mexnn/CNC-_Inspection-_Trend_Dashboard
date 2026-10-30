import { expect, it } from 'vitest';
import { isLocalSubnetClient } from '../../config/dev-lan-access';
const interfaces = { 'Wi-Fi': [{ address: '192.168.2.95', netmask: '255.255.255.0', family: 'IPv4' as const, internal: false, mac: '00:00:00:00:00:00', cidr: '192.168.2.95/24' }] };

it('accepts only clients from the currently assigned private subnet', () => {
  expect(isLocalSubnetClient('192.168.2.25', interfaces)).toBe(true);
  expect(isLocalSubnetClient('::ffff:192.168.2.100', interfaces)).toBe(true);
  expect(isLocalSubnetClient('192.168.3.25', interfaces)).toBe(false);
  expect(isLocalSubnetClient('203.0.113.10', interfaces)).toBe(false);
  expect(isLocalSubnetClient('::ffff:203.0.113.10', interfaces)).toBe(false);
  expect(isLocalSubnetClient('127.0.0.1', interfaces)).toBe(true);
  expect(isLocalSubnetClient('::1', interfaces)).toBe(true);
  expect(isLocalSubnetClient(undefined, interfaces)).toBe(false);
});
it('adapts to a different private IP/subnet without configuration changes', () => {
  const moved = { 'Wi-Fi': [{...interfaces['Wi-Fi'][0], address:'10.17.4.15', netmask:'255.255.255.0' }] };
  expect(isLocalSubnetClient('10.17.4.20', moved)).toBe(true);
  expect(isLocalSubnetClient('192.168.2.25', moved)).toBe(false);
});
