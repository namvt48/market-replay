import { defineConfig } from 'vite'
import { localize } from './localize.ts'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
// The Go server (internal/httpapi) is the only backend the frontend ever
// talks to (docs #5) and the client always calls same-origin relative
// paths like `/api/v1/...`. In production that origin is the Go binary
// itself (web/embed.go serves web/dist). In `pnpm dev`, Vite serves the
// frontend on its own port, so without this proxy those relative fetches
// have nothing to reach — this is what actually wires FE and BE together
// for local development; run the Go server on :8080 alongside `pnpm dev`.
export default defineConfig({
  plugins: [localize(), react(), tailwindcss()],
  worker: { format: 'es' }, // Historical feed chunks are imported on demand by the module worker.
  // This package is a live file dependency in the repository. Keeping it out
  // of Vite's dependency prebundle makes drawing renderer edits visible during
  // local development without deleting node_modules/.vite or using --force.
  optimizeDeps: {
    exclude: ['lightweight-charts-drawing'],
  },
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/healthz': 'http://localhost:8080',
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Gom các import tĩnh dùng chung, giữ các màn hình khác tải theo nhu cầu.
            { name: 'shell', tags: ['$initial'], minShareCount: 2 },
            { name: 'icons', test: /node_modules\/lucide-react\//, minShareCount: 2 },
            { name: 'workspace', test: /\/src\/App\.tsx$/, entriesAware: true, entriesAwareMergeThreshold: 4_000 },
            { name: 'drawing-tools', test: /lightweight-charts-drawing/ },
            { name: 'chart-core', test: /node_modules\/lightweight-charts\// },
          ],
        },
      },
    },
  },
})
