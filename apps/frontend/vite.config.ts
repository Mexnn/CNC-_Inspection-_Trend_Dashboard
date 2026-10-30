import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { isLocalSubnetClient } from './config/dev-lan-access.ts';

// These are listener policies, never the changing IP of a particular workstation.
// Override with environment settings when moving to another development machine.
const port = (value: string | undefined, fallback: number, name: string) => {
  const actual = value ?? String(fallback);
  if (!/^\d+$/.test(actual) || Number(actual) < 1 || Number(actual) > 65535) {
    throw new Error(`Invalid ${name}`);
  }
  return Number(actual);
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const get = (key: string) => process.env[key] ?? env[key];
  const webHost = get('WEB_BIND_HOST') ?? '0.0.0.0';
  if (!['0.0.0.0', '127.0.0.1', 'localhost'].includes(webHost)) throw new Error('Invalid WEB_BIND_HOST');
  const webPort = port(get('WEB_PORT'), 5173, 'WEB_PORT');
  const apiHost = get('API_PROXY_HOST') ?? '127.0.0.1';
  if (!['127.0.0.1', 'localhost'].includes(apiHost)) throw new Error('API proxy must target this PC');
  const apiPort = port(get('API_PROXY_PORT'), 3000, 'API_PROXY_PORT');

  return {
    plugins: [react(), tailwindcss(), {
      name: 'local-subnet-dev-gate',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (isLocalSubnetClient(request.socket.remoteAddress)) return next();
          response.statusCode = 403;
          response.end('Local network access only');
        });
      },
    }],
    server: {
      host: webHost,
      port: webPort,
      strictPort: true,
      proxy: { '/api': { target: `http://${apiHost}:${apiPort}`, changeOrigin: false, xfwd: true } },
    },
  };
});
