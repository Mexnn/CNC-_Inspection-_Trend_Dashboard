import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { performance } from 'node:perf_hooks';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { URL } from 'node:url';
import { prepareWebsiteStartup, websiteStartupFailure } from '../apps/backend/src/config/website-startup.ts';

const [service, option = '', ...extra] = process.argv.slice(2);
const execute = promisify(execFile);
const diagnostics = {
  WEBSITE_INGRESS_REQUIRED: 'An approved Website ingress or the approved same-host HTTP policy is required.',
  WEBSITE_INGRESS_CONFIG_INVALID: 'The configured local Website ingress port is invalid.',
  WEBSITE_LAN_IPV4_DISCOVERY_FAILED: 'Windows could not read the network adapters and routing information.',
  WEBSITE_LAN_IPV4_UNAVAILABLE: 'No preferred private IPv4 is available on an active physical Ethernet or Wi-Fi adapter with a default gateway.',
  WEBSITE_LAN_IPV4_AMBIGUOUS: 'More than one private IPv4 is eligible. Use the approved factory network configuration before starting the Website.',
  WEBSITE_RUNTIME_UNAVAILABLE: 'Backend did not start. Check the approved PostgreSQL prerequisite and the startup message.',
  WEBSITE_READINESS_TIMEOUT: 'Website readiness failed. Check both workers and the approved ingress.',
};
const interruption = new globalThis.AbortController();
let runtime, ingress, stopped;
async function shutdown() {
  interruption.abort();
  if (runtime) await (stopped ??= runtime.shutdown());
  if (ingress) {
    const ownedIngress = ingress;
    ingress = undefined;
    await ownedIngress.close();
  }
}

async function run() {
  const diagnostic = ['--check', '--verify'].includes(option);
  if (!['website', 'backend', 'worker'].includes(service) ||
      (!diagnostic && (service !== 'website' || !['', '--no-pause'].includes(option))) || extra.length) {
    throw Error('WEBSITE_START_OPTION_REFUSED');
  }
  const startupArgs = option === '--check' ? ['--check-config'] : option === '--verify' ? ['--verify-website'] :
    ['--built-web', '--enable-sync-management'];
  const prepared = prepareWebsiteStartup(service === 'worker' ? 'worker' : 'backend', startupArgs);
  if (prepared.mode === 'check') {
    process.stdout.write('Launcher configuration check passed for verification only; admission HOLD. No service or database opened.\n');
    return;
  }
  if (prepared.mode === 'verify') {
    const { verifyCanonicalWebsiteConnection, formatWebsiteVerification } =
      await import('../apps/backend/src/config/website-connection-verification.ts');
    process.stdout.write(formatWebsiteVerification(await verifyCanonicalWebsiteConnection(prepared.config)) + '\n');
    process.exitCode = 1;
    return;
  }

  // Refuse an occupied private port. The runtime's PostgreSQL API lease also prevents racing starts.
  const { apiBindHost, port } = prepared.config;
  const probe = createServer();
  probe.listen({ host: apiBindHost, port, exclusive: true });
  await once(probe, 'listening');
  await new Promise(resolve => probe.close(resolve));

  const stop = () => { void shutdown(); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (process.connected) {
    process.on('message', message => { if (message === 'shutdown') stop(); });
    process.once('disconnect', stop);
  }
  const signal = interruption.signal;
  const { canOpenWebsiteLogin, openWebsiteIngress } = await import('./website-ingress.mjs');
  ingress = await openWebsiteIngress(prepared.config, prepared.env);
  if (signal.aborted) { await shutdown(); return; }
  process.env.NODE_ENV = 'production';
  const { startWebsiteServer } = await import('../apps/backend/src/server-runtime.ts');
  if (signal.aborted) { await shutdown(); return; }
  runtime = await startWebsiteServer(prepared.env, prepared.config, prepared.builtWeb, prepared.syncManagementEnabled);
  if (signal.aborted) { await shutdown(); return; }
  if (!runtime) throw Error('WEBSITE_RUNTIME_UNAVAILABLE');
  void runtime.finished.then(shutdown);

  const origin = ingress.origin;
  const deadline = performance.now() + 30_000;
  while (!signal.aborted && !process.exitCode) {
    if (runtime.ready() && await canOpenWebsiteLogin(origin, runtime.healthId, signal) && runtime.ready() && !signal.aborted) {
      const bound = runtime.address();
      const ip = bound.family === 'IPv6' ? '[' + bound.address + ']' : bound.address;
      const url = new URL('/', origin);
      const websitePort = url.port || (url.protocol === 'https:' ? '443' : '80');
      process.stdout.write('Server IPv4: ' + ingress.serverIpv4 + '\n');
      process.stdout.write('Backend private listener: ' + ip + ':' + bound.port + ' (internal)\n');
      process.stdout.write('Website Login: ' + url.protocol.slice(0, -1) + ' ' + url.hostname + ':' + websitePort + ' ' + url.href + '\n');
      try {
        await execute('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:CNC_LAUNCH_LOGIN_URL'],
          { env: { ...process.env, CNC_LAUNCH_LOGIN_URL: url.href }, windowsHide: true, timeout: 10_000 });
        process.stdout.write('Default browser opened.\n');
      } catch {
        process.stderr.write('Default browser could not open. Use the verified Website Login URL above.\n');
      }
      return;
    }
    if (performance.now() >= deadline) break;
    await delay(150);
  }
  if (!signal.aborted) throw Error('WEBSITE_READINESS_TIMEOUT');
}

try {
  await run();
} catch (error) {
  await shutdown();
  process.stderr.write((error?.code === 'EADDRINUSE' ? 'A Website listener is already in use. No second instance was started.' :
    diagnostics[error?.message] ?? websiteStartupFailure(error)) + '\n');
  process.exitCode = 1;
  if (process.connected) process.disconnect();
}
