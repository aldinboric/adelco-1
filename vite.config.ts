import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    server: {
      // HMR can be disabled via the DISABLE_HMR env var (useful in remote or
      // containerized environments where the websocket cannot connect).
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      fs: {
        // The dev server sits over the project directory, so everything in it is a GET away unless
        // it is named here. `data/` holds the seller's catalog — the database, the write-ahead log
        // that carries its newest pages, and whatever an older restore left beside them — and no
        // screen asks Vite for any of it: photos travel through `/api/images/...`. Setting this
        // field at all replaces Vite's own list, so the defaults it ships with are repeated below.
        deny: [
          '.env',
          '.env.*',
          '*.{crt,pem,key,p12,pfx,cer,der}',
          '.npmrc',
          '.yarnrc.yml',
          '**/.git/**',
          '**/data/**',
          '*.db',
          '*.db-wal',
          '*.db-shm',
        ],
      },
    },
  };
});
