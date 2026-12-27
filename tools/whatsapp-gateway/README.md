# Free WhatsApp codes (OpenWA-OTP gateway)

A small server that sends Edura's one-time codes from an ordinary WhatsApp number. It is
[OpenWA-OTP](https://github.com/UmangSattawan/OpenWA-OTP) (MIT) with `edura.patch`:

- `POST /api/v1/send-message` sends text Edura wrote (upstream can only send codes it makes itself);
- it refuses to start without `ADMIN_PASSWORD`;
- it reports a standard browser name to WhatsApp (linking by code can be refused otherwise);
- it listens on `127.0.0.1` unless `HOST` is set.

**Know the risk before using it.** It drives WhatsApp with an unofficial client, which WhatsApp's
rules prohibit. The number can be banned at any time, and then no codes go out until another number
is linked. Use a number bought for this, never a personal or an organization's main number. For a
supported service use Meta's API instead (`docs/integrations/whatsapp.md`).

## 1. Build

    tools/whatsapp-gateway/setup.sh ~/edura-whatsapp-gateway

## 2. Start

    cd ~/edura-whatsapp-gateway
    NODE_ENV=production PORT=3100 ADMIN_PASSWORD='a long password' pnpm start

It keeps the linked session in `auth_info/` and its settings in `data/`: keep both folders private and
on disk across restarts. Anyone who copies `auth_info/` can use the WhatsApp number.

## 3. Link the number

Open `http://127.0.0.1:3100` and sign in. Under **Numbers**, type the sending number with its country
code (`923001234567`, not `0300...`) and press **Get Code**. On that phone: WhatsApp, Linked devices,
Link with phone number, and type the 8-digit code shown.

## 4. Make the key

Under **Apps** press **New App**, name it `Edura`, press **Create App & Key** and copy the
`wa_live_...` key (shown once).

## 5. Point Edura at it

    WHATSAPP_CODES=gateway
    WHATSAPP_GATEWAY_URL=http://127.0.0.1:3100
    WHATSAPP_GATEWAY_KEY=wa_live_...

In production the address must be `https`, or a container or `localhost` name on the same machine.
Edura's API runs in a container in production, so `127.0.0.1` there means the container itself: run
the gateway as a container on the same network (`http://whatsapp-gateway:3100`, with `HOST=0.0.0.0`
inside it) or behind `https`.

## Limits

One message at a time, with a pause of a few seconds between them. Per linked number: 30 an hour and
150 a day by default (**Settings** in the dashboard). Past that, codes fail until the window passes;
link a second number or move to Meta.
