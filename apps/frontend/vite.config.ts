import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { browserFileRoots,isPrivateRequest,privateFileDeny } from './config/private-files.ts';
import { isLocalSubnetClient } from './config/dev-lan-access.ts';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Build/test tooling only; never proxy a dev server to the real Website API.
export default defineConfig(({command,mode})=>{
  if(command==='serve'&&(mode!=='test'||process.env.VITEST!=='true'))throw Error('Website development server retired; use the built Website launcher and canonical Code/.env');
  const root=fileURLToPath(new URL('.',import.meta.url));
  return {root,envDir:false,plugins:[react(),tailwindcss(),{
    name:'isolated-test-private-file-gate',
    configureServer(server){
      server.middlewares.use((request,response,next)=>{
        if(isLocalSubnetClient(request.socket.remoteAddress)&&!isPrivateRequest(request.url??'',root))return next();
        response.statusCode=403;response.end('Forbidden');
      });
    },
  }],server:{host:'127.0.0.1',strictPort:true,fs:{strict:true,allow:browserFileRoots(root),deny:privateFileDeny}}};
});
