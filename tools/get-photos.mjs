// Downloads the reviewed photos at about 1280 px and writes their credits.
// node tools/get-photos.mjs <reviewDir>
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const list = JSON.parse(fs.readFileSync(path.join(process.argv[2], 'candidates.json')))
// Chosen by eye: clear photos of adults; "hard" ones test detection.
const pick = [0, 1, 4, 9, 11, 12, 18, 22, 23, 25, 28, 29, 32, 41, 42, 49, 54, 56, 64, 71, 85, 91, 97, 99, 100, 102, 104, 105, 106, 107, 108, 123, 124, 126, 127, 134, 135, 137, 144, 145, 146, 147, 148, 149, 150, 153, 174, 177, 179, 190, 191, 192, 194, 195, 197, 198, 201, 202, 203, 205, 207]
const hard = new Set([64, 85, 91, 104, 106, 124, 190, 191, 192, 194, 195, 197, 198, 201, 202, 203, 205, 207])
const UA = { 'user-agent': 'pose-reference-tool/0.1 (personal use)' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const dir = path.join(root, 'photos')
fs.mkdirSync(dir, { recursive: true })
const done = []
let bytes = 0
for (const n of pick) {
  const c = list.find((x) => x.n === n)
  if (!c) { console.log('no candidate', n); continue }
  const file = path.join(dir, c.id + '.jpg')
  if (!fs.existsSync(file)) {
    const url = c.w > 1280 ? c.thumb.replace(/\/\d+px-/, '/1280px-') : c.url
    let r
    for (let t = 0; t < 3; t++) {
      r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) }).catch(() => null)
      if (r?.status !== 429) break
      await wait(Math.min(90, Number(r.headers.get('retry-after')) || 30) * 1000)
    }
    const b = r?.ok ? Buffer.from(await r.arrayBuffer()) : null
    if (!b || b[0] !== 0xff || b[1] !== 0xd8) { console.log('failed', n, r?.status); continue }
    fs.writeFileSync(file, b)
    await wait(1200)
  }
  bytes += fs.statSync(file).size
  done.push({ id: c.id, file: c.id + '.jpg', group: c.group, hard: hard.has(n), title: c.title.replace(/^File:/, ''), artist: c.artist, license: c.license, licenseUrl: c.licenseUrl, page: c.page, checked: new Date().toISOString().slice(0, 10) })
}
fs.writeFileSync(path.join(dir, 'photos.json'), JSON.stringify(done, null, 1))
const tally = (k) => JSON.stringify(done.reduce((a, x) => ((a[x[k]] = (a[x[k]] ?? 0) + 1), a), {}))
console.log('saved', done.length, 'of', pick.length, (bytes / 1e6).toFixed(1) + ' MB', tally('group'), 'hard', done.filter((d) => d.hard).length, 'no artist', done.filter((d) => !d.artist).length, tally('license'))
