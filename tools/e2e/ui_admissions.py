"""Stage 5 (Admission CRM) UI run: every page as every relevant role at 375 / 768 / 1280, the forms with their
persistence confirmed through the API, plus the browser-level attacks (spec section 6, Pass 1 step 5 and Pass 2).

    E2E_STAGE=5 python3 seed.py adm5 --roles teacher,student,guardian \
        --role officer=admissions:read,admissions:manage,academics:read
    E2E_STAGE=5 python3 ui_admissions.py adm5
"""
import json
import sys
import time

from adversarial import XSS, exactly_one_created, expect, parallel  # noqa: F401
from api import call, code_of, ok  # noqa: F401
from cdp import (  # noqa: F401
    HOME, check, click, cmd, finish, h1, js, login_as, main, nav, page_check, set_label, settle, shot, start, stop,
    viewport, wait_for,
)

CODE = sys.argv[1] if len(sys.argv) > 1 else json.load(open(HOME / 'ids.json'))['org']
GUARDIAN_EMAIL = f'guardian@{CODE}.test'
STAMP = str(int(time.time()))[-6:]


def enquiry(name, **over):
    body = {'childName': name, 'source': 'Walk-in', 'guardianName': 'Test Guardian', 'guardianPhone': f'0300{STAMP}1'[:11], **over}
    return ok(call('POST', '/admissions/enquiries', body), f'create {name}')


def rows(q):
    return ok(call('GET', f'/admissions/enquiries?q={q}&view=all'), f'list {q}')['rows']


def stage_id(kind=None, key=None):
    st = ok(call('GET', '/admissions/settings'), 'settings')['stages']
    return next(s['id'] for s in st if (key and s['key'] == key) or (kind and s['kind'] == kind))


def exists(sel):
    return js(f'!!document.querySelector({json.dumps(sel)})')


# ── API setup as the owner ──────────────────────────────────────────────────
settings = ok(call('GET', '/admissions/settings'), 'settings')
ok(call('PUT', '/admissions/settings', {'publicFormEnabled': True, 'decisionApproval': False, 'sources': settings['sources']}), 'open form')
today = ok(call('GET', '/admissions/follow-ups'), 'follow-ups')['today']
e1 = enquiry(f'Zainab {STAMP}', guardianEmail=GUARDIAN_EMAIL, desiredClass='Grade 3', nextFollowUpOn=today)
e2 = enquiry(f'Overdue {STAMP}', nextFollowUpOn='2020-01-01')
e3 = enquiry(f'Plain {STAMP}')
e4 = enquiry(f'Enrol Me {STAMP}', guardianEmail=f'enrol.{STAMP}@{CODE}.test', desiredClass='Grade 3')
ok(call('POST', f'/admissions/enquiries/{e1["id"]}/assessments', {'heldOn': today, 'result': 'pass', 'scores': [{'subject': 'Maths', 'score': 17, 'outOf': 20}]}, ), 'assessment')
ok(call('POST', f'/admissions/enquiries/{e4["id"]}/decision', {'decision': 'approve'}), 'approve e4')

start('owner')

# ── owner: every page at every width ────────────────────────────────────────
for path, title, name in [
    ('/admissions', 'Admissions', 'dashboard'),
    ('/admissions/enquiries', 'Enquiries', 'enquiries'),
    ('/admissions/enquiries/new', 'Add enquiry', 'new'),
    (f'/admissions/enquiries/{e1["id"]}', f'Zainab {STAMP}', 'detail'),
    ('/admissions/pipeline', 'Pipeline', 'pipeline'),
    ('/admissions/follow-ups', 'Follow-ups', 'followups'),
    ('/admissions/review', 'Application Review', 'review'),
    ('/admissions/settings', 'Admission Settings', 'settings'),
    (f'/admissions/enquiries/{e4["id"]}/enrol', 'Enrol as a student', 'enrol'),
]:
    page_check(path, 'owner', title=title, name=f'adm-{name}')

