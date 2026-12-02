# Reads joints with ViTPose, finds people with RT-DETR, and records a fingerprint and colour level.
# Unsplash pictures are looked at in memory and never saved. Safe to stop and restart.
# tools/.venv/Scripts/python.exe tools/read-poses.py [limit]
import io, json, os, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
at = lambda *p: os.path.join(root, *p)
load = lambda f, d: json.load(open(at(f), encoding='utf-8')) if os.path.exists(at(f)) else d
so = ort.SessionOptions()
so.intra_op_num_threads = max(2, (os.cpu_count() or 4) - 2)
det = ort.InferenceSession(at('models/rtdetr/model.onnx'), so, providers=['CPUExecutionProvider'])
vit = ort.InferenceSession(at('models/vitpose/model.onnx'), so, providers=['CPUExecutionProvider'])
MEAN, STD = np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32)
FLIP = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]
BODY = list(range(5, 17))

def people(im):
    x = np.asarray(im.resize((640, 640), Image.BILINEAR), np.float32).transpose(2, 0, 1)[None] / 255
    logits, boxes = det.run(None, {'pixel_values': x})
    p = 1 / (1 + np.exp(-logits[0, :, 0]))
    out = []
    for i in np.argsort(-p):
        if p[i] < 0.4:
            break
        cx, cy, w, h = boxes[0, i]
        out.append((float(p[i]), float(cx - w / 2) * im.width, float(cy - h / 2) * im.height, float(cx + w / 2) * im.width, float(cy + h / 2) * im.height))
    keep = []
    for b in out:
        area = (b[3] - b[1]) * (b[4] - b[2])
        if all(max(0, min(b[3], k[3]) - max(b[1], k[1])) * max(0, min(b[4], k[4]) - max(b[2], k[2])) < 0.6 * min(area, (k[3] - k[1]) * (k[4] - k[2])) for k in keep):
            keep.append(b)
    return keep

