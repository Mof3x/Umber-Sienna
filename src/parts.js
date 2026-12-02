// Head and hand search: how photos are read, compared, and the turnable models that ask the question.
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

const DEG = 180 / Math.PI
const mat = (r, t) => { const m = new THREE.Matrix4(); t ? m.set(r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1) : m.set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1); return new THREE.Quaternion().setFromRotationMatrix(m).normalize() }

// Keep a crop inside the photo, and square.
const inside = ([a, b, c, d], w, h) => {
  let r = Math.min(Math.max((c - a) * w, (d - b) * h), w, h), x = ((a + c) / 2) * w - r / 2, y = ((b + d) / 2) * h - r / 2
  x = Math.min(Math.max(0, x), w - r); y = Math.min(Math.max(0, y), h - r)
  return [x / w, y / h, (x + r) / w, (y + r) / h]
}

// ---- heads: view space, x right, y up, z toward the viewer; identity faces the viewer
export function readHeads(photos) {
  const out = []
  for (const p of photos) {
    const h = p.parts?.head
    if (!h || p.status !== 'keep') continue
    const R = mat(h.R, true)
    let q = R, trust = 0.6
    if (h.F) {
      const F = mat(h.F, false), gap = F.angleTo(R) * DEG
      if (gap < 35) { q = F.clone().slerp(R, 0.4); trust = 1 - gap / 90 }
      else { q = F; trust = 0.45 }
    }
    if (h.back) { q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI); trust = 0.5 }
    // The nose must move the way the face turns, or the reading is suspect.
    const [n, , , a, b] = h.pts, f = new THREE.Vector3(0, 0, 1).applyQuaternion(q)
    if (!h.back && n[2] > 0.6 && a[2] > 0.5 && b[2] > 0.5 && Math.abs(f.x) > 0.25 && Math.sign(f.x) !== Math.sign(n[0] - (a[0] + b[0]) / 2)) trust *= 0.5
    if (trust < 0.35 || h.px < 60) continue
    out.push({ p, q, trust, box: inside(h.box, p.parts.w, p.parts.h), light: h.light, face: h.face, back: h.back })
  }
  return out
}
const FLIP = (q) => new THREE.Quaternion(q.x, -q.y, -q.z, q.w) // mirrored left to right
const ROLL0 = new THREE.Vector3(0, 0, 1)
// Facing direction matters most; the tilt of the head around it a little less.
const upOf = (q) => { const f = new THREE.Vector3(0, 0, 1).applyQuaternion(q), u = new THREE.Vector3(0, 1, 0).applyQuaternion(q); return { f, u } }
function headParts(a, b) {
  const A = upOf(a), B = upOf(b), face = A.f.angleTo(B.f) * DEG
  // Tilt: bring one face onto the other, then compare which way is up.
  const q = new THREE.Quaternion().setFromUnitVectors(B.f, A.f)
  return { face, tilt: A.u.angleTo(B.u.clone().applyQuaternion(q)) * DEG }
}
function headGap(a, b) {
  const { face, tilt } = headParts(a, b)
  return Math.hypot(face, tilt * 0.85)
}
export const lightOf = (l) => (!l ? '' : l.range > 0.5 && Math.abs(l.side) > 0.3 ? 'Dramatic' : l.range < 0.3 && Math.abs(l.side) < 0.18 ? 'Flat' : 'Middle')
// A big smile or closed eyes also lower the brows, so 'Stern' (brows down) needs neither. The face reader sees brows, not a down-turned mouth.
export const moodOf = (f) => (!f ? [] : [f.smile > 0.45 && 'Smiling', f.open > 0.35 && 'Mouth open', f.closed > 0.55 && (f.smile < 0.5 || f.closed > 0.75) && 'Eyes closed', f.frown > 0.3 && f.smile < 0.12 && f.closed < 0.4 && 'Stern', f.smile < 0.2 && f.open < 0.15 && f.frown < 0.3 && 'Calm'].filter(Boolean))
export function rankHeads(list, q, { mood = 'Any', light = 'Any' } = {}) {
  return list.filter((h) => (mood === 'Any' || moodOf(h.face).includes(mood)) && (light === 'Any' || lightOf(h.light) === light)).map((h) => {
    const one = headGap(q, h.q), two = headGap(q, FLIP(h.q)), flip = two + 3 < one, d = Math.min(one, flip ? two : one)
    return { ...h, flip, d: d * (1.25 - 0.25 * h.trust), ...headParts(q, flip ? FLIP(h.q) : h.q), label: 'Loose' }
  }).map((h) => ({ ...h, label: h.face < 15 && h.tilt < 12 && h.trust > 0.5 ? 'Close' : h.face < 28 && h.tilt < 22 ? 'Similar' : 'Loose' })).sort((a, b) => a.d - b.d)
}

