"""Small helpers for the Pass 2 attacks (spec section 6), so every stage writes them the same way.

    from adversarial import *
    parallel(lambda: call('POST', '/x', body, user='teacher'), n=5)      # the same request at once -> list of (status, body)
    exactly_one_created(results)                                         # 201/200 once, the rest 409/refused
    for payload in XSS: ...                                              # put in every free-text field, then read the page back
    cross_tenant(call_a, call_b)                                         # B's session on A's ids must be 404, never data
    expect(call('GET', '/jobs', user='teacher'), 403, 'AUTHZ_PERMISSION_DENIED')
"""
from concurrent.futures import ThreadPoolExecutor

from api import call, code_of  # noqa: F401  (re-exported for scripts)

XSS = ['<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', "'; alert(1); //", '<svg onload=alert(1)>', '{{7*7}}', '${7*7}', '‮<b>x</b>']
SQL = ["' OR '1'='1", "'; drop table users; --", '" OR 1=1 --', '%', '_', '\\', "1; select pg_sleep(5)", '\x00']
FORMULA = ['=1+1', '+1+1', '-1+1', '@SUM(1,1)', '=HYPERLINK("http://x","y")', '\t=1+1', '=cmd|\' /C calc\'!A0']
BIG = ['A' * 10_000, 'é' * 5_000, '\U0001f600' * 2_000]
NUMBERS = [0, -1, 1, 2**31 - 1, 2**31, 2**53, 1.5, '1e3', 'NaN', None]


def parallel(fn, n=5):
    """Run `fn` n times at the same moment. Returns the n (status, body) pairs."""
    with ThreadPoolExecutor(max_workers=n) as ex:
        return [f.result() for f in [ex.submit(fn) for _ in range(n)]]


def exactly_one_created(results, created=(200, 201)):
    """True when exactly one call created/decided and every other was refused (4xx), none crashed (5xx)."""
    ok = [r for r in results if r[0] in created]
    bad = [r for r in results if r[0] >= 500]
    return len(ok) == 1 and not bad and all(r[0] < 500 for r in results)


def expect(r, status, code=None):
    """(True, '') when the status (and error code) match, else (False, what happened). Feed it to cdp.check."""
    s, d = r
    good = s == status and (code is None or (isinstance(d, dict) and d.get('code') == code))
    return good, '' if good else f'{s} {d if not isinstance(d, str) else d[:120]}'


def cross_tenant(call_a, call_b):
    """call_a() works for the owner of A; call_b() is the same request with B's session. B must get 404, no data."""
    a, b = call_a(), call_b()
    return (a[0] < 300 and b[0] == 404), f'A {a[0]} / B {b[0]}'
