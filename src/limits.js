// What a body can and cannot do. Every check returns how far past the limit a pose is (0 = fine).
import * as THREE from 'three'
import { SIDES } from './pose.js'

const DEG = 180 / Math.PI
const over = (v, lo, hi) => Math.max(0, lo - v, v - hi)
const dir = (P, a, b) => P[b].clone().sub(P[a]).normalize()

export function hipFrame(P) {
  const X = dir(P, 'thighR', 'thighL'), up = dir(P, 'pelvis', 'chest'), Z = new THREE.Vector3().crossVectors(X, up).normalize()
  return { X, Y: new THREE.Vector3().crossVectors(Z, X), Z, up }
}
export function centre(P) {
  const mid = (a, b, t = 0.5) => P[a].clone().lerp(P[b], t), out = new THREE.Vector3()
  const parts = [[mid('pelvis', 'neck', 0.45), 0.5], [mid('head', 'headEnd'), 0.08]]
  for (const s of SIDES) parts.push([mid('upperArm' + s, 'foreArm' + s), 0.028], [mid('foreArm' + s, 'hand' + s), 0.022], [mid('thigh' + s, 'shin' + s, 0.45), 0.11], [mid('shin' + s, 'foot' + s, 0.45), 0.05])
  let w = 0
  for (const [p, k] of parts) { out.addScaledVector(p, k); w += k }
  return out.divideScalar(w)
}
// How far the centre of weight is outside the feet, seen from above. 0 when anything else could be supporting the body.
export function imbalance(P) {
  if (P.pelvis.y < 3) return 0
  const down = SIDES.filter((s) => P['foot' + s].y < 1.5)
  if (!down.length || SIDES.some((s) => P['hand' + s].y < 1)) return 0
  const c = centre(P), pts = down.flatMap((s) => [P['foot' + s], P['footEnd' + s]]).map((p) => new THREE.Vector2(p.x, p.z)), q = new THREE.Vector2(c.x, c.z)
  let best = Infinity
  // Inside the shape between the feet counts as balanced: test the nearest point of every span.
  for (let i = 0; i < pts.length; i++) for (let j = i; j < pts.length; j++) for (let t = 0; t <= 1; t += 0.125) best = Math.min(best, q.distanceTo(pts[i].clone().lerp(pts[j], t)))
  return Math.max(0, best - 0.55)
}
export function ankleStrain(P, s) {
  const a = dir(P, 'shin' + s, 'foot' + s).angleTo(dir(P, 'foot' + s, 'footEnd' + s)) * DEG
  return over(a, 8, 100) // about 40 degrees of bend, 50 of point
}
export function strain(P, { balance = false } = {}) {
  let t = 0
  const { X, Y, Z } = hipFrame(P)
  // Trunk: hips and shoulders against the spine, and against each other.
  const spine = dir(P, 'pelvis', 'neck'), ribs = dir(P, 'upperArmR', 'upperArmL'), chest = dir(P, 'chest', 'neck'), low = dir(P, 'pelvis', 'chest')
  t += over(Math.abs(90 - X.angleTo(spine) * DEG), 0, 13) * 2
  t += over(Math.abs(90 - ribs.angleTo(chest) * DEG), 0, 16) * 2
  t += over(X.angleTo(ribs) * DEG, 0, 48)
  t += over(low.angleTo(chest) * DEG, 0, 42)
  t += over(chest.angleTo(dir(P, 'neck', 'headEnd')) * DEG, 0, 68)
  for (const s of SIDES) {
    const out = X.clone().multiplyScalar(s === 'L' ? 1 : -1), th = dir(P, 'thigh' + s, 'shin' + s), sh = dir(P, 'shin' + s, 'foot' + s)
    const f = th.dot(Z), d = -th.dot(Y), o = th.dot(out)
    const flex = Math.atan2(f, d) * DEG, spread = Math.asin(THREE.MathUtils.clamp(o, -1, 1)) * DEG
    // Hip: forward 130, back 28, out 60 (more when bent), across 28.
    if (Math.abs(spread) < 70) t += over(flex, -28, 130)
    t += over(spread, -28, 58 + Math.max(0, Math.min(25, flex * 0.4)))
    const knee = th.angleTo(sh) * DEG
    t += over(knee, 0, 155)
    // The knee may only fold backward, with the leg turned as far as a hip can turn.
    if (knee > 18) t += over(new THREE.Vector3().crossVectors(th, sh).normalize().angleTo(X) * DEG, 0, flex > 45 ? 92 : 58)
    t += ankleStrain(P, s)
    t += over(dir(P, 'upperArm' + s, 'foreArm' + s).angleTo(dir(P, 'foreArm' + s, 'hand' + s)) * DEG, 0, 152)
    t += over(dir(P, 'foreArm' + s, 'hand' + s).angleTo(dir(P, 'hand' + s, 'handEnd' + s)) * DEG, 0, 85)
  }
  if (balance) t += imbalance(P) * 30
  return t
}
