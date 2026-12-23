import { makeStage } from './stage.js'
import { AREAS, LM, STARTERS, isFull, makePose, pack, poseFromLandmarks, unpack } from './pose.js'
import { PARTS, compare, explain, fromFigure, fromJoints2D, fromPose, grade, rarity, twins, weigh } from './match.js'
import { combine, group, isFitted, isMono } from './library.js'
import { LEVELS, find as ratingOf, learn, multipliers, nudges, rate, report } from './ratings.js'
import { HAND_POSES, HEAD_VIEWS, lightOf, makeTurner, moodOf, rankHands, rankHeads, readHands, readHeads } from './parts.js'
import { LESSONS } from './lessons.js'

// ---- small helpers. Text always goes in as text, never as markup.
const $ = (id) => document.getElementById(id)
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag)
  for (const [k, v] of Object.entries(props)) k === 'class' ? (n.className = v) : k.startsWith('on') ? n.addEventListener(k.slice(2), v) : k in n ? (n[k] = v) : n.setAttribute(k, v)
  n.append(...kids.flat().filter((x) => x != null && x !== false))
  return n
}
const btn = (t, fn, props = {}) => el('button', { type: 'button', textContent: t, onclick: fn, ...props })
const toggle = (t, on, fn) => btn(t, (e) => { const v = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', v); fn(v) }, { 'aria-pressed': String(on) })
const pick = (names, now, fn) => names.map((n) => { const b = btn(n, () => { for (const x of b.parentNode.children) if (x.dataset.pick) x.setAttribute('aria-pressed', x === b); fn(n) }, { 'aria-pressed': String(n === now) }); b.dataset.pick = 1; return b })
let toastTimer
const toast = (t) => { $('toast').textContent = t; $('toast').classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('on'), 2600) }
// On GitHub Pages there is no PC server: photos come from a file and your changes stay on this device.
const PAGES = import.meta.env.MODE === 'pages'
const mine = (v) => { if (v === undefined) return JSON.parse(localStorage.getItem('us-mine') ?? '{}'); localStorage.setItem('us-mine', JSON.stringify(v)) }
async function onDevice(method, path, body) {
  if (path === 'photos') { const list = await (await fetch(import.meta.env.BASE_URL + 'photos.json')).json(), m = mine(); return list.map((p) => (m[p.id] ? { ...p, ...m[p.id] } : p)) }
  if (path === 'state') { if (method === 'GET') return JSON.parse(localStorage.getItem('us-state') ?? '{}'); localStorage.setItem('us-state', JSON.stringify(body)); return { ok: true } }
  if (path === 'used') return { ok: true }
  if (path === 'find') throw new Error('Finding new photos only works on your PC')
  const m = mine(), p = (m[body.id] ??= {})
  if (path === 'review') p.status = body.status
  else if (path === 'subject') p.other = body.other
  else if (path === 'pose') p.pose = body.pose
  else if (path === 'clothing') p.fit = body.fit
  mine(m)
  return { ok: true }
}
const call = async (method, path, body) => {
  if (PAGES) return onDevice(method, path, body)
  const r = await fetch('/api/' + path, { method, body: body && JSON.stringify(body) }), j = await r.json()
  if (!r.ok) throw new Error(j.error ?? 'Something went wrong')
  return j
}
const when = (fn, ms) => { let t; return () => { clearTimeout(t); t = setTimeout(fn, ms) } }

// ---- data
let photos = await call('GET', 'photos')
const state = { draw: { body: 'All', fit: 'All' }, people: 'Black subjects', boards: [], marks: {}, starters: [], ratings: [], badPose: [], theme: 'night', tone: 'Colour', ...(await call('GET', 'state')) }
const persist = when(() => call('PUT', 'state', state).catch((e) => toast('Not saved: ' + e.message)), 400)
delete state.learn // the filters' first home, now in Practice
document.documentElement.dataset.theme = state.theme
document.body.classList.toggle('mono', state.tone === 'B&W')
let index = [], copies = 0, learned = learn(state.ratings)
const reindex = () => {
  for (const p of photos) if (!p.read) { p.read = true; p.pose = combine(p.pose, p.vit) ?? (p.pose?.none ? p.pose : null) }
  const all = photos.filter((p) => p.status === 'keep' && p.pose?.lm && p.pose.trust > 0.3 && !state.badPose.includes(p.id)).map((p) => ({ p, D: fromPose(p.pose), full: isFull(p.pose.im) }))
  index = group(all, twins)
  copies = all.length - index.length
}
reindex()

let query = { kind: 'figure' }
let tab = '', pinned = null, live = false
const stage = await makeStage($('stage'), () => { if (live && query.kind === 'figure') search() })
const starter = (n) => makePose(stage.rest, STARTERS.find((s) => s[0] === n)[3])

// ---- search
const opts = { words: '', cam: 1, source: 'All', body: 'All', fit: 'All', tone: 'All', weights: Object.fromEntries(Object.keys(AREAS).map((k) => [k, 1])) }
function rank() {
  const words = opts.words.toLowerCase().split(/\s+/).filter((w) => w.length > 2)
  let pool = index.filter(({ p, full }) => (state.people === 'Everyone' || !p.other) && (opts.source === 'All' || p.from === opts.source) && (opts.body === 'All' || full === (opts.body === 'Full body')) && (opts.fit === 'All' || isFitted(p)) && (opts.tone === 'All' || isMono(p) === (opts.tone === 'B&W photos')))
  if (words.length) {
    const hit = pool.filter(({ p }) => words.some((w) => (p.words + ' ' + p.group).toLowerCase().includes(w.replace(/(ing|s)$/, ''))))
    if (hit.length) pool = hit
  }
  const flat = query.kind === 'flat'
  const A = query.kind === 'figure' ? fromFigure(stage.pose, stage.rest, stage.camera) : query.D
  const rare = rarity(A, index.map((x) => x.D), flat).map((r, i) => (opts.weights[PARTS[i][0]] ? r : 0)), mult = multipliers(learned.m), w = weigh(opts.weights, rare).map((x, i) => x * mult[i]), told = nudges(state.ratings, A)
  const list = pool.filter(({ p }) => p.id !== query.id).map(({ p, D, full, alike }) => { const r = compare(A, D, w, { cam: opts.cam, flat, rare }); let label = grade(r, opts.weights, rare), d = r.d * (p.pose.trust < 0.5 ? 1.12 : 1)
    // What you said about this photo for this pose outranks the maths.
    const t = told.get(p.id)
    if (t) { d = d * (1 - t.k) + t.k * [140, 60, 18, 4][Math.round(t.level)]; if (t.k > 0.6) label = ['Loose', 'Similar', 'Close', 'Close'][Math.round(t.level)] }
    return { p, full, alike, w, ...r, d, label, rated: t?.k > 0.6 ? Math.round(t.level) : null } })
  const tier = { Close: 0, Similar: 1, Loose: 2 }
  list.sort((x, y) => tier[x.label] - tier[y.label] || x.d - y.d)
  // No single photographer fills the page.
  const first = [], later = []
  for (const x of list) (first.length < 60 && first.filter((y) => y.p.by === x.p.by).length >= 3 ? later : first).push(x)
  return { A, list: [...first, ...later] }
}
const creditLine = (p) => {
  const s = el('span')
  if (p.from === 'Unsplash') s.append('Photo by ', el('a', { href: p.profile, target: '_blank', rel: 'noopener', textContent: p.by }), ' on ', el('a', { href: p.page, target: '_blank', rel: 'noopener', textContent: 'Unsplash' }))
  else s.append(`Photo: ${p.by}, `, el('a', { href: p.page, target: '_blank', rel: 'noopener', textContent: p.from === 'Commons' ? 'Wikimedia Commons' : p.from }), ', ', p.licenseUrl ? el('a', { href: p.licenseUrl, target: '_blank', rel: 'noopener', textContent: p.license }) : p.license)
  return s
}
// Centre the crop on the person.
const focus = (p) => { const im = p.pose?.im; if (!im) return ''; const k = [0, 11, 12, 23, 24, 25, 26, 27, 28], m = (a) => Math.min(1, Math.max(0, k.reduce((s, i) => s + im[i][a], 0) / k.length)) * 100; return `object-position:${m(0).toFixed(0)}% ${m(1).toFixed(0)}%;` }
const card = (p, tag, flip, open) => el('button', { class: 'card', type: 'button', onclick: open, 'aria-label': `${tag ? tag + ': ' : ''}${p.words || 'photo'} by ${p.by}` },
  el('img', { src: p.thumb, loading: 'lazy', alt: '', style: focus(p) + (flip ? 'transform:scaleX(-1)' : '') }), tag && el('span', { class: 'tag', textContent: tag + (flip ? ' ⇄' : '') }), el('span', { class: 'by', textContent: `${p.by} · ${p.from}` }))
let shown = [], rating = false
function rateRow(A, x, after) {
  const now = ratingOf(state.ratings, A, x.p.id)
  return el('div', { class: 'rate', role: 'group', 'aria-label': 'How close is this to the pose?' }, LEVELS.map(([t, n]) => btn(t, (e) => {
    const again = ratingOf(state.ratings, A, x.p.id) === n
    rate(state.ratings, A, x, again ? null : n, query.kind === 'flat')
    learned = learn(state.ratings); persist()
    for (const b of e.currentTarget.parentNode.children) b.setAttribute('aria-pressed', String(!again && b === e.currentTarget))
    $('told')?.replaceChildren(toldText())
    after?.()
  }, { 'aria-pressed': String(now === n) })))
}
const toldText = () => { const n = state.ratings.length; return n ? `${n} rated. ${report(state.ratings)}. ${learned.n < 20 ? `${20 - learned.n} more ratings, then arms, legs and torso are weighted to match your choices.` : 'Arms, legs and torso are weighted from your ratings.'}` : 'Rate a few results and the ranking adjusts to your eye.' }
const search = when(() => {
  const box = $('results')
  if (!box) return
  const { A, list } = rank()
  const good = list.filter((x) => x.label !== 'Loose').length
  shown = list.slice(0, good >= 8 ? Math.min(60, good + 6) : 24)
  const key = shown.map((x) => x.p.id + x.flip + x.label + x.rated).join() + rating
  if (box.dataset.key === key) return
  box.dataset.key = key
  box.replaceChildren(...shown.map((x) => { const c = card(x.p, (x.rated != null ? '★ ' : '') + x.label + (x.alike?.length ? ` +${x.alike.length}` : ''), x.flip, () => viewer(x.p, { A, hit: x })); return rating ? el('div', {}, c, rateRow(A, x)) : c }))
  const close = list.filter((x) => x.label === 'Close').length, similar = list.filter((x) => x.label === 'Similar').length
  $('count').textContent = !list.length ? 'No photos yet. Keep some in Review.' : close ? `${close} close, ${similar} similar` : similar ? `No close match. ${similar} similar, then the nearest loose ones.` : 'Nothing matches well. These are only the nearest; use the 3D figure, or set some parts to any.'
}, 90)
function setQuery(q, label) {
  query = q
  if (tab !== 'Pose') go('Pose')
  $('what').textContent = label ?? 'Matching your figure'
  $('back').hidden = q.kind === 'figure'
  search()
}

// ---- photo viewer
let closeOver = () => {}
function over(...kids) {
  closeOver()
  $('over').replaceChildren(...kids)
  $('over').hidden = false
  const key = (e) => { if (e.key === 'Escape') closeOver() }
  addEventListener('keydown', key)
  closeOver = () => { $('over').hidden = true; $('over').replaceChildren(); removeEventListener('keydown', key); closeOver = () => {} }
}
function pannable(box, img, base = () => '') {
  let z = 1, x = 0, y = 0
  const pts = new Map()
  const draw = () => (img.style.transform = `translate(${x}px,${y}px) scale(${z}) ${base()}`)
  box.onpointerdown = (e) => { pts.set(e.pointerId, e); box.setPointerCapture(e.pointerId) }
  box.onpointermove = (e) => {
    const was = pts.get(e.pointerId)
    if (!was) return
    if (pts.size === 1) { x += e.clientX - was.clientX; y += e.clientY - was.clientY }
    else { const other = [...pts.values()].find((p) => p.pointerId !== e.pointerId), d = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY); z = Math.min(8, Math.max(1, (z * d(e, other)) / (d(was, other) || 1))) }
    pts.set(e.pointerId, e)
    if (z === 1) x = y = 0
    draw()
  }
  box.onpointerup = box.onpointercancel = (e) => pts.delete(e.pointerId)
  box.onwheel = (e) => { e.preventDefault(); z = Math.min(8, Math.max(1, z * Math.exp(-e.deltaY / 400))); if (z === 1) x = y = 0; draw() }
  box.ondblclick = () => { z = 1; x = y = 0; draw() }
  return draw
}
function viewer(p, { A, hit } = {}) {
  const img = el('img', { src: p.src, alt: p.words || 'Reference photo', draggable: false }), box = el('div', { class: 'show' }, img)
  const f = { flip: !!hit?.flip, gray: false, values: false }
  const draw = pannable(box, img, () => (f.flip ? 'scaleX(-1)' : ''))
  const paint = () => { img.style.filter = f.values ? 'grayscale(1) url(#steps)' : f.gray || state.tone === 'B&W' ? 'grayscale(1)' : ''; draw() }
  paint()
  if (p.from === 'Unsplash') call('POST', 'used', { id: p.id }).catch(() => {})
  const why = A && hit ? Object.entries(explain(hit)).map(([k, v]) => `${AREAS[k].toLowerCase()} ${v}`).join(', ') : ''
  over(
    el('div', { class: 'bar' }, btn('Close', () => closeOver(), { class: 'main' }),
      toggle('Flip', f.flip, (v) => { f.flip = v; paint() }), toggle('Grid', false, (v) => box.classList.toggle('lines', v)), toggle('Gray', false, (v) => { f.gray = v; paint() }), toggle('Values', false, (v) => { f.values = v; paint() }),
      btn(p.other ? 'Mark as Black subject' : 'Not a Black subject', async () => { p.other = !p.other; await call('POST', 'subject', { id: p.id, other: p.other }).catch((e) => toast(e.message)); closeOver(); reindex(); search(); toast(p.other ? 'Hidden unless showing everyone' : 'Shown by default') }),
      toggle('Shows body shape', isFitted(p), async (v) => { p.fit = v; await call('POST', 'clothing', { id: p.id, fit: v }).catch((e) => toast(e.message)); search(); toast(v ? 'Counted as fitted or minimal clothing' : 'Counted as loose clothing') }),
      p.pose?.lm && btn('Skeleton is wrong', () => { state.badPose.push(p.id); persist(); reindex(); closeOver(); search(); toast('Removed from search. Undo in Review.') }),
      p.pose?.lm && btn('More like this', () => { closeOver(); setQuery({ kind: 'photo', D: fromPose(p.pose), id: p.id }, 'More like the chosen photo') }),
      p.pose?.lm && btn('Pose figure like this', () => { closeOver(); poseLike(p.pose.lm) }),
      btn('Pin beside figure', () => { closeOver(); pinned = p; go('Pose') }), btn('Save to board', () => saveTo({ type: 'photo', id: p.id }))),
    box,
    A && hit ? el('div', { class: 'bar' }, el('b', { textContent: 'How close is it?' }), rateRow(A, hit, search)) : '',
    hit?.alike?.length ? el('div', { class: 'bar' }, el('span', { class: 'small', textContent: 'Nearly the same:' }), hit.alike.slice(0, 8).map((q) => btn('', () => viewer(q), { style: `width:54px;height:54px;padding:0;border-radius:9px;background:center/cover url("${q.thumb}")`, 'aria-label': 'Similar photo' }))) : '',
    el('div', { class: 'info' }, creditLine(p), why && el('div', { class: 'soft', textContent: 'How far each part is from your pose: ' + why })))
}
document.body.insertAdjacentHTML('beforeend', '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="steps" color-interpolation-filters="sRGB"><feComponentTransfer><feFuncR type="discrete" tableValues="0.06 0.3 0.5 0.72 0.95"/><feFuncG type="discrete" tableValues="0.06 0.3 0.5 0.72 0.95"/><feFuncB type="discrete" tableValues="0.06 0.3 0.5 0.72 0.95"/></feComponentTransfer></filter></svg>')
function poseLike(lm) {
  stage.setPose(poseFromLandmarks(lm, stage.rest), true, 'photo')
  stage.frame(0, 0)
  setQuery({ kind: 'figure' })
  toast('Figure posed from the photo. Depth is an estimate, so adjust it.')
}

