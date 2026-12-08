import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const api = process.env.YAKUSOKU_API_URL ?? 'http://127.0.0.1:8080'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/v1': api,
      '/field-api': api,
    },
  },
})
