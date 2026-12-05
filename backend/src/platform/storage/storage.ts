import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import type { Env } from '../config/env.js';
import { signV4 } from './sigv4.js';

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
    method: 'PUT' | 'GET' | 'DELETE',
    key: string,
    body?: Buffer,
    contentType?: string,
  ) {
    const path = `/${this.o.bucket}/${checked(key)}`;
    const headers = signV4({
      method,
      host: this.url.host,
      path,
      body,
      accessKeyId: this.o.accessKeyId,
      secretAccessKey: this.o.secretAccessKey,
      region: 'auto',
    });
    if (contentType) headers['content-type'] = contentType;
    return fetch(`${this.url.origin}${path}`, {
      method,
      headers,
      body: body as unknown as ArrayBuffer | undefined,
    });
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

/**
 * R2 when its credentials are set. Otherwise a local folder outside production; in production
 * without R2, null: uploads are refused (STORAGE_NOT_CONFIGURED) and everything else keeps working.
 */
export function createStore(env: Env): FileStore | null {
  if (env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && (env.R2_ENDPOINT || env.R2_ACCOUNT_ID)) {
    return new R2Store({
      endpoint: env.R2_ENDPOINT ?? `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      bucket: env.R2_BUCKET,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
    });
  }
  return env.NODE_ENV === 'production' ? null : new LocalStore(env.STORAGE_LOCAL_DIR);
}
