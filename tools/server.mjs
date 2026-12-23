// Umber & Sienna's private server: serves the app, photos and saved data from this PC.
// node tools/server.mjs            this PC only
// node tools/server.mjs --lan      also devices on your Wi-Fi, with a private link
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const lan = process.argv.includes('--lan')
const port = Number(process.env.PORT ?? 5180)
fs.mkdirSync(at('data'), { recursive: true })
if (fs.existsSync(at('.env'))) process.loadEnvFile(at('.env'))
const key = process.env.UNSPLASH_ACCESS_KEY?.trim()

const at0 = at
const dataDir = process.env.US_DATA
const place = (f) => (dataDir && f.startsWith('data/') ? path.join(dataDir, f.slice(5)) : at0(f))
const load = (f, fallback) => { try { return JSON.parse(fs.readFileSync(place(f), 'utf8')) } catch { return fallback } }
const save = (f, v) => { fs.writeFileSync(place(f + '.tmp'), JSON.stringify(v)); fs.renameSync(place(f + '.tmp'), place(f)) }
const review = load('data/review.json', {}), poses = load('data/poses.json', {})
let state = load('data/state.json', {})
let vitAt = 0, vit = {}
let partsAt = 0, parts = {}
const partReadings = () => { try { const t = fs.statSync(place('data/parts.json')).mtimeMs; if (t !== partsAt) { parts = load('data/parts.json', {}); partsAt = t } } catch {} return parts }
const readings = () => { try { const t = fs.statSync(place('data/vit.json')).mtimeMs; if (t !== vitAt) { vit = load('data/vit.json', {}); vitAt = t } } catch {} return vit }
const credit = 'utm_source=umber_and_sienna&utm_medium=referral'

function photos() {
  const commons = load('photos/photos.json', []).map((p) => ({ id: 'c' + p.id, from: 'Commons', src: '/photos/' + p.file, thumb: '/photos/' + p.file, group: p.group, words: p.title, by: p.artist, license: p.license, licenseUrl: p.licenseUrl, page: p.page, hard: p.hard }))
  const unsplash = load('photos/unsplash-candidates.json', []).map((p) => ({ id: 'u' + p.id, from: 'Unsplash', src: p.image, thumb: p.small, group: p.group, words: p.about, by: p.photographer, profile: p.profile + '?' + credit, page: p.page + '?' + credit }))
  const more = load('photos/more.json', []), auto = load('data/auto.json', {})
  const depth = load('data/depth.json', {}), people = load('data/subjects.json', {}), clothing = load('data/clothing.json', {}), cloth = load('data/clothing-read.json', {})
  const hands = load('data/hands-kept.json', []).map((p) => ({ id: 'h' + p.id, from: 'Unsplash', src: p.image, thumb: p.small, group: p.group, words: p.about, by: p.photographer, profile: p.profile + '?' + credit, page: p.page + '?' + credit, handParts: p.parts }))
  return [...commons, ...unsplash, ...more, ...hands].map((p) => ({ ...p, status: review[p.id] ?? auto[p.id] ?? ('ch'.includes(p.id[0]) ? 'keep' : 'new'), pose: depth[p.id]?.lm ? depth[p.id] : poses[p.id], vit: readings()[p.id], other: people[p.id] === 'other', fit: clothing[p.id], cloth: cloth[p.id], parts: p.handParts ?? partReadings()[p.id], handParts: undefined }))
}
async function unsplash(url) {
  if (!key) throw new Error('No Unsplash key in .env')
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.host !== 'api.unsplash.com') throw new Error('Not an Unsplash address')
  const r = await fetch(u, { headers: { authorization: 'Client-ID ' + key, 'accept-version': 'v1' }, signal: AbortSignal.timeout(20000) })
  if (!r.ok) throw new Error('Unsplash answered ' + r.status)
  return { left: r.headers.get('x-ratelimit-remaining'), body: await r.json() }
}
const api = {
  'GET /api/photos': () => photos(),
  'GET /api/state': () => state,
  'PUT /api/state': (b) => { if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error('Bad data'); state = b; save('data/state.json', state); return { ok: true } },
  'POST /api/review': ({ id, status }) => {
    if (!['keep', 'reject', 'new'].includes(status) || typeof id !== 'string') throw new Error('Bad review')
    review[id] = status
    save('data/review.json', review)
    return { ok: true }
  },
  // Correct a subject tag from the app.
  'POST /api/subject': ({ id, other }) => { if (typeof id !== 'string') throw new Error('Bad tag'); const t = load('data/subjects.json', {}); other ? (t[id] = 'other') : delete t[id]; save('data/subjects.json', t); return { ok: true } },
  // Correct the clothing guess: true shows the body's shape, false hides it.
  'POST /api/clothing': ({ id, fit }) => { if (typeof id !== 'string' || typeof fit !== 'boolean') throw new Error('Bad tag'); const t = load('data/clothing.json', {}); t[id] = fit; save('data/clothing.json', t); return { ok: true } },
  'POST /api/pose': ({ id, pose }) => { if (typeof id !== 'string') throw new Error('Bad pose'); poses[id] = pose; save('data/poses.json', poses); return { ok: true } },
  // Unsplash asks to be told when one of its photos is chosen for use.
  'POST /api/used': async ({ id }) => {
    const p = load('photos/unsplash-candidates.json', []).find((x) => 'u' + x.id === id) ?? load('data/hands-kept.json', []).find((x) => 'h' + x.id === id)
    if (p) await unsplash(p.downloadEvent)
    return { ok: true }
  },
  'POST /api/find': async ({ q, group }) => {
    const { left, body } = await unsplash('https://api.unsplash.com/search/photos?' + new URLSearchParams({ query: String(q).slice(0, 100), per_page: '30', content_filter: 'high' }))
    const list = load('photos/unsplash-candidates.json', []), known = new Set(list.map((x) => x.id))
    const fresh = body.results.filter((x) => !known.has(x.id)).map((x) => ({ id: x.id, group: String(group ?? 'found').slice(0, 30), query: q, w: x.width, h: x.height, about: x.alt_description ?? x.description ?? '', image: x.urls.regular, small: x.urls.small, page: x.links.html, downloadEvent: x.links.download_location, photographer: x.user.name, profile: x.user.links.html }))
    save('photos/unsplash-candidates.json', [...list, ...fresh])
    return { added: fresh.length, left }
  },
}

