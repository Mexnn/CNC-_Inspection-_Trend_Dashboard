import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import process from 'node:process';
import { readNetworkConfig, readRuntimeEnv } from './central-config.mjs';
import { validateConfig } from '../apps/backend/src/config/config.ts';

const [service, option] = process.argv.slice(2);
let listener;
try {
  if (!['backend', 'website', 'worker'].includes(service)) throw new Error('Unexpected launcher entry');
  const env = readRuntimeEnv();
  const config = validateConfig(env);
  const network = readNetworkConfig();
  if (service !== 'worker') {
    const website = service === 'website';
    listener = { host: website ? network.webHost : config.apiBindHost, port: website ? network.webPort : config.port };
    if (option !== '--check') {
      await new Promise((resolve, reject) => {
        const probe = createServer();
        probe.once('error', reject);
        probe.listen({ ...listener, exclusive: true }, () => probe.close(resolve));
      });
    }
    process.stdout.write('Website loopback: http://127.0.0.1:' + network.webPort + '/\n');
    if (network.webHost === '0.0.0.0') {
      const addresses = new Set(Object.values(networkInterfaces()).flat().filter((entry) =>
        entry?.family === 'IPv4' && !entry.internal && !entry.address.startsWith('169.254.')).map((entry) => entry.address));
      for (const address of addresses) process.stdout.write('Website LAN: http://' + address + ':' + network.webPort + '/\n');
    }
  }
  if (option === '--check') process.stdout.write('Launcher configuration check passed. No service started.\n');
} catch (error) {
  const message = error.code === 'EADDRINUSE' && listener
    ? 'Port ' + listener.port + ' is already in use. Stop the conflicting service or choose an explicit approved port.'
    : 'Launcher preflight failed. Check central settings, private state, listener and Node prerequisites.';
  process.stderr.write(message + '\n');
  process.exitCode = 1;
}
