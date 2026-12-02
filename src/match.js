// Comparing poses, limb by limb, as angles a person would notice.
import * as THREE from 'three'
import { LM, boneTurns } from './pose.js'

// [area, from, to, base weight, big limb?]
export const PARTS = [
  ['torso', 'hip', 'sh', 2.2, true], ['torso', 'hipR', 'hipL', 0.7, false], ['torso', 'shR', 'shL', 1.1, false],
  ['head', 'sh', 'earM', 0.5, false], ['head', 'earM', 'nose', 0.5, false],
  ['armL', 'shL', 'elL', 1.4, true], ['armL', 'elL', 'wrL', 1.3, true], ['armR', 'shR', 'elR', 1.4, true], ['armR', 'elR', 'wrR', 1.3, true],
  ['legL', 'hipL', 'knL', 1.6, true], ['legL', 'knL', 'anL', 1.3, true], ['legR', 'hipR', 'knR', 1.6, true], ['legR', 'knR', 'anR', 1.3, true],
]
const N = PARTS.length, DEG = 180 / Math.PI
const DEPTH = 0.6 // photo depth is a guess, so it counts for less than what is visible
const HIDDEN = 55 // degrees assumed for a limb the photo does not show
export const SEEN = 0.5

// Each part becomes { d: 3D direction toward the viewer's frame, v: how visible it is }.
const build = (at, vis) => PARTS.map(([, a, b]) => {
  const d = at(b).sub(at(a)), l = d.length()
  return { d: l > 1e-6 ? d.divideScalar(l) : d.set(0, -1, 0), v: Math.min(vis(a), vis(b)) }
})
const joints = (get, vis) => {
  const at = (k) => (k === 'hip' ? get('hipL').add(get('hipR')).multiplyScalar(0.5) : k === 'sh' ? get('shL').add(get('shR')).multiplyScalar(0.5) : k === 'earM' ? get('earL').add(get('earR')).multiplyScalar(0.5) : get(k))
  const see = (k) => (k === 'hip' ? Math.min(vis('hipL'), vis('hipR')) : k === 'sh' ? Math.min(vis('shL'), vis('shR')) : k === 'earM' ? Math.max(vis('earL'), vis('earR')) : vis(k))
  return [at, see]
}
// A photo: the angle on the picture is measured, so it is trusted; depth comes from the 3D estimate.
export function fromPose(pose) {
  const { lm, im, w, h } = pose
  const inside = (k) => im[k][0] > -0.04 && im[k][0] < 1.04 && im[k][1] > -0.04 && im[k][1] < 1.04
  const vis = (k) => (inside(LM[k]) ? im[LM[k]][2] : 0)
  const [at2, see] = joints((k) => new THREE.Vector3(im[LM[k]][0] * w, -im[LM[k]][1] * h, 0), vis)
  const [at3] = joints((k) => new THREE.Vector3(lm[LM[k]][0], -lm[LM[k]][1], -lm[LM[k]][2]), vis)
  return PARTS.map(([, a, b]) => {
    const flat = at2(b).sub(at2(a)), deep = at3(b).sub(at3(a)), L = deep.length() || 1
    const z = THREE.MathUtils.clamp(deep.z / L, -1, 1), r = Math.sqrt(1 - z * z), l = flat.length()
    const d = l > 1e-6 ? new THREE.Vector3((flat.x / l) * r, (flat.y / l) * r, z) : deep.divideScalar(L)
    return { d, v: Math.min(see(a), see(b)) }
  })
}
export function fromJoints2D(J, aspect) {
  const [at, see] = joints((k) => (J[k] ? new THREE.Vector3(J[k][0], -J[k][1] * aspect, 0) : new THREE.Vector3(J.nose[0], -(J.nose[1] - 0.015) * aspect, 0)), (k) => (J[k] ? 1 : 0.2))
  return build(at, see)
}
// The figure, as the camera really sees it, perspective included.
export function fromFigure(P, rest, camera) {
  const map = { shL: 'upperArmL', shR: 'upperArmR', elL: 'foreArmL', elR: 'foreArmR', wrL: 'handL', wrR: 'handR', hipL: 'thighL', hipR: 'thighR', knL: 'shinL', knR: 'shinR', anL: 'footL', anR: 'footR' }
  const T = boneTurns(P, rest), side = new THREE.Vector3(1, 0, 0).applyQuaternion(T.head), fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(T.head)
  const ear = P.head.clone().lerp(P.headEnd, 0.4), up = P.headEnd.clone().sub(P.head).normalize()
  const world = (k) => (k === 'nose' ? ear.clone().addScaledVector(fwd, 1.1).addScaledVector(up, -0.15) : k === 'earL' ? ear.clone().addScaledVector(side, 0.75) : k === 'earR' ? ear.clone().addScaledVector(side, -0.75) : P[map[k]].clone())
  const [at3] = joints((k) => world(k).applyMatrix4(camera.matrixWorldInverse), () => 1)
  const [at2] = joints((k) => { const p = world(k).project(camera); return new THREE.Vector3(p.x * camera.aspect, p.y, 0) }, () => 1)
  return PARTS.map(([, a, b]) => {
    const flat = at2(b).sub(at2(a)), deep = at3(b).sub(at3(a)), L = deep.length() || 1, z = deep.z / L, r = Math.sqrt(Math.max(0, 1 - z * z)), l = flat.length()
    return { d: l > 1e-6 ? new THREE.Vector3((flat.x / l) * r, (flat.y / l) * r, z) : deep.divideScalar(L), v: 1 }
  })
}

