// Lists more openly licensed photos: Nappy, StockSnap and WOCinTech through Openverse, and Commons categories.
// Saves details and links only. Obeys each service's wait times. Safe to rerun.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const file = path.join(root, 'photos', 'more.json')
const UA = { 'user-agent': 'pose-reference-tool/0.1 (personal use)' }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const found = new Map((fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : []).map((x) => [x.id, x]))
const save = () => fs.writeFileSync(file, JSON.stringify([...found.values()], null, 1))
const clean = (s) => (s ?? '').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
const which = process.argv[2] ?? 'all'
const young = /\b(child|children|kid|kids|little (boy|girl)s?|school ?(boy|girl)s?|baby|babies|toddler|teen\w*|pupils?|infant)\b/i
async function get(url) {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) }).catch(() => null)
    if (r && r.status !== 429) return r
    const s = Math.min(120, Number(r?.headers.get('retry-after')) || 30)
    console.log('waiting', s, 's')
    await wait(s * 1000)
  }
  return null
}

if (which !== 'commons') {
  const asks = [
    ['woc_tech', ['woman', 'sitting', 'laptop'], 6],
    ['stocksnap', ['dancer', 'woman', 'african', 'man standing', 'yoga', 'runner', 'athlete', 'jumping', 'lying', 'sitting floor', 'stretching', 'ballet', 'basketball', 'boxer', 'fashion'], 4],
    ['flickr', ['african dance performance', 'west african dancers', 'capoeira', 'afro brazilian dance', 'black ballet dancer', 'contemporary dance solo', 'african fashion model', 'ghana woman market standing', 'senegal wrestling', 'sprinter race', 'long jump athlete', 'breakdance freeze', 'african man sitting', 'ethiopian runner', 'kenya dancer'], 3],
  ]
  let used = 0
  outer: for (const [source, list, pages] of asks) for (const q of list) for (let page = 1; page <= pages; page++) {
    if (used >= 150) break outer
    const r = await get('https://api.openverse.org/v1/images/?' + new URLSearchParams({ q, source, page, page_size: 20, mature: 'false', ...(source === 'flickr' ? { license: 'by,by-sa,cc0,by-nc,by-nc-sa', category: 'photograph' } : {}) }))
    used++
    if (!r?.ok) { console.log(source, q, 'HTTP', r?.status); if (r?.status === 401 || r?.status === 403) break outer; break }
    const j = await r.json()
    let fresh = 0
    for (const x of j.results ?? []) {
      const id = 'o' + x.id, words = [x.title, ...(x.tags ?? []).map((t) => t.name)].join(' ')
      if (found.has(id) || young.test(words) || Math.min(x.width ?? 999, x.height ?? 999) < 500) continue
      fresh++
      found.set(id, { id, from: { nappy: 'Nappy', woc_tech: 'WOCinTech', stocksnap: 'StockSnap', flickr: 'Flickr' }[source], group: q, words: words.slice(0, 200), by: x.creator || 'unknown', license: (x.license === 'cc0' ? 'CC0' : 'CC ' + x.license.toUpperCase()) + (x.license_version ? ' ' + x.license_version : ''), licenseUrl: x.license_url, page: x.foreign_landing_url, src: `https://api.openverse.org/v1/images/${x.id}/thumb/?full_size=true&compressed=true`, thumb: `https://api.openverse.org/v1/images/${x.id}/thumb/` })
    }
    console.log(source, q, page, 'of', j.page_count, 'new', fresh, 'total', found.size)
    save()
    if (page >= (j.page_count ?? 1)) break
    await wait(3200)
  }
}
if (which !== 'openverse') {
  const cats = ['Dancers from Nigeria', 'Women of Ghana', 'Women of Nigeria', 'Women of Kenya', 'Women of Senegal', 'Men of Nigeria', 'Men of Ghana', 'Capoeira', 'Female models from Nigeria', 'Dance in Nigeria', 'Dance in Ghana', 'Dance in Kenya', 'Dance in Senegal', 'Dance in Uganda', 'Women of Uganda', 'Women of Tanzania', 'Women of Cameroon', 'Women of Benin', 'Men of Kenya', 'Senegalese wrestling', 'Sitting women', 'Women carrying objects on their heads', 'Contemporary dance']
  for (const c of cats) {
    const r = await get('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json', generator: 'categorymembers', gcmtitle: 'Category:' + c, gcmtype: 'file', gcmlimit: '120', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', iiurlwidth: '1280', iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|ImageDescription' }))
    if (!r?.ok) { console.log(c, 'HTTP', r?.status); continue }
    let fresh = 0
    for (const p of Object.values((await r.json()).query?.pages ?? {})) {
      const i = p.imageinfo?.[0], m = i?.extmetadata ?? {}, id = 'w' + p.pageid, lic = clean(m.LicenseShortName?.value), words = p.title.replace(/^File:|\.\w+$/g, '') + ' ' + clean(m.ImageDescription?.value).slice(0, 160)
      if (!i || i.mime !== 'image/jpeg' || Math.min(i.width, i.height) < 700 || found.has(id) || young.test(words) || !/^(CC|Public|No rest)/i.test(lic)) continue
      fresh++
      found.set(id, { id, from: 'Commons', group: c, words, by: clean(m.Artist?.value).slice(0, 80) || 'unknown', license: lic, licenseUrl: m.LicenseUrl?.value, page: i.descriptionurl, src: i.thumburl ?? i.url, thumb: (i.thumburl ?? i.url).replace(/\/1280px-/, '/500px-') })
    }
    console.log('commons', c, 'new', fresh, 'total', found.size)
    save()
    await wait(5000)
  }
}
console.log('done', found.size, JSON.stringify([...found.values()].reduce((a, x) => ((a[x.from] = (a[x.from] ?? 0) + 1), a), {})))
