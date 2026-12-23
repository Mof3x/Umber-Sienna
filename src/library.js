// Turns raw readings into a trustworthy library: two models combined, duplicates grouped, colour known.
const COCO = [0, 2, 5, 7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] // ViTPose joint -> MediaPipe slot
const BODY = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
const dist = (a, b, w, h) => Math.hypot((a[0] - b[0]) * w, (a[1] - b[1]) * h)
const area = (pts, w, h) => { const x = pts.map((p) => p[0] * w), y = pts.map((p) => p[1] * h); return (Math.max(...x) - Math.min(...x)) * (Math.max(...y) - Math.min(...y)) }

// ViTPose says where joints are in the picture; MediaPipe only adds depth, and only where they agree.
export function combine(mp, vit) {
  if (!vit?.k) return mp?.lm ? { ...mp, trust: 0.5 } : null
  const { k, w, h } = vit
  const im = Array.from({ length: 33 }, (_, i) => (mp?.im ? [...mp.im[i]] : [0, 0, 0]))
  const torso = Math.max(0.04 * Math.max(w, h), (dist(k[5], k[11], w, h) + dist(k[6], k[12], w, h)) / 2)
  let same = false
  if (mp?.im) {
    const gap = BODY.reduce((s, j) => s + dist(k[j], mp.im[COCO[j]], w, h), 0) / BODY.length / torso
    same = gap < 0.6
    // Different people: keep the larger figure.
    if (!same) {
      const mine = BODY.map((j) => k[j]), theirs = BODY.map((j) => mp.im[COCO[j]])
      if (area(theirs, w, h) > 2.2 * area(mine, w, h) && mp.vis > 0.5) return { ...mp, w, h, trust: 0.4 }
    }
  }
  COCO.forEach((slot, j) => (im[slot] = [k[j][0], k[j][1], Math.min(1, k[j][2] / 0.8)]))
  // Rebuild the 3D points so they agree with the picture.
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], hip = mid(k[11], k[12])
  const flatLen = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
  let scale = torso / 0.5
  if (same) {
    const pairs = [[5, 11], [6, 12], [11, 13], [12, 14], [13, 15], [14, 16], [5, 7], [6, 8], [7, 9], [8, 10]], r = []
    for (const [a, b] of pairs) { const m = flatLen(mp.lm[COCO[a]], mp.lm[COCO[b]]); if (m > 0.12) r.push(dist(k[a], k[b], w, h) / m) }
    r.sort((a, b) => a - b)
    if (r.length) scale = r[Math.floor(r.length / 2)]
  }
  const lm = Array.from({ length: 33 }, (_, i) => (mp?.lm && same ? [...mp.lm[i]] : [0, 0, 0, 0]))
  let agreed = 0
  COCO.forEach((slot, j) => {
    const ok = same && dist(k[j], mp.im[slot], w, h) < 0.35 * torso
    if (ok && BODY.includes(j)) agreed++
    lm[slot] = [((k[j][0] - hip[0]) * w) / scale, ((k[j][1] - hip[1]) * h) / scale, same ? mp.lm[slot][2] : 0, im[slot][2]]
  })
  // Hands and feet that only MediaPipe sees follow the wrist and ankle.
  for (const [tip, root, j] of [[19, 15, 9], [20, 16, 10], [31, 27, 15], [32, 28, 16]]) {
    if (same) { const o = mp.lm[tip], b = mp.lm[root]; lm[tip] = [lm[root][0] + o[0] - b[0], lm[root][1] + o[1] - b[1], o[2], o[3]] }
    else { const from = tip < 21 ? lm[COCO[j - 2]] : lm[root], foot = tip > 30; lm[tip] = foot ? [lm[root][0], lm[root][1] + 0.05, -0.12, 0] : [lm[root][0] * 1.2 - from[0] * 0.2, lm[root][1] * 1.2 - from[1] * 0.2, lm[root][2], 0] }
  }
  return { lm, im, w, h, vis: vit.conf, people: vit.people, depth: same, trust: Math.min(1, vit.conf * (0.55 + 0.45 * (agreed / BODY.length))) }
}

const bits = (h) => { const a = new Uint32Array(h.length / 8); for (let i = 0; i < a.length; i++) a[i] = parseInt(h.slice(i * 8, i * 8 + 8), 16); return a }
const pop = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24 }
const apart = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += pop(a[i] ^ b[i]); return s }
// Groups copies and near-copies; the clearest one stands for the group.
export function group(items, sameDirections) {
  const H = items.map((x) => (x.p.vit?.hash ? bits(x.p.vit.hash) : null)), lead = items.map((_, i) => i)
  const find = (i) => (lead[i] === i ? i : (lead[i] = find(lead[i])))
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const d = H[i] && H[j] ? apart(H[i], H[j]) : 512
    const author = items[i].p.by === items[j].p.by
    // A copy, possibly recropped or recoloured; or the next frame of the same shoot in the same pose.
    if (d < 62 || (author && d < 150 && sameDirections(items[i].D, items[j].D, 14)) || (author && sameDirections(items[i].D, items[j].D, 8))) lead[find(j)] = find(i)
  }
  const sets = new Map()
  items.forEach((x, i) => { const k = find(i); sets.has(k) ? sets.get(k).push(x) : sets.set(k, [x]) })
  return [...sets.values()].map((s) => { s.sort((a, b) => b.p.pose.trust - a.p.pose.trust); const [first, ...rest] = s; first.alike = rest.map((x) => x.p); return first })
}
export const isMono = (p) => (p.vit?.tint ?? 99) < 7
// Clothing that shows the body's shape: swimwear, leotards, fitted sportswear, bare torso.
// Your mark wins; then the clothing reader (tools/read-clothing.py) for bare skin; then the photo's words for fitted clothes,
// which the reader cannot see. Black and white photos fool the skin reading, so only the words count there.
const FITTED = /swim|bikini|leotard|bodysuit|unitard|shirtless|topless|bare.?chest|sports bra|leggings|tights|lycra|spandex|gymnast|ballet|bodybuild|muscle|yoga|stretching|sprint|long jump|track and field|athlet|wrestl|boxer|boxing/i
export const isBare = (p) => { const c = p.cloth; return !!c && !c.none && !isMono(p) && (c.skin >= 0.55 || c.torso >= 0.6) }
export const isFitted = (p) => p.fit ?? (isBare(p) || FITTED.test(`${p.words ?? ''} ${p.group ?? ''}`))
