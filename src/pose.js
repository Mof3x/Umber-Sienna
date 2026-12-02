// Poses as joint positions, how they bend, and how they are compared.
import * as THREE from 'three'
const V = (a) => new THREE.Vector3(...a)

// ---- rest figure, in stage units (filled from the rig at load)
export const SIDES = ['L', 'R']
export const PARENT = { spine: 'pelvis', chest: 'spine', neck: 'chest', head: 'neck', headEnd: 'head' }
for (const s of SIDES) Object.assign(PARENT, { ['upperArm' + s]: 'chest', ['foreArm' + s]: 'upperArm' + s, ['hand' + s]: 'foreArm' + s, ['handEnd' + s]: 'hand' + s, ['thigh' + s]: 'pelvis', ['shin' + s]: 'thigh' + s, ['foot' + s]: 'shin' + s, ['footEnd' + s]: 'foot' + s })
export const JOINTS = ['pelvis', ...Object.keys(PARENT)]
export const children = (j) => JOINTS.filter((k) => PARENT[k] === j)
export const below = (j) => [j, ...children(j).flatMap(below)]
export const copy = (P) => Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.clone()]))
export const pack = (P) => Object.fromEntries(Object.entries(P).map(([k, v]) => [k, v.toArray().map((x) => Math.round(x * 1000) / 1000)]))
export const unpack = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, V(v)]))

export function rotateAbout(P, joints, centre, q) {
  for (const j of joints) P[j].sub(centre).applyQuaternion(q).add(centre)
}
// Two-bone reach: end goes to the target as far as it can, the middle keeps its bend side.
export function reach(P, a, b, c, target, rest) {
  const l1 = rest[a].distanceTo(rest[b]), l2 = rest[b].distanceTo(rest[c])
  const ab = target.clone().sub(P[a]), d = THREE.MathUtils.clamp(ab.length(), Math.abs(l1 - l2) + 0.35, (l1 + l2) * 0.999)
  const dir = ab.lengthSq() < 1e-8 ? P[c].clone().sub(P[a]).normalize() : ab.normalize()
  const pole = P[b].clone().sub(P[a])
  pole.addScaledVector(dir, -pole.dot(dir))
  if (pole.lengthSq() < 1e-4) pole.copy(bendHint(P, b)).addScaledVector(dir, -bendHint(P, b).dot(dir))
  if (pole.lengthSq() < 1e-6) pole.set(dir.y, dir.z, dir.x).addScaledVector(dir, -pole.dot(dir))
  pole.normalize()
  const x = (d * d + l1 * l1 - l2 * l2) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - x * x))
  const oldDir = P[c].clone().sub(P[b]).normalize(), moved = below(c).filter((j) => j !== c), from = P[c].clone()
  P[b].copy(P[a]).addScaledVector(dir, x).addScaledVector(pole, h)
  P[c].copy(P[a]).addScaledVector(dir, d)
  const q = new THREE.Quaternion().setFromUnitVectors(oldDir, P[c].clone().sub(P[b]).normalize())
  for (const j of moved) P[j].sub(from).applyQuaternion(q).add(P[c])
}
const bendHint = (P, j) => (j.startsWith('shin') ? facing(P) : facing(P).negate())
export function facing(P) {
  return new THREE.Vector3().crossVectors(P.thighL.clone().sub(P.thighR), P.chest.clone().sub(P.pelvis)).normalize()
}
// Elbows and knees only fold one way.
export function limitHinges(P, rest) {
  const pf = facing(P)
  for (const s of SIDES) {
    const a = P['thigh' + s], b = P['shin' + s], c = P['foot' + s]
    const mid = a.clone().lerp(c, 0.5), out = b.clone().sub(mid), side = P.thighL.clone().sub(P.thighR).normalize()
    const limb = c.clone().sub(a).normalize(), fwd = new THREE.Vector3().crossVectors(side, limb).negate()
    if (fwd.dot(pf) < -0.2 && limb.y < 0) fwd.negate()
    const back = out.dot(fwd)
    if (back < -0.15 && out.length() > 0.2) {
      const keep = out.addScaledVector(fwd, -back)
      const l1 = rest['thigh' + s].distanceTo(rest['shin' + s]), half = a.distanceTo(c) / 2, h = Math.sqrt(Math.max(0, l1 * l1 - half * half))
      b.copy(mid).addScaledVector(keep.lengthSq() > 1e-4 ? keep.addScaledVector(fwd, 0.3).normalize() : fwd, h)
    }
  }
}

