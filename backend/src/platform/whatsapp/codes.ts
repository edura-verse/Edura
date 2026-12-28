// One-time codes over WhatsApp, from Edura itself (not an institute's Communications hub, which has
// its own sender). Two ways to send, chosen by WHATSAPP_CODES:
//   meta     the official WhatsApp Cloud API with an approved Authentication template (paid);
//   gateway  a self-hosted OpenWA-OTP with Edura's patch (tools/whatsapp-gateway). Free, but it uses
//            an unofficial WhatsApp client, so the sending number can be banned at any time.
// Edura makes, stores and checks every code itself (OtpService); the sender only carries it.

export interface WhatsAppCodePort {
  /** `to`: digits with the country code, no "+". Throws when the message was not accepted. */
  send(m: { to: string; code: string; minutes: number }): Promise<void>;
}

/** The sender knows the number has no WhatsApp account. */
export class NotOnWhatsAppError extends Error {}

export interface WhatsAppCodeEnv {
  NODE_ENV: string;
  WHATSAPP_CODES: 'off' | 'log' | 'gateway' | 'meta';
  WHATSAPP_GATEWAY_URL?: string;
  WHATSAPP_GATEWAY_KEY?: string;
  WHATSAPP_CODE_PHONE_NUMBER_ID?: string;
  WHATSAPP_CODE_ACCESS_TOKEN?: string;
  WHATSAPP_CODE_TEMPLATE?: string;
  WHATSAPP_CODE_TEMPLATE_LANG: string;
}

/** Codes may travel unencrypted only inside one machine or a private container network. */
function safeGatewayUrl(raw: string, nodeEnv: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  if (nodeEnv !== 'production') return true;
  // "localhost", or a container name such as "whatsapp-gateway".
  return url.hostname === '127.0.0.1' || !/[.:]/.test(url.hostname);
}

function gatewaySender(baseUrl: string, key: string, fetchImpl: typeof fetch): WhatsAppCodePort {
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/v1/send-message`;
  return {
    async send({ to, code, minutes }) {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'x-api-key': key, 'content-type': 'application/json' },
        body: JSON.stringify({
          phone: to,
          text: `Your Edura code is ${code}. It works for ${minutes} minutes. Do not share it.`,
        }),
        // The gateway queues messages and pauses between them.
        signal: AbortSignal.timeout(30_000),
      });
      if (res.ok) return;
      const body = (await res.json().catch(() => ({}))) as { code?: string };
      if (body.code === 'NOT_ON_WHATSAPP') throw new NotOnWhatsAppError();
      throw new Error(`code not sent: the WhatsApp gateway answered ${res.status}`);
    },
  };
}

function metaSender(
  phoneNumberId: string,
  token: string,
  template: string,
  language: string,
  fetchImpl: typeof fetch,
): WhatsAppCodePort {
  return {
    async send({ to, code }) {
      const res = await fetchImpl(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to,
          type: 'template',
          // An Authentication template takes the code twice: in its text and in its copy button.
          template: {
            name: template,
            language: { code: language },
            components: [
              { type: 'body', parameters: [{ type: 'text', text: code }] },
              {
                type: 'button',
                sub_type: 'url',
                index: '0',
                parameters: [{ type: 'text', text: code }],
              },
            ],
          },
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`code not sent: Meta answered ${res.status}`);
    },
  };
}

/**
 * The configured sender, or null when codes cannot be sent (off, or settings missing). A half-set
 * configuration hides the option and says why in the log; it never stops the server.
 */
export function createWhatsAppCodes(
  env: WhatsAppCodeEnv,
  fetchImpl: typeof fetch = fetch,
): WhatsAppCodePort | null {
  const off = (why: string) => {
    console.warn(`[whatsapp codes off] ${why}`);
    return null;
  };
  switch (env.WHATSAPP_CODES) {
    case 'off':
      return null;
    case 'log':
      if (env.NODE_ENV === 'production') return off('"log" is for development only');
      return {
        async send(m) {
          console.warn(`\n[whatsapp, not sent] to +${m.to}: code ${m.code}\n`);
        },
      };
    case 'gateway': {
      const url = env.WHATSAPP_GATEWAY_URL;
      const key = env.WHATSAPP_GATEWAY_KEY;
      if (!url || !key) return off('set WHATSAPP_GATEWAY_URL and WHATSAPP_GATEWAY_KEY');
      if (!safeGatewayUrl(url, env.NODE_ENV)) return off('WHATSAPP_GATEWAY_URL must be https');
      return gatewaySender(url, key, fetchImpl);
    }
    case 'meta': {
      const id = env.WHATSAPP_CODE_PHONE_NUMBER_ID;
      const token = env.WHATSAPP_CODE_ACCESS_TOKEN;
      const template = env.WHATSAPP_CODE_TEMPLATE;
      if (!id || !/^\d{5,25}$/.test(id) || !token || !template)
        return off(
          'set WHATSAPP_CODE_PHONE_NUMBER_ID, WHATSAPP_CODE_ACCESS_TOKEN and WHATSAPP_CODE_TEMPLATE',
        );
      return metaSender(id, token, template, env.WHATSAPP_CODE_TEMPLATE_LANG, fetchImpl);
    }
  }
}
