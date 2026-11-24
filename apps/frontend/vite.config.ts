import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { browserFileRoots, isPrivateRequest, privateFileDeny } from './config/private-files.ts';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { isLocalSubnetClient } from './config/dev-lan-access.ts';
import { readNetworkConfig } from '../../config/central-config.mjs';

export default defineConfig(() => {
  const { webHost, webPort, apiHost, apiPort } = readNetworkConfig();
  const root = fileURLToPath(new URL('.', import.meta.url));

  return {
    root,
    envDir: false,
    plugins: [react(), tailwindcss(), {
      name: 'local-subnet-dev-gate',
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (isLocalSubnetClient(request.socket.remoteAddress)) {
            if (!isPrivateRequest(request.url ?? '', root)) return next();
            response.statusCode = 403;
            return response.end('Forbidden');
          }
          response.statusCode = 403;
          response.end('Local network access only');
        });
      },
    }],
    server: {
      host: webHost,
      port: webPort,
      strictPort: true,
      fs: { strict: true, allow: browserFileRoots(root), deny: privateFileDeny },
      proxy: {
        '/api': {
          target: `http://${apiHost}:${apiPort}`, changeOrigin: false,
          configure(proxy) {
            proxy.on('proxyReq', (outgoing, incoming) => {
              outgoing.removeHeader('forwarded');
              outgoing.removeHeader('x-forwarded-port');
              outgoing.setHeader('x-forwarded-host', incoming.headers.host ?? '');
              outgoing.setHeader('x-forwarded-proto', 'http');
              outgoing.setHeader('x-forwarded-for', incoming.socket.remoteAddress ?? '');
            });
          },
        },
      },
    },
  };
});
