import { createHash, createHmac } from 'node:crypto';

const sha256 = (d: string | Buffer) => createHash('sha256').update(d).digest('hex');
const hmac = (k: string | Buffer, d: string) => createHmac('sha256', k).update(d).digest();
export const EMPTY_SHA256 = sha256('');
export const payloadHash = (body?: Buffer) => (body ? sha256(body) : EMPTY_SHA256);

/** AWS Signature Version 4 for one S3-style request (what Cloudflare R2's S3 API checks). */
export function signV4(r: {
  method: string;
  host: string;
  /** Canonical URI: already percent-encoded, starting with "/". */
  path: string;
  /** Extra headers to sign (lower-case names), e.g. `range`. */
  headers?: Record<string, string>;
  body?: Buffer;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  now?: Date;
}): Record<string, string> {
  const amzDate = (r.now ?? new Date())
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  const day = amzDate.slice(0, 8);
  const hash = payloadHash(r.body);
  const signed: Record<string, string> = {
    ...r.headers,
    host: r.host,
    'x-amz-content-sha256': hash,
    'x-amz-date': amzDate,
  };
  const names = Object.keys(signed).sort();
  const canonical = [
    r.method,
    r.path,
    '',
    ...names.map((n) => `${n}:${String(signed[n]).trim()}`),
    '',
    names.join(';'),
    hash,
  ].join('\n');
  const scope = `${day}/${r.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(
    hmac(hmac(hmac(`AWS4${r.secretAccessKey}`, day), r.region), 's3'),
    'aws4_request',
  );
  const signature = createHmac('sha256', key).update(toSign).digest('hex');
  return {
    ...signed,
    authorization: `AWS4-HMAC-SHA256 Credential=${r.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature}`,
  };
}
