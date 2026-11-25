import { lstatSync, realpathSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { RequestHandler } from 'express';

// Only Vite build outputs are public. The application uses hash-based navigation.
const hashedAsset = /^[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2?|png|svg|webp|ico)$/;

export function createBuiltWeb(root: string): RequestHandler {
  const directory = resolve(root);
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) {
    throw new Error('Invalid built Website directory');
  }
  const canonicalRoot = realpathSync(directory);
  const assets = join(canonicalRoot, 'assets');
  if (!lstatSync(assets).isDirectory() || lstatSync(assets).isSymbolicLink()) {
    throw new Error('Invalid built Website assets directory');
  }
  const publicFiles = new Map<string, string>();
  const register = (url: string, file: string) => {
    const info = lstatSync(file);
    if (!info.isFile() || info.isSymbolicLink() || realpathSync(file) !== file) {
      throw new Error('Invalid built Website output');
    }
    publicFiles.set(url, file);
  };
  register('/', join(canonicalRoot, 'index.html'));
  register('/index.html', join(canonicalRoot, 'index.html'));
  register('/favicon.ico', join(canonicalRoot, 'favicon.ico'));
  for (const name of readdirSync(assets)) {
    if (hashedAsset.test(name)) register('/assets/' + name, join(assets, name));
  }
  if (![...publicFiles.keys()].some(url => url.endsWith('.js'))) throw new Error('Missing built Website JavaScript');

  return (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const pathname = request.url.split('?', 1)[0];
    const file = publicFiles.get(pathname);
    if (!file) return next();
    try {
      if (!lstatSync(file).isFile() || lstatSync(file).isSymbolicLink() || realpathSync(file) !== file) return next();
    } catch { return next(); }
    response.set('Cache-Control', pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    response.sendFile(file, { cacheControl: false, dotfiles: 'deny' }, error => { if (error) next(error); });
  };
}