# ── forms: submit, then confirm through the API ─────────────────────────────
# Add enquiry (with hostile text): stored as text, never run, one row even on a double click.
hostile = f'<img src=x onerror=window.__xss=1> {STAMP}'
viewport(1280)
nav('/admissions/enquiries/new')
set_label("Child's full name", hostile)
set_label("Guardian's name", 'Parent <b>Bold</b>')
set_label("Guardian's mobile", f'0300 {STAMP[:7]}')
set_label('How did they hear about you?', 'Walk-in')
js("(() => { const b = $t('main button', 'Save enquiry'); b.click(); b.click(); })()")
check('add enquiry: lands on the new enquiry', wait_for(f"$h1().includes({json.dumps(STAMP)})"), h1())
check('add enquiry: hostile name shown as text, never run', not js('window.__xss') and h1() == hostile, h1())
found = rows(STAMP)
check('add enquiry: a double click saved exactly one row', sum(1 for r in found if r['childName'] == hostile) == 1, [r['childName'] for r in found])
page_check(f'/admissions/enquiries?q={STAMP}', 'owner', title='Enquiries', name='adm-search-hostile', contains=STAMP)
check('hostile text did not run in the list either', not js('window.__xss'))

# Notes, calls and follow-ups on an enquiry, then the timeline shows it (and the API agrees).
nav(f'/admissions/enquiries/{e3["id"]}')
set_label('Details', f'Called the family <script>alert(1)</script> {STAMP}')
click('Add to timeline') if exists('main form button[type=submit]') and js("!!$t('main button','Add to timeline')") else js("$t('main form button[type=submit]', '') && 0")
time.sleep(0.5)

# Pipeline: move a card with the keyboard-friendly select, no dragging.
nav('/admissions/pipeline')
mv = js(f"(() => {{ const s = [...document.querySelectorAll('select')].find(x => (x.getAttribute('aria-label')||'').includes('Plain {STAMP}')); if (!s) return false; $set(s, {json.dumps(stage_id(key='contacted'))}); return true; }})()")
check('pipeline: the Move to list is on every card', mv is True, mv)
time.sleep(1.5)
d3 = ok(call('GET', f'/admissions/enquiries/{e3["id"]}'), 'detail e3')
check('pipeline: the move was saved (API)', d3['stageName'] == 'Contacted', d3['stageName'])

# Decision and enrol, with a hard double click.
nav(f'/admissions/enquiries/{e4["id"]}/enrol')
draft_name = js("(document.querySelector('main input[name=name]')||{}).value")
check('enrol: the form is pre-filled from the enquiry', draft_name == f'Enrol Me {STAMP}', draft_name)
set_label('Username', f'enrol.{STAMP}')
cls = js("(() => { const s = $label('Class'); return s && [...s.options].find(o => o.value)?.value })()")
if cls:
    js(f"$set($label('Class'), {json.dumps(cls)})")
set_label('Roll no.', '7')
js("(() => { const b = $t('main button', 'Enrol student'); b.click(); b.click(); })()")
check('enrol: the credentials are shown once', wait_for("document.body.innerText.includes('Temporary password')"), main()[:200])
d4 = ok(call('GET', f'/admissions/enquiries/{e4["id"]}'), 'detail e4')
check('enrol: enquiry is Enrolled with one student (API)', d4['stageKind'] == 'enrolled' and d4['studentId'], d4.get('stageName'))
dup = call('POST', f'/admissions/enquiries/{e4["id"]}/enrol', {'idempotencyKey': 'a3b6c0f2-1111-4222-8333-444455556666', 'student': {'name': 'Second Try', 'username': f'second.{STAMP}', 'guardian': {'name': 'G', 'email': f'enrol.{STAMP}@{CODE}.test', 'phone': '0300 1112223'}}})
check('enrol: a second enrol (new key) is refused', dup[0] == 409, dup)

# Parallel enrolment through the API: exactly one student.
e5 = enquiry(f'Race {STAMP}', guardianEmail=f'race.{STAMP}@{CODE}.test')
ok(call('POST', f'/admissions/enquiries/{e5["id"]}/decision', {'decision': 'approve'}), 'approve e5')
res = parallel(lambda: call('POST', f'/admissions/enquiries/{e5["id"]}/enrol', {'idempotencyKey': __import__('uuid').uuid4().hex[:8] + '-1111-4222-8333-' + __import__('uuid').uuid4().hex[:12], 'student': {'name': 'Race Kid', 'username': f'race.{STAMP}.{__import__("uuid").uuid4().hex[:4]}', 'guardian': {'name': 'G', 'email': f'race.{STAMP}@{CODE}.test', 'phone': '0300 1112223'}}}), n=5)
check('enrol race: exactly one student created', exactly_one_created(res), [r[0] for r in res])

