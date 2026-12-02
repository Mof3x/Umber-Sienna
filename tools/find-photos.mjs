// Lists Wikimedia Commons photo candidates with license details and fetches small previews for review.
// node tools/find-photos.mjs <reviewDir>
import fs from 'node:fs'
import path from 'node:path'

const out = process.argv[2], only = process.argv.slice(3)
fs.mkdirSync(out, { recursive: true })
const UA = { 'user-agent': 'pose-reference-tool/0.1 (personal use)' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const clean = (s) => (s ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
const searches = {
  standing: ['woman standing Ghana portrait full length', 'woman standing Nigeria full body', 'man standing Senegal full length', 'African fashion model full length', 'woman walking Africa street'],
  sitting: ['woman sitting Nigeria', 'woman sitting Ghana', 'man sitting Africa chair', 'woman sitting on ground Africa', 'artisan sitting working Burkina Faso'],
  carrying: ['woman carrying on head Africa', 'woman carrying basket Ghana', 'farmer working field woman Africa'],
  dance: ['African dance performer', 'dancer Nigeria performance', 'contemporary dancer Africa', 'dancehall dancer', 'Afro-Brazilian dance', 'ballet dancer black'],
  capoeira: ['capoeira', 'capoeira kick', 'capoeira handstand', 'capoeira roda players'],
  sport: ['sprinter Jamaica running', 'long jump athlete Nigeria', 'high jump athlete', 'basketball player WNBA dunk', 'gymnast floor exercise', 'wrestling Senegal', 'boxer Ghana', 'yoga Africa woman'],
  floor: ['person lying down Africa', 'stretching athlete ground', 'breakdance freeze', 'acrobat Africa'],
}
// Polite fetch: obey Retry-After, give up after three tries.
const polite = async (url) => {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) })
    if (r.status !== 429) return r
    const s = Math.min(90, Number(r.headers.get('retry-after')) || 30)
    console.log('asked to wait', s, 's')
    await wait(s * 1000)
  }
  return { ok: false, status: 429 }
}
const old = path.join(out, 'candidates.json')
const found = new Map(fs.existsSync(old) ? JSON.parse(fs.readFileSync(old)).map((c) => [c.id, c]) : [])
for (const [group, list] of Object.entries(searches)) if (!only.length || only.includes(group)) for (const q of list) {
  const p = new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrnamespace: '6', gsrlimit: '12', gsrsearch: q + ' filetype:bitmap', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '330', iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|ImageDescription' })
  try {
    const r = await polite('https://commons.wikimedia.org/w/api.php?' + p)
    if (!r.ok) { console.log('HTTP', r.status, q); await wait(4000); continue }
    for (const pg of Object.values((await r.json()).query?.pages ?? {})) {
      const i = pg.imageinfo?.[0]
      if (!i || i.mime !== 'image/jpeg' || Math.min(i.width, i.height) < 700 || found.has(pg.pageid)) continue
      const m = i.extmetadata ?? {}
      found.set(pg.pageid, { id: pg.pageid, group, title: pg.title, page: i.descriptionurl, url: i.url, thumb: i.thumburl, w: i.width, h: i.height, license: clean(m.LicenseShortName?.value), licenseUrl: m.LicenseUrl?.value, artist: clean(m.Artist?.value).slice(0, 120), about: clean(m.ImageDescription?.value).slice(0, 200) })
    }
  } catch (e) { console.log('ERR', q, e.message) }
  await wait(5000)
}
const list = [...found.values()]
let n = 0
for (const c of list) {
  const f = path.join(out, c.id + '.jpg')
  if (!fs.existsSync(f)) {
    const r = await polite(c.thumb).catch(() => null)
    if (!r?.ok) { c.missing = true; console.log('preview', r?.status, c.title.slice(0, 50)); await wait(1500); continue }
    fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()))
    await wait(700)
  }
  c.n = n++
}
const kept = list.filter((c) => !c.missing)
fs.writeFileSync(path.join(out, 'candidates.json'), JSON.stringify(kept, null, 1))
for (let s = 0; s * 48 < kept.length; s++) {
  const cells = kept.slice(s * 48, s * 48 + 48).map((c) => `<figure><img src="${c.id}.jpg"><b>${c.n}</b></figure>`).join('')
  fs.writeFileSync(path.join(out, `sheet${s}.html`), `<meta charset="utf-8"><style>body{margin:6px;background:#222;display:grid;grid-template-columns:repeat(8,1fr);gap:6px}figure{margin:0;position:relative;height:190px}img{width:100%;height:100%;object-fit:contain}b{position:absolute;left:0;top:0;background:#000;color:#fff;font:bold 17px sans-serif;padding:1px 5px}</style>${cells}`)
}
const tally = (k) => JSON.stringify(kept.reduce((a, x) => ((a[x[k]] = (a[x[k]] ?? 0) + 1), a), {}))
console.log('kept', kept.length, 'groups', tally('group'), 'licenses', tally('license'))
