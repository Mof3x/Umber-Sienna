# Reads how much of each kept person is bare skin and how close their clothes sit to the body.
# MediaPipe's multiclass segmenter labels hair, body skin, face skin and clothes; ViTPose joints say where the limbs are.
# Pictures from the web are looked at in memory and never saved. Safe to stop and restart.
# tools/.venv-mp/Scripts/python.exe tools/read-clothing.py [limit] [again] [sheet]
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
seg = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
    base_options=BaseOptions(model_asset_buffer=open(at('models/segmenter/selfie_multiclass_256x256.tflite'), 'rb').read()),
    running_mode=vision.RunningMode.IMAGE, output_category_mask=True, output_confidence_masks=False))
BG, HAIR, SKIN, FACE, CLOTHES, OTHER = range(6)

# Where each photo comes from, smallest copy that is still clear enough.
src = {'c' + str(p['id']): at('photos', p['file']) for p in load('photos/photos.json', [])}
src |= {'u' + p['id']: p['image'].replace('w=1080', 'w=900') for p in load('photos/unsplash-candidates.json', [])}
src |= {p['id']: p['thumb'] if p['id'][0] == 'w' else p['src'] for p in load('photos/more.json', [])}
review, auto, vit = load('data/review.json', {}), load('data/auto.json', {}), load('data/vit.json', {})
kept = lambda k: (review.get(k) or auto.get(k) or ('keep' if k[0] in 'ch' else 'new')) == 'keep'
done = {} if 'again' in sys.argv else load('data/clothing-read.json', {})
todo = [k for k, v in vit.items() if 'k' in v and k in src and kept(k) and k not in done]
nums = [a for a in sys.argv[1:] if a.isdigit()]
if nums:
    todo = todo[:int(nums[0])]

def fetch(k):
    try:
        s = src[k]
        data = polite.load(s) if s.startswith('http') else open(s, 'rb').read()
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
        if max(im.size) > 1200:
            im.thumbnail((1200, 1200))
        return k, im
    except Exception:
        return k, None

# COCO joints from ViTPose
LSH, RSH, LEL, REL, LWR, RWR, LHIP, RHIP, LKN, RKN, LAN, RAN = range(5, 17)
BONES = {'upperArm': [(LSH, LEL), (RSH, REL)], 'foreArm': [(LEL, LWR), (REL, RWR)], 'thigh': [(LHIP, LKN), (RHIP, RKN)], 'shin': [(LKN, LAN), (RKN, RAN)]}

