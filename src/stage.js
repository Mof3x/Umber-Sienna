// The figure, the light and the posing controls.
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { AIM, JOINTS, PARENT, SIDES, below, boneTurns, copy, limitHinges, makePose, reach, rotateAbout, toFloor } from './pose.js'
import { ankleStrain, hipFrame, imbalance, strain } from './limits.js'
import { collide, measure, worstTouch } from './collide.js'

export async function makeStage(host, onChange) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = 1.15
  host.prepend(renderer.domElement)
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(24, 1, 0.5, 400)
  scene.background = new THREE.Color('#76767a')
  const controls = new OrbitControls(camera, renderer.domElement)
  Object.assign(controls, { minDistance: 4, maxDistance: 160 })
  const sun = new THREE.DirectionalLight('#fff4e6', 3.8), rim = new THREE.DirectionalLight('#b9c6ff', 2.2)
  for (const [l, size] of [[sun, 2048], [rim, 1024]]) {
    l.castShadow = true
    l.shadow.mapSize.set(size, size)
    Object.assign(l.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 70 })
    l.shadow.normalBias = 0.06
    l.target.position.set(0, 8, 0)
    scene.add(l, l.target)
  }
  rim.position.set(-9, 20, -18)
  scene.add(new THREE.HemisphereLight('#dfe6f5', '#9a9590', 2.2))
  const floor = new THREE.Mesh(new THREE.CircleGeometry(80, 64).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.35 }))
  floor.receiveShadow = true
  const ring = new THREE.Mesh(new THREE.TorusGeometry(5, 0.025, 8, 160, Math.PI * 1.75).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#c89ab9' }))
  ring.position.y = 0.02
  const grid = new THREE.GridHelper(40, 40, '#5a5a5e', '#68686c')
  grid.visible = false
  scene.add(floor, ring, grid)

  // ---- bodies
  const clay = new THREE.MeshPhysicalMaterial({ color: '#40261a', roughness: 0.6, sheen: 0.2, sheenRoughness: 0.5, sheenColor: new THREE.Color('#c98a45') })
  const eyeClay = new THREE.MeshPhysicalMaterial({ color: '#2a1810', roughness: 0.35 }), black = new THREE.MeshBasicMaterial({ color: '#0b0908' })
  const loader = new GLTFLoader()
  const [wig, simple, realistic, simpleM, realisticM] = (await Promise.all(['locs', 'simple', 'realistic', 'simple-m', 'realistic-m'].map((k) => loader.loadAsync(`${import.meta.env.BASE_URL}base/${k}.glb`)))).map((g) => g.scene)
  const hairMats = []
  wig.traverse((o) => { if (o.isMesh) { Object.assign(o.material, { roughness: 0.85, metalness: 0, side: THREE.DoubleSide }); o.material.color.set('#6a5548'); o.castShadow = o.receiveShadow = true; hairMats.push(o) } })
  const sets = { Woman: {}, Man: {} }, skull = {}
  for (const [sexName, name, root] of [['Woman', 'Simple', simple], ['Woman', 'Realistic', realistic], ['Man', 'Simple', simpleM], ['Man', 'Realistic', realisticM]]) {
    root.scale.setScalar(16.75 / 1.637)
    scene.add(root)
    root.updateMatrixWorld(true)
    const bone = {}, rest = {}, q0 = {}, meshes = []
    root.traverse((o) => {
      if (o.isBone) { bone[o.name] = o; rest[o.name] = o.getWorldPosition(new THREE.Vector3()); q0[o.name] = o.getWorldQuaternion(new THREE.Quaternion()) }
      if (o.isMesh) { o.frustumCulled = false; o.castShadow = o.receiveShadow = true; meshes.push(o) }
    })
    rest.headEnd = rest.head.clone().add(new THREE.Vector3(0, 1.75, 0))
    for (const s of SIDES) {
      rest['handEnd' + s] = rest['hand' + s].clone().addScaledVector(rest['hand' + s].clone().sub(rest['foreArm' + s]).normalize(), 0.9)
      rest['footEnd' + s] = rest['foot' + s].clone().add(new THREE.Vector3(0, -0.75, 1.35))
    }
    // Measure the skull, so the locs sit the same way on every head.
    const box = new THREE.Box3(), pt = new THREE.Vector3()
    for (const m of meshes) {
      if (!m.isSkinnedMesh || m.name.startsWith('eye')) continue
      const g = m.geometry.attributes
      for (let i = 0; i < g.position.count; i++) if (pt.fromBufferAttribute(g.position, i).applyMatrix4(m.matrixWorld).y > rest.head.y + 0.9 && Math.abs(pt.x) < 1.1) box.expandByPoint(pt)
    }
    const top = box.max.y, zc = (box.max.z + box.min.z) / 2, deep = box.max.z - box.min.z
    skull[name] ??= { top, zc, deep }
    const fit = 2.15 * (deep / skull[name].deep)
    const h = wig.clone()
    h.scale.setScalar(fit)
    h.position.set(-0.06 * fit, 16.93 + top - skull[name].top, 0.26 + zc - skull[name].zc)
    scene.add(h)
    h.updateMatrixWorld(true)
    bone.head.attach(h)
    root.visible = false
    sets[sexName][name] = { root, bone, rest, q0, meshes, hair: h }
  }
  let sex = 'Woman', bodies = sets.Woman
  // The pose skeleton uses the realistic body's lengths with the mannequin's limb directions.
  const built = {}
  for (const [k, set] of Object.entries(sets)) {
    const r = copy(set.Realistic.rest)
    for (const s of SIDES) for (const j of ['foreArm' + s, 'hand' + s, 'handEnd' + s]) {
      const par = PARENT[j], S = set.Simple.rest, R = set.Realistic.rest
      r[j].copy(r[par]).addScaledVector(S[j].clone().sub(S[par]).normalize(), R[j].distanceTo(R[par]))
    }
    built[k] = { rest: r, flesh: measure([set.Realistic, set.Simple], r) }
  }
  let { rest, flesh } = built.Woman
  // The same pose on another body: same turns, that body's own lengths.
  const wear = (Q, from, to) => {
    const T = boneTurns(Q, from), N = { pelvis: Q.pelvis.clone().add(new THREE.Vector3(0, to.pelvis.y - from.pelvis.y, 0)) }
    for (const j of JOINTS) if (PARENT[j]) N[j] = to[j].clone().sub(to[PARENT[j]]).applyQuaternion(T[PARENT[j]]).add(N[PARENT[j]])
    return N
  }
  let solid = true
  // Put a pose onto one body's bones.
  const drive = (b, Q) => {
    const T = boneTurns(Q, b.rest)
    b.bone.pelvis.position.copy(b.bone.pelvis.parent.worldToLocal(Q.pelvis.clone()))
    for (const j of JOINTS) {
      const o = b.bone[j]
      if (!o) continue
      o.quaternion.copy(o.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(T[j]).multiply(b.q0[j]))
      o.updateWorldMatrix(false, false)
    }
    b.root.updateMatrixWorld(true)
  }
  // Stand the real, bent mesh on the floor.
  const ground = (Q) => {
    const b = bodies.Realistic, v = new THREE.Vector3()
    drive(b, Q)
    let low = Infinity
    for (const m of b.meshes) {
      if (!m.isSkinnedMesh || m.name.startsWith('eye')) continue
      m.skeleton.update()
      for (let i = 0; i < m.geometry.attributes.position.count; i += 6) low = Math.min(low, m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).y)
    }
    for (const j of JOINTS) Q[j].y -= low
  }
  const settle = (Q, floor = true, axis = null) => { if (solid) { collide(Q, flesh, rest, undefined, undefined, axis); if (floor) ground(Q) } return Q }
  let P = settle(makePose(rest)), undo = [], redo = [], model = 'Realistic', silhouette = false, locked = false, posing = true
  const look = { locs: true, gesture: false, tilt: false, balance: false }

  // ---- handles
  const handleMat = new THREE.MeshBasicMaterial({ color: '#e0335a', depthTest: false, transparent: true, opacity: 0.92 }), pinMat = new THREE.MeshBasicMaterial({ color: '#e3b8d6', depthTest: false, transparent: true, opacity: 0.95 }), chosenMat = new THREE.MeshBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true, opacity: 0.95 })
  const HANDLES = ['pelvis', 'chest', 'neck', 'headEnd', ...SIDES.flatMap((s) => ['upperArm', 'foreArm', 'hand', 'handEnd', 'thigh', 'shin', 'foot', 'footEnd'].map((k) => k + s))]
  const handles = {}, pins = new Set()
  for (const j of HANDLES) {
    const big = /^(hand|foot|pelvis|chest|headEnd)/.test(j) && !/End[LR]/.test(j)
    handles[j] = new THREE.Mesh(new THREE.SphereGeometry(big ? 0.2 : 0.13, 16, 12), handleMat)
    handles[j].renderOrder = 10
    scene.add(handles[j])
  }
  // ---- study lines
  const lines = new THREE.Group()
  scene.add(lines)
  const line = (pts, color, width = 0.05) => {
    const t = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 40, width, 6), new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }))
    t.renderOrder = 9
    lines.add(t)
  }
  const mid = (a, b) => P[a].clone().lerp(P[b], 0.5)
  function drawLines() {
    for (const c of [...lines.children]) { c.geometry.dispose(); c.material.dispose(); lines.remove(c) }
    const stand = P.footL.y < P.footR.y - 0.3 ? 'L' : P.footR.y < P.footL.y - 0.3 ? 'R' : Math.abs(P.footL.x - P.pelvis.x) < Math.abs(P.footR.x - P.pelvis.x) ? 'L' : 'R'
    if (look.gesture) line([P.headEnd, P.neck, P.chest, P.pelvis, P['shin' + stand], P['foot' + stand]].map((v) => v.clone()), '#ffd08a', 0.08)
    if (look.tilt) for (const [a, b, c] of [['upperArmL', 'upperArmR', '#7fd6ff'], ['thighL', 'thighR', '#ff9a7a']]) {
      const m = mid(a, b), d = P[a].clone().sub(m).multiplyScalar(1.7)
      line([m.clone().add(d), m, m.clone().sub(d)], c, 0.06)
    }
    if (look.balance) {
      const parts = [[mid('pelvis', 'neck'), 0.5], [P.head, 0.08], ...SIDES.flatMap((s) => [[mid('upperArm' + s, 'foreArm' + s), 0.03], [mid('foreArm' + s, 'hand' + s), 0.03], [mid('thigh' + s, 'shin' + s), 0.1], [mid('shin' + s, 'foot' + s), 0.05]])]
      const total = parts.reduce((t, p) => t + p[1], 0), com = parts.reduce((v, [p, w]) => v.addScaledVector(p, w / total), new THREE.Vector3())
      line([com.clone(), com.clone().lerp(new THREE.Vector3(com.x, 0, com.z), 0.5), new THREE.Vector3(com.x, 0.02, com.z)], '#9dff9a', 0.05)
      const ball = new THREE.Mesh(new THREE.SphereGeometry(0.22), new THREE.MeshBasicMaterial({ color: '#9dff9a', depthTest: false, transparent: true }))
      ball.position.copy(com); ball.renderOrder = 9
      lines.add(ball)
    }
  }
  function apply() {
    for (const [name, b] of Object.entries(bodies)) {
      b.root.visible = name === model || model === 'Both'
      if (!b.root.visible) continue
      drive(b, P)
      b.hair.visible = look.locs
      for (const m of b.meshes) m.material = silhouette ? black : m.name.startsWith('eye') ? eyeClay : clay
      if (model === 'Both') b.root.position.x = 0
    }
    for (const [j, h] of Object.entries(handles)) { h.position.copy(P[j]); h.visible = posing && !silhouette; h.material = pins.has(j) ? pinMat : chosen && pivotFor(j) === chosen ? chosenMat : handleMat }
    drawLines()
    render()
  }
  const render = () => renderer.render(scene, camera)
  const changed = (final) => { apply(); onChange(final) }
  const remember = () => { undo.push(copy(P)); if (undo.length > 80) undo.shift(); redo = [] }

  // ---- dragging
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(), hit = new THREE.Vector3()
  let drag = null
  const toScreen = (v) => { const p = v.clone().project(camera), r = renderer.domElement.getBoundingClientRect(); return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height] }
  const aim = (e) => { const r = renderer.domElement.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera) }
  const nearest = (e) => {
    let best = null, bd = e.pointerType === 'touch' ? 30 : 18
    for (const j of HANDLES) { const [x, y] = toScreen(P[j]), d = Math.hypot(x - e.clientX, y - e.clientY); if (d < bd) { bd = d; best = j } }
    return best
  }
  const swing = (joints, centre, from, to) => rotateAbout(P, joints, centre, new THREE.Quaternion().setFromUnitVectors(from.clone().sub(centre).normalize(), to.clone().sub(centre).normalize()))
  let planted = true, chosen = null, base = null
  // A hand or foot put back where it was, facing the way it did.
  const putBack = (x, at, tip) => {
    const side = x.at(-1), arm = x.startsWith('hand')
    reach(P, (arm ? 'upperArm' : 'thigh') + side, (arm ? 'foreArm' : 'shin') + side, x, at, rest)
    const e = (arm ? 'handEnd' : 'footEnd') + side
    P[e].copy(P[x]).add(tip)
  }
  // Which feet and hands should hold still while the trunk moves.
  const holding = (skip) => ['footL', 'footR', 'handL', 'handR'].filter((x) => x !== skip && (pins.has(x) || (planted && x.startsWith('foot') && P[x].y < 1.6))).map((x) => [x, P[x].clone(), P[(x.startsWith('hand') ? 'handEnd' : 'footEnd') + x.at(-1)].clone().sub(P[x])])
  // Turn one end of the trunk so a hip or shoulder follows the pointer: tilt and twist together.
  const tilt = (j, to, centre, joints, max) => {
    const from = P[j].clone().sub(centre).normalize(), goal = to.clone().sub(centre).normalize(), ang = Math.min(max, from.angleTo(goal))
    const axis = new THREE.Vector3().crossVectors(from, goal)
    if (axis.lengthSq() < 1e-9) return
    axis.normalize()
    rotateAbout(P, joints, centre, new THREE.Quaternion().setFromAxisAngle(axis, ang))
  }
  let limits = true
  const restore = (from) => { for (const x of JOINTS) P[x].copy(from[x]) }
  // Try a change in full, then in smaller parts; keep the largest part a real body could do.
  function within(change, balance) {
    if (!limits) return change(1)
    const from = copy(P), was = strain(P, { balance })
    for (const part of [1, 0.5, 0.2]) {
      change(part)
      if (strain(P, { balance }) <= Math.max(2, was + 0.2)) return
      restore(from)
    }
  }
  function move(j, to) {
    const at = P[j].clone(), trunk = /^(pelvis|chest|neck|upperArm[LR]|thigh[LR])$/.test(j)
    within((part) => moveFree(j, at.clone().lerp(to, part)), trunk && planted)
  }
  // Lowering the hips: they go back, and the chest comes forward, so the weight stays over the feet.
  function squatBalance(hold) {
    const feet = hold.filter((h) => h[0].startsWith('foot'))
    if (!feet.length) return
    const { X, Z } = hipFrame(P), back = Z.clone().setY(0).normalize().negate()
    for (let i = 0; i < 10 && feet.some(([x]) => ankleStrain(P, x.at(-1)) > 0); i++) {
      for (const x of JOINTS) P[x].addScaledVector(back, 0.14)
      for (const [x, at, tip] of hold) putBack(x, at, tip)
    }
    const lean = below('spine').filter((x) => x !== 'spine')
    for (let i = 0, now = imbalance(P); i < 14 && now > 0.02; i++) {
      const keep = Object.fromEntries(lean.map((x) => [x, P[x].clone()]))
      rotateAbout(P, lean, P.pelvis.clone(), new THREE.Quaternion().setFromAxisAngle(X, 0.06))
      for (const [x, at, tip] of hold) if (x.startsWith('hand')) putBack(x, at, tip)
      const next = imbalance(P)
      if (next >= now) { for (const x of lean) P[x].copy(keep[x]); break }
      now = next
    }
  }
  function moveFree(j, to) {
    const s = /[LR]$/.test(j) ? j.at(-1) : '', k = s ? j.slice(0, -1) : j
    const trunk = /^(pelvis|chest|neck|upperArm|thigh)$/.test(k), hold = trunk ? holding(j) : []
    if (k === 'hand') reach(P, 'upperArm' + s, 'foreArm' + s, j, to, rest)
    else if (k === 'foot') {
      const tip = P['footEnd' + s].clone().sub(P[j])
      reach(P, 'thigh' + s, 'shin' + s, j, to, rest)
      // The sole keeps its angle while the leg moves.
      P['footEnd' + s].copy(P[j]).add(tip)
    } else if (k === 'pelvis') {
      const d = to.clone().sub(P.pelvis)
      // A squat stops when the thighs meet the calves; it never forces the feet away.
      for (const [x, at] of hold) if (x.startsWith('foot')) { const h = P['thigh' + x.at(-1)].y + d.y - at.y; if (h < 2.5 && d.y < 0) d.y += Math.min(-d.y, 2.5 - h) }
      for (const x of JOINTS) P[x].add(d)
    }
    else if (k === 'chest' || k === 'neck') swing(below('spine').filter((x) => x !== 'spine'), P.pelvis.clone(), P[j], to)
    else if (k === 'thigh') {
      // Hips tilt and turn; the upper body stays, the legs follow from the new hip joints.
      const before = { L: P.thighL.clone(), R: P.thighR.clone() }
      tilt(j, to, P.pelvis.clone(), ['thighL', 'thighR'], 0.2)
      for (const x of SIDES) { const d = P['thigh' + x].clone().sub(before[x]); for (const y of below('thigh' + x)) if (y !== 'thigh' + x) P[y].add(d) }
    } else if (k === 'upperArm') tilt(j, to, P.chest.clone(), below('chest').filter((x) => x !== 'chest'), 0.2)
    else if (k === 'shin' || k === 'foreArm') {
      // Knee or elbow: the upper part swings, the lower part keeps pointing the same way, so the joint bends.
      const root = P[PARENT[j]], end = (k === 'shin' ? 'foot' : 'hand') + s
      if (pins.has(end)) {
        // Held at the far end: turn the bend around the line between the two ends.
        const at = P[end].clone(), tip = P[end.replace(/([LR])$/, 'End$1')].clone().sub(P[end])
        P[j].copy(to)
        putBack(end, at, tip)
      } else {
        const was = P[j].clone(), len = rest[j].distanceTo(rest[PARENT[j]])
        P[j].copy(to).sub(root).setLength(len).add(root)
        const d = P[j].clone().sub(was)
        for (const x of below(j)) if (x !== j) P[x].add(d)
      }
    } else swing(below(j), P[PARENT[j]].clone(), P[j], to)
    for (const [x, at, tip] of hold) putBack(x, at, tip)
    if (k === 'pelvis' && limits) squatBalance(hold)
    limitHinges(P, rest)
    if (solid) {
      const still = new Set([...pins, ...hold.map((h) => h[0])])
      const limbs = trunk ? ['legL', 'legR', 'armL', 'armR'] : /^(hand|handEnd|foreArm)$/.test(k) ? ['arm' + s] : ['leg' + s, 'armL', 'armR']
      collide(P, flesh, rest, limbs, still)
    }
    const low = Math.min(...JOINTS.map((x) => P[x].y))
    if (low < 0.12) for (const x of JOINTS) P[x].y += 0.12 - low
  }
  // ---- fine control of one joint
  const JOINT_NAMES = { pelvis: 'Hips', chest: 'Waist', neck: 'Neck', head: 'Head', upperArm: 'shoulder', foreArm: 'elbow', hand: 'wrist', thigh: 'hip', shin: 'knee', foot: 'ankle' }
  const pivotFor = (j) => (j === 'headEnd' ? 'head' : /^(hand|foot)End/.test(j) ? PARENT[j] : j)
  function choose(j) {
    chosen = j ? pivotFor(j) : null
    base = chosen ? copy(P) : null
    stage?.onChoose?.(chosen, chosen && name(chosen), pins.has(chosen))
    apply()
  }
  const name = (j) => { const s = /[LR]$/.test(j) ? j.at(-1) : '', n = JOINT_NAMES[s ? j.slice(0, -1) : j] ?? j; return s ? (s === 'L' ? 'Left ' : 'Right ') + n : n }
  // Turn the chosen joint from where it was when chosen, in degrees.
  function turnChosen(bend, side, twist, rise) {
    if (!chosen) return
    restore(base)
    within((part) => { restore(base); turnFree(bend * part, side * part, twist * part, rise * part) }, planted && /^(pelvis|chest|neck|thigh)/.test(chosen))
    changed(false)
  }
  function turnFree(bend, side, twist, rise) {
    const hold = /^(pelvis|chest|neck|thigh)/.test(chosen) ? holding(null) : []
    const trunk = chosen === 'pelvis' ? ['thighR', 'thighL', 'pelvis', 'chest'] : ['upperArmR', 'upperArmL', 'chest', 'neck']
    const leg = /^(thigh|shin|foot)/.test(chosen)
    const [r, l, lo, hi] = leg ? ['thighR', 'thighL', 'pelvis', 'chest'] : trunk
    const X = P[l].clone().sub(P[r]).normalize(), Y = P[hi].clone().sub(P[lo]).normalize(), Z = new THREE.Vector3().crossVectors(X, Y).normalize()
    const limb = AIM[chosen] ? P[AIM[chosen]].clone().sub(P[chosen]).normalize() : Y
    const rad = (d) => (d * Math.PI) / 180, left = chosen.endsWith('L') ? 1 : chosen.endsWith('R') ? -1 : 1
    const way = /^(pelvis|chest|neck|head|shin)/.test(chosen) ? 1 : -1 // forward for trunk, forward for limbs, folding for knees
    const q = new THREE.Quaternion().setFromAxisAngle(limb, rad(twist) * left).multiply(new THREE.Quaternion().setFromAxisAngle(Z, rad(side) * left)).multiply(new THREE.Quaternion().setFromAxisAngle(X, rad(bend) * way))
    const set = chosen === 'pelvis' ? JOINTS.filter((x) => x !== 'pelvis') : chosen === 'chest' ? below('spine').filter((x) => x !== 'spine') : below(chosen).filter((x) => x !== chosen)
    rotateAbout(P, set, (chosen === 'chest' ? P.pelvis : P[chosen]).clone(), q)
    if (chosen === 'pelvis' && rise) {
      let up = rise
      for (const [x, at] of hold) if (x.startsWith('foot')) up = Math.max(up, 2.5 + at.y - P['thigh' + x.at(-1)].y)
      for (const x of JOINTS) P[x].y += up
    }
    for (const [x, at, tip] of hold) { const was = base[x], e = base[(x.startsWith('hand') ? 'handEnd' : 'footEnd') + x.at(-1)]; putBack(x, was.clone(), e.clone().sub(was)) }
    if (chosen === 'pelvis' && limits) squatBalance(hold)
    limitHinges(P, rest)
    if (solid) collide(P, flesh, rest, undefined, new Set([...pins, ...hold.map((h) => h[0])]))
    const low = Math.min(...JOINTS.map((x) => P[x].y))
    if (low < 0.12) for (const x of JOINTS) P[x].y += 0.12 - low
  }
  const el = renderer.domElement
  el.addEventListener('pointerdown', (e) => {
    if (locked || !posing || drag) return
    const j = nearest(e)
    if (!j) return
    e.stopImmediatePropagation()
    el.setPointerCapture(e.pointerId)
    controls.enabled = false
    aim(e)
    plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), P[j])
    const off = ray.ray.intersectPlane(plane, hit) ? P[j].clone().sub(hit) : new THREE.Vector3()
    drag = { j, off, id: e.pointerId, moved: false, x: e.clientX, y: e.clientY, t: performance.now() }
  }, { capture: true })
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return
    if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 4) return
    if (!drag.moved) { drag.moved = true; remember() }
    aim(e)
    if (!ray.ray.intersectPlane(plane, hit)) return
    drag.goal = hit.clone().add(drag.off)
    if (!drag.due) drag.due = requestAnimationFrame(follow)
  })
  function follow() {
    if (!drag) return
    drag.due = 0
    if (!drag.goal) return
    const goal = drag.goal, from = P[drag.j].clone(), n = Math.min(4, Math.max(1, Math.ceil(from.distanceTo(goal) / 1.2)))
    drag.goal = null
    for (let i = 1; i <= n; i++) move(drag.j, from.clone().lerp(goal, i / n))
    changed(false)
  }
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return
    // A tap chooses the joint for the sliders; a drag just moves it.
    const tapped = !drag.moved && drag.j
    if (drag.due) { cancelAnimationFrame(drag.due); follow() }
    drag = null
    if (tapped) choose(tapped)
    else if (chosen) base = copy(P)
    controls.enabled = !locked
    changed(true)
  }
  el.addEventListener('pointerup', drop)
  el.addEventListener('pointercancel', drop)
  controls.addEventListener('change', () => { render(); onChange(false) })
  controls.addEventListener('end', () => onChange(true))

  const views = { Front: [0, 0], '¾': [40, 4], Side: [90, 0], Back: [180, 0], Above: [30, 50], Below: [25, -22] }
  let lens = 50
  function frame(az, elv, d) {
    const c = JOINTS.reduce((v, j) => v.addScaledVector(P[j], 1 / JOINTS.length), new THREE.Vector3())
    const size = Math.max(...JOINTS.map((j) => P[j].distanceTo(c))) + 1.6
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), dist = d ?? size / half / Math.min(1, camera.aspect)
    const a = THREE.MathUtils.degToRad(az), e = THREE.MathUtils.degToRad(elv)
    controls.target.copy(c)
    camera.position.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)).multiplyScalar(dist).add(c)
    controls.update()
  }
  const stage = {
    camera, views,
    get rest() { return rest }, get sex() { return sex },
    setSex(n) {
      if (n === sex || !sets[n]) return
      remember()
      for (const b of Object.values(bodies)) b.root.visible = false
      const from = rest
      sex = n; bodies = sets[n]; ({ rest, flesh } = built[n])
      undo = []; redo = []
      P = settle(wear(P, from, rest))
      changed(true)
    },
    get pose() { return P },
    setPose(next, keepUndo = true, clean = false) { if (keepUndo) remember(); P = copy(next); if (clean) settle(P, true, clean === 'photo' ? new THREE.Vector3(0, 0, 1) : null); changed(true) },
    choose, startTurn: () => { remember(); base = copy(P) }, turnChosen, endTurn: () => { base = copy(P); changed(true) },
    pin(j) { pins.has(j) ? pins.delete(j) : pins.add(j); apply(); return pins.has(j) },
    plant(on) { planted = on }, limit(on) { limits = on }, strain: (balance = planted) => strain(P, { balance }), imbalance: () => imbalance(P),
    touching: () => worstTouch(P, flesh, rest),
    get bodies() { return bodies }, get flesh() { return flesh },
    view(n) { frame(...views[n]); render(); onChange(true) },
    frame,
    lens(mm) {
      const dir = camera.position.clone().sub(controls.target), old = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))
      lens = mm
      camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(12 / mm)) // 24 mm film height
      camera.updateProjectionMatrix()
      camera.position.copy(controls.target).addScaledVector(dir, old / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
      controls.update(); render(); onChange(true)
    },
    model(n) { model = n; apply() },
    look(k, on) { if (k === 'silhouette') silhouette = on; else if (k === 'posing') posing = on; else if (k === 'lock') { locked = on; controls.enabled = !on } else if (k === 'grid') grid.visible = on; else if (k === 'solid') { solid = on; if (on) { remember(); settle(P, false); changed(true) } } else look[k] = on; apply() },
    sun(x, y) { sun.position.set(x * 22, 8 + y * 22, Math.sqrt(Math.max(0.02, 1 - x * x - y * y)) * 22); render() },
    undo() { if (undo.length) { redo.push(copy(P)); P = undo.pop(); changed(true) } },
    redo() { if (redo.length) { undo.push(copy(P)); P = redo.pop(); changed(true) } },
    mirror() {
      remember()
      const M = {}
      for (const j of JOINTS) { const o = /[LR]$/.test(j) ? j.slice(0, -1) + (j.endsWith('L') ? 'R' : 'L') : j; M[j] = P[o].clone().multiply(new THREE.Vector3(-1, 1, 1)) }
      P = M
      changed(true)
    },
    eye() { return { p: camera.position.toArray(), t: controls.target.toArray(), lens } },
    setEye(e) { stage.lens(e.lens ?? 50); camera.position.fromArray(e.p); controls.target.fromArray(e.t); controls.update(); render() },
    picture(w = 0, type = 'image/png') {
      const was = posing
      posing = false; apply()
      const src = renderer.domElement, c = document.createElement('canvas'), k = w ? w / src.width : 1
      c.width = src.width * k; c.height = src.height * k
      c.getContext('2d').drawImage(src, 0, 0, c.width, c.height)
      posing = was; apply()
      return c.toDataURL(type, 0.8)
    },
    turnaround() {
      const eye = stage.eye(), was = posing, c = document.createElement('canvas'), src = renderer.domElement
      posing = false
      const order = ['Front', '¾', 'Side', 'Back'], w = Math.round(src.height * 0.6)
      c.width = w * 4; c.height = src.height
      order.forEach((v, i) => { apply(); frame(...views[v]); render(); c.getContext('2d').drawImage(src, (src.width - w) / 2, 0, w, src.height, i * w, 0, w, src.height) })
      posing = was; stage.setEye(eye); apply()
      return c.toDataURL('image/png')
    },
    resize() {
      const { clientWidth: w, clientHeight: h } = host
      if (!w || !h) return
      renderer.setSize(w, h, false)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      render()
    },
    handleAt: (j) => toScreen(P[j]),
  }
  stage.resize(); stage.lens(50); stage.sun(-0.5, 0.5); apply(); frame(...views['¾']); render()
  new ResizeObserver(() => stage.resize()).observe(host)
  return stage
}
