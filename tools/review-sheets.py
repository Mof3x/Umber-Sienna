# Contact sheets of new photos that passed the automatic check, for checking by eye.
# Pictures are shrunk in memory; only the sheets are written. Safe to restart.
# tools/.venv/Scripts/python.exe tools/review-sheets.py <outDir> <o|w>
import io, json, os, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
from PIL import Image, ImageDraw, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
load = lambda f, d: json.load(open(os.path.join(root, f), encoding='utf-8')) if os.path.exists(os.path.join(root, f)) else d
out, which = sys.argv[1:3]
os.makedirs(out, exist_ok=True)
vit, review = load('data/vit.json', {}), load('data/review.json', {})
def worth(v):
    return 'k' in v and v['conf'] >= 0.55 and v['people'] <= 3 and v['area'] >= 0.06 and sum(p[2] > 0.4 for p in v['k'][5:]) >= 8
items = [p for p in load('photos/more.json', []) if p['id'][0] == which and worth(vit.get(p['id'], {})) and p['id'] not in review]
json.dump([p['id'] for p in items], open(os.path.join(out, f'order-{which}.json'), 'w'))
CW, CH, COLS, ROWS = 132, 150, 14, 7
BONES = [(5, 6), (5, 7), (7, 9), (6, 8), (8, 10), (5, 11), (6, 12), (11, 12), (11, 13), (13, 15), (12, 14), (14, 16)]
def small(p):
    try:
        u = p['thumb'] if which == 'o' else p['thumb'].replace('/500px-', '/330px-')
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(polite.load(u)))).convert('RGB')
        im.thumbnail((CW - 4, CH - 4))
        d, k = ImageDraw.Draw(im), vit[p['id']]['k']
        for a, b in BONES:
            if min(k[a][2], k[b][2]) > 0.35:
                d.line([k[a][0] * im.width, k[a][1] * im.height, k[b][0] * im.width, k[b][1] * im.height], fill=(0, 229, 255) if a % 2 else (255, 176, 0), width=2)
        return im
    except Exception:
        return None
per = COLS * ROWS
missed = 0
with ThreadPoolExecutor(6) as pool:
    for s in range(0, len(items), per):
        sheet = Image.new('RGB', (COLS * CW, ROWS * CH), (34, 34, 34))
        g = ImageDraw.Draw(sheet)
        for i, im in enumerate(pool.map(small, items[s:s + per])):
            x, y = (i % COLS) * CW, (i // COLS) * CH
            if im is None:
                missed += 1
            else:
                sheet.paste(im, (x + 2, y + 2))
            g.rectangle([x, y, x + 30, y + 13], fill=(0, 0, 0))
            g.text((x + 3, y + 1), str(s + i), fill=(255, 255, 255))
        sheet.save(os.path.join(out, f'{which}{s // per}.png'))
        print(which, min(s + per, len(items)), 'of', len(items), 'missed', missed, flush=True)
print('finished', len(items))