const swap = (s) => s.replace(/([LR])$/, (m) => (m === 'L' ? 'R' : 'L'))
const SWAP = PARTS.map(([, a, b], i) => (i === 1 || i === 2 ? i : PARTS.findIndex(([, x, y]) => x === swap(a) && y === swap(b))))
export const mirror = (D) => SWAP.map((j, i) => {
  const { d, v } = D[j]
  // Hip and shoulder lines run right to left, so mirroring also reverses them.
  return i === 1 || i === 2 ? { d: new THREE.Vector3(d.x, -d.y, -d.z), v } : { d: new THREE.Vector3(-d.x, d.y, d.z), v }
})

const angle = (a, b, mode, c = 1, s = 0) => {
  if (mode === 'flat') {
    const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y)
    if (lb < 0.25) return 35 // pointing at the viewer: its drawn angle means little
    return Math.acos(THREE.MathUtils.clamp((a.x * b.x + a.y * b.y) / (la * lb || 1), -1, 1)) * DEG
  }
  const bx = b.x * c + b.z * s, bz = b.z * c - b.x * s, k = mode === 'turn' ? 1 : DEPTH
  const la = Math.hypot(a.x, a.y, a.z * k), lb = Math.hypot(bx, b.y, bz * k)
  return Math.acos(THREE.MathUtils.clamp((a.x * bx + a.y * b.y + a.z * bz * k * k) / (la * lb || 1), -1, 1)) * DEG
}
// How unusual each limb of the query is in this library. A raised arm is rare, so it decides the match.
export function rarity(A, library, flat) {
  return PARTS.map((_, i) => {
    let near = 0, n = 0
    for (const D of library) { if (D[i].v < SEEN) continue; n++; if (angle(A[i].d, D[i].d, flat ? 'flat' : 'view') < 28) near++ }
    return n ? THREE.MathUtils.clamp(Math.log((n + 4) / (near + 4)) + 0.45, 0.45, 2.6) : 1
  })
}
function score(A, B, w, mode, yaw = 0, rare) {
  const c = Math.cos(yaw), s = Math.sin(yaw), e = new Array(N)
  let sum = 0, tot = 0, worst = 0, must = 0, big = 0, shown = 0
  for (let i = 0; i < N; i++) {
    const a = Math.min(120, angle(A[i].d, B[i].d, mode, c, s)), v = B[i].v
    // A limb that is not shown cannot count as a match.
    // The rarer the limb, the less an unseen one is worth: it is probably not doing this.
    const unseen = HIDDEN + (rare ? THREE.MathUtils.clamp(rare[i] - 0.7, 0, 1) * 40 : 0)
    e[i] = v >= SEEN ? a : unseen + (a - unseen) * (v / SEEN) * 0.35
    if (PARTS[i][4] && w[i]) { big++; if (v >= SEEN) shown++ }
    if (!w[i]) continue
    sum += w[i] * e[i] * e[i]; tot += w[i]
    // A limb that makes this pose unusual has to be there.
    if (PARTS[i][4] && rare) must = Math.max(must, Math.max(0, e[i] - 32) * Math.max(0, rare[i] - 0.8))
    if (PARTS[i][4]) worst = Math.max(worst, e[i] * Math.min(1, 0.55 + w[i] / 5))
  }
  const rms = tot ? Math.sqrt(sum / tot) : 90
  return { d: rms * 0.65 + worst * 0.35 + must * 0.9 + (big && shown / big < 0.55 ? 45 : 0), rms, e }
}
export function weigh(areas, rare) { return PARTS.map(([a, , , base], i) => base * areas[a] * rare[i]) }
export function compare(A, B, w, { cam = 1, flat = false, rare } = {}) {
  const run = (D) => {
    const seen = score(A, D, w, flat ? 'flat' : 'view', 0, rare)
    if (flat || cam >= 0.99) return seen
    let best = seen
    for (let i = 1; i < 24; i++) { const t = score(A, D, w, 'turn', (i / 24) * Math.PI * 2, rare); if (t.d < best.d) best = t }
    return { ...(cam > 0.5 ? seen : best), d: seen.d * cam + best.d * (1 - cam) }
  }
  const one = run(B), M = mirror(B), two = run(M)
  return two.d + 1.5 < one.d ? { ...two, flip: true, D: M } : { ...one, flip: false, D: B }
}
// Labels follow the worst visible limb, so one wrong arm can never be "Close".
export function grade(r, areas, rare) {
  let worst = 0, hidden = 0, lost = false
  PARTS.forEach(([a, , , , big], i) => {
    if (!big || !areas[a]) return
    if (r.D[i].v < SEEN) { hidden++; if (rare[i] > 1) lost = true }
    else worst = Math.max(worst, r.e[i] * (areas[a] > 1 ? 1.25 : 1))
  })
  if (worst <= 35 && r.rms <= 24 && hidden === 0) return 'Close'
  if (worst <= 55 && r.rms <= 38 && hidden <= 4 && !lost) return 'Similar'
  return 'Loose'
}
export function explain(r) {
  const out = {}
  PARTS.forEach(([a, , , , big], i) => { if (big) (out[a] ??= []).push(r.D[i].v < SEEN ? null : r.e[i]) })
  return Object.fromEntries(Object.entries(out).map(([k, l]) => { const s = l.filter((x) => x != null); return [k, s.length ? `${Math.round(Math.max(...s))}° off` : 'hidden'] }))
}
// Two photos of the same shoot in nearly the same pose.
export const twins = (A, B, limit = 16) => { let s = 0; for (let i = 0; i < N; i++) s += angle(A[i].d, B[i].d, 'view') ** 2; return Math.sqrt(s / N) < limit }