// ---- hands: 21 joints
const CHAINS = [0, 1, 2, 3, 4].map((f) => [0, 1, 2, 3, 4].map((s) => (s ? f * 4 + s : 0)))
const vec = (p) => new THREE.Vector3(p[0], -p[1], -p[2])
const SEGS = CHAINS.flatMap((c, f) => c.slice(1).map((b, s) => [c[s], b, f, s]))
const SEG_W = SEGS.map(([, , f, s]) => (s === 0 ? (f === 0 ? 0.8 : 0.5) : s === 1 ? 1.3 : s === 2 ? 1.1 : 0.6) * (f === 0 ? 1.1 : 1))
export function describe(J) {
  const d = SEGS.map(([a, b]) => J[b].clone().sub(J[a]).normalize())
  // The palm's own frame, so shape can be compared whatever way the hand faces.
  const y = J[9].clone().sub(J[0]).normalize(), x = J[5].clone().sub(J[17]).normalize(), z = new THREE.Vector3().crossVectors(x, y).normalize()
  x.crossVectors(y, z)
  const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)), inv = q.clone().invert()
  return { d, q, shape: d.map((v) => v.clone().applyQuaternion(inv)) }
}
// Two views of the same thing: is the finger itself straight, and does its tip reach away from the wrist?
const rawCurl = (J) => [0, 1, 2, 3, 4].map((f) => {
  const b = f * 4 + 1
  let len = 0
  for (let i = 0; i < 3; i++) len += J[b + i].distanceTo(J[b + i + 1])
  return f ? -(J[b].distanceTo(J[b + 3]) / len) - 0.55 * (J[b + 3].distanceTo(J[0]) / J[b].distanceTo(J[0])) : -(J[4].distanceTo(J[17]) / J[5].distanceTo(J[17])) - 0.6 * (J[1].distanceTo(J[4]) / (J[1].distanceTo(J[2]) + J[2].distanceTo(J[3]) + J[3].distanceTo(J[4])))
})
// The reader squeezes its answers into a narrow band, so the scale is learned from the library itself.
let SCALE = null
const learnScale = (rows) => (SCALE = [0, 1, 2, 3, 4].map((f) => { const v = rows.map((r) => r[f]).sort((a, b) => a - b), q = (t) => v[Math.min(v.length - 1, Math.floor(v.length * t))] ?? 0; return [q(0.12), q(0.93)] }))
export const curlOf = (J) => rawCurl(J).map((v, f) => (SCALE ? Math.min(1.15, Math.max(-0.15, (v - SCALE[f][0]) / (SCALE[f][1] - SCALE[f][0] || 1))) : 0.5))
export function readHands(photos) {
  const rows = []
  for (const p of photos) if (p.status === 'keep') for (const h of p.parts?.hands ?? []) if (h.score >= 0.6 && h.px >= 80) rows.push(rawCurl(h.lm.map(vec)))
  if (rows.length > 30) learnScale(rows)
  const out = []
  for (const p of photos) {
    if (p.status !== 'keep') continue
    for (const h of p.parts?.hands ?? []) {
      if (h.score < 0.6 || h.px < 80) continue
      // Fingers fold toward the palm: +z on a right hand, -z on a left. A hand read the other way is inside-out.
      const J = h.lm.map(vec), D = describe(J)
      let fold = 0, bent = 0
      for (let f = 1; f < 5; f++) { const b = f * 4 + 1; fold += D.shape[b + 1].z + D.shape[b].z; bent += D.shape[b].angleTo(D.shape[b + 1]) }
      if (bent / 4 > 0.5 && Math.sign(fold) !== (h.side === 'R' ? 1 : -1)) continue
      const xs = h.im.map((q) => q[0]), ys = h.im.map((q) => q[1]), w = p.parts.w, t = p.parts.h
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, r = Math.max((Math.max(...xs) - Math.min(...xs)) * w, (Math.max(...ys) - Math.min(...ys)) * t) * 0.68
      out.push({ p, side: h.side, score: h.score, D, curl: curlOf(J), box: inside([cx - r / w, cy - r / t, cx + r / w, cy + r / t], w, t) })
    }
  }
  return out
}
const mirrorHand = (D) => { const f = (v) => new THREE.Vector3(-v.x, v.y, v.z), d = D.d.map(f); return { d, q: FLIP(D.q), shape: D.shape.map(f) } }
const segGap = (A, B, weights) => { let s = 0, w = 0, worst = 0; for (let i = 0; i < A.length; i++) { const k = SEG_W[i] * weights[SEGS[i][2]], a = A[i].angleTo(B[i]) * DEG; s += k * a * a; w += k; if (k && SEGS[i][3] && SEGS[i][3] < 3) worst = Math.max(worst, a) } return [Math.sqrt(s / (w || 1)), worst] }
const facing = (q) => ({ y: new THREE.Vector3(0, 1, 0).applyQuaternion(q), z: new THREE.Vector3(0, 0, 1).applyQuaternion(q) })
export function rankHands(list, A, side, { view = 0.3, weights = [1, 1, 1, 1, 1], only = 'Either', curl } = {}) {
  const want = curl ?? [0, 0, 0, 0, 0], F = facing(A.q)
  return list.filter((h) => only === 'Either' || h.side === (only === 'Left' ? 'L' : 'R')).map((h) => {
    // A left hand is a mirrored right hand, so the other side is always compared mirrored.
    const flip = h.side !== side, D = flip ? mirrorHand(h.D) : h.D
    let sum = 0, w = 0, worst = 0
    const off = want.map((c, f) => {
      const k = weights[f] * (f ? 1 : 0.75), e = Math.abs(Math.min(1, Math.max(0, h.curl[f])) - c)
      sum += k * e * e; w += k
      if (weights[f]) worst = Math.max(worst, e * (f ? 1 : 0.75))
      return e
    })
    // A finger standing apart from the rest is what makes a gesture, so its contrast must match too.
    let contrast = 0
    for (let f = 1; f < 5; f++) for (let g = f + 1; g < 5; g++) if (weights[f] && weights[g]) contrast = Math.max(contrast, Math.abs(want[f] - want[g] - (h.curl[f] - h.curl[g])))
    const G = facing(D.q), turn = (F.y.angleTo(G.y) * 0.5 + F.z.angleTo(G.z) * 0.5) * DEG, [spread] = segGap(A.shape, D.shape, weights)
    const fingers = Math.sqrt(sum / (w || 1)) * 55 + worst * 40 + contrast * 32
    const d = fingers + turn * (0.12 + view * 0.45) + spread * 0.2
    const label = worst < 0.3 && contrast < 0.42 ? (turn < 25 + (1 - view) * 110 ? 'Close' : 'Similar') : worst < 0.52 && contrast < 0.7 ? 'Similar' : 'Loose'
    return { ...h, flip, off, turn, d: d * (1.15 - 0.15 * h.score), label }
  }).sort((x, y) => ({ Close: 0, Similar: 1, Loose: 2 })[x.label] - { Close: 0, Similar: 1, Loose: 2 }[y.label] || x.d - y.d)
}

