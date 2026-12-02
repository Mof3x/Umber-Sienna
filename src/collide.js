// Keeps limbs out of the body. The body's thickness is measured from the real meshes, not guessed.
import * as THREE from 'three'
import { AIM, SIDES, boneTurns, reach } from './pose.js'

const ROWS = 14, TURNS = 20
const SOLID = ['pelvis', 'spine', 'chest', 'neck', 'head', 'thighL', 'thighR', 'shinL', 'shinR']
const UP = new THREE.Vector3(0, 1, 0)

// For each bone: how far the surface is from its axis, by height along it and direction around it.
export function measure(bodies, rest) {
  const V = {}, thick = {}
  const axis = {}, x = {}, z = {}
  const all = [...SOLID, ...SIDES.flatMap((s) => ['upperArm', 'foreArm', 'hand', 'foot'].map((k) => k + s))]
  for (const j of all) {
    axis[j] = /^(pelvis|spine|chest)$/.test(j) ? UP.clone() : rest[AIM[j]].clone().sub(rest[j]).normalize()
    x[j] = new THREE.Vector3(1, 0, 0).addScaledVector(axis[j], -axis[j].x)
    if (x[j].lengthSq() < 0.05) x[j].set(0, 0, 1).addScaledVector(axis[j], -axis[j].z)
    x[j].normalize()
    z[j] = new THREE.Vector3().crossVectors(x[j], axis[j])
    V[j] = { lo: Infinity, hi: -Infinity, r: new Float32Array(ROWS * TURNS), pts: [] }
  }
  const p = new THREE.Vector3()
  for (const b of bodies) {
    // Each body is read in its own rest pose, relative to its own joints.
    const ax = (j) => (/^(pelvis|spine|chest)$/.test(j) ? UP : b.rest[AIM[j]].clone().sub(b.rest[j]).normalize())
    const turn = Object.fromEntries(all.map((j) => [j, new THREE.Quaternion().setFromUnitVectors(ax(j), axis[j])]))
    for (const m of b.meshes) {
      if (!m.isSkinnedMesh) continue
      const g = m.geometry.attributes
      for (let i = 0; i < g.position.count; i++) {
        let best = 0
        for (let k = 1; k < 4; k++) if (g.skinWeight.getComponent(i, k) > g.skinWeight.getComponent(i, best)) best = k
        const j = m.skeleton.bones[g.skinIndex.getComponent(i, best)].name
        if (!V[j]) continue
        p.fromBufferAttribute(g.position, i).applyMatrix4(m.matrixWorld).sub(b.rest[j]).applyQuaternion(turn[j])
        V[j].pts.push(p.dot(axis[j]), p.dot(x[j]), p.dot(z[j]))
        V[j].lo = Math.min(V[j].lo, p.dot(axis[j])); V[j].hi = Math.max(V[j].hi, p.dot(axis[j]))
      }
    }
  }
  for (const j of all) {
    const t = V[j], h = t.hi - t.lo || 1, sorted = []
    for (let i = 0; i < t.pts.length; i += 3) {
      const row = Math.min(ROWS - 1, Math.floor(((t.pts[i] - t.lo) / h) * ROWS)), a = Math.atan2(t.pts[i + 2], t.pts[i + 1]), col = ((Math.floor(((a + Math.PI) / (2 * Math.PI)) * TURNS) % TURNS) + TURNS) % TURNS
      const r = Math.hypot(t.pts[i + 1], t.pts[i + 2]), k = row * TURNS + col
      t.r[k] = Math.max(t.r[k], r); sorted.push(r)
    }
    // Fill gaps from neighbours, twice round.
    for (let pass = 0; pass < TURNS; pass++) for (let k = 0; k < t.r.length; k++) if (!t.r[k]) {
      const row = Math.floor(k / TURNS), col = k % TURNS, n = [t.r[row * TURNS + ((col + 1) % TURNS)], t.r[row * TURNS + ((col + TURNS - 1) % TURNS)]].filter(Boolean)
      if (n.length) t.r[k] = n.reduce((s, v) => s + v, 0) / n.length
    }
    sorted.sort((a, b) => a - b)
    thick[j] = sorted[Math.floor(sorted.length * 0.6)] ?? 0.3
    delete t.pts
  }
  return { V, thick, axis, x, z }
}

const inv = new THREE.Quaternion(), q = new THREE.Vector3()
// How deep a point (with its own radius) is inside one bone's flesh, and which way is out.
function depth(M, T, P, j, point, own) {
  const t = M.V[j]
  q.copy(point).sub(P[j]).applyQuaternion(inv.copy(T[j]).invert())
  const y = q.dot(M.axis[j]), a = q.dot(M.x[j]), b = q.dot(M.z[j]), r = Math.hypot(a, b)
  if (y < t.lo || y > t.hi) return null
  const row = ((y - t.lo) / (t.hi - t.lo)) * ROWS - 0.5, r0 = Math.max(0, Math.floor(row)), r1 = Math.min(ROWS - 1, r0 + 1), f = THREE.MathUtils.clamp(row - r0, 0, 1)
  const col = ((Math.atan2(b, a) + Math.PI) / (2 * Math.PI)) * TURNS - 0.5, c0 = ((Math.floor(col) % TURNS) + TURNS) % TURNS, c1 = (c0 + 1) % TURNS, g = col - Math.floor(col)
  const at = (R, C) => t.r[R * TURNS + C]
  const wall = (at(r0, c0) * (1 - g) + at(r0, c1) * g) * (1 - f) + (at(r1, c0) * (1 - g) + at(r1, c1) * g) * f
  const in_ = wall + own - r
  if (in_ <= 0) return null
  const out = new THREE.Vector3()
  if (r > 0.02) out.addScaledVector(M.x[j], a / r).addScaledVector(M.z[j], b / r)
  else out.copy(M.x[j])
  return { in: in_, out: out.applyQuaternion(T[j]) }
}
const ARM_WALLS = ['pelvis', 'spine', 'chest', 'neck', 'head', 'thighL', 'thighR', 'shinL', 'shinR']
const samples = (P, a, b, list) => list.map((t) => [P[a].clone().lerp(P[b], t), t])

