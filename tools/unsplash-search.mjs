// Lists Unsplash candidates (metadata and Unsplash links only; saves no images). Never prints the key.
// node tools/unsplash-search.mjs [test]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
process.loadEnvFile(path.join(root, '.env'))
const key = process.env.UNSPLASH_ACCESS_KEY?.trim()
if (!key) { console.log('No UNSPLASH_ACCESS_KEY in .env'); process.exit(1) }
// Everyday, dance, sport and floor poses; stops well before the hourly limit.
const queries = {
  lying: ['black woman lying on floor', 'black woman lying on grass', 'black man lying down', 'african woman resting floor'],
  sitting: ['african woman sitting', 'black woman sitting stool studio', 'black man sitting floor', 'black woman kneeling', 'african man sitting', 'black woman sitting steps'],
  standing: ['african woman standing fashion', 'black woman full length studio', 'african man standing full length', 'black woman dress full body', 'black man streetwear full body', 'nigerian woman full body', 'ghana fashion full body'],
  angles: ['black woman jumping low angle', 'african model from behind', 'black man low angle full body'],
  movement: ['black dancer', 'african dancer full body', 'black ballerina', 'black man dancing', 'black woman running', 'black man running', 'black athlete training', 'black woman yoga pose', 'black woman exercise', 'black man jumping', 'african woman walking', 'black woman boxing', 'capoeira'],
}
const file = path.join(root, 'photos', 'unsplash-candidates.json')
const found = new Map((fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : []).map((x) => [x.id, x]))
let left = '?', stop = false
for (const page of [1, 2]) for (const [group, list] of Object.entries(queries)) for (const q of list) {
  if (stop) continue
  const r = await fetch('https://api.unsplash.com/search/photos?' + new URLSearchParams({ query: q, page, per_page: '30', content_filter: 'high' }), { headers: { authorization: 'Client-ID ' + key, 'accept-version': 'v1' }, signal: AbortSignal.timeout(30000) })
  left = r.headers.get('x-ratelimit-remaining')
  if (!r.ok) { console.log('HTTP', r.status); stop = true; continue }
  for (const x of (await r.json()).results) if (!found.has(x.id)) found.set(x.id, { id: x.id, group, query: q, w: x.width, h: x.height, about: x.alt_description ?? x.description ?? '', image: x.urls.regular, small: x.urls.small, page: x.links.html, downloadEvent: x.links.download_location, photographer: x.user.name, profile: x.user.links.html })
  if (Number(left) <= 4) stop = true
}
fs.writeFileSync(file, JSON.stringify([...found.values()], null, 1))
console.log('unique', found.size, JSON.stringify([...found.values()].reduce((a, x) => ((a[x.group] = (a[x.group] ?? 0) + 1), a), {})), '| requests left this hour', left)
