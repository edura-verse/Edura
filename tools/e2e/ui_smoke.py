"""Integrated smoke run: every menu page of the web app, as the roles that should see it, at 375 and 1280 px.

For each page: it loads (no application error, not a 404), has a heading, logs no console errors and does not
scroll sideways. It also opens one detail page per stage where the seed made one. Pages a role must NOT reach are
checked to redirect or refuse (never to show the page's data).

    E2E_STAGE=10 python3 seed.py smk --roles teacher,accountant,hr,student,guardian
    E2E_STAGE=10 python3 ui_smoke.py smk

Uses only the throwaway stack (see e2e_env.py); never a real organization.
"""
import json
import os
import re
import sys

from api import call, ok  # noqa: F401
from cdp import HOME, check, finish, h1, js, login_as, main, nav, page_check, settle, start, stop  # noqa: F401
from e2e_env import REPO

NAV = (REPO / 'frontend/web/app/(app)/nav-config.ts').read_text()
HREFS = sorted({m for m in re.findall(r"href: '(/[^']*)'", NAV) if '[' not in m and not m.startswith('/api')})
# Pages that need a plan feature or data the plain seed does not make are still opened: an empty state is a pass.
SKIP = {'/logout'}
WIDTHS = (375, 1280)
# Staff-only pages a family member or a teacher must not be able to read.
FORBIDDEN = {
    'student': ('/hr', '/payroll', '/inventory/reports', '/admissions/enquiries', '/finance/heads', '/approvals/rules'),
    'guardian': ('/hr', '/payroll', '/inventory/reports', '/admissions/enquiries', '/finance/heads', '/approvals/rules'),
    'teacher': ('/payroll', '/finance/heads', '/hr/staff', '/approvals/rules'),
}


def main_run():
    start('owner')
    bad = []
    # SMOKE_OWNER_PAGES=/a,/b re-checks only those pages as the owner (empty: none), e.g. after a fix.
    only = os.environ.get('SMOKE_OWNER_PAGES')
    for href in HREFS if only is None else [h for h in only.split(',') if h]:
        if href in SKIP:
            continue
        if not page_check(href, 'owner', widths=WIDTHS):
            bad.append(href)
    # The other roles: every link their own menu shows must open cleanly (1280 px), and pages that belong to
    # other roles must not show their data.
    users_ = json.loads((HOME / 'users.json').read_text())
    for role in [r for r in ('teacher', 'accountant', 'hr', 'student', 'guardian') if r in users_]:
        login_as(role)
        nav('/dashboard')
        js("document.querySelectorAll('#sidebar button[aria-expanded=false]').forEach(b => b.click())")  # open every group
        settle()
        links = js("[...document.querySelectorAll('#sidebar a[href]')].map(a => a.getAttribute('href'))") or []
        mine = sorted({h for h in links if h.startswith('/') and h not in SKIP})
        print(f'{role}: {len(mine)} menu links', flush=True)
        check(f'{role} sees a menu', len(mine) > 0, links)
        for href in mine:
            if not page_check(href, role, widths=(1280,)):
                bad.append(f'{role}:{href}')
        for href in FORBIDDEN.get(role, ()):
            nav(href)
            here, text = js('location.pathname'), main()
            gone = here != href or any(w in text.lower() for w in ('not allowed', 'permission', 'forbidden', 'not available', '403'))
            check(f'{role} is kept out of {href}', gone and 'Application error' not in text, (here, text[:120]))
            if not gone:
                bad.append(f'{role}:blocked:{href}')
        login_as('owner')
    print('\nPages with a failing check:', bad or 'none', flush=True)
    stop()
    return finish()


if __name__ == '__main__':
    sys.exit(main_run())