// ---- a turnable model, shared by both screens
const loader = new GLTFLoader()
export async function makeTurner(host, kind, onChange) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = 1.15
  renderer.localClippingEnabled = true
  host.append(renderer.domElement)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(18, 1, 0.01, 200), root = new THREE.Group()
  scene.background = new THREE.Color('#76767a')
  const sun = new THREE.DirectionalLight('#fff4e6', 3.6), rim = new THREE.DirectionalLight('#b9c6ff', 2)
  sun.position.set(-5, 6, 8); rim.position.set(6, 5, -8)
  scene.add(root, sun, rim, new THREE.HemisphereLight('#dfe6f5', '#9a9590', 2.2))
  const clay = new THREE.MeshPhysicalMaterial({ color: '#4a2d20', roughness: 0.6, sheen: 0.2, sheenRoughness: 0.5, sheenColor: new THREE.Color('#c98a45') }), dark = new THREE.MeshPhysicalMaterial({ color: '#2a1810', roughness: 0.35 })
  const render = () => renderer.render(scene, camera)
  const T = { root, camera, sun, get domElement() { return renderer.domElement }, render, resize() { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); render() }, light(x, y) { sun.position.set(x * 9, y * 9, Math.sqrt(Math.max(0.05, 1 - x * x - y * y)) * 9); render() }, picture: (w = 240) => { const s = renderer.domElement, c = document.createElement('canvas'); c.width = w; c.height = (w * s.height) / s.width; c.getContext('2d').drawImage(s, 0, 0, c.width, c.height); return c.toDataURL('image/jpeg', 0.85) } }

  if (kind === 'head') {
    const heads = {}
    for (const [sex, file] of [['Woman', 'realistic'], ['Man', 'realistic-m']]) {
      const g = (await loader.loadAsync(`${import.meta.env.BASE_URL}base/${file}.glb`)).scene, hold = new THREE.Group()
      g.updateMatrixWorld(true)
      let hb, nb
      g.traverse((o) => { if (o.isBone && o.name === 'head') hb = o; if (o.isBone && o.name === 'neck') nb = o })
      const at = hb.getWorldPosition(new THREE.Vector3()), neck = nb.getWorldPosition(new THREE.Vector3())
      // Only the head and neck are kept; the rest is cut away from the geometry, not hidden.
      const keep = neck.y - 0.005
      g.traverse((o) => {
        if (!o.isMesh) return
        o.frustumCulled = false
        o.material = o.name.startsWith('eye') ? dark : clay
        const geo = o.geometry.clone(), idx = geo.index.array, pos = geo.attributes.position, v = new THREE.Vector3(), out = []
        const y = new Float32Array(pos.count), x = new Float32Array(pos.count)
        for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld); y[i] = v.y; x[i] = Math.abs(v.x) }
        for (let i = 0; i < idx.length; i += 3) if ([0, 1, 2].every((k) => y[idx[i + k]] > keep && x[idx[i + k]] < 0.13)) out.push(idx[i], idx[i + 1], idx[i + 2])
        geo.setIndex(out)
        o.geometry = geo
      })
      g.position.copy(at).negate().add(new THREE.Vector3(0, -0.075, -0.02))
      hold.add(g)
      hold.scale.setScalar(10)
      root.add(hold)
      heads[sex] = hold
      hold.visible = sex === 'Woman'
    }
    const wig = (await loader.loadAsync(import.meta.env.BASE_URL + 'base/locs.glb')).scene, hair = []
    wig.traverse((o) => { if (o.isMesh) { Object.assign(o.material, { roughness: 0.85, metalness: 0, side: THREE.DoubleSide }); o.material.color.set('#6a5548') } })
    for (const h of Object.values(heads)) { const w = wig.clone(); const k = 2.15 / 10.23; w.scale.setScalar(k); w.position.set(-0.06 * k, 0.078 + 0.018, -0.002); h.add(w); hair.push(w) }
    camera.position.set(0, 0, 13.5)
    T.sex = (s) => { for (const k in heads) heads[k].visible = k === s; render() }
    T.locs = (on) => { for (const w of hair) w.visible = on; render() }
    for (const w of hair) w.visible = false
    T.set = (yaw, pitch, roll) => { root.quaternion.setFromEuler(new THREE.Euler(pitch / DEG, yaw / DEG, roll / DEG, 'YXZ')); render(); onChange() }
  } else {
    const [g, info] = await Promise.all([loader.loadAsync(import.meta.env.BASE_URL + 'base/hand.glb'), fetch(import.meta.env.BASE_URL + 'base/hand.json').then((r) => r.json())])
    const model = g.scene, bone = {}, side = info.side[0]
    model.updateMatrixWorld(true)
    model.traverse((o) => { if (o.isBone) bone[o.name] = o; if (o.isMesh) { o.frustumCulled = false; o.material = clay.clone(); o.material.side = THREE.DoubleSide } })
    const J0 = info.joints.map((p) => new THREE.Vector3(...p)), q0 = {}, mid = J0[9].clone().lerp(J0[0], 0.35)
    for (const k in bone) q0[k] = bone[k].getWorldQuaternion(new THREE.Quaternion())
    const hold = new THREE.Group()
    hold.add(model)
    model.position.copy(mid).negate()
    root.add(hold)
    const size = 13.5
    hold.scale.setScalar(size)
    // Start upright, back of the hand to the viewer.
    const F0 = describe(J0), base = F0.q.clone().invert()
    hold.quaternion.copy(base)
    camera.position.set(0, 0, 15)
    const bend = { curl: [0, 0, 0, 0, 0], spread: 0, thumb: 0 }
    let J = J0.map((v) => v.clone()), flipped = false
    const compute = (scale = 1) => {
      const X = new THREE.Vector3(1, 0, 0).applyQuaternion(F0.q), Z = new THREE.Vector3(0, 0, 1).applyQuaternion(F0.q)
      const turns = {}, P = J0.map((v) => v.clone())
      for (let f = 0; f < 5; f++) {
        const c = CHAINS[f], k = bend.curl[f] * scale
        let acc = new THREE.Quaternion()
        for (let s = 1; s < 4; s++) {
          const j = c[s]
          let axis, a
          if (f === 0) {
            // The thumb folds across the palm rather than toward it.
            const along = J0[2].clone().sub(J0[1]).normalize()
            axis = new THREE.Vector3().crossVectors(along, J0[17].clone().sub(J0[5])).normalize()
            a = s === 1 ? bend.thumb * 0.75 * scale : k * (s === 2 ? 0.85 : 1.1)
          } else {
            axis = X.clone(); a = k * [0, 1.45, 1.75, 1.15][s]
          }
          const q = new THREE.Quaternion().setFromAxisAngle(axis, f === 0 ? a * T.thumbWay : a * T.foldWay)
          if (s === 1 && f) q.premultiply(new THREE.Quaternion().setFromAxisAngle(Z, bend.spread * (2.4 - f) * 0.16 * T.spreadWay * (1 - k * 0.7)))
          acc = acc.clone().multiply(q)
          turns[j] = acc.clone()
          P[c[s + 1]].copy(J0[c[s + 1]]).sub(J0[j]).applyQuaternion(acc).add(P[j])
        }
      }
      return { P, turns }
    }
    const pose = () => {
      const { P, turns } = compute()
      for (const n in bone) {
        const j = +n.slice(1), o = bone[n]
        if (!j) continue
        const par = o.parent.name.startsWith('h') && +o.parent.name.slice(1) ? turns[+o.parent.name.slice(1)] : new THREE.Quaternion()
        const want = turns[j].clone().multiply(q0[n]), parent = par.clone().multiply(q0[o.parent.name] ?? new THREE.Quaternion())
        o.quaternion.copy(parent.invert().multiply(want))
      }
      J = P
      render()
    }
    // Which way is "fold": toward the palm, checked against the mesh's own resting curl.
    T.foldWay = 1; T.thumbWay = 1; T.spreadWay = 1
    const palm = () => { // the resting fingers already curl slightly toward the palm
      const z = new THREE.Vector3(0, 0, 1).applyQuaternion(F0.q)
      const tip = J0[12].clone().sub(J0[9]).normalize(), root9 = J0[9].clone().sub(J0[0]).normalize()
      return Math.sign(tip.clone().sub(root9).dot(z)) || 1
    }
    const way = palm()
    const test = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(1, 0, 0), 0.3)
    T.foldWay = Math.sign(test.z) === way ? 1 : -1
    { // thumb: folding should bring its tip nearer the little finger's base
      const along = J0[2].clone().sub(J0[1]).normalize(), axis = new THREE.Vector3().crossVectors(along, J0[17].clone().sub(J0[5])).normalize()
      const t = J0[4].clone().sub(J0[1]).applyAxisAngle(axis, 0.4).add(J0[1])
      T.thumbWay = t.distanceTo(J0[17]) < J0[4].distanceTo(J0[17]) ? 1 : -1
      const z = new THREE.Vector3(0, 0, 1).applyQuaternion(F0.q), a = J0[8].clone().sub(J0[5]).applyAxisAngle(z, 0.2).add(J0[5])
      T.spreadWay = a.distanceTo(J0[12]) > J0[8].distanceTo(J0[12]) ? 1 : -1
    }
    T.bend = bend
    T.pose = () => { pose(); onChange() }
    T.mirror = (on) => { flipped = on; root.scale.x = on ? -1 : 1; render(); onChange() }
    T.side = () => (flipped ? (side === 'R' ? 'L' : 'R') : side)
    T.query = () => {
      const q = root.quaternion.clone().multiply(base), // Photos are read with less curl than hands really have, so the question is asked on that scale.
      v = compute(0.72).P.map((p) => { const x = p.clone().sub(mid).applyQuaternion(q); if (flipped) x.x *= -1; return x })
      return describe(v)
    }
    T.set = (yaw, pitch, roll) => { root.quaternion.setFromEuler(new THREE.Euler(pitch / DEG, yaw / DEG, roll / DEG, 'YXZ')); render(); onChange() }
    T.curl = () => [Math.min(1, bend.curl[0] * 0.55 + bend.thumb * 0.6), ...bend.curl.slice(1)]
    T.fromPhoto = (D, photoSide, curl) => { // turn the model to a photo's hand, as far as simple curls allow
      const want = photoSide === side ? D : mirrorHand(D)
      root.quaternion.copy(want.q)
      if (curl) { for (let f = 0; f < 5; f++) bend.curl[f] = Math.min(1, Math.max(0, curl[f])); bend.thumb = bend.curl[0] }
      else for (let f = 0; f < 5; f++) { const b = f * 4, a = want.shape[b + 1].angleTo(want.shape[b]) + want.shape[b + 2].angleTo(want.shape[b + 1]) + want.shape[b + 3].angleTo(want.shape[b + 2]); bend.curl[f] = Math.min(1, Math.max(0, (a - 0.35) / (f ? 2.8 : 1.2))) }
      pose(); onChange()
    }
    pose()
  }
  // ---- drag to turn; two fingers or the ring around the edge to roll
  let last = null
  const cv = renderer.domElement
  cv.style.touchAction = 'none'
  cv.setAttribute('aria-label', kind === 'head' ? 'Drag to turn the head' : 'Drag to turn the hand')
  cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); const r = cv.getBoundingClientRect(), dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2; last = [e.clientX, e.clientY, Math.hypot(dx, dy) > Math.min(r.width, r.height) * 0.43] })
  cv.addEventListener('pointermove', (e) => {
    if (!last) return
    const q = new THREE.Quaternion(), dx = e.clientX - last[0], dy = e.clientY - last[1]
    if (last[2]) { const r = cv.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2; q.setFromAxisAngle(ROLL0, -(Math.atan2(e.clientY - cy, e.clientX - cx) - Math.atan2(last[1] - cy, last[0] - cx))) }
    else q.setFromEuler(new THREE.Euler(dy * 0.008, dx * 0.008, 0))
    root.quaternion.premultiply(q)
    last = [e.clientX, e.clientY, last[2]]
    render(); onChange()
  })
  cv.addEventListener('pointerup', () => (last = null))
  cv.addEventListener('pointercancel', () => (last = null))
  new ResizeObserver(() => T.resize()).observe(host)
  T.resize()
  return T
}
export const HEAD_VIEWS = { Front: [0, 0, 0], '¾ left': [-40, 0, 0], '¾ right': [40, 0, 0], 'Profile left': [-88, 0, 0], 'Profile right': [88, 0, 0], 'Looking up': [0, -32, 0], 'Looking down': [0, 32, 0], '¾ up': [38, -24, 0], '¾ down': [38, 24, 0], Tilted: [0, 0, 22], Back: [180, 0, 0] }
export const HAND_POSES = {
  Open: [[0, 0, 0, 0, 0], 0.8, 0], Relaxed: [[0.25, 0.22, 0.28, 0.32, 0.36], 0.1, 0.2], Fist: [[0.9, 1, 1, 1, 1], 0, 0.9], Point: [[0.75, 0, 1, 1, 1], 0, 0.8], Peace: [[0.8, 0, 0, 1, 1], 1, 0.9],
  'Thumb up': [[0, 1, 1, 1, 1], 0, 0], Grip: [[0.5, 0.6, 0.6, 0.6, 0.6], 0.1, 0.7], Pinch: [[0.55, 0.52, 0.2, 0.2, 0.22], 0.3, 0.75], Cupped: [[0.35, 0.36, 0.36, 0.36, 0.36], 0, 0.4], Flat: [[0.1, 0, 0, 0, 0], -0.6, 0.2], Claw: [[0.4, 0.5, 0.5, 0.5, 0.5], 1, 0.1], 'Call me': [[0, 1, 1, 1, 0], 0.4, 0],
}
