// Pose detection, entirely on this device.
import { FaceLandmarker, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision'
let ready
const start = () => (ready ??= (async () => {
  const files = { wasmLoaderPath: import.meta.env.BASE_URL + 'pose/wasm/vision_wasm_internal.js', wasmBinaryPath: import.meta.env.BASE_URL + 'pose/wasm/vision_wasm_internal.wasm' }
  return PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: import.meta.env.BASE_URL + 'pose/pose_landmarker_heavy.task', delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 4, minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.3 })
})().catch((e) => { ready = null; throw e }))

export const loadImage = (src) => new Promise((ok, no) => {
  const i = new Image()
  if (/^https:/.test(src)) i.crossOrigin = 'anonymous'
  const t = setTimeout(() => { i.src = ''; no(new Error('That picture took too long')) }, 20000)
  i.onload = () => { clearTimeout(t); ok(i) }
  i.onerror = () => (clearTimeout(t), no(new Error('That picture would not load')))
  i.src = src
})
const r3 = (x) => Math.round(x * 1000) / 1000
// Tries the picture upright, then upside down and sideways, and keeps the surest person.
export async function detect(img, quick = false) {
  const finder = await start()
  let best = null
  const turns = quick ? [0, 180] : [0, 180, 90, 270]
  for (const turn of turns) {
    const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale)
    const c = document.createElement('canvas'), side = turn % 180 !== 0
    c.width = side ? h : w; c.height = side ? w : h
    const g = c.getContext('2d')
    g.translate(c.width / 2, c.height / 2); g.rotate((turn * Math.PI) / 180); g.drawImage(img, -w / 2, -h / 2, w, h)
    const r = finder.detect(c)
    r.landmarks.forEach((lm, n) => {
      const xs = lm.map((p) => p.x), ys = lm.map((p) => p.y), big = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
      const body = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28], vis = body.reduce((s, k) => s + lm[k].visibility, 0) / body.length
      const score = vis * (0.35 + Math.min(1, Math.sqrt(big))) - (turn ? 0.15 : 0)
      if (best && score <= best.score) return
      const t = (-turn * Math.PI) / 180, co = Math.cos(t), si = Math.sin(t)
      best = {
        score, vis: r3(vis), turn, people: r.landmarks.length,
        im: lm.map((p) => { const x = (p.x - 0.5) * c.width, y = (p.y - 0.5) * c.height; return [r3((x * co - y * si) / w + 0.5), r3((x * si + y * co) / h + 0.5), r3(p.visibility)] }),
        lm: r.worldLandmarks[n].map((p, k) => [r3(p.x * co - p.y * si), r3(p.x * si + p.y * co), r3(p.z), r3(lm[k].visibility)]),
      }
    })
    if (turn === 0 && best && (quick ? best.vis > 0.45 : best.vis > 0.72 || (best.vis > 0.6 && best.score > 0.5))) break
  }
  if (!best) return { none: true }
  best.score = r3(best.score)
  if (!quick) best.hq = true
  best.w = img.naturalWidth; best.h = img.naturalHeight
  return best
}

// One head or hand from a picture you choose, on this device.
const FILES = { wasmLoaderPath: import.meta.env.BASE_URL + 'pose/wasm/vision_wasm_internal.js', wasmBinaryPath: import.meta.env.BASE_URL + 'pose/wasm/vision_wasm_internal.wasm' }
const made = {}
export async function readPart(kind, url) {
  const img = await loadImage(url), THREE = await import('three')
  if (kind === 'head') {
    made.head ??= await FaceLandmarker.createFromOptions(FILES, { baseOptions: { modelAssetPath: import.meta.env.BASE_URL + 'pose/face_landmarker.task', delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1, outputFacialTransformationMatrixes: true })
    const m = made.head.detect(img).facialTransformationMatrixes?.[0]
    return m ? { q: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().fromArray(m.data)).normalize() } : null
  }
  made.hand ??= await HandLandmarker.createFromOptions(FILES, { baseOptions: { modelAssetPath: import.meta.env.BASE_URL + 'pose/hand_landmarker.task', delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 1 })
  const r = made.hand.detect(img)
  if (!r.worldLandmarks?.[0]) return null
  const { describe, curlOf } = await import('./parts.js')
  const J = r.worldLandmarks[0].map((p) => new THREE.Vector3(p.x, -p.y, -p.z))
  return { D: describe(J), curl: curlOf(J), side: r.handednesses[0][0].categoryName === 'Right' ? 'R' : 'L' }
}
