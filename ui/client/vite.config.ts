import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backendPort = Number(process.env.BACKEND_PORT || 18792);
const backendHost = process.env.HOST || '127.0.0.1';
const backendURL = `http://${backendHost}:${backendPort}`;

export default defineConfig({
  base: '/',
  plugins: [react()],
  resolve: {
    alias: {
      '~': path.resolve(import.meta.dirname, 'src'),
      '@dagrejs/dagre': path.resolve(
        import.meta.dirname,
        '../node_modules/@dagrejs/dagre/dist/dagre.cjs.js',
      ),
    },
  },
  server: {
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 5173),
    proxy: {
      '/api': {
        target: backendURL,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('@xyflow/react') || id.includes('@dagrejs/dagre')) {
            return 'graph-vendor';
          }
          if (id.includes('ag-grid')) {
            return 'grid-vendor';
          }
          if (id.includes('monaco-editor')) {
            return 'monaco-vendor';
          }
          if (id.includes('@radix-ui')) {
            return 'radix-vendor';
          }
          return undefined;
        },
      },
    },
  },
});
