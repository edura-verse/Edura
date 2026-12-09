import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Env } from '../config/env.js';
import { canonicalQuery, presignV4, signV4 } from './sigv4.js';

/** Where uploaded files live. Keys are always `<institutionId>/<fileId>`: tenant-prefixed. */
export interface FileStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  /** Removes the object; a missing one is not an error. */
  delete(key: string): Promise<void>;
}

const KEY = /^[0-9a-f-]{36}\/[0-9a-f-]{36}$/;
const checked = (key: string) => {
  if (!KEY.test(key)) throw new Error('invalid storage key');
  return key;
};

/** Development and tests: a folder on disk. Never used in production (the host is read-only). */
export class LocalStore implements FileStore {
  constructor(private readonly dir: string) {}
  private path(key: string) {
    return join(resolve(this.dir), checked(key));
  }
  async put(key: string, body: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  async get(key: string) {
    return readFile(this.path(key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
  }
  async delete(key: string) {
    await unlink(this.path(key)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
}

/** Cloudflare R2 through its S3-compatible API (path-style URLs, region "auto"). */
export class R2Store implements FileStore {
  private readonly url: URL;
  constructor(
    private readonly o: {
      endpoint: string;
      bucket: string;
      accessKeyId: string;
      secretAccessKey: string;
    },
  ) {
    this.url = new URL(o.endpoint);
  }
  private async call(
    method: 'PUT' | 'GET' | 'DELETE' | 'POST',
    key: string,
    body?: Buffer,
    contentType?: string,
    query?: Record<string, string>,
  ) {
    const path = `/${this.o.bucket}/${checked(key)}`;
    const headers = signV4({
      method,
      host: this.url.host,
      path,
      query,
      body,
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      region: 'auto',
    });
    if (contentType) headers['content-type'] = contentType;
    const qs = canonicalQuery(query);
    return fetch(`${this.url.origin}${path}${qs ? `?${qs}` : ''}`, {
      method,
      headers,
      body: body as unknown as ArrayBuffer | undefined,
    });
  }

  /** A URL the browser uses directly for one request, valid `expiresS` seconds (no Edura session). */
  presign(
    method: 'GET' | 'PUT',
    key: string,
    expiresS: number,
    query: Record<string, string> = {},
  ): string {
    const path = `/${this.o.bucket}/${checked(key)}`;
    return `${this.url.origin}${path}?${presignV4({
      method,
      host: this.url.host,
      path,
      query,
      expiresS,
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      region: 'auto',
    })}`;
  }

  /** Starts a multipart upload; returns its upload id. */
  async startUpload(key: string, contentType: string): Promise<string> {
    const r = await this.call('POST', key, undefined, contentType, { uploads: '' });
    const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await r.text())?.[1];
    if (!r.ok || !id) throw new Error(`R2 start upload failed: ${r.status}`);
    return id;
  }

  /** Where the browser PUTs part `n` (1-based). */
  partUrl(key: string, uploadId: string, n: number, expiresS: number): string {
    return this.presign('PUT', key, expiresS, { partNumber: String(n), uploadId });
  }

  /** The parts R2 holds for an unfinished upload; [] when the upload no longer exists. */
  async listParts(
    key: string,
    uploadId: string,
  ): Promise<{ n: number; etag: string; size: number }[]> {
    // ponytail: one page of up to 1,000 parts (5 GB, about 11 hours at 1 Mbps). Follow
    // NextPartNumberMarker if recordings ever get longer.
    const r = await this.call('GET', key, undefined, undefined, { uploadId });
    if (r.status === 404) return [];
    if (!r.ok) throw new Error(`R2 list parts failed: ${r.status}`);
    return [...(await r.text()).matchAll(/<Part>([\s\S]*?)<\/Part>/g)].map(([, p]) => ({
      n: Number(/<PartNumber>(\d+)</.exec(p ?? '')?.[1]),
      // Kept XML-escaped (&quot;…&quot;): it goes back into XML unchanged.
      etag: /<ETag>([^<]+)</.exec(p ?? '')?.[1] ?? '',
      size: Number(/<Size>(\d+)</.exec(p ?? '')?.[1]),
    }));
  }

  /** Joins the parts into the object. */
  async finishUpload(
    key: string,
    uploadId: string,
    parts: { n: number; etag: string }[],
  ): Promise<void> {
    const xml = `<CompleteMultipartUpload>${parts
      .map((p) => `<Part><PartNumber>${p.n}</PartNumber><ETag>${p.etag}</ETag></Part>`)
      .join('')}</CompleteMultipartUpload>`;
    const r = await this.call('POST', key, Buffer.from(xml), 'application/xml', { uploadId });
    // S3 can answer 200 and still report an <Error> in the body.
    if (!r.ok || (await r.text()).includes('<Error>'))
      throw new Error(`R2 finish upload failed: ${r.status}`);
  }

  async abortUpload(key: string, uploadId: string): Promise<void> {
    const r = await this.call('DELETE', key, undefined, undefined, { uploadId });
    if (!r.ok && r.status !== 404) throw new Error(`R2 abort upload failed: ${r.status}`);
  }
  async put(key: string, body: Buffer, contentType: string) {
    const r = await this.call('PUT', key, body, contentType);
    if (!r.ok) throw new Error(`R2 put failed: ${r.status}`);
  }
  async get(key: string) {
    const r = await this.call('GET', key);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`R2 get failed: ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  async delete(key: string) {
    const r = await this.call('DELETE', key);
    if (!r.ok && r.status !== 404) throw new Error(`R2 delete failed: ${r.status}`);
  }
}

export const FILE_STORE = Symbol('FILE_STORE');
export const RECORDING_STORE = Symbol('RECORDING_STORE');

const r2 = (env: Env, bucket: string) =>
  env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && (env.R2_ENDPOINT || env.R2_ACCOUNT_ID)
    ? new R2Store({
        endpoint: env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
        bucket,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      })
    : null;

/**
 * R2 when its credentials are set. Otherwise a local folder outside production; in production
 * without R2, null: uploads are refused (STORAGE_NOT_CONFIGURED) and everything else keeps working.
 */
export function createStore(env: Env): FileStore | null {
  return (
    r2(env, env.R2_BUCKET) ??
    (env.NODE_ENV === 'production' ? null : new LocalStore(env.STORAGE_LOCAL_DIR))
  );
}

/** Meeting recordings: R2 only (browsers upload and play straight from it). No keys = recording off. */
export function createRecordingStore(env: Env): R2Store | null {
  return r2(env, env.R2_RECORDINGS_BUCKET);
}
