// Your ratings: they move rated photos at once, and slowly teach which limbs matter to you.
import * as THREE from 'three'
import { PARTS } from './match.js'

export const LEVELS = [['Wrong', 0], ['So-so', 1], ['Close', 2], ['Exact', 3]]
const KIND = PARTS.map(([a], i) => (a === 'torso' ? (i ? 'lines' : 'torso') : a === 'head' ? 'head' : a.startsWith('arm') ? (i % 2 ? 'upperArm' : 'foreArm') : i % 2 ? 'thigh' : 'shin'))
const KINDS = ['torso', 'lines', 'head', 'upperArm', 'foreArm', 'thigh', 'shin']
export const packQuery = (A) => A.map((x) => x.d.toArray().map((v) => Math.round(v * 100) / 100))
// Average angle between a stored query and the current one.
const same = (Q, A) => { let s = 0; for (let i = 0; i < A.length; i++) s += Math.acos(THREE.MathUtils.clamp(A[i].d.x * Q[i][0] + A[i].d.y * Q[i][1] + A[i].d.z * Q[i][2], -1, 1)) ** 2; return (Math.sqrt(s / A.length) * 180) / Math.PI }

export function rate(list, A, hit, level, flat) {
  const q = packQuery(A), old = list.findIndex((r) => r.id === hit.p.id && same(r.q, A) < 6)
  if (old >= 0) list.splice(old, 1)
  if (level != null) list.push({ q, id: hit.p.id, flip: hit.flip, level, e: hit.e.map((x) => Math.round(x)), w: hit.w.map((x) => Math.round(x * 100) / 100), label: hit.label, flat: !!flat, at: Date.now() })
}
export const find = (list, A, id) => list.find((r) => r.id === id && same(r.q, A) < 6)?.level ?? null
// Nudge for photos you have rated for this pose or one close to it.
export function nudges(list, A) {
  const out = new Map()
  for (const r of list) {
    const s = same(r.q, A)
    if (s > 22) continue
    const k = 1 - s / 22, o = out.get(r.id) ?? { n: 0, s: 0 }
    o.n += k; o.s += k * r.level
    out.set(r.id, o)
  }
  for (const [id, o] of out) out.set(id, { level: o.s / o.n, k: Math.min(1, o.n) })
  return out
}
// Fit one multiplier per kind of limb so predicted distance follows your ratings. Stays near 1 until you have rated plenty.
export function learn(list) {
  const m = Object.fromEntries(KINDS.map((k) => [k, 1]))
  const use = list.filter((r) => !r.flat && r.e?.length === PARTS.length)
  if (use.length < 20) return { m, n: use.length }
  const want = use.map((r) => [62, 42, 24, 12][r.level])
  const X = use.map((r) => KINDS.map((k) => { let s = 0; KIND.forEach((x, i) => { if (x === k) s += r.w[i] * r.e[i] ** 2 }); return s })), W = use.map((r) => KINDS.map((k) => { let s = 0; KIND.forEach((x, i) => { if (x === k) s += r.w[i] }); return s }))
  const loss = (v) => use.reduce((t, _, n) => { let a = 0, b = 0; for (let i = 0; i < v.length; i++) { a += v[i] * X[n][i]; b += v[i] * W[n][i] } return t + ((Math.sqrt(a / (b || 1)) - want[n]) / 25) ** 2 }, 0) / use.length + (4 / use.length) * v.reduce((t, x) => t + Math.log(x) ** 2, 0)
  let v = KINDS.map(() => 1), best = loss(v)
  for (let step = 0.3; step > 0.02; step *= 0.7) for (let turn = 0; turn < 6; turn++) for (let i = 0; i < v.length; i++) for (const f of [1 + step, 1 / (1 + step)]) {
    const t = [...v]; t[i] = Math.min(2.5, Math.max(0.4, t[i] * f))
    const l = loss(t)
    if (l < best) { best = l; v = t }
  }
  KINDS.forEach((k, i) => (m[k] = v[i]))
  return { m, n: use.length }
}
export const multipliers = (m) => KIND.map((k) => m[k])
export function report(list) {
  const said = { Close: [0, 0], Similar: [0, 0], Loose: [0, 0] }
  for (const r of list) { const s = said[r.label]; if (!s) continue; s[1]++; if (r.label === 'Close' ? r.level >= 2 : r.label === 'Similar' ? r.level >= 1 : r.level <= 1) s[0]++ }
  return Object.entries(said).filter(([, s]) => s[1]).map(([k, s]) => `${k}: you agreed with ${s[0]} of ${s[1]}`).join('. ')
}