// ---- boards
async function saveTo(item) {
  const add = (b) => { b.items.unshift({ key: Math.random().toString(36).slice(2), at: Date.now(), ...item }); persist(); closeSave(); toast('Saved to ' + b.name) }
  const name = el('input', { placeholder: 'New board name', 'aria-label': 'New board name' })
  const box = el('div', { class: 'panel', style: 'position:fixed;inset:auto 0 0 0;margin:auto;max-width:520px;z-index:30;max-height:70dvh;overflow:auto', role: 'dialog', 'aria-label': 'Save to a board' }, el('h2', { textContent: 'Save to' }), el('div', { class: 'row' }, state.boards.map((b) => btn(b.name, () => add(b)))),
    el('div', { class: 'row' }, name, btn('Create', () => { const n = name.value.trim(); if (!n) return; const b = { name: n, notes: '', items: [] }; state.boards.push(b); add(b) }, { class: 'main' }), btn('Cancel', () => closeSave())))
  const closeSave = () => box.remove()
  document.body.append(box)
}
const figureItem = () => ({ type: 'figure', pose: pack(stage.pose), sex: stage.sex, eye: stage.eye(), pic: stage.picture(240, 'image/jpeg') })
const openFigure = (i) => { stage.setSex(i.sex ?? 'Woman'); stage.setPose(unpack(i.pose)); stage.setEye(i.eye); go('Pose'); setQuery({ kind: 'figure' }) }
const download = (url, name) => el('a', { href: url, download: name }).click()

