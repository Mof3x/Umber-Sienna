# Reads hands from the hand photos and draws check sheets of the crops. Pictures stay in memory only.
# tools/.venv-mp/Scripts/python.exe tools/read-hands.py <sheetDir>
import io, json, os, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
import numpy as np
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions, vision
from PIL import Image, ImageDraw, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
at = lambda *p: os.path.join(root, *p)
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
finder = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(base_options=BaseOptions(model_asset_buffer=open(at('public/pose/hand_landmarker.task'), 'rb').read()), running_mode=vision.RunningMode.IMAGE, num_hands=2, min_hand_detection_confidence=0.4, min_hand_presence_confidence=0.5))
items = json.load(open(at('photos/hand-candidates.json'), encoding='utf-8'))
file = at('data/hands-extra.json')
done = json.load(open(file)) if os.path.exists(file) else {}
def fetch(p):
    try:
        return p, ImageOps.exif_transpose(Image.open(io.BytesIO(polite.load(p['image'].replace('w=1080', 'w=800'))))).convert('RGB')
    except Exception:
        return p, None
fold = lambda J, b: J[b]
cells, missed = [], 0
CHAIN = [[0, 1 + f * 4, 2 + f * 4, 3 + f * 4, 4 + f * 4] for f in range(5)]
CW = 118
def sheet(n):
    s = Image.new('RGB', (16 * CW, 9 * CW), (34, 34, 34))
    g = ImageDraw.Draw(s)
    for i, (label, im) in enumerate(cells[n * 144:(n + 1) * 144]):
        x, y = (i % 16) * CW, (i // 16) * CW
        s.paste(im, (x + 2, y + 2))
        g.rectangle([x, y, x + 26, y + 12], fill=(0, 0, 0))
        g.text((x + 2, y), label, fill=(255, 255, 255))
    s.save(os.path.join(out, f'hands{n}.png'))
order = []
with ThreadPoolExecutor(6) as pool:
    for n, (p, im) in enumerate(pool.map(fetch, items)):
        if im is None:
            missed += 1
            continue
        r = finder.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(np.asarray(im))))
        hands = []
        for L, WL, H in zip(r.hand_landmarks, r.hand_world_landmarks, r.handedness):
            x, y = [q.x for q in L], [q.y for q in L]
            px = max((max(x) - min(x)) * im.width, (max(y) - min(y)) * im.height)
            if px < 80:
                continue
            # Checked against how the fingers fold: the reported side is already right.
            side = 'R' if H[0].category_name == 'Right' else 'L'
            hands.append({'side': side, 'score': round(H[0].score, 2), 'px': int(px * 1080 / im.width), 'im': [[round(a, 4), round(b, 4)] for a, b in zip(x, y)], 'lm': [[round(q.x, 4), round(q.y, 4), round(q.z, 4)] for q in WL]})
            c = [(max(x) + min(x)) / 2 * im.width, (max(y) + min(y)) / 2 * im.height]
            rr = px * 0.68
            crop = im.crop((int(c[0] - rr), int(c[1] - rr), int(c[0] + rr), int(c[1] + rr))).resize((CW - 4, CW - 4), Image.BILINEAR)
            d, k = ImageDraw.Draw(crop), (CW - 4) / (2 * rr)
            for f, ch in enumerate(CHAIN):
                for a, b in zip(ch, ch[1:]):
                    d.line([(x[a] * im.width - c[0] + rr) * k, (y[a] * im.height - c[1] + rr) * k, (x[b] * im.width - c[0] + rr) * k, (y[b] * im.height - c[1] + rr) * k], fill=[(255, 60, 60), (255, 190, 0), (0, 210, 90), (0, 160, 255), (200, 80, 255)][f], width=1)
            cells.append((str(len(order)), crop))
            order.append([p['id'], len(hands) - 1])
        done[p['id']] = {'head': None, 'hands': hands, 'w': 1080, 'h': int(1080 * im.height / im.width)}
        if n % 60 == 59:
            print(n + 1, 'of', len(items), 'hands', len(order), 'missed', missed, flush=True)
json.dump(done, open(file, 'w'), separators=(',', ':'))
json.dump(order, open(os.path.join(out, 'order.json'), 'w'))
for n in range((len(cells) + 143) // 144):
    sheet(n)
print('finished photos', len(done), 'hands', len(order), 'missed', missed)
