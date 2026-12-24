import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/voice/ws': {
        target: 'ws://127.0.0.1:8001',
        ws: true,
      },
      '/api': 'http://127.0.0.1:8001',
      '/mcp': 'http://127.0.0.1:8001',
    },
  },
});