// Every contact for one limb: where, how deep, which way out.
function touches(P, M, T, limb) {
  const s = limb.at(-1), found = []
  const check = (pts, own, walls, where) => { for (const [p, t] of pts) for (const j of walls) { const d = depth(M, T, P, j, p, own); if (d) found.push({ ...d, t, where, wall: j }) } }
  if (limb.startsWith('arm')) {
    check(samples(P, 'upperArm' + s, 'foreArm' + s, [0.6, 0.85, 1]), M.thick['upperArm' + s] * 0.75, ['chest', 'spine', 'pelvis', 'head'], 'elbow')
    check(samples(P, 'foreArm' + s, 'hand' + s, [0.3, 0.6, 0.85, 1]), M.thick['foreArm' + s] * 0.8, ARM_WALLS, 'wrist')
    check(samples(P, 'hand' + s, 'handEnd' + s, [0.5, 1, 1.6]), 0.2, ARM_WALLS, 'hand')
  } else {
    const o = s === 'L' ? 'R' : 'L'
    check(samples(P, 'thigh' + s, 'shin' + s, [0.55, 0.8, 1]), M.thick['thigh' + s] * 0.6, ['thigh' + o, 'shin' + o, 'chest', 'spine'], 'knee')
    check(samples(P, 'shin' + s, 'foot' + s, [0.35, 0.65, 1]), M.thick['shin' + s] * 0.75, ['thigh' + o, 'shin' + o, 'pelvis', 'spine', 'chest'], 'ankle')
    check(samples(P, 'foot' + s, 'footEnd' + s, [0.6]), 0.3, ['shin' + o, 'thigh' + o], 'ankle')
  }
  return found
}
export function worstTouch(P, M, rest, limbs = ['armL', 'armR', 'legL', 'legR']) {
  const T = boneTurns(P, rest)
  return limbs.map((l) => [l, Math.max(0, ...touches(P, M, T, l).map((t) => t.in))])
}
// Push limbs out until nothing overlaps by more than flesh would give.
export function collide(P, M, rest, limbs = ['legL', 'legR', 'armL', 'armR'], held = new Set(), axis = null) {
  const GIVE = 0.06
  for (let it = 0; it < 36; it++) {
    let moved = false
    for (const limb of limbs) {
      const s = limb.at(-1), arm = limb.startsWith('arm'), [A, B, C] = arm ? ['upperArm' + s, 'foreArm' + s, 'hand' + s] : ['thigh' + s, 'shin' + s, 'foot' + s]
      const hit = touches(P, M, boneTurns(P, rest), limb).filter((t) => t.in > GIVE).sort((a, b) => b.in - a.in)[0]
      if (!hit) continue
      moved = true
      let step = Math.min(0.5, (hit.in - GIVE * 0.5) * 0.7), way = hit.out.clone()
      // From a photo, depth is the guessed direction, so move along it and keep the picture's outline.
      if (axis && it < 24) { const along = way.dot(axis); way = axis.clone().multiplyScalar(along < 0 ? -1 : 1); step = Math.min(0.5, step / Math.max(0.35, Math.abs(along))) }
      const push = way.multiplyScalar(step)
      if (held.has(C)) {
        // The end stays put: only the knee or elbow gives way.
        if (it > 20) continue
        const E = (arm ? 'handEnd' : 'footEnd') + s, at = P[C].clone(), tip = P[E].clone().sub(at)
        P[B].add(push)
        reach(P, A, B, C, at, rest)
        P[E].copy(P[C]).add(tip)
        continue
      }
      if (hit.where === 'elbow' || hit.where === 'knee') {
        // Swing the whole limb from its root.
        const was = P[B].clone(), to = was.clone().add(push), k = new THREE.Quaternion().setFromUnitVectors(was.sub(P[A]).normalize(), to.sub(P[A]).normalize())
        for (const j of arm ? [B, C, 'handEnd' + s] : [B, C, 'footEnd' + s]) P[j].sub(P[A]).applyQuaternion(k).add(P[A])
      } else if (hit.where === 'hand' && hit.t > 0.4 && it % 2) {
        // Bend the hand away first, as a real one would.
        const E = 'handEnd' + s, len = rest[E].distanceTo(rest[C])
        P[E].add(push).sub(P[C]).setLength(len).add(P[C])
      } else reach(P, A, B, C, P[C].clone().add(push), rest)
    }
    if (!moved) return true
  }
  return false
}
