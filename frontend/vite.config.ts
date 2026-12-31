import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    // MapLibre in its own chunk: cached across deploys and loaded in parallel.
    // (deck.gl stays in the default chunks so its lazily loaded parts stay lazy.)
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [{ name: 'maplibre', test: /node_modules[\\/](maplibre-gl|react-map-gl)/ }],
        },
      },
    },
  },
  server: {
    // In dev, forward API calls to the local Django server (same-origin in production).
    proxy: { '/api': 'http://127.0.0.1:8000' },
  },
})
