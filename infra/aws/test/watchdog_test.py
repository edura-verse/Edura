# Drives host/watchdog.sh against a fake Docker API (unix socket) and a fake tunnel /ready.
# Run: python3 infra/aws/test/watchdog_test.py (needs sh, curl, awk; uses /tmp/wd like the real one)
import http.server, json, os, socketserver, subprocess, tempfile, threading, time, urllib.parse
S = tempfile.mkdtemp(); SOCK = f'{S}/docker.sock'; STATE = f'{S}/state'
WD = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'host', 'watchdog.sh')
world = {}; restarts = []; tunnel_ok = [True]
def iso(t): return time.strftime('%Y-%m-%dT%H:%M:%S', time.gmtime(t)) + '.123456789Z'
class Docker(http.server.BaseHTTPRequestHandler):
    def reply(self, obj, code=200):
        b = json.dumps(obj).encode(); self.send_response(code)
        self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self):
        u = urllib.parse.urlparse(self.path); q = urllib.parse.parse_qs(u.query)
        if u.path == '/containers/json':
            f = json.loads(q.get('filters', ['{}'])[0]); out = []
            for n, c in world.items():
                if 'health' in f and c['health'] not in f['health']: continue
                if 'name' in f and not any(x in n for x in f['name']): continue
                out.append({'Id': n, 'Names': ['/' + n], 'Labels': {'com.docker.compose.project': 'edura'}})
            return self.reply(out)
        n = u.path.split('/')[2]
        if n in world: return self.reply({'Name': '/' + n, 'State': {'StartedAt': iso(world[n]['started'])}})
        self.reply({'message': 'no such container'}, 404)
    def do_POST(self):
        n = self.path.split('/')[2]; restarts.append(n); world[n]['started'] = time.time()
        world[n]['health'] = world[n].get('after', 'healthy'); self.send_response(204); self.end_headers()
    def log_message(self, *a): pass
class UnixServer(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    def get_request(self): r, _ = super().get_request(); return r, ('local', 0)
class Tunnel(http.server.BaseHTTPRequestHandler):
    def do_GET(self): self.send_response(200 if tunnel_ok[0] else 503); self.end_headers()
    def log_message(self, *a): pass
if os.path.exists(SOCK): os.remove(SOCK)
threading.Thread(target=UnixServer(SOCK, Docker).serve_forever, daemon=True).start()
threading.Thread(target=http.server.ThreadingHTTPServer(('127.0.0.1', 18241), Tunnel).serve_forever, daemon=True).start()
os.makedirs(STATE, exist_ok=True)
def run(secs, history=None, tunnel_args='run'):
    subprocess.run(['rm', '-rf', '/tmp/wd']); os.makedirs('/tmp/wd')
    for n, ts in (history or {}).items(): open(f'/tmp/wd/{n}', 'w').write(''.join(f'{int(time.time()+t)}\n' for t in ts))
    restarts.clear()
    p = subprocess.Popen(['sh', WD], env=dict(os.environ, DOCKER_SOCK=SOCK, STATE_DIR=STATE, INTERVAL='1',
        TUNNEL_READY='http://127.0.0.1:18241/ready', TUNNEL_ARGS=tunnel_args), stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    time.sleep(secs); p.terminate(); out = p.communicate()[0]
    return list(restarts), [l for l in out.splitlines() if 'watching' not in l]
now = time.time()
def reset(**extra):
    world.clear(); world.update({'edura-gateway-1': {'health': 'healthy', 'started': now - 600},
        'edura-web-blue-1': {'health': 'healthy', 'started': now - 300}, 'edura-api-blue-1': {'health': 'healthy', 'started': now - 300}})
    for n, c in extra.items(): world[n.replace('_', '-')].update(c)
checks = []
def check(name, ok, detail): checks.append(ok); print(('PASS' if ok else 'FAIL'), name, '|', detail)

reset(**{'edura_api_blue_1': {'health': 'unhealthy'}}); r, log = run(3.5)
check('unhealthy container is restarted once (and recovers)', r == ['edura-api-blue-1'], (r, log))
reset(**{'edura_api_blue_1': {'health': 'unhealthy', 'after': 'unhealthy'}}); r, log = run(3.5, {'edura-api-blue-1': [-30]})
check('no 2nd restart within 1 minute of the 1st', r == [], (r, log))
reset(**{'edura_api_blue_1': {'health': 'unhealthy', 'after': 'unhealthy'}}); r, log = run(3.5, {'edura-api-blue-1': [-90]})
check('2nd restart allowed after 1 minute, then waits', r == ['edura-api-blue-1'], (r, log))
reset(**{'edura_api_blue_1': {'health': 'unhealthy', 'after': 'unhealthy'}}); r, log = run(3.5, {'edura-api-blue-1': [-500, -300, -100]})
check('3 restarts in 30 min: gives up, says so once', r == [] and sum('leaving it alone' in l for l in log) == 1, (r, log))
reset(**{'edura_api_blue_1': {'health': 'unhealthy'}}); r, log = run(3.5, {'edura-api-blue-1': [-4000, -3000, -2000]})
check('restarts older than 30 min do not count', r == ['edura-api-blue-1'], (r, log))
reset(**{'edura_api_blue_1': {'health': 'unhealthy'}}); open(f'{STATE}/deploying', 'w').close(); r, log = run(3.5)
check('nothing while a deploy runs', r == [], (r, log))
os.utime(f'{STATE}/deploying', (now - 1900, now - 1900)); reset(**{'edura_api_blue_1': {'health': 'unhealthy'}}); r, log = run(3.5)
check('a deploy marker older than 30 min is ignored', r == ['edura-api-blue-1'], (r, log)); os.remove(f'{STATE}/deploying')
reset(**{'edura_gateway_1': {'started': now - 10}}); r, log = run(3.5)
check('web older than the gateway is restarted', r == ['edura-web-blue-1'], (r, log))
reset(); world['edura-portal-1'] = {'health': 'healthy', 'started': now - 900}; r, log = run(3.5)
check('portal older than the gateway is restarted', r == ['edura-portal-1'], (r, log))
reset(); tunnel_ok[0] = False; world['edura-tunnel-1'] = {'health': 'none', 'started': now - 600}; r, log = run(6.5)
check('named tunnel down for 4 checks is restarted', r == ['edura-tunnel-1'], (r, log))
reset(); world['edura-tunnel-1'] = {'health': 'none', 'started': now - 600}; r, log = run(6.5, tunnel_args='--url http://api:8080')
check('quick tunnel is only reported, once', r == [] and sum('quick tunnel' in l for l in log) == 1, (r, log))
tunnel_ok[0] = True; reset(); r, log = run(3.5)
check('healthy stack: nothing happens', r == [] and log == [], (r, log))
print(f'{sum(checks)}/{len(checks)} passed', flush=True)
subprocess.run(['rm', '-rf', '/tmp/wd', S]); os._exit(0 if all(checks) else 1)
