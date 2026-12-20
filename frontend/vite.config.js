import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const worker = readFileSync(new URL('./sw-template.js', import.meta.url), 'utf8');

const appShell = {
  name: 'library-app-shell',
  apply: 'build',
  generateBundle(options, bundle) {
    const assets = Object.keys(bundle).filter((path) => path.startsWith('assets/')).sort().map((path) => `/${path}`);
    const files = ['/', '/index.html', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', ...assets];
    const version = createHash('sha256').update(worker).update(JSON.stringify(files)).digest('hex').slice(0, 16);
    this.emitFile({ type: 'asset', fileName: 'sw.js',
      source: worker.replace('__LIBRARY_CACHE__', `library-a2-${version}`).replace('__LIBRARY_FILES__', JSON.stringify(files)) });
  }
};

export default defineConfig({
  plugins: [react(), appShell],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/socket.io': { target: 'http://127.0.0.1:3000', ws: true }
    }
  }
});
