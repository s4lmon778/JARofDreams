import { defineConfig } from 'vite';

// GitHub Pages serves the site from /JARofDreams/. Override with BASE_PATH for other hosts.
export default defineConfig({
  base: process.env.BASE_PATH || '/JARofDreams/',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) return 'firebase';
        },
      },
    },
  },
});
