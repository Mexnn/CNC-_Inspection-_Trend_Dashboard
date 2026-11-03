import assert from 'node:assert/strict';
import { it } from 'node:test';
import { resolveApiBindHost, isPrivateApiBindHost } from '../../src/config/bind-host.js';

const nic = (address: string, internal = false) => ({
  address, family: 'IPv4', internal, netmask:'255.255.255.0',
  mac:'00:00:00:00:00:00', cidr:address+'/24',
});

it('auto listener defaults to loopback for a same-host trusted reverse proxy', () => {
 assert.equal(resolveApiBindHost('auto',['127.0.0.1','::1'],{}),'127.0.0.1');
 assert.equal(resolveApiBindHost('auto',['::1'],{}),'127.0.0.1');
 assert.equal(isPrivateApiBindHost('127.0.0.1'),true);
});

it('auto selects exactly one private LAN interface when the trusted proxy is remote', () => {
 const interfaces={WiFi:[nic('192.168.30.42')],Loopback:[nic('127.0.0.1',true)]};
 assert.equal(resolveApiBindHost('auto',['10.20.0.9'],interfaces as never),'192.168.30.42');
 assert.equal(resolveApiBindHost('auto',['127.0.0.1','10.20.0.9'],interfaces as never),'192.168.30.42');
 assert.equal(isPrivateApiBindHost('192.168.30.42'),true);
 assert.equal(isPrivateApiBindHost('10.2.3.4'),true);
 assert.equal(isPrivateApiBindHost('172.30.0.5'),true);
});

it('fails closed rather than choosing a public or ambiguous private interface', () => {
 assert.throws(()=>resolveApiBindHost('auto',['10.20.0.9'],{WiFi:[nic('8.8.8.8')]} as never),/one private/);
 assert.throws(()=>resolveApiBindHost('auto',['10.20.0.9'],{LAN:[nic('10.0.0.2')],VPN:[nic('192.168.0.2')]} as never),/multiple networks/);
 assert.equal(isPrivateApiBindHost('8.8.8.8'),false);
 assert.equal(isPrivateApiBindHost('0.0.0.0'),false);
 assert.equal(isPrivateApiBindHost('localhost'),true);
});

it('allows an explicitly configured local listener when automatic selection is ambiguous', () => {
 const interfaces={LAN:[nic('10.0.0.2')],VPN:[nic('192.168.0.2')]};
 assert.equal(resolveApiBindHost('10.0.0.2',['10.20.0.9'],interfaces as never),'10.0.0.2');
});
