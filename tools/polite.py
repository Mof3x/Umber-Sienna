# Loads a picture into memory. Wikimedia is asked one at a time, and its wait times are obeyed.
import threading, time, urllib.error, urllib.request

_lock, _last = threading.Lock(), [0.0]

def _get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={'user-agent': 'pose-reference-tool/0.1 (personal use)'}), timeout=30).read()

def load(url):
    slow = 'wikimedia.org' in url
    for t in range(4):
        try:
            if not slow:
                return _get(url)
            with _lock:
                time.sleep(max(0, 2.5 - (time.time() - _last[0])))
                try:
                    return _get(url)
                except urllib.error.HTTPError as e:
                    if e.code == 429:
                        time.sleep(min(120, int(e.headers.get('retry-after') or 30)))
                    raise
                finally:
                    _last[0] = time.time()
        except Exception:
            if t == 3:
                raise
            time.sleep(2 + 3 * t)
