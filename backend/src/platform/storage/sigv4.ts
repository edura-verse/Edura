import { createHash, createHmac } from 'node:crypto';

const sha256 = (d: string | Buffer) => createHash('sha256').update(d).digest('hex');
const hmac = (k: string | Buffer, d: string) => createHmac('sha256', k).update(d).digest();
export const EMPTY_SHA256 = sha256('');
export const payloadHash = (body?: Buffer) => (body ? sha256(body) : EMPTY_SHA256);

/** AWS's URI encoding: everything but RFC 3986 unreserved characters is percent-encoded. */
export const awsEncode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/** The canonical query string: names and values encoded, sorted by name. */
export const canonicalQuery = (q: Record<string, string> = {}) =>
  Object.keys(q)
    .sort()
    .map((k) => `${awsEncode(k)}=${awsEncode(q[k] as string)}`)
    .join('&');

const stamp = (now?: Date) => {
  const amzDate = (now ?? new Date())
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
  return { amzDate, day: amzDate.slice(0, 8) };
};

const signature = (secret: string, day: string, region: string, toSign: string) =>
  createHmac('sha256', hmac(hmac(hmac(hmac(`AWS4${secret}`, day), region), 's3'), 'aws4_request'))
    .update(toSign)
    .digest('hex');

/** AWS Signature Version 4 for one S3-style request (what Cloudflare R2's S3 API checks). */
export function signV4(r: {
  method: string;
  host: string;
  /** Canonical URI: already percent-encoded, starting with "/". */
  path: string;
  /** Query parameters (unencoded); the caller sends them as canonicalQuery(query). */
  query?: Record<string, string>;
  /** Extra headers to sign (lower-case names), e.g. `range`. */
  headers?: Record<string, string>;
  body?: Buffer;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  now?: Date;
}): Record<string, string> {
  const { amzDate, day } = stamp(r.now);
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
    canonicalQuery(r.query),
    ...names.map((n) => `${n}:${String(signed[n]).trim()}`),
    '',
    names.join(';'),
    hash,
  ].join('\n');
  const scope = `${day}/${r.region}/s3/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  return {
    ...signed,
    authorization: `AWS4-HMAC-SHA256 Credential=${r.accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, Signature=${signature(r.secretAccessKey, day, r.region, toSign)}`,
  };
}

/**
 * A presigned request: the returned query string (signature included) lets anyone holding the URL
 * make this one request until it expires. Only `host` is signed and the payload is not, so a
 * browser can PUT any body to it.
 */
export function presignV4(r: {
  method: string;
  host: string;
  path: string;
  query?: Record<string, string>;
  expiresS: number;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  now?: Date;
}): string {
  const { amzDate, day } = stamp(r.now);
  const scope = `${day}/${r.region}/s3/aws4_request`;
  const qs = canonicalQuery({
    ...r.query,
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${r.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(r.expiresS),
    'X-Amz-SignedHeaders': 'host',
  });
  const canonical = [r.method, r.path, qs, `host:${r.host}`, '', 'host', 'UNSIGNED-PAYLOAD'].join(
    '\n',
  );
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  return `${qs}&X-Amz-Signature=${signature(r.secretAccessKey, day, r.region, toSign)}`;
}
