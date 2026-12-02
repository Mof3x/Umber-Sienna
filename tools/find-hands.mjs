// Lists Unsplash photos of Black hands in particular gestures. Details and links only; stays inside the hourly limit.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.loadEnvFile(path.join(root, '.env'))
const key = process.env.UNSPLASH_ACCESS_KEY?.trim(), file = path.join(root, 'photos', 'hand-candidates.json')
const found = new Map((fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : []).map((x) => [x.id, x]))
const other = new Set(JSON.parse(fs.readFileSync(path.join(root, 'photos', 'unsplash-candidates.json'))).map((x) => x.id))
const asks = { point: ['black hand pointing finger', 'african person pointing', 'black woman pointing', 'black man pointing at camera'], peace: ['black hand peace sign', 'black woman peace sign', 'black man peace sign fingers', 'african american victory sign'], thumb: ['black hand thumbs up', 'black woman thumbs up', 'black man thumbs up'], fist: ['black power fist', 'raised black fist', 'black hand fist'], grip: ['black hand holding cup', 'black hand holding object', 'black hand holding phone'], hands: ['black hands', 'african hands close up', 'dark skin hand', 'black woman hands nails', 'black hand reaching', 'black hands together', 'brown skin hand gesture', 'black hand ok sign', 'black hand palm open'] }
let left = '?', stop = false
for (const [group, list] of Object.entries(asks)) for (const q of list) {
  if (stop) continue
  const r = await fetch('https://api.unsplash.com/search/photos?' + new URLSearchParams({ query: q, per_page: '30', content_filter: 'high' }), { headers: { authorization: 'Client-ID ' + key, 'accept-version': 'v1' }, signal: AbortSignal.timeout(30000) })
  left = r.headers.get('x-ratelimit-remaining')
  if (!r.ok) { console.log('HTTP', r.status); stop = true; continue }
  for (const x of (await r.json()).results) if (!found.has(x.id) && !other.has(x.id)) found.set(x.id, { id: x.id, group: 'hand ' + group, query: q, w: x.width, h: x.height, about: x.alt_description ?? x.description ?? '', image: x.urls.regular, small: x.urls.small, page: x.links.html, downloadEvent: x.links.download_location, photographer: x.user.name, profile: x.user.links.html })
  if (Number(left) <= 6) stop = true
}
fs.writeFileSync(file, JSON.stringify([...found.values()], null, 1))
console.log('hand photos', found.size, JSON.stringify([...found.values()].reduce((a, x) => ((a[x.group] = (a[x.group] ?? 0) + 1), a), {})), '| requests left this hour', left)
