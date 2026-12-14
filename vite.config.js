import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// BASE_PATH lets the same code run at the site root (Cloudflare) or in a sub-folder (GitHub Pages: /fastest-finger/)
export default defineConfig({
  base: process.env.BASE_PATH || '/',
  plugins: [react()],
});