// ---- flat joint editor, for sketches and stick figures
const STICK = { nose: [0.5, 0.1], shL: [0.6, 0.22], shR: [0.4, 0.22], elL: [0.66, 0.36], elR: [0.34, 0.36], wrL: [0.68, 0.49], wrR: [0.32, 0.49], hipL: [0.56, 0.5], hipR: [0.44, 0.5], knL: [0.57, 0.7], knR: [0.43, 0.7], anL: [0.58, 0.91], anR: [0.42, 0.91] }
const BONES = [['nose', 'sh'], ['shL', 'shR'], ['shL', 'elL'], ['elL', 'wrL'], ['shR', 'elR'], ['elR', 'wrR'], ['shL', 'hipL'], ['shR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'knL'], ['knL', 'anL'], ['hipR', 'knR'], ['knR', 'anR']]
function stickEditor(img, start, onMove) {
  const J = structuredClone(start ?? STICK), c = el('canvas', { 'aria-label': 'Drag the joints to set a pose' }), g = c.getContext('2d')
  c.width = 640
  c.height = img ? Math.round((640 * img.naturalHeight) / img.naturalWidth) : 800
  const at = (k) => (k === 'sh' ? [(J.shL[0] + J.shR[0]) / 2, (J.shL[1] + J.shR[1]) / 2] : J[k])
  const draw = () => {
    g.fillStyle = '#4a4a50'; g.fillRect(0, 0, c.width, c.height)
    if (img) { g.globalAlpha = 0.85; g.drawImage(img, 0, 0, c.width, c.height); g.globalAlpha = 1 }
    for (const [a, b] of BONES) { const [x, y] = at(a), [u, v] = at(b); g.strokeStyle = /L$/.test(b) ? '#7fd6ff' : /R$/.test(b) ? '#ffb36b' : '#fff'; g.lineWidth = 6; g.beginPath(); g.moveTo(x * c.width, y * c.height); g.lineTo(u * c.width, v * c.height); g.stroke() }
    for (const [x, y] of Object.values(J)) { g.fillStyle = '#fff'; g.beginPath(); g.arc(x * c.width, y * c.height, 12, 0, 7); g.fill() }
  }
  let held
  const pt = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height] }
  c.onpointerdown = (e) => { const [x, y] = pt(e); held = Object.keys(J).sort((a, b) => Math.hypot(J[a][0] - x, J[a][1] - y) - Math.hypot(J[b][0] - x, J[b][1] - y))[0]; c.setPointerCapture(e.pointerId) }
  c.onpointermove = (e) => { if (!held) return; J[held] = pt(e).map((v) => Math.min(1, Math.max(0, v))); draw(); onMove(flatQuery()) }
  c.onpointerup = c.onpointercancel = () => (held = null)
  const flatQuery = () => ({ kind: 'flat', D: fromJoints2D(J, c.height / c.width) })
  draw()
  return { node: el('div', { class: 'joints' }, c), query: flatQuery }
}
const fromDetected = (im) => Object.fromEntries(Object.keys(STICK).map((k) => [k, im[LM[k]].slice(0, 2)]))

