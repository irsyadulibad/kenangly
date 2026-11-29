import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const api = process.env.CHAT_API_URL ?? 'http://127.0.0.1:8080'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: true, // reachable from the phone on the same network
    proxy: {
      '/api': api,
      '/media': api,
    },
  },
  build: {
    // Embedded into the Go binary by api/internal/webui.
    outDir: '../api/internal/webui/dist',
    emptyOutDir: true,
  },
})
