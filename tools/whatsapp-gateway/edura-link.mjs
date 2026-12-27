// Runs inside the gateway's container (infra/aws/host/whatsapp.sh): the dashboard is not reachable
// from outside the server, so this does the same steps over the gateway's admin API.
//   node edura-link.mjs status         exit 0 connected, 3 not connected
//   node edura-link.mjs link <number>  prints the code to type on that phone, waits for the link
//                                     (LINK_WAIT_MS=0: prints the code and leaves)
//   node edura-link.mjs wait           waits for the link; exit 0 connected, 3 still not
//   node edura-link.mjs key            prints a new API key for Edura (nothing else)
//   node edura-link.mjs key-ok         exit 0 when $WHATSAPP_KEY is accepted, 3 when not
//   node edura-link.mjs test <number>  sends a test message with $WHATSAPP_KEY

const base = `http://127.0.0.1:${process.env.PORT || 3000}`;
const waitMs = Number(process.env.LINK_WAIT_MS || 180_000);
const settleMs = Number(process.env.SETTLE_MS || 20_000);

async function call(path, { body, token, key } = {}) {
  const res = await fetch(`${base}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { 'x-api-key': key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  return { status: res.status, body: await res.json().catch(() => ({})) };
}

async function ok(path, options) {
  const res = await call(path, options);
  if (res.status >= 300) throw new Error(res.body.error || `the gateway answered ${res.status}`);
  return res.body;
}

async function signIn() {
  const { token } = await ok('/api/admin/auth/login', {
    body: { password: process.env.ADMIN_PASSWORD },
  });
  return token;
}

/** The number with its country code. Ten digits or a leading 0 is a local number. */
function number(raw) {
  const digits = String(raw ?? '').replace(/[\s+-]/g, '');
  if (!/^[1-9]\d{10,14}$/.test(digits))
    throw new Error('Give the number with its country code, e.g. 923001234567 (not 0300...).');
  return digits;
}

const sendersOf = async (token) => (await ok('/api/admin/senders', { token })).pool.senders;

/** States in which the number is still linked (or lost for good): a new code would not help. */
const KEEPS_LINK = ['cooldown', 'paused', 'banned'];

function describe(sender) {
  if (!sender) return 'not connected: no number is linked';
  if (sender.status === 'cooldown')
    return `linked, but resting until ${sender.cooldownUntil} (${sender.lastError || 'sending limit'})`;
  if (sender.status === 'paused') return 'linked, but paused';
  if (sender.status === 'banned') return 'WhatsApp has banned this number: link another one';
  return `not connected (${sender.status})`;
}

/** Asks /health only: it needs no sign-in, and sign-ins are limited. */
async function connectedWithin(ms) {
  const until = Date.now() + ms;
  do {
    if ((await ok('/health')).whatsappReady) return true;
    await new Promise((done) => setTimeout(done, 3000));
  } while (Date.now() < until);
  return false;
}

const commands = {
  async wait() {
    const up = await connectedWithin(waitMs);
    console.log(up ? 'Linked and connected.' : 'Not linked yet.');
    return up ? 0 : 3;
  },

  async status() {
    if ((await ok('/health')).whatsappReady) {
      console.log('connected');
      return 0;
    }
    // /health stays "not ready" after a rest ends until the next message, so ask each number.
    const senders = await sendersOf(await signIn());
    const up = senders.some((s) => s.ready);
    console.log(up ? 'connected' : describe(senders[0]));
    return up ? 0 : 3;
  },

  async link(raw) {
    const phone = number(raw);
    const token = await signIn();
    const find = async () => (await sendersOf(token)).find((s) => s.phone === `+${phone}`);
    let existing = await find();
    // A linked number needs a few seconds to reconnect after a start, and asking for a new code
    // throws its session away: give it that time first.
    const settled = Date.now() + settleMs;
    while (
      existing &&
      !existing.ready &&
      !KEEPS_LINK.includes(existing.status) &&
      Date.now() < settled
    ) {
      await new Promise((done) => setTimeout(done, 2000));
      existing = await find();
    }
    if (existing?.ready) {
      console.log('This number is already linked and connected.');
      return 0;
    }
    // Pairing again clears the saved session: never for a number that only cannot send right now.
    if (existing && KEEPS_LINK.includes(existing.status)) {
      console.log(describe(existing));
      return existing.status === 'banned' ? 3 : 0;
    }
    const paired = existing
      ? await ok(`/api/admin/senders/${existing.id}/pair`, { token, body: { phone } })
      : await ok('/api/admin/senders', { token, body: { label: 'Edura', phone } });
    console.log(`\nLinking code: ${paired.pairingCode}\n`);
    console.log('On that phone: WhatsApp > Linked devices > Link a device >');
    console.log('Link with phone number instead, and type the code.');
    if (waitMs === 0) return 0; // whoever asked comes back with "wait"
    console.log('Waiting...');
    const until = Date.now() + waitMs;
    while (Date.now() < until) {
      await new Promise((done) => setTimeout(done, 3000));
      if ((await sendersOf(token)).find((s) => s.id === paired.senderId)?.ready) {
        console.log('Linked and connected.');
        return 0;
      }
    }
    console.log('Not linked yet. Run the same command again for a new code.');
    return 3;
  },

  async key() {
    const token = await signIn();
    const { apps } = await ok('/api/admin/apps', { token });
    const app = apps.find((a) => a.name === 'Edura');
    const made = app
      ? await ok(`/api/admin/apps/${app.id}/keys`, { token, body: { name: 'server' } })
      : await ok('/api/admin/apps', { token, body: { name: 'Edura' } });
    process.stdout.write(made.apiKey);
    return 0;
  },

  async 'key-ok'() {
    // An empty message is refused (400) only after the key was accepted.
    const { status } = await call('/api/v1/send-message', {
      key: process.env.WHATSAPP_KEY,
      body: {},
    });
    return status === 400 ? 0 : 3;
  },

  async test(raw) {
    await ok('/api/v1/send-message', {
      key: process.env.WHATSAPP_KEY,
      body: { phone: number(raw), text: 'Edura test message: WhatsApp codes can be sent.' },
    });
    console.log('Sent. Check that it arrived on that phone.');
    return 0;
  },
};

const [name, arg] = process.argv.slice(2);
const run = Object.hasOwn(commands, name ?? '') ? commands[name] : null;
if (!run) {
  console.error('Usage: node edura-link.mjs status|link <number>|wait|key|key-ok|test <number>');
  process.exit(2);
}
run(arg).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err.message);
    process.exit(1);
  },
);