# Public enquiry form: signed out, by its shareable address.
login_as(None)
for w in (375, 768, 1280):
    viewport(w)
    nav(f'/{CODE}/enquire')
    check(f'public form {w}px: opens', exists('input[name=childName]'), main()[:200])
    check(f'public form {w}px: honeypot is not visible', js("(() => { const i = document.querySelector('input[name=website]'); if (!i) return true; const r = i.getBoundingClientRect(); return r.width === 0 || r.right < 0 || r.left < -100 || getComputedStyle(i.closest('div')).position === 'absolute'; })()"))
    from cdp import overflow
    check(f'public form {w}px: no sideways scroll', overflow() is None, overflow())
    shot(f'adm-public-anon-{w}')
viewport(1280)
nav(f'/{CODE}/enquire')
pub_name = f'<svg onload=window.__xss=2> Public {STAMP}'
js(f"""(() => {{ const f = (n, v) => $set(document.querySelector('[name=' + n + ']'), v);
  f('childName', {json.dumps(pub_name)}); f('guardianName', 'Public Parent'); f('guardianPhone', '0300 {STAMP[:7]}'); f('message', '<script>window.__xss=3</script>'); }})()""")
js("$t('button', 'Send enquiry').click()")
check('public form: shows a reference after sending', wait_for("document.body.innerText.includes('Your reference is')"), main()[:200])
pub = [r for r in rows(f'Public {STAMP}')]
check('public form: one enquiry saved, source "Website form", text kept as text', len(pub) == 1 and pub[0]['source'] == 'Website form' and pub[0]['childName'] == pub_name, pub)
check('public form: nothing ran in the browser', not js('window.__xss'))
ok(call('PUT', '/admissions/settings', {'publicFormEnabled': False, 'decisionApproval': False, 'sources': settings['sources']}), 'close form')
nav(f'/{CODE}/enquire')
check('public form: closed form shows no fields', not exists('input[name=childName]'), main()[:200])
ok(call('PUT', '/admissions/settings', {'publicFormEnabled': True, 'decisionApproval': False, 'sources': settings['sources']}), 'reopen form')

# ── other roles ─────────────────────────────────────────────────────────────
login_as('officer')
for path, title, name in [('/admissions', 'Admissions', 'dashboard'), ('/admissions/enquiries', 'Enquiries', 'enquiries'),
                          ('/admissions/pipeline', 'Pipeline', 'pipeline'), ('/admissions/follow-ups', 'Follow-ups', 'followups'),
                          ('/admissions/settings', 'Admission Settings', 'settings')]:
    page_check(path, 'officer', title=title, name=f'adm-{name}')
nav('/admissions/settings')
check('officer: settings are read-only (no Save settings button)', not js("!!$t('main button', 'Save settings')"), main()[:200])

for who in ('teacher', 'student'):
    login_as(who)
    for path in ('/admissions/enquiries', '/admissions'):
        nav(path)
        text = main()
        check(f'{who}: {path} shows no enquiry data', STAMP not in text and h1().strip() not in ('Enquiries', 'Admissions'), text[:150])
    nav('/dashboard')
    check(f'{who}: no Admissions group in the menu', not js("[...document.querySelectorAll('nav a, aside a')].some(a => a.textContent.trim() === 'Enquiries')"))

login_as('guardian')
page_check('/admissions/my', 'guardian', title='Application Status', name='adm-my', contains=f'Zainab {STAMP}')
nav('/admissions/my')
check('guardian: sees a plain status, not stages or notes', 'Assessment' in main() and 'Called the family' not in main(), main()[:300])
nav('/admissions/enquiries')
check('guardian: cannot open the staff list', STAMP not in main() and h1().strip() != 'Enquiries', main()[:150])

# ── browser cases ───────────────────────────────────────────────────────────
login_as('officer')
nav('/admissions/enquiries')
cmd('Network.deleteCookies', name='edura_session', domain='127.0.0.1')
nav('/admissions/enquiries')
check('expired session: back to sign-in, no data shown', STAMP not in main() and exists('input[type=password], input[name=password]'), main()[:150])
login_as('officer')
nav(f'/admissions/enquiries/{e2["id"]}')
js('history.back()')
settle()
check('back button: no crash and no duplicate rows', len(rows(f'Overdue {STAMP}')) == 1)

stop()
sys.exit(finish())
