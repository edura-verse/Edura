"""Backend API calls as any seeded person (one cookie jar per person), plus raw downloads.

    from api import call, ok, login, as_user
    login('owner')                        # signs in (password, and the 6-digit code for the owner) and saves the jar
    ok(call('GET', '/people/students'), 'students')                 # as the owner
    call('GET', '/approvals', user='teacher')                       # as someone else
    call('GET', '/approvals', user=None)                            # with no session at all
    status, body, headers = raw('GET', '/approvals?format=csv', user='hr')   # files: body is bytes
"""
import base64
import hashlib
import hmac
import http.cookiejar
import json
import struct
import time
import urllib.error
import urllib.request

from e2e_env import API, HOME, PASSWORD, WEB

USERS = HOME / 'users.json'  # {name: {email, password, role, secret?, school?, username?}}, local data, never committed


def users():
    return json.loads(USERS.read_text()) if USERS.exists() else {}


def save_users(u):
    USERS.write_text(json.dumps(u, indent=2))
    USERS.chmod(0o600)


def totp(secret):
    k = base64.b32decode(secret.upper() + '=' * (-len(secret) % 8))
    h = hmac.new(k, struct.pack('>Q', int(time.time()) // 30), hashlib.sha1).digest()
    o = h[-1] & 15
    return '%06d' % ((struct.unpack('>I', h[o:o + 4])[0] & 0x7FFFFFFF) % 1000000)


_jars = {}


def jar_path(user):
    return HOME / f'jar-{user}.txt'


def _opener(user):
    if user is None:
        return urllib.request.build_opener()
    if user not in _jars:
        jar = http.cookiejar.MozillaCookieJar(str(jar_path(user)))
        try:
            jar.load(ignore_discard=True, ignore_expires=True)
        except FileNotFoundError:
            pass
        _jars[user] = jar
    return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(_jars[user]))


def save(user='owner'):
    if user in _jars:
        _jars[user].save(ignore_discard=True, ignore_expires=True)
        jar_path(user).chmod(0o600)


def forget(user):
    _jars.pop(user, None)
    jar_path(user).unlink(missing_ok=True)


def raw(method, path, body=None, user='owner', headers=None):
    """(status, bytes, headers). `user=None` sends no cookie at all."""
    h = {'origin': WEB, **({'content-type': 'application/json'} if body is not None else {}), **(headers or {})}
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        r = _opener(user).open(req)
        return r.status, r.read(), dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def call(method, path, body=None, user='owner', headers=None):
    """(status, parsed JSON or None). Errors come back as the problem document, never raised."""
    s, t, _ = raw(method, path, body, user, headers)
    try:
        return s, (json.loads(t) if t else None)
    except ValueError:
        return s, t.decode('utf-8', 'replace')


def ok(r, what):
    s, d = r
    assert s < 300, (what, s, d)
    return d


def login(user='owner'):
    """Sign in as a seeded person and keep the session in their jar."""
    u = users()[user]
    forget(user)
    body = {'email': u['email'], 'password': u.get('password', PASSWORD)} if u.get('email') else {'school': u['school'], 'username': u['username'], 'password': u.get('password', PASSWORD)}
    s, d = call('POST', '/auth/login', body, user=user)
    if s == 401 and isinstance(d, dict) and d.get('code') == 'AUTH_MFA_CODE_REQUIRED' and u.get('secret'):
        s, d = call('POST', '/auth/login', {**body, 'code': totp(u['secret'])}, user=user)
    assert s < 300, ('login', user, s, d)
    save(user)
    return d


def code_of(r):
    """The stable error code of a failed call, or None."""
    d = r[1]
    return d.get('code') if isinstance(d, dict) else None
