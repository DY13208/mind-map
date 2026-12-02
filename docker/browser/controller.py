"""Restricted navigation/tab adapter. CDP remains on container loopback."""
import hmac
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlsplit
from urllib.request import Request, build_opener, ProxyHandler

KEY = os.environ.get('BROWSER_CONTROL_SECRET', '')
ALLOWED = tuple(filter(None, os.environ.get('BROWSER_ALLOWED_DOMAINS', '').split(',')))
LOCAL = build_opener(ProxyHandler({}))
TAB_LOCK = threading.RLock()
TAB_FILE = '/config/.wcpd-tabs.json'
TABS = {}
CANCELLED = {}
try:
    with open(TAB_FILE) as saved:
        loaded = json.load(saved)
        if isinstance(loaded, dict):
            TABS = {key: value for key, value in loaded.items() if isinstance(key, str) and isinstance(value, str)}
except (OSError, ValueError):
    pass


def cdp(path, method='GET', parse=True):
    with LOCAL.open(Request('http://127.0.0.1:9222' + path, method=method), timeout=3) as response:
        return json.load(response) if parse else response.read()


def save_tabs():
    temporary = TAB_FILE + '.tmp'
    with open(temporary, 'w') as saved:
        json.dump(TABS, saved)
    os.chmod(temporary, 0o600)
    os.replace(temporary, TAB_FILE)


def valid_open_id(value):
    return isinstance(value, str) and re.fullmatch(r'[a-zA-Z0-9_-]{16,100}', value) is not None


def ensure_page():
    if os.path.exists('/tmp/wcpd-browser-stopping'):
        return False
    pages = [t for t in cdp('/json/list') if t.get('type') == 'page']
    live = {t.get('id') for t in pages}
    stale = [key for key, target in TABS.items() if target not in live]
    for key in stale:
        TABS.pop(key, None)
    if stale:
        save_tabs()
    if not pages:
        cdp('/json/new?about%3Ablank', 'PUT')
    return True


def watch_pages():
    while True:
        try:
            with TAB_LOCK:
                ensure_page()
                now = time.monotonic()
                for key, at in list(CANCELLED.items()):
                    if now - at > 300:
                        CANCELLED.pop(key, None)
        except Exception:
            pass  # The process watchdog recovers Chromium itself if it exited.
        time.sleep(0.5)


def open_tab(target, open_id=None):
    with TAB_LOCK:
        if open_id and open_id in CANCELLED:
            return {'opened': False, 'cancelled': True}
        if open_id and open_id in TABS:
            if any(t.get('id') == TABS[open_id] for t in cdp('/json/list')):
                return {'opened': True}  # An idempotent retry never adds a duplicate tab.
        tab = cdp('/json/new?' + quote(target, safe=''), 'PUT')
        if open_id:
            TABS[open_id] = tab['id']
            save_tabs()
        return {'opened': True}


def close_tab(open_id):
    with TAB_LOCK:
        CANCELLED[open_id] = time.monotonic()
        target_id = TABS.get(open_id)
        if target_id:
            pages = [t for t in cdp('/json/list') if t.get('type') == 'page']
            if any(t.get('id') == target_id for t in pages):
                # Keep a real browser window before closing its final business tab.
                if len(pages) <= 1:
                    cdp('/json/new?about%3Ablank', 'PUT')
                cdp('/json/close/' + quote(target_id, safe=''), parse=False)
            TABS.pop(open_id, None)
            save_tabs()
        return {'closed': True}


def valid_target(value):
    try:
        url = urlsplit(value)
        host = (url.hostname or '').lower()
        return (len(value) <= 8192 and url.scheme == 'https' and not url.username
                and not url.password and url.port in (None, 443)
                and any(host == d or host.endswith('.' + d) for d in ALLOWED))
    except (ValueError, TypeError):
        return False


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Do not log target URLs, credentials or share codes.

    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        return len(KEY) >= 32 and hmac.compare_digest(
            self.headers.get('Authorization', ''), 'Bearer ' + KEY)

    def do_GET(self):
        if not self.authorized():
            return self.reply(403, {'code': 'forbidden'})
        if self.path != '/health':
            return self.reply(404, {'code': 'not_found'})
        try:
            with TAB_LOCK:
                ready = ensure_page()
            self.reply(200 if ready else 503, {'ready': ready})
        except Exception:
            self.reply(503, {'ready': False})

    def do_POST(self):
        if not self.authorized():
            return self.reply(403, {'code': 'forbidden'})
        if self.path == '/close':
            try:
                # Suppress automatic restart during a deliberate graceful stop.
                open('/tmp/wcpd-browser-stopping', 'a').close()
                from websockets.sync.client import connect
                with LOCAL.open('http://127.0.0.1:9222/json/version', timeout=3) as r:
                    version = json.load(r)
                with connect(version['webSocketDebuggerUrl'], open_timeout=3, proxy=None) as ws:
                    ws.send(json.dumps({'id': 1, 'method': 'Browser.close'}))
                return self.reply(200, {'closed': True})
            except Exception:
                return self.reply(503, {'code': 'browser_unavailable'})
        if self.path not in ('/navigate', '/close-tab'):
            return self.reply(404, {'code': 'not_found'})
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 < size <= 16384:
                return self.reply(413, {'code': 'body_too_large'})
            data = json.loads(self.rfile.read(size))
            open_id = data.get('openId')
            if open_id is not None and not valid_open_id(open_id):
                return self.reply(400, {'code': 'invalid_open_id'})
            if self.path == '/close-tab':
                if not open_id:
                    return self.reply(400, {'code': 'invalid_open_id'})
                return self.reply(200, close_tab(open_id))
            target = data.get('url', '')
            if not valid_target(target):
                return self.reply(400, {'code': 'target_denied'})
            # Chromium's supported CDP HTTP target creation endpoint. No tokens,
            # cookies, DOM or debugger websocket addresses leave this adapter.
            self.reply(200, open_tab(target, open_id))
        except (ValueError, json.JSONDecodeError):
            self.reply(400, {'code': 'invalid_request'})
        except Exception:
            self.reply(503, {'code': 'browser_unavailable'})


if __name__ == '__main__':
    if len(KEY) < 32 or not ALLOWED:
        raise SystemExit('Control key and allowed domains must be configured')
    threading.Thread(target=watch_pages, daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0', 3010), Handler).serve_forever()
