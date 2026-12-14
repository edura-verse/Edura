"""Where the throwaway test stack lives: ports and data directory come from the environment.

  E2E_STAGE=1                     shorthand: db 5451, api 4021, web 3021, Chrome 9301, data /var/tmp/edura-os/e2e-s1
  or each one explicitly:         E2E_DB_PORT, E2E_API_PORT, E2E_WEB_PORT, E2E_CDP_PORT, E2E_HOME
  E2E_REPO                        the worktree to run (default: the repo this file is in)

Explicit variables win over E2E_STAGE. With neither, this refuses to start: a default port could belong to
somebody else's running stack. `python3 e2e_env.py` prints the settings as shell assignments (up.sh uses it).
"""
import os
import pathlib
import sys

REPO = pathlib.Path(os.environ.get('E2E_REPO') or pathlib.Path(__file__).resolve().parents[2])


def _int(name, stage_default):
    v = os.environ.get(name)
    if v:
        return int(v)
    if stage_default is not None:
        return stage_default
    sys.exit(f'e2e: set E2E_STAGE=<n> or {name} (and the other E2E_* ports) so this never lands on somebody else\'s stack')


_n = os.environ.get('E2E_STAGE')
_n = int(_n) if _n else None
DB_PORT = _int('E2E_DB_PORT', 5450 + _n if _n else None)
API_PORT = _int('E2E_API_PORT', 4020 + _n if _n else None)
WEB_PORT = _int('E2E_WEB_PORT', 3020 + _n if _n else None)
CDP_PORT = _int('E2E_CDP_PORT', 9300 + _n if _n else None)
_home = os.environ.get('E2E_HOME') or (f'/var/tmp/edura-os/e2e-s{_n}' if _n else None)
if not _home:
    sys.exit('e2e: set E2E_STAGE=<n> or E2E_HOME')
HOME = pathlib.Path(_home)
API_ORIGIN = f'http://127.0.0.1:{API_PORT}'
WEB = f'http://127.0.0.1:{WEB_PORT}'
API = f'{API_ORIGIN}/v1'
LOGS, SHOTS, CHROME = HOME / 'logs', HOME / 'shots', HOME / 'chrome'
PASSWORD = 'test-password-123-xyz'  # every seeded account ends up with this one

for d in (HOME, LOGS, SHOTS, CHROME):
    d.mkdir(parents=True, exist_ok=True)

if __name__ == '__main__':
    for k, v in dict(E2E_REPO=REPO, E2E_HOME=HOME, E2E_DB_PORT=DB_PORT, E2E_API_PORT=API_PORT, E2E_WEB_PORT=WEB_PORT, E2E_CDP_PORT=CDP_PORT).items():
        print(f'{k}="{v}"')
