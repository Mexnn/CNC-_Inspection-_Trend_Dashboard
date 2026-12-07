import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { URL } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const privateIpv4 = address => typeof address === 'string' && isIPv4(address) &&
  /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);

export function selectServerIpv4(adapters) {
  const candidates = adapters.flatMap(adapter => {
    if (!adapter.HardwareInterface || adapter.Status !== 'Up' || ![6, 71].includes(adapter.InterfaceType) || !adapter.Gateway) return [];
    return adapter.Addresses.filter(address => address.AddressState === 'Preferred' && !address.SkipAsSource &&
      privateIpv4(address.IPAddress)).map(address => ({ index: adapter.InterfaceIndex, ip: address.IPAddress }));
  });
  const unique = new Map(candidates.map(candidate => [candidate.index + '/' + candidate.ip, candidate.ip]));
  if (unique.size > 1) throw Error('WEBSITE_LAN_IPV4_AMBIGUOUS');
  if (unique.size === 0) throw Error('WEBSITE_LAN_IPV4_UNAVAILABLE');
  return unique.values().next().value;
}

export async function discoverServerIpv4() {
  let adapters;
  try {
    const { stdout } = await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      '$ErrorActionPreference = "Stop"',
      '$gateways = @(Get-NetRoute -AddressFamily IPv4 -PolicyStore ActiveStore | Where-Object { $_.DestinationPrefix -eq "0.0.0.0/0" -and $_.NextHop -ne "0.0.0.0" } | Select-Object -ExpandProperty InterfaceIndex)',
      '$addresses = @(Get-NetIPAddress -AddressFamily IPv4)',
      '$adapters = foreach ($adapter in Get-NetAdapter -Physical) {',
      '  [pscustomobject]@{ InterfaceIndex = $adapter.ifIndex; HardwareInterface = [bool]$adapter.HardwareInterface;',
      '    Status = [string]$adapter.Status; InterfaceType = [int]$adapter.InterfaceType;',
      '    Gateway = $adapter.ifIndex -in $gateways; Addresses = @(foreach ($address in $addresses | Where-Object InterfaceIndex -eq $adapter.ifIndex) {',
      '      [pscustomobject]@{ IPAddress = $address.IPAddress; AddressState = [string]$address.AddressState; SkipAsSource = [bool]$address.SkipAsSource }',
      '    }) }',
      '}',
      'ConvertTo-Json -InputObject @($adapters) -Depth 4 -Compress',
    ].join('\n')], { timeout: 30_000, windowsHide: true });
    adapters = JSON.parse(stdout);
  } catch (cause) {
    throw Error('WEBSITE_LAN_IPV4_DISCOVERY_FAILED', { cause });
  }
  return selectServerIpv4(adapters);
}

export async function openWebsiteIngress(config, env, discover = discoverServerIpv4) {
  if (config.autoPublicOrigin && (!config.httpProductionApproved || !['127.0.0.1', '::1'].includes(config.apiBindHost) ||
      !config.trustedProxyIps.includes(config.apiBindHost) ||
      config.trustedProxyIps.some(ip => !['127.0.0.1', '::1'].includes(ip)))) {
    throw Error('WEBSITE_INGRESS_REQUIRED');
  }

  const serverIpv4 = await discover();
  if (!config.autoPublicOrigin) return { serverIpv4, origin: new URL(config.origin), close: async () => {} };
  let origin;
  const proxy = createServer((incoming, outgoing) => {
    if (!privateIpv4(incoming.socket.remoteAddress) || incoming.headersDistinct.host?.length !== 1 ||
        incoming.headers.host !== origin?.host || !incoming.url?.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(400).end();
      return;
    }
    const headers = { ...incoming.headers };
    for (const name of ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection',
      'te', 'trailer', 'transfer-encoding', 'upgrade', ...(headers.connection ?? '').toLowerCase().split(/\s*,\s*/)]) {
      delete headers[name];
    }
    for (const name of Object.keys(headers)) {
      if (name === 'forwarded' || name.startsWith('x-forwarded-')) delete headers[name];
    }
    headers.host = origin.host;
    headers['x-forwarded-host'] = origin.host;
    headers['x-forwarded-proto'] = 'http';
    headers['x-forwarded-for'] = incoming.socket.remoteAddress;

    const upstream = request({
      hostname: config.apiBindHost, port: config.port, path: incoming.url, method: incoming.method, headers, timeout: 26_000,
    }, response => {
      outgoing.writeHead(response.statusCode, response.headers);
      response.once('error', () => outgoing.destroy());
      response.pipe(outgoing);
    });
    upstream.once('timeout', () => upstream.destroy());
    upstream.once('error', () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502).end();
    });
    outgoing.once('close', () => upstream.destroy());
    incoming.pipe(upstream);
  });
  const port = env.WEB_PORT === undefined ? 0 : Number(env.WEB_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65535 || (port === 0 && env.WEB_PORT !== undefined)) {
    throw Error('WEBSITE_INGRESS_CONFIG_INVALID');
  }
  proxy.listen({ host: serverIpv4, port, exclusive: true });
  await once(proxy, 'listening');
  origin = new URL('http://' + proxy.address().address + ':' + proxy.address().port);
  return {
    origin,
    serverIpv4,
    close: () => new Promise(resolve => {
      proxy.close(resolve);
      proxy.closeAllConnections();
    }),
  };
}

export async function canOpenWebsiteLogin(origin, healthId, signal) {
  const probe = (path, method = 'GET') => globalThis.fetch(new URL(path, origin), {
    method, redirect: 'error', cache: 'no-store', signal: globalThis.AbortSignal.any([signal, globalThis.AbortSignal.timeout(2500)]),
  });
  try {
    const health = await probe('/health/live', 'HEAD');
    const ours = health.ok && health.headers.get('x-website-instance') === healthId;
    if (!ours) return false;

    const page = await probe('/');
    if (!page.ok || !page.headers.get('content-type')?.includes('text/html')) {
      await page.body?.cancel();
      return false;
    }
    const script = (await page.text()).match(/<script\b[^>]*\bsrc="(\/assets\/[A-Za-z0-9_-]+\.js)"/)?.[1];
    if (!script) return false;
    const asset = await probe(script, 'HEAD');
    const hasScript = asset.ok && asset.headers.get('content-type')?.includes('javascript');
    if (!hasScript) return false;

    const csrf = await probe('/api/v1/auth/csrf');
    const ready = csrf.ok && csrf.headers.get('set-cookie')?.includes('csrf_nonce=') &&
      typeof (await csrf.json()).csrfToken === 'string';
    if (!ready) await csrf.body?.cancel().catch(() => {});
    return ready === true;
  } catch {
    return false;
  }
}
