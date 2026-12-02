# Reads heads (angle, expression, light) and hands (21 joints) from each photo, fetching every picture once.
# Web pictures are looked at in memory and never saved. Safe to stop and restart.
# tools/.venv-mp/Scripts/python.exe tools/read-parts.py [limit]
import io, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
import numpy as np
import onnxruntime as ort
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
from PIL import Image, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
at = lambda *p: os.path.join(root, *p)
load = lambda f, d: json.load(open(at(f), encoding='utf-8')) if os.path.exists(at(f)) else d
buf = lambda f: BaseOptions(model_asset_buffer=open(at('public/pose', f), 'rb').read())
IMAGE = vision.RunningMode.IMAGE
faces = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(base_options=buf('face_landmarker.task'), running_mode=IMAGE, num_faces=1, output_face_blendshapes=True, output_facial_transformation_matrixes=True, min_face_detection_confidence=0.3))
hands = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(base_options=buf('hand_landmarker.task'), running_mode=IMAGE, num_hands=2, min_hand_detection_confidence=0.3, min_hand_presence_confidence=0.35))
turn = ort.InferenceSession(at('models/headpose/model.onnx'), providers=['CPUExecutionProvider'])
TIN = turn.get_inputs()[0].name
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
mpi = lambda im: mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im)))

