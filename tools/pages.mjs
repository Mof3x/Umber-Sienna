// Builds the GitHub Pages copy in dist-pages/ and, with --push, publishes it to the gh-pages branch.
// npm run pages          build only (check it with: node tools/pages.mjs --serve)
// npm run pages:push     build and publish
// Only kept photos go online. Your Unsplash key, review decisions and the data folder stay on this PC.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const out = at('dist-pages')
const repo = 'https://github.com/Mof3x/Umber-Sienna.git'
const node = process.execPath

if (process.argv.includes('--serve')) {
  // Serves dist-pages the way GitHub does, under /Umber-Sienna/.
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.jpg': 'image/jpeg', '.glb': 'model/gltf-binary' }
  const port = Number(process.env.PORT ?? 5190)
  http.createServer((q, r) => {
    const u = decodeURIComponent(new URL(q.url, 'http://x').pathname)
    if (!u.startsWith('/Umber-Sienna/')) { r.writeHead(302, { location: '/Umber-Sienna/' }); return r.end() }
    let f = path.resolve(out, u.slice(14) || 'index.html')
    if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html')
    if (!f.startsWith(out) || !fs.existsSync(f)) { r.writeHead(404); return r.end('Not found') }
    r.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream' })
    fs.createReadStream(f).pipe(r)
  }).listen(port, '127.0.0.1', () => console.log(`Pages copy: http://localhost:${port}/Umber-Sienna/`))
} else {
  execFileSync(node, [at('node_modules/vite/bin/vite.js'), 'build', '--mode', 'pages'], { cwd: root, stdio: 'inherit' })

  // Ask the PC server for the photo list exactly as the app sees it.
  const port = 5199
  const server = spawn(node, [at('tools/server.mjs')], { cwd: root, env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
  let list
  try {
    for (let i = 0; i < 50 && !list; i++) {
      await new Promise((r) => setTimeout(r, 200))
      list = await fetch(`http://127.0.0.1:${port}/api/photos`).then((r) => r.json()).catch(() => null)
    }
  } finally { server.kill() }
  if (!Array.isArray(list)) throw new Error('Could not read the photo list')

  const kept = list.filter((p) => p.status === 'keep')
  fs.mkdirSync(path.join(out, 'photos'), { recursive: true })
  for (const p of kept) for (const k of ['src', 'thumb']) {
    if (!p[k]?.startsWith('/photos/')) continue
    const name = p[k].slice(8)
    if (!fs.existsSync(path.join(out, 'photos', name))) fs.copyFileSync(at('photos', name), path.join(out, 'photos', name))
    p[k] = 'photos/' + name
  }
  for (const f of ['african.glb']) fs.rmSync(path.join(out, 'base', f), { force: true }) // licence does not allow sharing the file
  fs.writeFileSync(path.join(out, 'photos.json'), JSON.stringify(kept))
  fs.writeFileSync(path.join(out, '.nojekyll'), '')
  const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.name === '.git' ? 0 : e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0)
  console.log(`${kept.length} kept photos, ${(size(out) / 1e6).toFixed(0)} MB in dist-pages`)

  if (process.argv.includes('--push')) {
    const git = (...a) => execFileSync('git', a, { cwd: out, stdio: 'inherit' })
    fs.rmSync(path.join(out, '.git'), { recursive: true, force: true })
    git('init', '-q', '-b', 'gh-pages')
    git('remote', 'add', 'origin', repo)
    // Build on what is already online, fetching only its file list, so a publish uploads just the files that changed.
    let first = false
    try { git('fetch', '-q', '--filter=blob:none', '--depth=1', 'origin', 'gh-pages'); git('reset', '-q', '--soft', 'FETCH_HEAD') } catch { first = true }
    git('add', '-A')
    git('commit', '-q', '-m', 'Publish ' + new Date().toISOString().slice(0, 16).replace('T', ' '))
    git('push', ...(first ? ['-f'] : []), 'origin', 'gh-pages')
    console.log('Published. It appears at https://mof3x.github.io/Umber-Sienna/ within a few minutes.')
  }
}
