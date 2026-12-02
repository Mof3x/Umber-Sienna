import { fileURLToPath } from 'node:url'
const at = (f) => fileURLToPath(new URL(f, import.meta.url))
// npm run pages builds the GitHub Pages copy (tools/pages.mjs); everything else is the PC version.
export default ({ mode }) => mode === 'pages'
  ? { base: '/Umber-Sienna/', build: { outDir: 'dist-pages', emptyOutDir: true, chunkSizeWarningLimit: 1500 } }
  : { build: { chunkSizeWarningLimit: 1500, rollupOptions: { input: { app: at('./index.html'), batch: at('./batch.html') } } }, server: { proxy: { '/api': 'http://localhost:5180', '/photos': 'http://localhost:5180' } } }