def rot6(im):
    x = ((np.asarray(im.resize((224, 224), Image.BILINEAR), np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)[None]
    v = np.asarray(turn.run(None, {TIN: x})[0]).reshape(-1)
    if v.size == 9:
        return v.reshape(3, 3)
    a = v[:3] / (np.linalg.norm(v[:3]) or 1)
    c = np.cross(a, v[3:6])
    c = c / (np.linalg.norm(c) or 1)
    return np.stack([a, np.cross(c, a), c], 1)

def head(im, v):
    W, H = im.size
    k = [(x * W, y * H, c) for x, y, c in v['k']]
    seen = [p for p in k[:5] if p[2] > 0.3]
    sl, sr = k[5], k[6]
    wide = np.hypot(sl[0] - sr[0], sl[1] - sr[1])
    if not seen:
        return None
    cx, cy = np.mean([p[0] for p in seen]), np.mean([p[1] for p in seen])
    span = max((np.hypot(a[0] - b[0], a[1] - b[1]) for a in seen for b in seen), default=0)
    size = max(span * 1.9, min(wide, span * 3.2 if span > 4 else wide) * 0.62)
    if size < 46:
        return None
    r = size * 0.72
    box = (cx - r, cy - r * 1.02, cx + r, cy + r * 1.02)
    crop = im.crop(tuple(int(b) for b in box))
    R = rot6(crop)
    out = {'box': [round(box[0] / W, 4), round(box[1] / H, 4), round(box[2] / W, 4), round(box[3] / H, 4)], 'px': int(size), 'R': [round(float(x), 4) for x in R.reshape(-1)],
           'pts': [[round(p[0] / W, 4), round(p[1] / H, 4), round(p[2], 2)] for p in k[:7]]}
    # Seen from behind: no nose or eyes, and the left shoulder is on the left of the picture.
    out['back'] = bool(max(k[0][2], k[1][2], k[2][2]) < 0.35 and min(sl[2], sr[2]) > 0.4 and sl[0] < sr[0])
    big = im.crop((int(cx - r * 1.7), int(cy - r * 1.7), int(cx + r * 1.7), int(cy + r * 1.7)))
    if big.width < 256:
        big = big.resize((256, int(256 * big.height / big.width)), Image.BILINEAR)
    f = faces.detect(mpi(big))
    if f.facial_transformation_matrixes:
        out['F'] = [round(float(x), 4) for x in np.asarray(f.facial_transformation_matrixes[0])[:3, :3].reshape(-1)]
        b = {c.category_name: c.score for c in f.face_blendshapes[0]}
        out['face'] = {'smile': round((b['mouthSmileLeft'] + b['mouthSmileRight']) / 2, 2), 'open': round(b['jawOpen'], 2), 'closed': round((b['eyeBlinkLeft'] + b['eyeBlinkRight']) / 2, 2), 'frown': round((b['browDownLeft'] + b['browDownRight']) / 2, 2), 'brows': round(b['browInnerUp'], 2)}
    g = np.asarray(crop.convert('L').resize((48, 48)), np.float32)[8:42, 10:38]
    l, rr, t, bt = g[:, :14].mean(), g[:, 14:].mean(), g[:17].mean(), g[17:].mean()
    m = g.mean() + 1
    out['light'] = {'side': round(float((rr - l) / m), 2), 'top': round(float((t - bt) / m), 2), 'range': round(float((np.percentile(g, 92) - np.percentile(g, 8)) / 255), 2)}
    return out

def hand_list(im, v):
    W, H = im.size
    k = [(x * W, y * H, c) for x, y, c in v['k']]
    found = []
    for el, wr in ((7, 9), (8, 10)):
        e, w = k[el], k[wr]
        if w[2] < 0.3:
            continue
        fore = np.hypot(w[0] - e[0], w[1] - e[1])
        body = np.hypot(k[5][0] - k[6][0], k[5][1] - k[6][1])
        r = max(fore * 0.75, body * 0.42, 40)
        # The hand lies past the wrist, along the forearm.
        dx, dy = ((w[0] - e[0]) / (fore or 1), (w[1] - e[1]) / (fore or 1)) if e[2] > 0.3 else (0, 0)
        cx, cy = w[0] + dx * r * 0.4, w[1] + dy * r * 0.4
        if not (0 < cx < W and 0 < cy < H):
            continue
        c = im.crop((int(cx - r), int(cy - r), int(cx + r), int(cy + r)))
        if c.width < 30:
            continue
        s = 384 / c.width
        c2 = c.resize((384, int(c.height * s)), Image.BILINEAR)
        res = hands.detect(mpi(c2))
        best = None
        for n, L in enumerate(res.hand_landmarks):
            d = np.hypot(L[0].x * 2 * r + cx - r - w[0], L[0].y * 2 * r + cy - r - w[1])
            if best is None or d < best[0]:
                best = (d, n)
        if best is None or best[0] > r * 0.75:
            continue
        n = best[1]
        L, WL = res.hand_landmarks[n], res.hand_world_landmarks[n]
        x = [(p.x * 2 * r + cx - r) for p in L]
        y = [(p.y * 2 * r + cy - r) for p in L]
        size = max(max(x) - min(x), max(y) - min(y))
        if size < 42:
            continue
        found.append({'side': 'L' if wr == 9 else 'R', 'score': round(res.handedness[n][0].score, 2), 'px': int(size), 'im': [[round(a / W, 4), round(b / H, 4)] for a, b in zip(x, y)], 'lm': [[round(p.x, 4), round(p.y, 4), round(p.z, 4)] for p in WL]})
    return found

src = {'c' + str(p['id']): at('photos', p['file']) for p in load('photos/photos.json', [])}
src |= {'u' + p['id']: p['image'] for p in load('photos/unsplash-candidates.json', [])}
src |= {p['id']: p['src'] for p in load('photos/more.json', [])}
vit, done, review = load('data/vit.json', {}), load('data/parts.json', {}), load('data/review.json', {})
# Commons photos on the web come last, so its wait times hold nothing else up.
todo = sorted([k for k, v in vit.items() if 'k' in v and k in src and k not in done and review.get(k) != 'reject' and v['area'] > 0.03], key=lambda k: k[0] == 'w')
if len(sys.argv) > 1:
    todo = todo[:int(sys.argv[1])]

def fetch(k):
    try:
        s = src[k]
        data = polite.load(s) if s.startswith('http') else open(s, 'rb').read()
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
        if max(im.size) > 1600:
            im.thumbnail((1600, 1600))
        return k, im
    except Exception:
        return k, None

start, missed = time.time(), 0
with ThreadPoolExecutor(4) as pool:
    for i in range(0, len(todo), 24):
        for k, im in pool.map(fetch, todo[i:i + 24]):
            if im is None:
                missed += 1
                continue
            try:
                h = head(im, vit[k])
                done[k] = {'head': h, 'hands': hand_list(im, vit[k]), 'w': im.width, 'h': im.height}
            except Exception as e:
                done[k] = {'error': str(e)[:80]}
        with open(at('data/parts.json.tmp'), 'w') as f:
            json.dump(done, f, separators=(',', ':'))
        os.replace(at('data/parts.json.tmp'), at('data/parts.json'))
        n = min(i + 24, len(todo))
        print(f'{n} of {len(todo)}, {missed} missed, {(time.time() - start) / n:.2f}s each', flush=True)
print('finished', len(done), 'heads', sum(bool(d.get('head')) for d in done.values()), 'hands', sum(len(d.get('hands', [])) for d in done.values()), 'errors', sum('error' in d for d in done.values()))
