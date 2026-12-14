"""Headless Chrome over the DevTools protocol (plain Python + websocket-client, no npm).

    from cdp import *
    start('owner')                                  # Chrome with the owner's cookies, 1280x900
    nav('/approvals'); check('title', h1() == 'Approvals')
    for w in VIEWPORTS: ...                          # 375, 768, 1280
    page_check('/approvals', 'owner', title='Approvals')   # every width: loads, no console errors, no sideways scroll, screenshot
    login_as('teacher')                              # swap to another seeded person's session
    sys.exit(finish())

Checks collect in `results`; `finish()` prints the count and returns the exit code. Screenshots go to
$E2E_HOME/shots/<name>.png (name them page-role-width). The address bar only shows the URL mask, so a page is
proven by `served()` finding its GET in the web log.
"""
import base64
import http.cookiejar
import json
import subprocess
import time
import urllib.request

import websocket

from e2e_env import CDP_PORT, CHROME, HOME, LOGS, SHOTS, WEB

VIEWPORTS = (375, 768, 1280)
# Console noise that is not a defect (the browser asking for files that do not exist in dev).
IGNORE_CONSOLE = ['favicon', 'Download the React DevTools', '[HMR]', '[Fast Refresh]', 'Failed to load resource: the server responded with a status of 404']
_id = 0
proc = None
ws = None
_events = []
_user = None
results = []


def _load_jar(user):
    jar = http.cookiejar.MozillaCookieJar(str(HOME / f'jar-{user}.txt'))
    jar.load(ignore_discard=True, ignore_expires=True)
    return jar


def set_cookies(user):
    cmd('Network.clearBrowserCookies')
    if user is None:
        return
    for c in _load_jar(user):
        cmd('Network.setCookie', name=c.name, value=c.value, domain='127.0.0.1', path='/', httpOnly=True)


