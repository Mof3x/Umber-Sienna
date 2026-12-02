# Adds depth: runs MediaPipe on just the person ViTPose chose, so both models look at the same body.
# Pictures from the web are looked at in memory and never saved. Safe to stop and restart.
import io, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
from PIL import Image, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
at = lambda *p: os.path.join(root, *p)
load = lambda f, d: json.load(open(at(f), encoding='utf-8')) if os.path.exists(at(f)) else d
model = open(at('public/pose/pose_landmarker_heavy.task'), 'rb').read()
finder = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
    base_options=BaseOptions(model_asset_buffer=model), running_mode=vision.RunningMode.IMAGE, num_poses=1,
    min_pose_detection_confidence=0.2, min_pose_presence_confidence=0.2))
src = {'c' + str(p['id']): at('photos', p['file']) for p in load('photos/photos.json', [])}
src |= {'u' + p['id']: p['image'] for p in load('photos/unsplash-candidates.json', [])}
src |= {p['id']: p['src'] for p in load('photos/more.json', [])}
vit, done, review = load('data/vit.json', {}), load('data/depth.json', {}), load('data/review.json', {})
# New photos need to pass the automatic check before they are worth a second look.
def worth(k, v):
    return k[0] in 'cu' or (v['conf'] >= 0.55 and v['people'] <= 3 and v['area'] >= 0.06 and sum(p[2] > 0.4 for p in v['k'][5:]) >= 8)
todo = [k for k, v in vit.items() if 'k' in v and worth(k, v) and k in src and k not in done and review.get(k) != 'reject']
if 'nocommons' in sys.argv:
    todo = [k for k in todo if k[0] != 'w']

def fetch(k):
    try:
        s = src[k]
        if s.startswith('http'):
            data = polite.load(s)
        else:
            data = open(s, 'rb').read()
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
        if max(im.size) > 1400:
            im.thumbnail((1400, 1400))
        return k, im
    except Exception:
        return k, None

def read(im, v):
    pts = np.array([[x * im.width, y * im.height] for x, y, c in v['k'] if c > 0.25] or [[0, 0], [im.width, im.height]])
    lo, hi = pts.min(0), pts.max(0)
    pad = 0.22 * max(hi - lo)
    box = (max(0, int(lo[0] - pad)), max(0, int(lo[1] - pad)), min(im.width, int(hi[0] + pad)), min(im.height, int(hi[1] + pad)))
    if box[2] - box[0] < 40 or box[3] - box[1] < 40:
        return None
    best = None
    for turn in ([v['turn']] if not v['turn'] else [v['turn'], 0]):
        c = im.crop(box)
        if turn:
            c = c.rotate(-turn, expand=True)
        r = finder.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(c))))
        if not r.pose_landmarks:
            continue
        L, W = r.pose_landmarks[0], r.pose_world_landmarks[0]
        t = np.deg2rad(-turn)
        co, si = np.cos(t), np.sin(t)
        cw, chh = box[2] - box[0], box[3] - box[1]
        out = []
        for p in L:
            dx, dy = (p.x - 0.5) * c.width, (p.y - 0.5) * c.height
            out.append([round((dx * co - dy * si + cw / 2 + box[0]) / im.width, 4), round((dx * si + dy * co + chh / 2 + box[1]) / im.height, 4), round(p.visibility, 3)])
        lm = [[round(p.x * co - p.y * si, 4), round(p.x * si + p.y * co, 4), round(p.z, 4), round(l.visibility, 3)] for p, l in zip(W, L)]
        # Keep the turn that agrees best with ViTPose.
        pairs = list(zip(range(5, 17), [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28]))
        gap = float(np.mean([np.hypot((out[m][0] - v['k'][j][0]) * im.width, (out[m][1] - v['k'][j][1]) * im.height) for j, m in pairs]) / max(im.size))
        if best is None or gap < best['gap']:
            best = {'lm': lm, 'im': out, 'gap': round(gap, 4), 'vis': round(float(np.mean([out[m][2] for _, m in pairs])), 3), 'w': im.width, 'h': im.height}
    return best

start = time.time()
with ThreadPoolExecutor(4) as pool:
    for i in range(0, len(todo), 24):
        for k, im in pool.map(fetch, todo[i:i + 24]):
            if im is None:
                continue
            done[k] = read(im, vit[k]) or {'none': True}
        with open(at('data/depth.json.tmp'), 'w') as f:
            json.dump(done, f, separators=(',', ':'))
        os.replace(at('data/depth.json.tmp'), at('data/depth.json'))
        n = min(i + 24, len(todo))
        print(f'{n} of {len(todo)}, {(time.time() - start) / n:.2f}s each', flush=True)
print('finished', len(done), 'none', sum('none' in d for d in done.values()))
