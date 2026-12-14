"""Seed a fresh throwaway organization for a UI run: the owner, an academic year, classes, and one signed-in
person per role you ask for. Everything goes through the real API (and the dev-only activate script for students).

    E2E_STAGE=1 python3 seed.py ACME --roles teacher,accountant,hr,officer,approver,student,guardian [--students 12]
    E2E_STAGE=1 python3 seed.py ACME --role storekeeper=people:read,requisitions:review     # a role of your own

Afterwards `users.json` (in $E2E_HOME, mode 600, never committed) holds every person, and every one has a saved
cookie jar, so `api.call(..., user='hr')` and `cdp.login_as('hr')` work. Passwords are all e2e_env.PASSWORD; the
owner's two-step code is generated from the saved secret by api.login('owner').

Roles: `teacher` is the built-in teacher; accountant, librarian, principal, administrator are the built-in
templates; `student` and `guardian` come from one student added with a guardian. Anything else is a custom role
made from PRESETS below (or --role key=perm,perm). Permissions the backend does not know yet are dropped with a
note, so a preset can already name a permission a later stage adds.
"""
import argparse
import json
import subprocess
import sys
import time

from api import PASSWORD, call, code_of, login, ok, raw, save, save_users, totp, users
from e2e_env import HOME, REPO

# key -> (display name, permissions). Edit or extend as stages add permissions (hr:manage, payroll:read ...).
PRESETS = {
    'hr': ('HR Officer', ['people:read', 'people:manage', 'members:read', 'staffattendance:manage', 'letters:issue', 'letters:manage']),
    'officer': ('Admission Officer', ['people:read', 'people:manage', 'comms:send']),
    'approver': ('Finance Approver', ['finance:read', 'finance:manage', 'fees:read', 'fees:manage']),
    'manager': ('Approvals Manager', ['approvals:manage', 'settings:read']),
    'storekeeper': ('Store Keeper', ['requisitions:request', 'requisitions:review']),
    'observer': ('Observer', ['people:read']),
}
TEMPLATES = ('administrator', 'campus_admin', 'principal', 'accountant', 'hr', 'librarian', 'admission_officer', 'store_keeper')