// ---- tabs
const pages = {
  Pose(side) {
    const how = el('div'), methods = {
      Figure: () => [el('p', { class: 'soft small', textContent: 'Drag a joint to move it, or tap it for sliders. Drag the hips down to squat; feet stay planted. Drag a knee or elbow to bend it.' })],
      Starters: () => {
        const groups = ['All', ...new Set(STARTERS.map((s) => s[1]))], row = el('div', { class: 'chips' })
        const fill = (g) => row.replaceChildren(...STARTERS.filter((s) => g === 'All' || s[1] === g).map((s) => btn(s[0], () => { stage.setPose(starter(s[0]), true, true); stage.view('¾'); setQuery({ kind: 'figure' }) })), ...(g === 'All' ? state.starters.map((s) => btn('★ ' + s.name, () => openFigure(s))) : []))
        fill('All')
        return [el('div', { class: 'chips' }, pick(groups, 'All', fill)), row]
      },
      Words: () => {
        const i = el('input', { placeholder: 'tired sitting, dance, from behind…', value: opts.words, style: 'flex:1', 'aria-label': 'Search words' })
        const run = () => {
          opts.words = i.value
          const w = i.value.toLowerCase().split(/\s+/).filter((x) => x.length > 2)
          const best = STARTERS.map((s) => [s, w.filter((x) => (s[0] + ' ' + s[2]).toLowerCase().includes(x)).length]).sort((a, b) => b[1] - a[1])[0]
          if (best[1]) { stage.setPose(starter(best[0][0]), true, true); toast('Figure set to ' + best[0][0]) }
          if (/below|low angle/.test(i.value)) stage.view('Below')
          else if (/above|high angle/.test(i.value)) stage.view('Above')
          else if (/behind|back view/.test(i.value)) stage.view('Back')
          else if (/side|profile/.test(i.value)) stage.view('Side')
          setQuery({ kind: 'figure' }, opts.words ? `Matching “${opts.words}” and your figure` : undefined)
        }
        i.onkeydown = (e) => e.key === 'Enter' && run()
        return [el('div', { class: 'row' }, i, btn('Search', run, { class: 'main' }), btn('Clear', () => { i.value = ''; run() }))]
      },
      'Photo or sketch': () => {
        const out = el('div'), file = el('input', { type: 'file', accept: 'image/*', 'aria-label': 'Choose a photo or sketch' })
        file.onchange = async () => {
          if (!file.files[0]) return
          const url = URL.createObjectURL(file.files[0])
          out.replaceChildren(el('p', { textContent: 'Looking for a pose on this device. The first time takes longer.' }))
          try {
            const { detect, loadImage } = await import('./detect.js')
            const img = await loadImage(url), r = await detect(img)
            const ed = stickEditor(img, r.im && fromDetected(r.im), (q) => setQuery(q, 'Matching your joints, flat'))
            if (r.lm) setQuery({ kind: 'photo', D: fromPose(r) }, 'Matching your picture')
            else setQuery(ed.query(), 'Matching your joints, flat')
            out.replaceChildren(el('p', { class: 'small soft', textContent: r.lm ? 'Pose found. If a joint is wrong, drag it; matching then ignores depth.' : 'No pose found. Drag the joints onto your drawing.' }), r.lm && btn('Pose figure like this', () => poseLike(r.lm)), ed.node)
          } catch (e) { out.replaceChildren(el('p', { textContent: 'That did not work: ' + e.message })) }
        }
        return [el('p', { class: 'small soft', textContent: 'Your picture stays on this device.' }), file, out]
      },
      'Stick figure': () => {
        const ed = stickEditor(null, null, (q) => setQuery(q, 'Matching your stick figure, flat'))
        setQuery(ed.query(), 'Matching your stick figure, flat')
        return [el('p', { class: 'small soft', textContent: 'Blue is the person’s left side, orange is their right.' }), ed.node]
      },
    }
    const cam = el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: opts.cam, 'aria-label': 'Pose or camera', oninput: (e) => { opts.cam = +e.target.value; search() } })
    side.append(
      el('div', { class: 'chips' }, pick(Object.keys(methods), 'Figure', (n) => { how.replaceChildren(...methods[n]().filter(Boolean)); if (n === 'Figure' || n === 'Starters') setQuery({ kind: 'figure' }) })), how,
      !pinned ? '' : el('div', { class: 'panel' }, el('div', { class: 'row' }, el('b', { textContent: 'Pinned' }), btn('Open', () => viewer(pinned)), btn('Unpin', () => { pinned = null; go('Pose') })), el('img', { class: 'big', src: pinned.src, alt: pinned.words || 'Pinned reference' }), el('div', { class: 'small' }, creditLine(pinned))),
      el('div', { class: 'row' }, el('b', { id: 'what', textContent: 'Matching your figure' }), btn('Back to figure', () => setQuery({ kind: 'figure' }), { id: 'back', hidden: true })),
      el('details', { class: 'small' }, el('summary', { textContent: 'Match settings', style: 'min-height:44px;display:flex;align-items:center;cursor:pointer' }),
        el('div', { class: 'row' }, el('label', { textContent: 'Pose only' }), cam, el('label', { textContent: 'Same view' })),
        el('div', { class: 'row' }, Object.entries(AREAS).map(([k, t]) => { const names = ['any', 'normal', 'locked'], vals = [0, 1, 3]; let i = vals.indexOf(opts.weights[k]); const b = btn('', () => { i = (i + 1) % 3; opts.weights[k] = vals[i]; b.textContent = `${t}: ${names[i]}`; search() }); b.textContent = `${t}: ${names[i]}`; return b })),
        el('div', { class: 'row' }, pick(['All', ...new Set(photos.filter((p) => p.status === 'keep').map((p) => p.from))], opts.source, (n) => { opts.source = n; search() })),
        el('div', { class: 'row' }, pick(['All', 'Full body', 'Cut off'], opts.body, (n) => { opts.body = n; search() })),
        el('div', { class: 'row' }, pick(['All', 'Fitted or minimal'], opts.fit, (n) => { opts.fit = n; search() }))),
      el('div', { class: 'row opt' }, el('label', { class: 'small', textContent: 'Show in' }), pick(['Colour', 'B&W'], state.tone, (n) => { state.tone = n; document.body.classList.toggle('mono', n === 'B&W'); persist() })),
      el('div', { class: 'row opt' }, el('label', { class: 'small', textContent: 'People' }), pick(['Black subjects', 'Everyone'], state.people, (n) => { state.people = n; persist(); search() })),
      el('div', { class: 'row opt' }, el('label', { class: 'small', textContent: 'Photos' }), pick(['All', 'Colour photos', 'B&W photos'], opts.tone, (n) => { opts.tone = n; search() })),
      el('div', { class: 'row' }, toggle('Rate matches', rating, (v) => { rating = v; search() }), el('span', { id: 'told', class: 'soft small', textContent: toldText() })),
      el('div', { id: 'count', class: 'soft small' }), el('div', { id: 'results', class: 'grid' }))
    // Photo options live inside Match settings, so results sit higher on a tablet.
    { const det = side.querySelector('details'); side.querySelectorAll('.opt').forEach((r) => det.append(r)) }
    how.replaceChildren(...methods.Figure())
    query = { kind: 'figure' }
    search()
  },
  Heads(side) {
    partPage(side, 'head', (T, show, state2) => {
      const all = readHeads(photos)
      // Light pad on the model; the Light buttons also set matching light.
      const pad = sunPad((x, y) => T.light(x, y))
      T.domElement.parentNode.append(pad.el)
      const run = () => show(rankHeads(all, T.root.quaternion, state2), all.length, 'heads')
      return { run, tools: [
        el('div', { class: 'chips' }, Object.entries(HEAD_VIEWS).map(([n, v]) => btn(n, () => T.set(...v)))),
        el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'Expression' }), pick(['Any', 'Calm', 'Smiling', 'Mouth open', 'Eyes closed', 'Stern'], 'Any', (n) => { state2.mood = n; T.face(n); run() })),
        el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'Light' }), pick(['Any', 'Dramatic', 'Middle', 'Flat'], 'Any', (n) => { state2.light = n; const [x, y, k] = LIGHTS[n]; pad.set(x, y); T.fill(k); run() })),
        el('div', { class: 'row' }, el('label', { class: 'small', textContent: '3D head' }), pick(['Woman', 'Man'], 'Woman', (n) => T.sex(n)), toggle('Locs', false, (v) => T.locs(v))),
      ], like: (h) => { T.root.quaternion.copy(h.q); T.render(); run() }, note: (h) => [...moodOf(h.face), lightOf(h.light) && lightOf(h.light) + ' light'].filter(Boolean).join(', ') }
    })
  },
  Hands(side) {
    partPage(side, 'hand', (T, show, state2) => {
      const all = readHands(photos)
      Object.assign(state2, { view: 0.3, weights: [1, 1, 1, 1, 1], only: 'Either' })
      const run = () => show(rankHands(all, T.query(), T.side(), { ...state2, curl: T.curl() }), all.length, 'hands')
      const names = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'], sliders = []
      const slide = (label, get, set, lo, hi) => { const i = el('input', { type: 'range', min: lo, max: hi, step: 0.02, value: get(), 'aria-label': label, oninput: (e) => { set(+e.target.value); T.pose() } }); sliders.push(() => (i.value = get())); return el('label', { class: 'row', style: 'margin:0' }, el('span', { class: 'small', textContent: label, style: 'width:62px' }), i) }
      const preset = (n) => { const [c, sp, th] = HAND_POSES[n]; T.bend.curl = [...c]; T.bend.spread = sp; T.bend.thumb = th; sliders.forEach((f) => f()); T.pose() }
      return { run, tools: [
        el('div', { class: 'chips' }, Object.keys(HAND_POSES).map((n) => btn(n, () => preset(n)))),
        el('div', { class: 'chips' }, [['Palm', [0, 0, 0]], ['Back of hand', [180, 0, 0]], ['Thumb side', [90, 0, 0]], ['Little finger side', [-90, 0, 0]], ['Toward you', [0, 75, 0]], ['Pointing down', [0, 0, 180]]].map(([n, v]) => btn(n, () => T.set(...v)))),
        el('details', { open: true }, el('summary', { textContent: 'Fingers', style: 'min-height:44px;display:flex;align-items:center;cursor:pointer' }), names.map((n, f) => slide(n, () => T.bend.curl[f], (v) => (T.bend.curl[f] = v), 0, 1)), slide('Spread', () => T.bend.spread, (v) => (T.bend.spread = v), -0.6, 1.2), slide('Across', () => T.bend.thumb, (v) => (T.bend.thumb = v), 0, 1)),
        el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'Model' }), pick(['Right', 'Left'], T.side() === 'R' ? 'Right' : 'Left', (n) => T.mirror(n[0] !== T.side() ? T.side() === T.home : false)), el('label', { class: 'small', textContent: 'Photos of' }), pick(['Either', 'Left', 'Right'], 'Either', (n) => { state2.only = n; run() })),
        el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'Finger shape' }), el('input', { type: 'range', min: 0, max: 1, step: 0.05, value: 0.3, 'aria-label': 'Finger shape or same view', oninput: (e) => { state2.view = +e.target.value; run() } }), el('label', { class: 'small', textContent: 'Same view' })),
        el('div', { class: 'row' }, names.map((n, f) => { const b = btn(n + ': on', () => { state2.weights[f] = state2.weights[f] ? 0 : 1; b.textContent = n + (state2.weights[f] ? ': on' : ': any'); run() }); return b })),
      ], like: (h) => { T.fromPhoto(h.D, h.side, h.curl); sliders.forEach((f) => f()) }, note: (h) => (h.side === 'L' ? 'Left hand' : 'Right hand') + (h.off ? '. Fingers furthest off: ' + names.map((n, f) => [n, h.off[f]]).filter((x) => x[1] > 0.25).sort((p, q) => q[1] - p[1]).slice(0, 2).map((x) => x[0].toLowerCase()).join(', ') : '').replace(/: $/, ': none') }
    })
  },
  Practice(side) {
    const set = { secs: 60, count: 10, from: 'All photos', mode: 'Normal' }
    const have = el('p', { class: 'soft small', role: 'status' }), f = state.draw
    const count = () => {
      const n = practicePool(set).length, what = set.from === '3D poses' || set.mode === 'Silhouette' ? '3D poses. Framing and clothing only apply to photos' : set.from.startsWith('Board: ') ? 'to draw from on this board' : 'photos to draw from'
      have.textContent = !n ? 'Nothing matches these choices.' : `${n} ${what}.` + (n < set.count ? ` The session will have ${n}.` : '')
    }
    const num = (k, list) => el('div', { class: 'chips' }, pick(list.map(String), String(set[k]), (n) => { set[k] = +n; count() }))
    side.append(el('h2', { textContent: 'Timed practice' }), el('p', { class: 'soft', textContent: 'Draw wherever you like. Poses you mark hard come back sooner.' }),
      el('h3', { textContent: 'Seconds each' }), num('secs', [30, 60, 120, 300, 600]), el('h3', { textContent: 'How many' }), num('count', [5, 10, 20, 30]),
      el('h3', { textContent: 'Draw from' }), el('div', { class: 'chips' }, pick(['All photos', 'Like my figure', 'Hard for me', 'Difficult poses', '3D poses', ...state.boards.map((b) => 'Board: ' + b.name)], set.from, (n) => { set.from = n; count() })),
      el('h3', { textContent: 'Framing' }), el('div', { class: 'chips' }, pick(['All', 'Full body', 'Cut off'], f.body, (n) => { f.body = n; persist(); count() })),
      el('h3', { textContent: 'Clothing' }), el('div', { class: 'chips' }, pick(['All', 'Fitted or minimal'], f.fit, (n) => { f.fit = n; persist(); count() })), have,
      el('h3', { textContent: 'Mode' }), el('div', { class: 'chips' }, pick(['Normal', 'Memory', 'Silhouette'], set.mode, (n) => { set.mode = n; count() })),
      el('p', { class: 'soft small', textContent: 'Memory hides the reference for the second half. Silhouette shows 3D poses in black.' }),
      btn('Start', () => practice(set), { class: 'main' }))
    count()
  },
  Learn(side) {
    for (const [title, about, steps, words] of LESSONS) {
      const body = el('div', { hidden: true })
      let i = 0
      const show = () => {
        const [h, t, s] = steps[i]
        stage.model(s.model ?? 'Realistic'); stage.lens(s.lens ?? 50)
        for (const k of ['gesture', 'tilt', 'balance']) stage.look(k, s.look.includes(k))
        stage.setPose(starter(s.pose), true, true); if (s.sun) stage.sun(...s.sun)
        stage.view(s.view)
        body.replaceChildren(el('h3', { textContent: `${i + 1} of ${steps.length}: ${h}` }), el('p', { textContent: t }), el('div', { class: 'row' }, btn('Previous', () => { i--; show() }, { disabled: i === 0 }), i < steps.length - 1 ? btn('Next', () => { i++; show() }, { class: 'main' }) : [btn('See it in photos', () => { opts.words = words; setQuery({ kind: 'figure' }, `Matching “${words}” and your figure`) }, { class: 'main' }), btn('Practice it', () => go('Practice'))]))
      }
      side.append(el('div', { class: 'panel' }, el('h2', { textContent: title }), el('p', { class: 'soft', textContent: about }), btn('Open lesson', (e) => { body.hidden = !body.hidden; e.currentTarget.textContent = body.hidden ? 'Open lesson' : 'Close lesson'; if (!body.hidden) show() }), body))
    }
  },
  Boards(side) {
    const name = el('input', { placeholder: 'New board', 'aria-label': 'New board name' })
    side.append(el('div', { class: 'row' }, name, btn('Create', () => { const n = name.value.trim(); if (n) { state.boards.push({ name: n, notes: '', items: [] }); persist(); go('Boards') } }, { class: 'main' }), btn('Save current pose', () => saveTo(figureItem()))))
    if (!state.boards.length) side.append(el('p', { class: 'soft', textContent: 'Make a board for a character or a scene.' }))
    for (const b of state.boards) {
      const notes = el('textarea', { value: b.notes, placeholder: 'Notes: height, build, attitude…', 'aria-label': 'Notes for ' + b.name, oninput: (e) => { b.notes = e.target.value; persist() } })
      const drop = btn('Delete board', () => { if (drop.dataset.sure) { state.boards.splice(state.boards.indexOf(b), 1); persist(); go('Boards') } else { drop.dataset.sure = 1; drop.textContent = 'Tap again to delete for good' } })
      side.append(el('div', { class: 'panel' }, el('h2', { textContent: `${b.name} (${b.items.length})` }), notes, el('div', { class: 'grid' }, b.items.map((i) => {
        const p = i.type === 'photo' && photos.find((x) => x.id === i.id)
        const c = p ? card(p, '', false, () => viewer(p)) : i.pic ? el('button', { class: 'card', type: 'button', 'aria-label': 'Saved 3D pose', onclick: () => openFigure(i) }, el('img', { src: i.pic, alt: '' }), el('span', { class: 'tag', textContent: '3D' })) : el('p', { textContent: 'Photo no longer in the library' })
        return el('div', {}, c, btn('Remove', () => { b.items.splice(b.items.indexOf(i), 1); persist(); go('Boards') }, { class: 'small' }))
      })), el('div', { class: 'row' }, btn('Rename', () => { const n = prompt('Board name', b.name)?.trim(); if (n) { b.name = n; persist(); go('Boards') } }), drop)))
    }
    const file = el('input', { type: 'file', accept: '.json', hidden: true, onchange: async () => {
      try {
        const d = JSON.parse(await file.files[0].text())
        if (!Array.isArray(d.boards)) throw new Error('not a backup file')
        state.boards.push(...d.boards.filter((b) => b && typeof b.name === 'string' && Array.isArray(b.items)).map((b) => ({ name: b.name, notes: String(b.notes ?? ''), items: b.items })))
        persist(); go('Boards'); toast('Boards added')
      } catch (e) { toast('Could not read it: ' + e.message) }
    } })
    side.append(el('div', { class: 'row' }, btn('Back up to a file', () => download(URL.createObjectURL(new Blob([JSON.stringify(state)], { type: 'application/json' })), 'umber-and-sienna-backup.json')), btn('Add boards from a file', () => file.click()), file))
  },
  Review(side) {
    let group = 'All', i = 0, done = []
    const box = el('div'), counts = el('p', { class: 'soft small' })
    const list = () => photos.filter((p) => p.status === 'new' && (group === 'All' || p.group === group))
    const set = async (p, status) => {
      try { await call('POST', 'review', { id: p.id, status }) } catch (e) { return toast(e.message) }
      done.push([p, p.status]); p.status = status
      if (status === 'keep' && !p.pose?.lm) analyse(p)
      reindex(); draw()
    }
    const undo = async () => { const d = done.pop(); if (!d) return; await call('POST', 'review', { id: d[0].id, status: d[1] }); d[0].status = d[1]; reindex(); draw() }
    const draw = () => {
      const l = list(), p = l[0]
      counts.textContent = `${l.length} waiting, ${photos.filter((x) => x.status === 'keep').length} kept, ${index.length} searchable, ${copies} duplicates grouped, ${waiting.length} being analysed`
      box.replaceChildren(p ? el('div', {}, el('img', { class: 'big', src: p.src, alt: p.words || 'Candidate photo' }), el('div', { class: 'small' }, creditLine(p)), el('div', { class: 'row' }, btn('Reject (R)', () => set(p, 'reject')), btn('Keep (K)', () => set(p, 'keep'), { class: 'main' }), btn('Undo (Z)', undo))) : el('p', { textContent: 'Nothing waiting here.' }))
      if (l[1]) new Image().src = l[1].src
    }
    drawReview = draw
    keyReview = (e) => { if (/INPUT|TEXTAREA/.test(e.target.tagName)) return; const p = list()[0], k = e.key.toLowerCase(); if (k === 'z') undo(); else if (p && k === 'k') set(p, 'keep'); else if (p && k === 'r') set(p, 'reject') }
    const q = el('input', { placeholder: 'Find more on Unsplash', style: 'flex:1', 'aria-label': 'Find more on Unsplash' })
    side.append(el('h2', { textContent: 'Review photos' }), el('p', { class: 'soft', textContent: 'Keep clear photos of one clothed adult. Only kept photos are analysed.' }),
      el('div', { class: 'chips' }, pick(['All', ...new Set(photos.filter((p) => p.status === 'new').map((p) => p.group))], 'All', (n) => { group = n; draw() })), counts, box,
      el('div', { class: 'row' }, q, btn('Search', async () => { if (!q.value.trim()) return; try { const r = await call('POST', 'find', { q: q.value.trim(), group: 'found' }); photos = await call('GET', 'photos'); reindex(); toast(`${r.added} new photos, ${r.left} searches left this hour`); go('Review') } catch (e) { toast(e.message) } })),
      state.badPose.length ? el('div', { class: 'row' }, el('span', { class: 'small', textContent: `${state.badPose.length} marked as wrong skeleton` }), btn('Put them back', () => { state.badPose = []; persist(); reindex(); go('Review') })) : '',
      el('details', {}, el('summary', { textContent: 'Kept photos', style: 'min-height:44px;display:flex;align-items:center;cursor:pointer' }), el('div', { class: 'grid' }, photos.filter((p) => p.status === 'keep' && p.id[0] !== 'h').map((p) => el('div', {}, card(p, p.pose?.none ? 'No pose' : '', false, () => viewer(p)), btn('Drop', async (e) => { e.currentTarget.disabled = true; await set(p, 'reject') }, { class: 'small' }))))))
    draw()
  },
}
// ---- shared by Heads and Hands
const turners = {}
const LIGHTS = { Any: [-0.45, 0.55, 1], Dramatic: [-0.9, 0.3, 0.3], Middle: [-0.55, 0.45, 0.75], Flat: [0, 0.2, 1.35] }
function sunPad(move) {
  const dot = el('i'), pad = el('div', { class: 'sunpad', role: 'slider', tabindex: 0, 'aria-label': 'Light direction' }, dot)
  const set = (x, y) => { const r = Math.hypot(x, y); if (r > 1) { x /= r; y /= r } dot.style.left = 50 + x * 50 + '%'; dot.style.top = 50 - y * 50 + '%'; move(x, y) }
  const at = (e) => { const b = pad.getBoundingClientRect(); set(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2) }
  pad.addEventListener('pointerdown', (e) => { pad.setPointerCapture(e.pointerId); at(e) })
  pad.addEventListener('pointermove', (e) => { if (pad.hasPointerCapture(e.pointerId)) at(e) })
  set(-0.45, 0.55)
  return { el: pad, set }
}
async function partPage(side, kind, build) {
  const hold = el('div', { class: 'turner' }), info = el('p', { class: 'soft small', textContent: 'Loading…' }), grid2 = el('div', { class: 'grid' }), tools = el('div')
  side.append(el('div', { class: 'split' }, el('div', { class: 'left' }, hold, tools), el('div', {}, info, grid2)))
  const file = el('input', { type: 'file', accept: 'image/*', 'aria-label': 'Find from a picture' })
  let api, page = kind
  const show = when(() => {}, 0)
  const paint = (list, total, word) => {
    const seen = [], by = {}
    for (const x of list) { if (state.people !== 'Everyone' && x.p.other) continue; if ((by[x.p.by] = (by[x.p.by] ?? 0) + 1) > (seen.length < 14 ? 2 : 4)) continue; seen.push(x); if (seen.length >= 60) break }
    const n = (l) => list.filter((x) => x.label === l).length
    info.textContent = total ? `${n('Close')} close, ${n('Similar')} similar, from ${total} ${word}` : `No ${word} read yet`
    const key = seen.slice(0, 48).map((x) => x.p.id + (x.side ?? '') + x.label + x.flip).join()
    if (grid2.dataset.key === key) return
    grid2.dataset.key = key
    const cards = (from, to) => seen.slice(from, to).map((x) => cropCard(x, () => partViewer(x, api)))
    grid2.replaceChildren(...cards(0, 20))
    if (seen.length > 20) grid2.append(btn('Show more', (e) => { e.currentTarget.remove(); grid2.append(...cards(20, 60)) }))
  }
  const T = await (turners[kind] ? (hold.append(turners[kind].domElement), turners[kind]) : makeTurner(hold, kind, () => turners[kind]?.ask?.()).then((t) => ((turners[kind] = t), (t.home = t.side?.()), t)))
  if (tab !== (kind === 'head' ? 'Heads' : 'Hands')) return
  api = build(T, paint, {})
  T.ask = when(() => api.run(), 60)
  tools.append(...api.tools, el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'People' }), pick(['Black subjects', 'Everyone'], state.people, (n) => { state.people = n; persist(); api.run() })), el('div', { class: 'row' }, el('label', { class: 'small', textContent: 'From a picture' }), file))
  file.onchange = async () => {
    if (!file.files[0]) return
    info.textContent = 'Looking on this device…'
    try {
      const { readPart } = await import('./detect.js'), r = await readPart(kind, URL.createObjectURL(file.files[0]))
      if (!r) { info.textContent = `No ${kind} found in that picture`; return }
      api.like(r)
    } catch (e) { info.textContent = 'That did not work: ' + e.message }
  }
  hold.append(T.domElement)
  new ResizeObserver(() => { const r = hold.getBoundingClientRect(); if (r.width) T.resizeTo?.(r) ?? T.resize() }).observe(hold)
  T.resize()
  api.run()
}
// The smallest file that still looks sharp: Unsplash sends any width asked for.
const sized = (p, width) => {
  if (p.from !== 'Unsplash') return width <= 420 || p.from !== 'Commons' ? p.thumb : p.src
  const w = Math.min(1080, Math.max(200, Math.ceil(width / 120) * 120))
  return p.src.replace(/([?&])w=\d+/, '$1w=' + w).replace(/([?&])q=\d+/, '$1q=60')
}
// A card cropped to the head or hand.
const cropCard = (x, open) => {
  const [a, b, c, d] = x.box, w = c - a, h = d - b, pw = x.p.parts.w, ph = x.p.parts.h
  return el('button', { class: 'card square', type: 'button', onclick: open, 'aria-label': x.label + ' by ' + x.p.by }, el('div', { class: 'crop' + (x.flip ? ' flip' : '') }, el('img', { src: sized(x.p, 210 / w), loading: 'lazy', decoding: 'async', alt: '', style: `position:absolute;width:${100 / w}%;height:${100 / h}%;left:${(-a / w) * 100}%;top:${(-b / h) * 100}%;max-width:none;object-fit:fill` })), el('span', { class: 'tag', textContent: x.label + (x.flip ? ' ⇄' : '') }), el('span', { class: 'by', textContent: `${x.p.by} · ${x.p.from}` }))
}
function partViewer(x, api) {
  const img = el('img', { src: x.p.src, alt: x.p.words || 'Reference photo', draggable: false }), box = el('div', { class: 'show' }, img)
  let flip2 = x.flip, gray = false
  const draw = pannable(box, img, () => (flip2 ? 'scaleX(-1)' : ''))
  const paint = () => { img.style.filter = gray || state.tone === 'B&W' ? 'grayscale(1)' : ''; draw() }
  paint()
  if (x.p.from === 'Unsplash') call('POST', 'used', { id: x.p.id }).catch(() => {})
  over(el('div', { class: 'bar' }, btn('Close', () => closeOver(), { class: 'main' }), toggle('Flip', flip2, (v) => { flip2 = v; paint() }), toggle('Grid', false, (v) => box.classList.toggle('lines', v)), toggle('Gray', false, (v) => { gray = v; paint() }), btn('More like this', () => { closeOver(); api.like(x) }), btn('Save to board', () => saveTo({ type: 'photo', id: x.p.id }))), box, el('div', { class: 'info' }, creditLine(x.p), el('div', { class: 'soft', textContent: [api.note(x), x.face != null && x.d != null ? Math.round(x.d) + '° from your model' : ''].filter(Boolean).join(' · ') })))
}
let drawReview = null, keyReview = null
const waiting = []
async function analyse(p) {
  waiting.push(p)
  if (waiting.length > 1) return
  const { detect, loadImage } = await import('./detect.js')
  while (waiting.length) {
    const x = waiting[0]
    try { const raw = await detect(await loadImage(x.src)); await call('POST', 'pose', { id: x.id, pose: raw }); x.pose = combine(raw, x.vit) ?? raw; if (raw.none && !x.vit?.k) toast('No pose found in that one') } catch (e) { toast('Not analysed: ' + e.message) }
    waiting.shift(); reindex(); drawReview?.()
  }
}
addEventListener('keydown', (e) => {
  if (!$('over').hidden) return
  if (tab === 'Review') keyReview?.(e)
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? stage.redo() : stage.undo() }
})
function go(n) {
  tab = n
  drawReview = keyReview = null
  $('main').classList.toggle('solo', ['Review', 'Boards', 'Heads', 'Hands'].includes(n))
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.textContent === n)
  $('side').replaceChildren()
  pages[n]($('side'))
  $('side').scrollTop = 0
}
$('tabs').append(...Object.keys(pages).filter((n) => !(PAGES && n === 'Review')).map((n) => btn(n, () => { if (n === 'Pose') opts.words = ''; go(n) })))
$('theme').onclick = () => { state.theme = state.theme === 'night' ? 'day' : 'night'; document.documentElement.dataset.theme = state.theme; persist() }