const token = lan ? (load('data/lan.json', null)?.token ?? crypto.randomBytes(12).toString('hex')) : null
if (lan) save('data/lan.json', { token })
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' }
const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address)
const hosts = new Set(['localhost', '127.0.0.1', ...(lan ? ips : [])])

http.createServer(async (q, r) => {
  const url = new URL(q.url, 'http://x')
  const send = (code, type, body, extra = {}) => r.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', ...extra }).end(body)
  try {
    if (!hosts.has((q.headers.host ?? '').split(':')[0])) return send(403, 'text/plain', 'Unknown host')
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(q.socket.remoteAddress)
    if (lan && !local) {
      if (url.searchParams.get('key') === token) return send(302, 'text/plain', '', { location: '/', 'set-cookie': `us=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000` })
      if (!(q.headers.cookie ?? '').split('; ').includes('us=' + token)) return send(403, 'text/plain', 'Open the private link shown on your PC.')
    }
    if (url.pathname.startsWith('/api/')) {
      // Only this app's own pages may change things.
      const origin = q.headers.origin
      if (q.method !== 'GET' && origin && new URL(origin).host !== q.headers.host) return send(403, 'text/plain', 'Wrong origin')
      const fn = api[q.method + ' ' + url.pathname]
      if (!fn) return send(404, 'application/json', '{"error":"Not found"}')
      let body = ''
      for await (const c of q) { body += c; if (body.length > 8e6) throw new Error('Too large') }
      return send(200, 'application/json', JSON.stringify(await fn(body ? JSON.parse(body) : {})), { 'cache-control': 'no-store' })
    }
    const name = decodeURIComponent(url.pathname)
    const [base, rel] = name.startsWith('/photos/') ? [at('photos'), name.slice(8)] : [at('dist'), name === '/' ? 'index.html' : name.slice(1)]
    const f = path.resolve(base, rel)
    if (!f.startsWith(base + path.sep) || (base === at('photos') && !f.endsWith('.jpg')) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return send(404, 'text/plain', 'Not found')
    r.writeHead(200, { 'content-type': mime[path.extname(f)] ?? 'application/octet-stream', 'content-length': fs.statSync(f).size, 'cache-control': /\.(wasm|task|glb|jpg)$/.test(f) ? 'max-age=86400' : 'no-cache' })
    fs.createReadStream(f).pipe(r)
  } catch (e) { send(400, 'application/json', JSON.stringify({ error: e.message })) }
}).listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Umber & Sienna: http://localhost:${port}`)
  if (lan) for (const ip of ips) console.log(`On your Wi-Fi:  http://${ip}:${port}/?key=${token}`)
})
