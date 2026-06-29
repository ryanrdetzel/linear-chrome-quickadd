import { defineConfig } from 'vite'
import { crx } from '@crxjs/vite-plugin'
import manifest from './manifest.config'

export default defineConfig({
  plugins: [crx({ manifest })],
  build: {
    target: 'esnext',
    // Editor opens as its own popup window; declare it as an HTML entry.
    rollupOptions: {
      input: {
        editor: 'src/editor/editor.html',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
  },
})