// ---- practice session
// What a session can draw from: the chosen source, narrowed by framing and by clothing that shows the body's shape.
function practicePool(set) {
  if (set.from === '3D poses' || set.mode === 'Silhouette') return STARTERS.map((s) => ({ key: '3d:' + s[0], pose: s[0] }))
  const { body, fit } = state.draw
  const suits = (p, full) => (body === 'All' || full === (body === 'Full body')) && (fit === 'All' || isFitted(p))
  const board = set.from.startsWith('Board: ') && state.boards.find((b) => 'Board: ' + b.name === set.from)
  if (board) return board.items.map((i) => (i.type === 'photo' ? { key: i.id, p: photos.find((x) => x.id === i.id) } : { key: i.key, fig: i })).filter((x) => x.fig || (x.p && suits(x.p, x.p.pose?.im ? isFull(x.p.pose.im) : null)))
  if (set.from === 'Like my figure') {
    // Practice's own filters stand in for the ones in Pose, then those are put back.
    const was = { body: opts.body, fit: opts.fit }
    query = { kind: 'figure' }
    Object.assign(opts, { body, fit })
    try { return rank().list.slice(0, Math.max(12, set.count)).map((x) => ({ key: x.p.id, p: x.p })) } finally { Object.assign(opts, was) }
  }
  return index.filter(({ p, full }) => suits(p, full) && (set.from === 'Hard for me' ? state.marks[p.id] === 'hard' : set.from === 'Difficult poses' ? p.hard || /lying|sport|capoeira|angles/.test(p.group) : true)).map(({ p }) => ({ key: p.id, p }))
}
async function practice(set) {
  const pool = practicePool(set)
  if (!pool.length) return toast('Nothing matches these choices')
  const weight = { hard: 0.35, easy: 1.6 }
  const list = pool.map((x) => [Math.random() * (weight[state.marks[x.key]] ?? 1), x]).sort((a, b) => a[0] - b[0]).slice(0, set.count).map((x) => x[1])
  let wake = null
  try { wake = await navigator.wakeLock?.request('screen') } catch {}
  const keep = { pose: stage.pose, sex: stage.sex, eye: stage.eye() }
  let i = 0, left = set.secs, paused = false, timer, hidden = false
  const clock = el('div', { class: 'clock' }), show = el('div', { class: 'show' }), info = el('div', { class: 'info' }), bar = el('div', { class: 'bar' })
  const stop = () => { clearInterval(timer); wake?.release?.(); stage.look('silhouette', false); stage.setSex(keep.sex); stage.setPose(keep.pose, false); stage.setEye(keep.eye) }
  const load = () => {
    const x = list[i]
    left = set.secs; hidden = false
    if (x.p) { const img = el('img', { src: x.p.src, alt: 'Practice reference' }); show.replaceChildren(img, clock); info.replaceChildren(`${i + 1} of ${list.length}. `, creditLine(x.p)); if (x.p.from === 'Unsplash') call('POST', 'used', { id: x.p.id }).catch(() => {}) }
    else {
      stage.look('silhouette', set.mode === 'Silhouette')
      if (x.fig) { stage.setSex(x.fig.sex ?? 'Woman'); stage.setPose(unpack(x.fig.pose), false); stage.setEye(x.fig.eye) } else { stage.setPose(starter(x.pose), false, true); stage.frame(Math.random() * 360, Math.random() * 50 - 15) }
      show.replaceChildren(el('img', { src: stage.picture(), alt: 'Practice figure' }), clock); info.textContent = `${i + 1} of ${list.length}. 3D figure`
    }
    tick()
  }
  const tick = () => {
    clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`
    const cover = set.mode === 'Memory' && left <= set.secs / 2
    if (cover !== hidden) { hidden = cover; const im = show.querySelector('img'); if (im) im.style.visibility = cover ? 'hidden' : '' }
  }
  const step = (d) => { i += d; if (i < 0) i = 0; if (i >= list.length) return finish(); load() }
  const finish = () => {
    clearInterval(timer)
    const marks = list.map((x) => el('div', {}, x.p ? el('img', { class: 'big', src: x.p.thumb, alt: '' }) : el('p', { textContent: x.pose ?? 'Saved pose' }), el('div', { class: 'row' }, pick(['easy', 'okay', 'hard'], state.marks[x.key], (n) => { state.marks[x.key] = n; persist() })), x.p && el('div', { class: 'small' }, creditLine(x.p))))
    $('over').replaceChildren(el('div', { class: 'bar' }, btn('Done', () => closeOver(), { class: 'main' }), el('b', { textContent: 'How did each one go?' })), el('div', { class: 'grid', style: 'overflow:auto;padding:12px' }, marks))
  }
  bar.append(btn('End', () => finish()), btn('Back', () => step(-1)), toggle('Pause', false, (v) => (paused = v)), btn('Next', () => step(1), { class: 'main' }), toggle('Flip', false, (v) => (show.style.transform = v ? 'scaleX(-1)' : '')), toggle('Grid', false, (v) => show.classList.toggle('lines', v)))
  over(bar, show, info)
  const shut = closeOver
  closeOver = () => { stop(); shut() }
  load()
  timer = setInterval(() => { if (paused || document.hidden) return; left--; left < 0 ? step(1) : tick() }, 1000)
}

// ---- figure tools
const setSex = (n) => { stage.setSex(n); state.sex = n; persist(); if (query.kind === 'figure') search() }
const share = () => { const s = btoa(JSON.stringify({ pose: pack(stage.pose), sex: stage.sex, eye: stage.eye() })); const url = location.origin + '/#p=' + s; navigator.clipboard ? navigator.clipboard.writeText(url).then(() => toast('Link copied'), () => prompt('Copy this link', url)) : prompt('Copy this link', url) }
const menu = (label, items) => { const s = el('select', { 'aria-label': label }, el('option', { textContent: label, value: '' }), Object.keys(items).map((k) => el('option', { textContent: k, value: k }))); s.onchange = () => { const k = s.value; s.value = ''; items[k]?.() }; return s }
const looks = { gesture: false, tilt: false, balance: false, locs: true, silhouette: false, grid: false, lock: false, posing: true, solid: true, plant: true, limit: true }
const flip = (k, t) => [t, () => { looks[k] = !looks[k]; stage.look(k, looks[k]); toast(`${t}: ${looks[k] ? 'on' : 'off'}`) }]
$('tools').append(
  menu('View', Object.fromEntries(Object.keys(stage.views).map((v) => [v, () => stage.view(v)]))),
  menu('Lens', Object.fromEntries([24, 35, 50, 85].map((n) => [n + ' mm', () => { stage.lens(n); toast(n + ' mm lens') }]))),
  menu('Figure', { Woman: () => setSex('Woman'), Man: () => setSex('Man') }),
  menu('Body', { Realistic: () => stage.model('Realistic'), Simple: () => stage.model('Simple'), 'Both, overlaid': () => stage.model('Both') }),
  menu('Show', Object.fromEntries([flip('gesture', 'Gesture line'), flip('tilt', 'Shoulder and hip tilt'), flip('balance', 'Balance'), flip('locs', 'Locs'), flip('silhouette', 'Silhouette'), flip('grid', 'Floor grid'), flip('posing', 'Joint handles'), flip('solid', 'Body collision'), ['Body limits', () => { looks.limit = !looks.limit; stage.limit(looks.limit); toast('Body limits: ' + (looks.limit ? 'on' : 'off')) }], ['Feet planted', () => { looks.plant = !looks.plant; stage.plant(looks.plant); toast('Feet planted: ' + (looks.plant ? 'on' : 'off')) }], flip('lock', 'Lock view')])),
  btn('↶', () => stage.undo(), { 'aria-label': 'Undo' }), btn('↷', () => stage.redo(), { 'aria-label': 'Redo' }), btn('Mirror', () => stage.mirror()),
  menu('Save', { 'To a board': () => saveTo(figureItem()), 'As a starter': () => { const n = prompt('Name this starter')?.trim(); if (n) { state.starters.push({ name: n, ...figureItem() }); persist(); toast('Starter saved') } }, 'Picture (PNG)': () => download(stage.picture(), 'figure.png'), 'Turnaround (PNG)': () => download(stage.turnaround(), 'turnaround.png'), 'Copy link': share }),
  btn('Focus', (e) => { const on = document.body.classList.toggle('focus'); e.currentTarget.textContent = on ? 'Exit focus' : 'Focus' }, { class: 'keep' }))

// ---- sliders for the chosen joint
const jointBox = el('div', { id: 'joint', class: 'panel', hidden: true, role: 'group', 'aria-label': 'Chosen joint' })
$('stage').append(jointBox)
stage.onChoose = (j, label, pinned) => {
  jointBox.hidden = !j
  if (!j) return
  const v = { Bend: 0, Side: 0, Twist: 0, Height: 0 }
  const slide = (n, lo, hi, step = 1) => {
    const i = el('input', { type: 'range', min: lo, max: hi, step, value: 0, 'aria-label': n })
    i.addEventListener('pointerdown', () => stage.startTurn())
    i.addEventListener('keydown', () => stage.startTurn())
    i.addEventListener('input', () => { v[n] = +i.value; stage.turnChosen(v.Bend, v.Side, v.Twist, v.Height) })
    // Each drag is a fresh turn from where the joint now is.
    i.addEventListener('change', () => { stage.endTurn(); v[n] = 0; i.value = 0 })
    return el('label', { class: 'row' }, el('span', { textContent: n, style: 'width:52px' }), i)
  }
  const hinge = /^(shin|foreArm)/.test(j)
  jointBox.replaceChildren(el('div', { class: 'row' }, el('b', { textContent: label, style: 'flex:1' }),
    /^(hand|foot)/.test(j) ? btn(pinned ? 'Unpin' : 'Pin', (e) => { e.currentTarget.textContent = stage.pin(j) ? 'Unpin' : 'Pin' }) : '', btn('✕', () => stage.choose(null), { 'aria-label': 'Close joint sliders' })),
  ...[slide('Bend', -140, 140), hinge ? '' : slide('Side', -100, 100), hinge ? '' : slide('Twist', -90, 90), j === 'pelvis' ? slide('Height', -7, 3, 0.05) : ''].filter(Boolean))
}
const pad = $('sun'), dot = pad.firstElementChild
let sx = -0.5, sy = 0.5
const setSun = (x, y) => { const l = Math.max(1, Math.hypot(x, y)); sx = x / l; sy = y / l; dot.style.left = 50 + sx * 40 + '%'; dot.style.top = 50 - sy * 40 + '%'; pad.setAttribute('aria-valuenow', Math.round(sx * 100)); pad.setAttribute('aria-valuetext', `${Math.round(sx * 100)} across, ${Math.round(sy * 100)} up`); stage.sun(sx, sy) }
const dragSun = (e) => { const b = pad.getBoundingClientRect(); setSun(((e.clientX - b.left) / b.width - 0.5) * 2.4, (0.5 - (e.clientY - b.top) / b.height) * 2.4) }
pad.onpointerdown = (e) => { pad.setPointerCapture(e.pointerId); dragSun(e); pad.onpointermove = dragSun }
pad.onpointerup = pad.onpointercancel = () => (pad.onpointermove = null)
pad.onkeydown = (e) => { const m = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key]; if (m) { e.preventDefault(); setSun(sx + m[0], sy + m[1]) } }
setSun(sx, sy)

const ask = new URLSearchParams(location.search)
if (state.sex === 'Man') stage.setSex('Man')
if (ask.get('sex')) stage.setSex(ask.get('sex'))
live = true
go(pages[ask.get('tab')] ? ask.get('tab') : 'Pose')
if (location.hash.startsWith('#p=')) try { const d = JSON.parse(atob(location.hash.slice(3))); stage.setSex(d.sex ?? 'Woman'); stage.setPose(unpack(d.pose)); stage.setEye(d.eye) } catch { toast('That pose link is damaged') }
if (ask.get('pose')) { const s = STARTERS.find((x) => x[0] === ask.get('pose')); if (s) { stage.setPose(starter(s[0]), true, true); stage.view(ask.get('view') ?? '¾') } }
if (ask.get('body')) stage.model(ask.get('body'))
window.__app = { turners, HAND_POSES, starter, STARTERS, opts, stage, get shown() { return shown }, index, rank, setQuery, state, poseLike, photos }
setTimeout(() => (document.documentElement.dataset.ready = '1'), 1200)
