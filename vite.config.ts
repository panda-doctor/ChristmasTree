import { defineConfig } from 'vite';

// base: './' 让产物可以在任意子路径下静态部署（GitHub Pages / Vercel / Netlify）
export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1500,
  },
});