def password_session(name, email_or_school, temp, username=None):
    """First sign-in with a temporary password, then the compulsory change to the shared test password."""
    u = users()
    body = {'email': email_or_school, 'password': temp} if username is None else {'school': email_or_school, 'username': username, 'password': temp}
    u[name] = {'email': email_or_school, 'password': PASSWORD} if username is None else {'school': email_or_school, 'username': username, 'password': PASSWORD}
    save_users(u)
    s, d = call('POST', '/auth/login', body, user=name)
    assert s < 300, ('first login', name, s, d)
    ok(call('POST', '/auth/change-password', {'currentPassword': temp, 'newPassword': PASSWORD}, user=name), f'change password {name}')
    save(name)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('code', help='the organization code (lowercase letters, digits, hyphens)')
    ap.add_argument('--roles', default='', help='comma list, e.g. teacher,accountant,hr,student,guardian')
    ap.add_argument('--role', action='append', default=[], help='key=perm,perm : a custom role of your own (and a person holding it)')
    ap.add_argument('--approvals', type=int, default=0, help='make N demo approval requests (asked by the officer, decided by the owner); needs the officer role')
    ap.add_argument('--students', type=int, default=0, help='extra demo students for volume (dev seeder, 12 default per call)')
    ap.add_argument('--plan', default='enterprise')
    a = ap.parse_args()
    code = a.code
    owner_email = f'owner@{code}.test'
    wanted = [r for r in a.roles.split(',') if r]
    custom = dict(PRESETS)
    for r in a.role:
        k, _, perms = r.partition('=')
        custom[k] = (k.replace('_', ' ').title(), [p for p in perms.split(',') if p])
        wanted.append(k)

    # 1. the organization and its owner (two-step verification is compulsory for the owner role)
    ok(call('POST', '/signup', {'organizationName': f'{code} Academy', 'type': 'school', 'schoolCode': code, 'address': '1 Test Road, Lahore',
        'city': 'Lahore', 'phone': '03001234567', 'contactEmail': f'contact@{code}.test', 'adminName': 'Test Owner', 'email': owner_email,
        'password': PASSWORD, 'planKey': a.plan, 'students': 50, 'teachers': 5}, user='owner'), 'signup')
    secret = ok(call('POST', '/auth/mfa/setup', {}, user='owner'), 'mfa setup')['secret']
    ok(call('POST', '/auth/mfa/confirm', {'code': totp(secret)}, user='owner'), 'mfa confirm')
    save('owner')
    u = users()
    u['owner'] = {'email': owner_email, 'password': PASSWORD, 'secret': secret, 'role': 'owner', 'school': code}
    save_users(u)

    # 2. an academic year with a term, a section and two classes
    y1 = ok(call('POST', '/academics/sessions', {'name': 'Session 2026-27', 'startsOn': '2026-04-01', 'endsOn': '2027-03-31', 'isCurrent': True}), 'year')
    ok(call('POST', '/academics/terms', {'sessionId': y1['id'], 'name': 'Term 1', 'startsOn': '2026-04-01', 'endsOn': '2026-12-31', 'isCurrent': True}), 'term')
    sec = ok(call('POST', '/academics/sections', {'name': 'A', 'sessionId': y1['id']}), 'section')
    for level in (3, 4):
        ok(call('POST', '/academics/classes', {'sectionId': sec['id'], 'level': level}), f'class {level}')

    # 3. one signed-in person per requested role
    catalog = set(ok(call('GET', '/roles/permissions'), 'catalog'))
    have_templates = set()
    ids = {'org': code, 'year': y1['id']}
    for r in wanted:
        if r in ('student', 'guardian'):
            continue
        email = f'{r}@{code}.test'
        if r == 'teacher':
            res = ok(call('POST', '/people/teachers', {'name': f'Test {r.title()}', 'email': email, 'details': {'salaryMinor': 5000000}}), 'teacher')
        else:
            if r in TEMPLATES:
                if r not in have_templates:
                    ok(call('POST', f'/members/role-templates/{r}'), f'template {r}')
                    have_templates.add(r)
            elif r in custom:
                name, perms = custom[r]
                keep = [p for p in perms if p in catalog]
                if len(keep) < len(perms):
                    print(f'note: {r}: dropped permissions this build does not have: {sorted(set(perms) - catalog)}')
                ok(call('POST', '/roles', {'key': r, 'name': name, 'permissions': keep}), f'role {r}')
            else:
                sys.exit(f'unknown role "{r}": a built-in template ({", ".join(TEMPLATES)}), teacher, student, guardian, a PRESETS key, or --role key=perms')
            res = ok(call('POST', '/people/staff', {'name': f'Test {r.title()}', 'email': email, 'roleKey': r, 'details': {'salaryMinor': 5000000}}), f'staff {r}')
        password_session(r, email, res['tempPassword'])
        u = users()
        u[r]['role'] = r
        save_users(u)
        ids[r] = email

    if 'student' in wanted or 'guardian' in wanted:
        stamp = str(int(time.time()))[-6:]
        uname = f'kid{stamp}'
        res = ok(call('POST', '/people/students', {'name': 'Test Student', 'username': uname, 'guardian': {'name': 'Test Guardian', 'email': f'guardian@{code}.test', 'phone': '0300 1234567'}}), 'student')
        # A new student waits for the owner to approve a payment quote; this dev-only script stands in for that.
        subprocess.run(['corepack', 'pnpm', 'exec', 'tsx', 'src/platform/db/activate-dev.ts', code], cwd=REPO / 'backend', check=True, capture_output=True,
                       env={**__import__('os').environ, **dict(l.split('=', 1) for l in (HOME / 'stack.env').read_text().splitlines() if '=' in l)})
        if 'student' in wanted:
            password_session('student', code, res['tempPassword'], username=uname)
        if 'guardian' in wanted and res.get('guardian', {}).get('tempPassword'):
            password_session('guardian', f'guardian@{code}.test', res['guardian']['tempPassword'])
        ids['student_username'] = uname

    if a.students:
        subprocess.run(['corepack', 'pnpm', 'exec', 'tsx', 'src/platform/db/seed-demo-students-dev.ts', owner_email, f'--count={a.students}', f'--out={HOME}/seedout'],
                       cwd=REPO / 'backend', check=True, capture_output=True,
                       env={**__import__('os').environ, **dict(l.split('=', 1) for l in (HOME / 'stack.env').read_text().splitlines() if '=' in l)})
        subprocess.run(['corepack', 'pnpm', 'exec', 'tsx', 'src/platform/db/activate-dev.ts', code], cwd=REPO / 'backend', check=True, capture_output=True,
                       env={**__import__('os').environ, **dict(l.split('=', 1) for l in (HOME / 'stack.env').read_text().splitlines() if '=' in l)})
    if a.approvals and 'officer' in users():
        env = {**__import__('os').environ, **dict(l.split('=', 1) for l in (HOME / 'stack.env').read_text().splitlines() if '=' in l)}
        subprocess.run(['corepack', 'pnpm', 'exec', 'tsx', 'src/platform/db/seed-demo-approvals-dev.ts', code, ids['officer'], f'--count={a.approvals}'],
                       cwd=REPO / 'backend', check=True, capture_output=True, env=env)
    (HOME / 'ids.json').write_text(json.dumps(ids, indent=2))
    print('ready:', code, '| people:', ', '.join(['owner'] + [r for r in wanted if r in users()]))


if __name__ == '__main__':
    main()
