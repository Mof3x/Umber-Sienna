# Contact sheets of every kept photo, cropped to the person, for checking the library by eye.
# Pictures are shrunk in memory; only the sheets are written.
import io, json, os, sys
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import polite
from PIL import Image, ImageDraw, ImageOps

root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
load = lambda f, d: json.load(open(os.path.join(root, f), encoding='utf-8')) if os.path.exists(os.path.join(root, f)) else d
out = sys.argv[1]
os.makedirs(out, exist_ok=True)
vit, review = load('data/vit.json', {}), load('data/review.json', {})
items = [('c' + str(p['id']), os.path.join(root, 'photos', p['file'])) for p in load('photos/photos.json', []) if review.get('c' + str(p['id'])) != 'reject']
items += [('u' + p['id'], p['small']) for p in load('photos/unsplash-candidates.json', []) if review.get('u' + p['id']) == 'keep']
json.dump([k for k, _ in items], open(os.path.join(out, 'order.json'), 'w'))
CW, CH, COLS, ROWS = 118, 128, 16, 9
def small(it):
    k, s = it
    try:
        im = ImageOps.exif_transpose(Image.open(io.BytesIO(polite.load(s)) if s.startswith('http') else s)).convert('RGB')
        pts = [p for p in vit.get(k, {}).get('k', []) if p[2] > 0.35]
        if pts:
            x, y = [p[0] * im.width for p in pts], [p[1] * im.height for p in pts]
            pad = 0.18 * max(max(x) - min(x), max(y) - min(y), 60)
            im = im.crop((max(0, int(min(x) - pad)), max(0, int(min(y) - pad * 1.5)), min(im.width, int(max(x) + pad)), min(im.height, int(max(y) + pad))))
        im.thumbnail((CW - 4, CH - 4))
        return im
    except Exception:
        return None
per, missed = COLS * ROWS, 0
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
            g.rectangle([x, y, x + 24, y + 12], fill=(0, 0, 0))
            g.text((x + 2, y), str(s + i), fill=(255, 255, 255))
        sheet.save(os.path.join(out, f'lib{s // per}.png'))
        print(min(s + per, len(items)), 'of', len(items), 'missed', missed, flush=True)