def read(im, v):
    k = np.array(v['k'], np.float32)
    seen = k[:, 2] > 0.3
    pts = k[seen, :2] * [im.width, im.height]
    if len(pts) < 6:
        return None
    lo, hi = pts.min(0), pts.max(0)
    pad = 0.2 * max(hi - lo)
    box = [max(0, int(lo[0] - pad)), max(0, int(lo[1] - pad)), min(im.width, int(hi[0] + pad)), min(im.height, int(hi[1] + pad))]
    if box[2] - box[0] < 48 or box[3] - box[1] < 48:
        return None
    crop = im.crop(box)
    m = seg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(crop)))).category_mask.numpy_view()
    m = m.reshape(m.shape[:2])
    H, W = m.shape
    J = (k[:, :2] * [im.width, im.height] - box[:2]) * [W / crop.width, H / crop.height]
    ok = lambda *i: all(k[j, 2] > 0.3 for j in i)
    torso = np.linalg.norm((J[LSH] + J[RSH]) / 2 - (J[LHIP] + J[RHIP]) / 2) if ok(LSH, RSH, LHIP, RHIP) else None
    if not torso or torso < 8:
        return None
    lab = lambda p: m[int(np.clip(p[1], 0, H - 1)), int(np.clip(p[0], 0, W - 1))]
    out = {}
    # Bare skin along each limb, and how wide the figure is across it, in torso lengths.
    def along(pairs):
        skin = cloth = 0
        widths = []
        for a, b in pairs:
            if not ok(a, b):
                continue
            A, B = J[a], J[b]
            d = B - A
            n = np.linalg.norm(d)
            if n < 3:
                continue
            for t in np.linspace(0.15, 0.85, 8):
                c = lab(A + d * t)
                skin += c == SKIN
                cloth += c == CLOTHES
            # Count body pixels on a line across the middle of the bone: loose cloth makes it wider.
            mid, side = A + d * 0.5, np.array([-d[1], d[0]]) / n
            w = sum(lab(mid + side * r) not in (BG,) for r in np.arange(-0.6, 0.6, 0.02) * torso) * 0.02 * torso
            widths.append(w / torso)
        return (round(float(skin / (skin + cloth)), 3) if skin + cloth else None), (round(float(np.median(widths)), 3) if widths else None)
    for name, pairs in BONES.items():
        out[name], out[name + 'W'] = along(pairs)
    # Torso: a grid between shoulders and hips.
    s = c = 0
    for u in np.linspace(0.2, 0.8, 5):
        top, bot = J[LSH] + (J[RSH] - J[LSH]) * u, J[LHIP] + (J[RHIP] - J[LHIP]) * u
        for t in np.linspace(0.15, 0.9, 6):
            x = lab(top + (bot - top) * t)
            s += x == SKIN
            c += x == CLOTHES
    out['torso'] = round(float(s / (s + c)), 3) if s + c else None
    # Waist and hip width against shoulder width: skirts and coats spread, fitted clothes follow the body.
    def across(p, q, t):
        mid = p + (q - p) * t
        return sum(lab(mid + np.array([r, 0])) != BG for r in np.arange(-1, 1, 0.02) * torso) * 0.02 * torso
    if ok(LHIP, RHIP, LKN, RKN):
        hip, knee = (J[LHIP] + J[RHIP]) / 2, (J[LKN] + J[RKN]) / 2
        out['hipW'] = round(across(hip, knee, 0.0) / torso, 3)
        out['skirtW'] = round(across(hip, knee, 0.6) / torso, 3)
    body = np.isin(m, (HAIR, SKIN, FACE, CLOTHES, OTHER))
    out['skin'] = round(float((m == SKIN).sum() / max(1, ((m == SKIN) | (m == CLOTHES)).sum())), 3)
    out['person'] = round(float(body.mean()), 3)
    return out

def sheet(keys, name):
    # A contact sheet of photos with their readings, for checking the thresholds by eye.
    from PIL import ImageDraw
    cells = []
    with ThreadPoolExecutor(4) as pool:
        for k, im in pool.map(fetch, keys):
            if im is None:
                continue
            im.thumbnail((220, 260))
            c = Image.new('RGB', (220, 300), 'white')
            c.paste(im, ((220 - im.width) // 2, 0))
            r = done[k]
            ImageDraw.Draw(c).text((4, 264), f"{k[:12]} skin {r.get('skin')} t {r.get('torso')}\nthighW {r.get('thighW')} skirt {r.get('skirtW')}", fill='black')
            cells.append(c)
    cols = 6
    out = Image.new('RGB', (cols * 220, ((len(cells) + cols - 1) // cols) * 300), 'white')
    for i, c in enumerate(cells):
        out.paste(c, ((i % cols) * 220, (i // cols) * 300))
    out.save(name, quality=80)
    print('sheet', name, len(cells))

if __name__ == '__main__' and 'sheet' not in sys.argv:
    start = time.time()
    print(len(todo), 'to read', flush=True)
    with ThreadPoolExecutor(4) as pool:
        for i in range(0, len(todo), 24):
            for k, im in pool.map(fetch, todo[i:i + 24]):
                if im is not None:
                    done[k] = read(im, vit[k]) or {'none': True}
            with open(at('data/clothing-read.json.tmp'), 'w') as f:
                json.dump(done, f, separators=(',', ':'))
            os.replace(at('data/clothing-read.json.tmp'), at('data/clothing-read.json'))
            n = min(i + 24, len(todo))
            print(f'{n} of {len(todo)}, {(time.time() - start) / n:.2f}s each', flush=True)
    print('finished', len(done), 'none', sum('none' in d for d in done.values()))

if __name__ == '__main__' and 'sheet' in sys.argv:
    # read-clothing.py sheet <out.jpg> [high|low|all]: photos sorted by bare skin, for checking by eye.
    which = sys.argv[-1]
    keys = sorted((k for k, r in done.items() if 'none' not in r), key=lambda k: -done[k]['skin'])
    keys = keys[:36] if which == 'high' else keys[-36:] if which == 'low' else keys[:60]
    sheet(keys, sys.argv[sys.argv.index('sheet') + 1])