def joints(im, box):
    _, x0, y0, x1, y1 = box
    cx, cy, w, h = (x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0
    if w > h * 0.75:
        h = w / 0.75
    else:
        w = h * 0.75
    w, h = w * 1.25, h * 1.25
    x0, y0 = cx - w / 2, cy - h / 2
    crop = im.transform((192, 256), Image.AFFINE, (w / 192, 0, x0, 0, h / 256, y0), Image.BILINEAR)
    a = ((np.asarray(crop, np.float32) / 255 - MEAN) / STD).transpose(2, 0, 1)
    hm = vit.run(None, {'pixel_values': a[None]})[0][0]
    hf = vit.run(None, {'pixel_values': a[None, :, :, ::-1].copy()})[0][0][FLIP][:, :, ::-1]
    hm = (hm + hf) / 2
    pts = []
    for k in range(17):
        m = hm[k]
        j = int(m.argmax())
        py, px = divmod(j, 48)
        c = float(m[py, px])
        # Sub-pixel: weighted centre around the peak.
        r = m[max(0, py - 2):py + 3, max(0, px - 2):px + 3].clip(0)
        ys, xs = np.mgrid[max(0, py - 2):max(0, py - 2) + r.shape[0], max(0, px - 2):max(0, px - 2) + r.shape[1]]
        r = r ** 2
        s = r.sum() or 1
        fx, fy = float((xs * r).sum() / s), float((ys * r).sum() / s)
        pts.append([x0 + (fx + 0.5) / 48 * w, y0 + (fy + 0.5) / 64 * h, c])
    return pts

def read(im):
    W, H = im.size
    best, seen = None, 0
    for turn in (0, 180, 90, 270):
        v = im.rotate(-turn, expand=True) if turn else im
        found = people(v)
        if turn == 0:
            seen = len(found)
        # Biggest, most central, surest person.
        rank = lambda b: ((b[3] - b[1]) * (b[4] - b[2])) ** 0.5 * b[0] * (1 - 0.5 * abs((b[1] + b[3]) / 2 / v.width - 0.5))
        for b in sorted(found, key=rank, reverse=True)[:2]:
            p = joints(v, b)
            conf = float(np.mean([min(1, p[k][2]) for k in BODY]))
            size = rank(b) / max(v.size)
            score = conf * (0.4 + min(1, size)) - (0.06 if turn else 0)
            if best is None or score > best['score']:
                q = []
                for x, y, c in p:
                    dx, dy = x - v.width / 2, y - v.height / 2
                    t = np.deg2rad(-turn)
                    q.append([round(float((dx * np.cos(t) - dy * np.sin(t)) / W + 0.5), 4), round(float((dx * np.sin(t) + dy * np.cos(t)) / H + 0.5), 4), round(min(1, c), 3)])
                best = {'k': q, 'conf': round(conf, 3), 'score': round(score, 4), 'turn': turn, 'area': round((b[3] - b[1]) * (b[4] - b[2]) / (v.width * v.height), 3)}
        if turn == 0 and best and best['conf'] > 0.62:
            break
    return (best or {'none': True}) | {'people': seen, 'w': W, 'h': H}

def finger(im):
    g = np.asarray(im.convert('L').resize((17, 16), Image.BILINEAR), np.int16)
    h = np.asarray(im.convert('L').resize((16, 17), Image.BILINEAR), np.int16)
    bits = np.concatenate([(g[:, 1:] > g[:, :-1]).ravel(), (h[1:] > h[:-1]).ravel()])
    rgb = np.asarray(im.resize((64, 64), Image.BILINEAR), np.float32)
    rg, yb = rgb[..., 0] - rgb[..., 1], (rgb[..., 0] + rgb[..., 1]) / 2 - rgb[..., 2]
    # Colour left after removing any overall tint, so sepia counts as monochrome.
    tint = float(np.sqrt(rg.std() ** 2 + yb.std() ** 2))
    raw = float(np.sqrt(rg.std() ** 2 + yb.std() ** 2) + 0.3 * np.sqrt(rg.mean() ** 2 + yb.mean() ** 2))
    return np.packbits(bits).tobytes().hex(), round(tint, 1), round(raw, 1)

def fetch(job):
    pid, src = job
    try:
        if src.startswith('http'):
            data = polite.load(src)
        else:
            data = open(src, 'rb').read()
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
        if max(im.size) > 1400:
            im.thumbnail((1400, 1400))
        return pid, im, None
    except Exception as e:
        return pid, None, str(e)[:80]

review = load('data/review.json', {})
jobs = [('c' + str(p['id']), at('photos', p['file'])) for p in load('photos/photos.json', [])] + [('u' + p['id'], p['image']) for p in load('photos/unsplash-candidates.json', [])] + [(p['id'], p['src']) for p in load('photos/more.json', [])]
order = {'keep': 0, None: 1, 'new': 1, 'reject': 2}
jobs.sort(key=lambda j: order.get(review.get(j[0], 'keep' if j[0][0] == 'c' else None), 1))
done = load('data/vit.json', {})
todo = [j for j in jobs if review.get(j[0]) != 'reject' and ('k' not in done.get(j[0], {}) and not done.get(j[0], {}).get('none'))]
if len(sys.argv) > 1:
    todo = todo[:int(sys.argv[1])]
def save():
    with open(at('data/vit.json.tmp'), 'w') as f:
        json.dump(done, f, separators=(',', ':'))
    os.replace(at('data/vit.json.tmp'), at('data/vit.json'))
start, bad = time.time(), 0
with ThreadPoolExecutor(4) as pool:
    for i in range(0, len(todo), 16):
        for pid, im, err in pool.map(fetch, todo[i:i + 16]):
            if im is None:
                bad += 1
                done[pid] = {'failed': err}
                continue
            r = read(im)
            r['hash'], r['tint'], r['sat'] = finger(im)
            done[pid] = r
        save()
        n = min(i + 16, len(todo))
        print(f'{n} of {len(todo)}, {bad} failed, {(time.time() - start) / n:.2f}s each', flush=True)
print('finished', len(done))
