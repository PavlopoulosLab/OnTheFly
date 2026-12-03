import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The path the app is served under, e.g. "/onthefly/" to deploy at example.com/onthefly instead of
// the domain root (see Dockerfile's BASE_PATH build arg and docker-compose.yml's ONTHEFLY_BASE_PATH).
// Baked in at build time: every asset reference and API call is prefixed with it (src/api.ts's
// apiPath, src/components/Header.tsx's asset), so a subpath deployment needs its own image build.
const rawBase = process.env.VITE_BASE_PATH || '/'
const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`

// In development the Vite server proxies /api to the FastAPI backend (port 8080).
export default defineConfig({
  base,
  plugins: [react()],
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:8080' } },
  test: { environment: 'jsdom' },
})