// ---- driving a skinned body from joint positions
export const AIM = { spine: 'chest', chest: 'neck', neck: 'head', head: 'headEnd' }
for (const s of SIDES) for (const [k, t] of [['upperArm', 'foreArm'], ['foreArm', 'hand'], ['hand', 'handEnd'], ['thigh', 'shin'], ['shin', 'foot'], ['foot', 'footEnd']]) AIM[k + s] = t + s
const frame = (across, up) => {
  const x = across.clone().normalize(), z = new THREE.Vector3().crossVectors(x, up).normalize(), y = new THREE.Vector3().crossVectors(z, x)
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
}
export function boneTurns(P, rest) {
  const d = (Q, a, b) => Q[b].clone().sub(Q[a])
  const hips = (Q) => frame(d(Q, 'thighR', 'thighL'), d(Q, 'pelvis', 'chest')), ribs = (Q) => frame(d(Q, 'upperArmR', 'upperArmL'), d(Q, 'chest', 'neck'))
  const T = {}
  T.pelvis = hips(P).multiply(hips(rest).invert())
  T.chest = ribs(P).multiply(ribs(rest).invert())
  T.spine = T.pelvis.clone().slerp(T.chest, 0.5)
  for (const j of ['neck', 'head', ...SIDES.flatMap((s) => ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot'].map((k) => k + s))]) {
    const base = T[PARENT[j]], from = d(rest, j, AIM[j]).normalize().applyQuaternion(base), to = d(P, j, AIM[j]).normalize()
    T[j] = new THREE.Quaternion().setFromUnitVectors(from, to).multiply(base)
  }
  if (P.headTurn) T.head.copy(P.headTurn)
  return T
}

// ---- photo landmarks -> joints. MediaPipe: x right, y down, z away from the viewer.
export const LM = { nose: 0, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16, ixL: 19, ixR: 20, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, toL: 31, toR: 32 }
export const lmAt = (lm, k) => new THREE.Vector3(lm[LM[k]][0], -lm[LM[k]][1], -lm[LM[k]][2])
export function poseFromLandmarks(lm, rest) {
  const a = (k) => lmAt(lm, k), mid = (x, y) => a(x).add(a(y)).multiplyScalar(0.5)
  const P = copy(rest), hip = mid('hipL', 'hipR'), sh = mid('shL', 'shR')
  const put = (j, from, dir) => P[j].copy(P[from]).addScaledVector(dir.clone().normalize(), rest[j].distanceTo(rest[from]))
  const up = sh.clone().sub(hip).normalize()
  // Trunk: turn whole rest blocks to the photo's hip and shoulder lines.
  const hipQ = frame(a('hipL').sub(a('hipR')), up), ribQ = frame(a('shL').sub(a('shR')), up)
  const rh = frame(rest.thighL.clone().sub(rest.thighR), rest.chest.clone().sub(rest.pelvis)), rr = frame(rest.upperArmL.clone().sub(rest.upperArmR), rest.neck.clone().sub(rest.chest))
  const hq = hipQ.multiply(rh.invert()), rq = ribQ.multiply(rr.invert())
  for (const j of ['spine', 'chest', 'thighL', 'thighR']) P[j].copy(rest[j]).sub(rest.pelvis).applyQuaternion(hq).add(P.pelvis)
  for (const j of ['neck', 'upperArmL', 'upperArmR']) P[j].copy(rest[j]).sub(rest.chest).applyQuaternion(rq).add(P.chest)
  const ears = mid('earL', 'earR')
  put('head', 'neck', ears.clone().sub(sh))
  const earLine = a('earL').sub(a('earR')), face = a('nose').sub(ears), hUp = new THREE.Vector3().crossVectors(face, earLine).normalize()
  put('headEnd', 'head', hUp.lengthSq() > 0.1 && hUp.dot(up) > -0.2 ? hUp : up)
  for (const s of SIDES) {
    put('foreArm' + s, 'upperArm' + s, a('el' + s).sub(a('sh' + s)))
    put('hand' + s, 'foreArm' + s, a('wr' + s).sub(a('el' + s)))
    put('handEnd' + s, 'hand' + s, a('ix' + s).sub(a('wr' + s)))
    put('shin' + s, 'thigh' + s, a('kn' + s).sub(a('hip' + s)))
    put('foot' + s, 'shin' + s, a('an' + s).sub(a('kn' + s)))
    put('footEnd' + s, 'foot' + s, a('to' + s).sub(a('an' + s)))
  }
  toFloor(P)
  return P
}
export function toFloor(P) {
  const low = Math.min(...Object.values(P).filter((v) => v.isVector3).map((v) => v.y))
  for (const j of JOINTS) P[j].y += 0.15 - low
}

export const AREAS = { torso: 'Torso', head: 'Head', armL: 'Left arm', armR: 'Right arm', legL: 'Left leg', legR: 'Right leg' }
export const isFull = (im) => [25, 26].every((k) => im[k][2] > 0.4 && im[k][1] < 1.03) && [27, 28].some((k) => im[k][2] > 0.3 && im[k][1] < 1.05)

// ---- starter poses, built by turning limbs from rest (degrees; x bends forward, z to the side, y twists)
const E = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180, 'YXZ'))
export function makePose(rest, turns = {}) {
  const P = copy(rest)
  // Arms start relaxed at the sides.
  const all = { upperArmL: [0, 0, -27], upperArmR: [0, 0, 27], ...turns }
  // Each turn happens in its parent's frame, so limbs follow the body.
  const Q = {}
  for (const j of ['pelvis', 'spine', 'chest', 'neck', 'head', ...SIDES.flatMap((s) => ['upperArm', 'foreArm', 'hand', 'thigh', 'shin', 'foot'].map((k) => k + s))]) {
    const base = PARENT[j] ? Q[PARENT[j]] : new THREE.Quaternion(), turn = all[j] ? E(...all[j]) : new THREE.Quaternion()
    Q[j] = base.clone().multiply(turn)
    if (all[j]) rotateAbout(P, below(j).filter((k) => k !== j), P[j].clone(), base.clone().multiply(turn).multiply(base.clone().invert()))
  }
  // Hands can be placed: [joint it is near, offset, where the elbow points].
  for (const s of SIDES) {
    const t = turns['to' + s]
    if (!t) continue
    const flip = new THREE.Vector3(s === 'L' ? 1 : -1, 1, 1), goal = P[t[0].replace('*', s)].clone().add(V(t[1]).multiply(flip)), arm = 'upperArm' + s, el = 'foreArm' + s, ha = 'hand' + s
    P[el].copy(P[arm]).addScaledVector(V(t[2]).multiply(flip).normalize(), rest[arm].distanceTo(rest[el]))
    reach(P, arm, el, ha, goal, rest)
    const aim = t[3] ? V(t[3]).multiply(flip).normalize() : P[ha].clone().sub(P[el]).normalize()
    P['handEnd' + s].copy(P[ha]).addScaledVector(aim, rest[ha].distanceTo(rest['handEnd' + s]))
  }
  toFloor(P)
  return P
}
// Attitude words carry over from the app's own small vocabulary.
export const STARTERS = [
  ['Neutral', 'Turnaround', 'neutral stand standing calm plain', {}],
  ['A-pose', 'Turnaround', 'a-pose rest', { upperArmL: [0, 0, 0], upperArmR: [0, 0, 0] }],
  ['T-pose', 'Turnaround', 't-pose arms out', { upperArmL: [0, 0, 48], upperArmR: [0, 0, -48] }],
  ['Walk', 'Turnaround', 'walk walking stride step', { thighL: [-28, 0, 0], thighR: [22, 0, 0], shinR: [22, 0, 0], upperArmL: [24, 0, -40], upperArmR: [-24, 0, 40], foreArmR: [-18, 0, 0] }],
  ['Weight on one leg', 'Attitude', 'contrapposto relaxed hip casual standing', { pelvis: [0, 0, 5], chest: [0, 0, -9], thighL: [-8, 0, 2], shinL: [16, 0, 0], thighR: [0, 0, -6], foreArmR: [-40, 0, 0] }],
  ['Confident', 'Attitude', 'confident proud heroic strong power hips', { chest: [-5, 0, 0], head: [-4, 0, 0], thighL: [0, 0, 7], thighR: [0, 0, -7], toL: ['pelvis', [1.95, 0.7, 0.15], [1, -0.2, -0.45], [-0.5, -0.5, 0.7]], toR: ['pelvis', [1.95, 0.7, 0.15], [1, -0.2, -0.45], [-0.5, -0.5, 0.7]] }],
  ['Tired', 'Attitude', 'tired exhausted slumped sad weary', { chest: [26, 0, 0], neck: [18, 0, 0], head: [14, 0, 0], upperArmL: [-12, 0, -40], upperArmR: [-12, 0, 40], shinL: [12, 0, 0], thighL: [-10, 0, 0] }],
  ['Shy', 'Attitude', 'shy nervous closed timid', { chest: [10, 8, 0], head: [16, -14, 0], thighL: [0, 0, -3], thighR: [0, 0, 3], toL: ['pelvis', [0.35, 0.1, 2.2], [1, -0.6, -0.2], [-0.6, -0.7, 0.2]], toR: ['pelvis', [0.35, 0.45, 2.0], [1, -0.6, -0.2], [-0.6, -0.7, 0.2]] }],
  ['Arms crossed', 'Attitude', 'bored angry closed arms crossed guarded', { toL: ['chest', [-0.9, 0.35, 2.0], [0.5, -1, 0.35], [-1, 0.15, -0.1]], toR: ['chest', [-0.9, 0.75, 2.3], [0.5, -1, 0.35], [-1, 0.15, -0.1]], thighR: [0, 0, -5] }],
  ['Threatening', 'Attitude', 'threatening aggressive angry lean', { chest: [18, 0, 0], head: [-14, 0, 0], thighL: [-20, 0, 6], shinL: [22, 0, 0], thighR: [12, 0, -6], upperArmL: [8, 0, -10], upperArmR: [8, 0, 10], foreArmL: [-55, 0, 0], foreArmR: [-55, 0, 0] }],
  ['Looking up', 'Everyday', 'looking up hopeful wonder', { chest: [-10, 0, 0], neck: [-18, 0, 0], head: [-20, 0, 0] }],
  ['Reaching up', 'Everyday', 'reach reaching up high arm raised', { upperArmR: [-10, 0, -118], upperArmL: [0, 0, -40], chest: [-4, 0, 6], head: [-18, 0, 0] }],
  ['Carrying on head', 'Everyday', 'carry carrying head basket load', { toL: ['headEnd', [1.1, 0.55, 0.1], [1, 0.25, 0.1], [-0.6, 0.8, 0]], toR: ['headEnd', [1.1, 0.55, 0.1], [1, 0.25, 0.1], [-0.6, 0.8, 0]] }],
  ['Leaning forward', 'Everyday', 'lean leaning table bend', { chest: [42, 0, 0], neck: [-16, 0, 0], thighL: [-8, 0, 3], thighR: [-8, 0, -3], toL: ['pelvis', [1.5, 0.5, 4.4], [1, -0.5, -0.4], [0, -0.1, 1]], toR: ['pelvis', [1.5, 0.5, 4.4], [1, -0.5, -0.4], [0, -0.1, 1]] }],
  ['Sitting', 'Sitting', 'sit sitting chair seated', { thighL: [-86, 0, 5], thighR: [-86, 0, -5], shinL: [88, 0, 0], shinR: [88, 0, 0], toL: ['shin*', [0, 1.0, -0.9], [0.7, -0.6, -0.7], [-0.1, -0.1, 1]], toR: ['shin*', [0, 1.0, -0.9], [0.7, -0.6, -0.7], [-0.1, -0.1, 1]] }],
  ['Slouched seat', 'Sitting', 'sit sitting slouch tired bench elbows', { chest: [40, 0, 0], neck: [14, 0, 0], thighL: [-84, 0, 12], thighR: [-84, 0, -12], shinL: [84, 0, 0], shinR: [84, 0, 0], toL: ['shin*', [-0.9, 0.2, 1.0], [0.9, -0.5, 0.3], [-0.4, -0.9, 0.1]], toR: ['shin*', [-0.9, 0.2, 1.0], [0.9, -0.5, 0.3], [-0.4, -0.9, 0.1]] }],
  ['Cross-legged', 'Sitting', 'sit sitting floor cross legged meditate yoga', { thighL: [-78, 0, 38], thighR: [-78, 0, -38], shinL: [62, 0, -98], shinR: [62, 0, 98], toL: ['shin*', [-0.2, 0.75, 0.1], [0.8, -0.5, -0.6], [-0.2, -0.3, 0.9]], toR: ['shin*', [-0.2, 0.75, 0.1], [0.8, -0.5, -0.6], [-0.2, -0.3, 0.9]] }],
  ['Kneeling', 'Sitting', 'kneel kneeling floor', { thighL: [-40, 0, 0], thighR: [-40, 0, 0], shinL: [130, 0, 0], shinR: [130, 0, 0], footL: [45, 0, 0], footR: [45, 0, 0] }],
  ['Crouch', 'Sitting', 'crouch crouching squat squatting low', { chest: [30, 0, 0], thighL: [-112, 0, 16], thighR: [-112, 0, -16], shinL: [125, 0, 0], shinR: [125, 0, 0], toL: ['shin*', [-0.3, 0.9, 0.9], [1, -0.4, 0.1], [-0.6, -0.5, 0.6]], toR: ['shin*', [-0.3, 0.9, 0.9], [1, -0.4, 0.1], [-0.6, -0.5, 0.6]] }],
  ['Lying on back', 'Lying', 'lie lying back floor sleep', { pelvis: [-90, 0, 0], upperArmL: [0, 0, 0], upperArmR: [0, 0, 0], thighL: [0, 0, 5], thighR: [0, 0, -5] }],
  ['Lying on side', 'Lying', 'lie lying side recline sleep', { pelvis: [0, 0, 90], thighL: [-38, 0, 0], shinL: [60, 0, 0], thighR: [-22, 0, 0], shinR: [40, 0, 0], upperArmL: [-75, 0, -35], foreArmL: [-60, 0, 0], upperArmR: [-70, 0, 30], foreArmR: [-70, 0, 0] }],
  ['Lying on front', 'Lying', 'lie lying front stomach floor', { pelvis: [90, 0, 0], chest: [-20, 0, 0], neck: [-25, 0, 0], upperArmL: [-40, 0, 20], upperArmR: [-40, 0, -20] }],
  ['Run', 'Action', 'run running sprint fast', { chest: [16, 12, 0], thighL: [-62, 0, 0], shinL: [75, 0, 0], thighR: [32, 0, 0], shinR: [48, 0, 0], upperArmL: [42, 0, -38], upperArmR: [-48, 0, 38], foreArmL: [-85, 0, 0], foreArmR: [-85, 0, 0] }],
  ['Leap', 'Action', 'jump jumping leap split air', { pelvis: [22, 0, 0], thighL: [-95, 0, 4], shinL: [6, 0, 0], thighR: [24, 0, -2], shinR: [34, 0, 0], footL: [30, 0, 0], footR: [30, 0, 0], chest: [-26, 0, 0], neck: [-8, 0, 0], upperArmL: [0, 0, 55], upperArmR: [0, 0, -55] }],
  ['Kick', 'Action', 'kick kicking capoeira fight', { chest: [-18, 0, 0], thighL: [-92, 0, 6], shinL: [4, 0, 0], thighR: [4, 0, -4], shinR: [8, 0, 0], upperArmL: [10, 0, 0], upperArmR: [10, 0, 0], foreArmL: [-70, 0, 0], foreArmR: [-70, 0, 0] }],
  ['Punch', 'Action', 'punch strike boxing fight', { chest: [8, 26, 0], head: [0, -20, 0], thighL: [-26, 0, 5], shinL: [26, 0, 0], thighR: [18, 0, -8], toR: ['upperArmR', [-0.2, 0.1, 5.2], [0.4, -0.4, 1], [0, 0, 1]], toL: ['head', [0.2, -0.5, 1.9], [1, -1, 0.3], [-0.2, 0.9, 0.3]] }],
  ['Handstand', 'Action', 'handstand upside down capoeira acrobat', { pelvis: [180, 0, 0], upperArmL: [0, 0, 128], upperArmR: [0, 0, -128], thighL: [10, 0, 8], thighR: [-10, 0, -8] }],
  ['Low dance', 'Dance', 'dance dancing african grounded low bend', { chest: [38, 0, 0], neck: [-22, 0, 0], thighL: [-52, 0, 18], thighR: [-52, 0, -18], shinL: [62, 0, 0], shinR: [62, 0, 0], upperArmL: [10, 0, 40], upperArmR: [10, 0, -40], foreArmL: [0, 0, 50], foreArmR: [0, 0, -50] }],
  ['Arms raised dance', 'Dance', 'dance dancing joy celebrate arms up', { chest: [-12, 14, 0], head: [-12, 0, 0], upperArmL: [0, 0, 100], upperArmR: [0, 0, -100], foreArmL: [0, 0, 25], foreArmR: [0, 0, -25], thighL: [-40, 0, 8], shinL: [60, 0, 0] }],
  ['Twist', 'Dance', 'twist turn turning spiral dance', { chest: [0, 48, 0], head: [0, 28, 0], thighL: [-14, 0, 4], shinL: [16, 0, 0], upperArmL: [0, 0, 20], upperArmR: [0, 0, 10], foreArmL: [-40, 0, 0] }],
]
