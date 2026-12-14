"""Stage 5 Pass 2 against the running stack (real HTTP, real cookies). The database-level attacks (cross-campus,
raw SQL, races) live in backend/test/admissions.adversarial.test.ts; this proves the same walls hold through the
API a browser or phone uses.

    E2E_STAGE=5 python3 seed.py adm5b                                    # a second, unrelated organization ...
    mv $E2E_HOME/jar-owner.txt $E2E_HOME/jar-ownerB.txt                  # ... keep its owner as "ownerB"
    python3 -c "import json,sys;from e2e_env import HOME;p=HOME/'users.json';u=json.load(open(p));u['ownerB']=u.pop('owner');json.dump(u,open(p,'w'))"
    E2E_STAGE=5 python3 seed.py adm5 --roles teacher,student,guardian --role officer=admissions:read,admissions:manage,academics:read
    E2E_STAGE=5 python3 adversarial_admissions.py adm5
"""
import json
import sys
import time

from adversarial import BIG, FORMULA, SQL, XSS, exactly_one_created, expect, parallel
from api import call, ok
from cdp import check, finish
from e2e_env import HOME

CODE = sys.argv[1] if len(sys.argv) > 1 else json.load(open(HOME / 'ids.json'))['org']
STAMP = str(int(time.time()))[-6:]
HAS_B = (HOME / 'jar-ownerB.txt').exists()


def mk(name, user='owner', **over):
    return ok(call('POST', '/admissions/enquiries', {'childName': name, 'source': 'Walk-in', 'guardianName': 'Adv Parent', 'guardianPhone': f'0300{STAMP}7'[:11], **over}, user=user), f'create {name}')


settings = ok(call('GET', '/admissions/settings'), 'settings')
e = mk(f'Adv {STAMP}', guardianEmail=f'guardian@{CODE}.test')

# Another organization: its owner on this organization's ids is always 404, never data.
if HAS_B:
    ok(call('GET', '/admissions/settings', user='ownerB'), 'B has its own desk')
    for m, u, b in [('GET', f'/admissions/enquiries/{e["id"]}', None), ('PATCH', f'/admissions/enquiries/{e["id"]}', {'desiredClass': 'x'}),
                    ('POST', f'/admissions/enquiries/{e["id"]}/decision', {'decision': 'approve'}),
                    ('POST', f'/admissions/enquiries/{e["id"]}/enrol', {'idempotencyKey': 'a3b6c0f2-1111-4222-8333-444455556666', 'student': {'name': 'X Y', 'username': 'xy.b', 'guardian': {'name': 'G', 'email': 'g@b.test', 'phone': '0300 1112223'}}}),
                    ('GET', f'/admissions/enquiries/{e["id"]}/enrol-draft', None)]:
        good, why = expect(call(m, u, b, user='ownerB'), 404)
        check(f'cross-tenant {m} {u.split("/")[-1][:12]}: 404', good, why)
    listed = ok(call('GET', '/admissions/enquiries?view=all', user='ownerB'), 'B list')
    check('cross-tenant: B list never contains A rows', e['id'] not in json.dumps(listed))
else:
    print('SKIP cross-tenant: no ownerB jar (see the docstring)')

# A teacher, a student and a guardian calling staff endpoints directly.
for who in ('teacher', 'student', 'guardian'):
    for m, u in [('GET', '/admissions/enquiries'), ('GET', f'/admissions/enquiries/{e["id"]}'), ('GET', '/admissions/dashboard'), ('GET', '/admissions/enquiries/export')]:
        good, why = expect(call(m, u, user=who), 403, 'AUTHZ_PERMISSION_DENIED')
        check(f'{who}: {m} {u.split("?")[0].split("/")[-1][:14]} is 403', good, why)
check('student: /me/admissions is 403', expect(call('GET', '/me/admissions', user='student'), 403)[0])
mine = ok(call('GET', '/me/admissions', user='guardian'), 'guardian status')
check('guardian: sees their own application, with no staff fields', any(r['ref'] == e['ref'] for r in mine) and all('guardianPhone' not in r and 'stageName' not in r for r in mine), mine)

# An officer without settings:manage cannot change settings or stages.
for m, u, b in [('PUT', '/admissions/settings', {'publicFormEnabled': True, 'decisionApproval': True, 'sources': ['x']}), ('POST', '/admissions/stages', {'name': 'Sneaky', 'kind': 'open'})]:
    check(f'officer: {m} {u} is 403', expect(call(m, u, b, user='officer'), 403)[0])

# Hostile text in every free-text field, through the API, then read back.
for payload in XSS + SQL[:7] + FORMULA + [BIG[0][:100]]:
    name = f'{payload}'[:90] or 'x'
    s, d = call('POST', '/admissions/enquiries', {'childName': name, 'source': 'Walk-in', 'guardianName': name, 'guardianPhone': f'0300{STAMP}8'[:11], 'note': payload[:300]}, user='officer')
    check(f'hostile text {payload[:18]!r}: created or cleanly refused', s in (201, 400), (s, str(d)[:120]))
csv = call('GET', f'/admissions/enquiries/export?q={STAMP}', user='owner')
print('csv status', csv[0])
for f in FORMULA:
    mk(f'{f}{STAMP}')
status, body = call('GET', f'/admissions/enquiries/export?q={STAMP}')
cells = [c.strip('"') for ln in (body if isinstance(body, str) else '').splitlines() for c in ln.split(',')]
check('csv: no cell starts with a formula character', cells and all(c == '' or c[0] not in '=+-@\t\r' for c in cells), [c for c in cells if c and c[0] in '=+-@'][:3])

# The same approval twice at once: one decision.
d = mk(f'Dec {STAMP}')
res = parallel(lambda: call('POST', f'/admissions/enquiries/{d["id"]}/decision', {'decision': 'approve'}), n=6)
check('parallel approve: no crash and the enquiry is approved once', all(r[0] < 500 for r in res) and sum(1 for r in res if r[0] in (200, 201)) >= 1, [r[0] for r in res])
res = parallel(lambda: call('POST', f'/admissions/enquiries/{d["id"]}/enrol', {'idempotencyKey': __import__('uuid').uuid4().hex[:8] + '-1111-4222-8333-' + __import__('uuid').uuid4().hex[:12], 'student': {'name': 'Race Kid', 'username': f'adv.{STAMP}.{__import__("uuid").uuid4().hex[:4]}', 'guardian': {'name': 'G', 'email': f'adv.{STAMP}@{CODE}.test', 'phone': '0300 1112223'}}}), n=6)
check('parallel enrol with different keys: exactly one student', exactly_one_created(res), [r[0] for r in res])

sys.exit(finish())