def start(user='owner', width=1280, height=900):
    global ws, proc, _user
    proc = subprocess.Popen(['google-chrome', '--headless=new', f'--remote-debugging-port={CDP_PORT}', f'--user-data-dir={CHROME}',
                             f'--window-size={width},{height}', '--no-first-run', '--disable-gpu', '--disable-extensions', 'about:blank'],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    tabs = []
    for _ in range(80):
        try:
            tabs = json.load(urllib.request.urlopen(f'http://127.0.0.1:{CDP_PORT}/json'))
            break
        except Exception:
            time.sleep(0.25)
    page = [t for t in tabs if t['type'] == 'page'][0]
    ws = websocket.create_connection(page['webSocketDebuggerUrl'], timeout=90, suppress_origin=True)
    for m in ('Page.enable', 'Runtime.enable', 'Network.enable', 'DOM.enable', 'Log.enable'):
        cmd(m)
    viewport(width, height)
    login_as(user)


def login_as(user):
    """Switch the browser to another seeded person (their jar must exist: api.login(name) or seed.py)."""
    global _user
    _user = user
    set_cookies(user)


def stop():
    try:
        ws.close()
    except Exception:
        pass
    if proc:
        proc.terminate()


def cmd(method, **params):
    global _id
    _id += 1
    my = _id
    ws.send(json.dumps({'id': my, 'method': method, 'params': params}))
    while True:
        m = json.loads(ws.recv())
        if m.get('id') == my:
            if 'error' in m:
                raise RuntimeError(f"{method}: {m['error']}")
            return m.get('result', {})
        if 'method' in m:
            _events.append(m)


def js(expr):
    r = cmd('Runtime.evaluate', expression=expr, awaitPromise=True, returnByValue=True)
    if 'exceptionDetails' in r:
        raise RuntimeError(r['exceptionDetails'].get('exception', {}).get('description', str(r['exceptionDetails'])))
    return r['result'].get('value')


HELPERS = r"""
window.$t = (sel, text) => [...document.querySelectorAll(sel)].find(e => e.textContent.trim().includes(text));
window.$set = (el, v) => {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
};
window.$label = (text) => { const l = [...document.querySelectorAll('main label')].find(l => l.textContent.trim().startsWith(text)); return l && (l.querySelector('select,input,textarea') || document.getElementById(l.htmlFor)); };
window.$opt = (sel, text) => [...sel.options].find(o => o.textContent.includes(text))?.value;
window.$main = () => (document.querySelector('main') || document.body).innerText;
window.$h1 = () => (document.querySelector('main h1') || {}).textContent || '';
"""


def settle(t=0.5, limit=60):
    end = time.time() + limit
    last = None
    stable = 0
    while time.time() < end:
        time.sleep(t)
        try:
            cur = js("document.readyState + '|' + document.body.innerText.length")
        except Exception:
            continue
        stable = stable + 1 if (cur == last and cur.startswith('complete')) else 0
        if stable >= 3:
            break
        last = cur
    try:
        js(HELPERS)
    except Exception:
        pass


_navs = 0


def nav(path):
    global _navs
    _navs += 1
    # A production-mode web server rate-limits per client IP, and there is no edge proxy here: give each page its own
    # address in the header the stack names (CLIENT_IP_HEADER=x-local-test-ip). A dev-mode server ignores it.
    cmd('Network.setExtraHTTPHeaders', headers={'x-local-test-ip': f'10.{_navs // 250 % 250}.{_navs % 250}.7'})
    cmd('Page.navigate', url=WEB + path)
    settle()


def wait_for(expr, limit=45):
    end = time.time() + limit
    while time.time() < end:
        try:
            if js(HELPERS + ';' + expr if '$' in expr else expr):
                return True
        except Exception:
            pass
        time.sleep(0.3)
    return False


def click(text, sel='button,a'):
    sel = ','.join('main ' + x for x in sel.split(','))
    hit = js(f"(() => {{ const e = $t({json.dumps(sel)}, {json.dumps(text)}); if (!e) return false; e.click(); return true; }})()")
    if not hit:
        raise RuntimeError(f'no {sel} "{text}"')


def set_label(label, value, by_text=False):
    v = f"$opt($label({json.dumps(label)}), {json.dumps(value)})" if by_text else json.dumps(value)
    r = js(f"(() => {{ const el = $label({json.dumps(label)}); if (!el) return 'no field'; const v = {v}; if (v === undefined) return 'no option'; $set(el, v); return true; }})()")
    if r is not True:
        raise RuntimeError(f'{label}: {r}')


def upload(path):
    root = cmd('DOM.getDocument', depth=-1)['root']['nodeId']
    cmd('DOM.setFileInputFiles', files=[path], nodeId=cmd('DOM.querySelector', nodeId=root, selector='input[type=file]')['nodeId'])


def h1():
    return js("(document.querySelector('main h1')||{}).textContent||''")


def main():
    return js("(document.querySelector('main')||document.body).innerText")


def served(route):
    """How many times the web server answered `GET <route>` with 200 (proof a routed page was opened)."""
    log = LOGS / 'web.log'
    return sum(1 for ln in open(log, errors='ignore') if f'GET {route}' in ln and ' 200 ' in ln) if log.exists() else 0


# ── viewport, overflow, console ────────────────────────────────────────────

def viewport(width, height=900):
    cmd('Emulation.setDeviceMetricsOverride', width=width, height=height, deviceScaleFactor=1, mobile=width < 500)


def overflow():
    """None when the page does not scroll sideways; else what is too wide. A table inside .table-wrap scrolls in its card and is fine."""
    return js("""(() => {
      const de = document.documentElement, w = window.innerWidth;
      if (de.scrollWidth <= w + 1 && document.body.scrollWidth <= w + 1) return null;
      const bad = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && !e.closest('.table-wrap'); })
        .slice(0, 5).map(e => e.tagName.toLowerCase() + (e.className && typeof e.className === 'string' ? '.' + e.className.split(' ')[0] : '') + ' right=' + Math.round(e.getBoundingClientRect().right));
      return { scrollWidth: de.scrollWidth, innerWidth: w, offenders: bad };
    })()""")


def console_errors(clear=True):
    """Errors the page logged since the last call: console.error, uncaught exceptions, failed resource loads."""
    out = []
    for m in _events:
        p = m.get('params', {})
        if m['method'] == 'Runtime.consoleAPICalled' and p.get('type') == 'error':
            out.append(' '.join(str(a.get('value', a.get('description', ''))) for a in p.get('args', [])))
        elif m['method'] == 'Runtime.exceptionThrown':
            d = p.get('exceptionDetails', {})
            out.append(d.get('exception', {}).get('description') or d.get('text', 'exception'))
        elif m['method'] == 'Log.entryAdded' and p.get('entry', {}).get('level') == 'error':
            out.append(p['entry'].get('text', '') + ' ' + p['entry'].get('url', ''))
    if clear:
        _events.clear()
    return [e for e in out if not any(i in e for i in IGNORE_CONSOLE)]


def shot(name):
    d = cmd('Page.captureScreenshot', format='png', captureBeyondViewport=True)
    (SHOTS / f'{name}.png').write_bytes(base64.b64decode(d['data']))


def check(name, cond, detail=''):
    results.append((name, bool(cond)))
    print(('PASS ' if cond else 'FAIL ') + name + ('' if cond else f'  [{str(detail)[:300]}]'), flush=True)


def page_check(path, role, title=None, name=None, contains=None, widths=VIEWPORTS):
    """Open `path` as the signed-in person at each width: it loads, shows `title` as its h1 (if given), logs no console
    errors, does not scroll sideways, and is screenshotted as <name>-<role>-<width>.png. Returns True when all pass."""
    name = name or path.strip('/').replace('/', '-') or 'home'
    good = True
    for w in widths:
        viewport(w)
        console_errors()
        nav(path)
        errs = console_errors()
        ovf = overflow()
        text = main()
        tests = [
            (f'{name} {role} {w}px: loads', 'Application error' not in text and '404' not in h1() and bool(text.strip()), text[:120]),
            (f'{name} {role} {w}px: no console errors', not errs, errs),
            (f'{name} {role} {w}px: no sideways scroll', ovf is None, ovf),
        ]
        if title:
            tests.append((f'{name} {role} {w}px: title "{title}"', h1().strip() == title, h1()))
        if contains:
            tests.append((f'{name} {role} {w}px: shows "{contains}"', contains in text, text[:200]))
        for n, c, d in tests:
            check(n, c, d)
            good &= bool(c)
        shot(f'{name}-{role}-{w}')
    viewport(1280)
    return good


def finish():
    n = sum(1 for _, ok_ in results if ok_)
    print(f'\n{n}/{len(results)} passed', flush=True)
    return 0 if n == len(results) else 1
