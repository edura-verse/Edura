import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { startMockS3 } from '../../../test/mock-s3.js';
import { loadEnv } from '../config/env.js';
import { presignV4, signV4 } from './sigv4.js';
import { createRecordingStore, createStore, LocalStore, R2Store } from './storage.js';

const KEYS = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
const sig = (h: Record<string, string>) =>
  /Signature=([0-9a-f]{64})/.exec(h.authorization ?? '')?.[1];

describe('SigV4 signer against the examples published in the AWS S3 documentation', () => {
  it('GET with a Range header', () => {
    const h = signV4({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      headers: { range: 'bytes=0-9' },
      ...KEYS,
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(h.authorization).toContain('SignedHeaders=host;range;x-amz-content-sha256;x-amz-date');
    expect(sig(h)).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41');
  });

  it('PUT with a body and extra signed headers', () => {
    const h = signV4({
      method: 'PUT',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test%24file.text',
      headers: {
        date: 'Fri, 24 May 2013 00:00:00 GMT',
        'x-amz-storage-class': 'REDUCED_REDUNDANCY',
      },
      body: Buffer.from('Welcome to Amazon S3.'),
      ...KEYS,
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(sig(h)).toBe('98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd');
  });

  it('GET with query parameters (the ListObjects example)', () => {
    const h = signV4({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/',
      query: { 'max-keys': '2', prefix: 'J' },
      ...KEYS,
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(sig(h)).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7');
  });

  it('presigned GET (the query-string authentication example)', () => {
    const q = presignV4({
      method: 'GET',
      host: 'examplebucket.s3.amazonaws.com',
      path: '/test.txt',
      expiresS: 86400,
      ...KEYS,
      region: 'us-east-1',
      now: new Date('2013-05-24T00:00:00Z'),
    });
    expect(q).toContain(
      'X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request',
    );
    expect(q).toContain('X-Amz-Expires=86400');
    expect(q).toMatch(
      /&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404$/,
    );
  });
});

describe('R2 store', () => {
  it('puts and gets objects with path-style signed requests', async () => {
    const mock = await startMockS3('ACCESS');
    const store = new R2Store({
      endpoint: mock.endpoint,
      bucket: 'edura-files',
      accessKeyId: 'ACCESS',
      secretAccessKey: 'SECRET',
    });
    const key = `${randomUUID()}/${randomUUID()}`;
    await store.put(key, Buffer.from('hello'), 'image/png');
    expect((await store.get(key))?.toString()).toBe('hello');
    expect(await store.get(`${randomUUID()}/${randomUUID()}`)).toBeNull(); // an object that was never stored
    await store.delete(key);
    expect(await store.get(key)).toBeNull();
    expect(mock.seen.map((x) => x.method)).toEqual(['PUT', 'GET', 'GET', 'DELETE', 'GET']);
    expect(mock.seen[0]?.path).toBe(`/edura-files/${key}`);
    await mock.close();
  });

  it('turns a refusal into an error instead of pretending it worked', async () => {
    const mock = await startMockS3('ACCESS');
    const store = new R2Store({
      endpoint: mock.endpoint,
      bucket: 'b',
      accessKeyId: 'WRONG',
      secretAccessKey: 'x',
    });
    await expect(
      store.put(`${randomUUID()}/${randomUUID()}`, Buffer.from('x'), 'image/png'),
    ).rejects.toThrow(/R2 put failed: 403/);
    await mock.close();
  });

  it('uploads in equal parts through presigned links, finishes from the listed parts, and aborts', async () => {
    const mock = await startMockS3('ACCESS');
    const store = new R2Store({
      endpoint: mock.endpoint,
      bucket: 'edura-recordings',
      accessKeyId: 'ACCESS',
      secretAccessKey: 'SECRET',
    });
    const key = `${randomUUID()}/${randomUUID()}`;
    const PART = 5 * 1024 * 1024;
    const id = await store.startUpload(key, 'video/mp4');
    for (const [n, body] of [
      [1, Buffer.alloc(PART, 1)],
      [2, Buffer.from('end')],
    ] as const) {
      const r = await fetch(store.partUrl(key, id, n, 60), {
        method: 'PUT',
        body: new Uint8Array(body),
      });
      expect(r.status).toBe(200);
    }
    const parts = await store.listParts(key, id);
    expect(parts.map((p) => [p.n, p.size])).toEqual([
      [1, PART],
      [2, 3],
    ]);
    await store.finishUpload(key, id, parts);
    expect((await store.get(key))?.length).toBe(PART + 3);
    const got = await fetch(
      store.presign('GET', key, 60, {
        'response-content-disposition': 'attachment; filename="a.mp4"',
      }),
    );
    expect(got.status).toBe(200);
    expect(got.headers.get('content-disposition')).toBe('attachment; filename="a.mp4"');
    const other = await store.startUpload(key, 'video/mp4');
    await store.abortUpload(key, other);
    expect(await store.listParts(key, other)).toEqual([]);
    await mock.close();
  });

  it('refuses to finish an upload whose parts are not all the same size (as R2 does)', async () => {
    const mock = await startMockS3('ACCESS');
    const store = new R2Store({
      endpoint: mock.endpoint,
      bucket: 'b',
      accessKeyId: 'ACCESS',
      secretAccessKey: 'SECRET',
    });
    const key = `${randomUUID()}/${randomUUID()}`;
    const id = await store.startUpload(key, 'video/mp4');
    for (const [n, size] of [
      [1, 5 * 1024 * 1024],
      [2, 6 * 1024 * 1024],
      [3, 10],
    ] as const)
      await fetch(store.partUrl(key, id, n, 60), {
        method: 'PUT',
        body: new Uint8Array(size),
      });
    await expect(store.finishUpload(key, id, await store.listParts(key, id))).rejects.toThrow(
      /R2 finish upload failed/,
    );
    await mock.close();
  });
});

describe('local store and driver choice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'edura-files-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('round-trips a file and refuses keys that could leave the folder', async () => {
    const store = new LocalStore(dir);
    const key = `${randomUUID()}/${randomUUID()}`;
    await store.put(key, Buffer.from('abc'));
    expect((await store.get(key))?.toString()).toBe('abc');
    expect(await store.get(`${randomUUID()}/${randomUUID()}`)).toBeNull(); // an object that was never stored
    await store.delete(key);
    await store.delete(key); // already gone: not an error
    expect(await store.get(key)).toBeNull();
    for (const bad of ['../../etc/passwd', `${randomUUID()}/../x`, 'plain']) {
      await expect(store.put(bad, Buffer.from('x'))).rejects.toThrow('invalid storage key');
    }
  });

  const base = { DATABASE_URL: 'postgres://x', APP_ENCRYPTION_KEY: 'k' };
  it('uses R2 when its keys are set, a folder in development, and nothing in production without keys', () => {
    const r2 = { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 's' };
    expect(createStore(loadEnv({ ...base, ...r2 }))).toBeInstanceOf(R2Store);
    expect(createStore(loadEnv({ ...base }))).toBeInstanceOf(LocalStore);
    const prod = {
      ...base,
      NODE_ENV: 'production',
      SESSION_COOKIE_NAME: '__Host-s',
      DATABASE_SSL: 'require',
      DATABASE_URL: 'postgres://u:real@h/db',
      APP_ENCRYPTION_KEY: 'a-real-key',
    };
    expect(createStore(loadEnv(prod))).toBeNull();
    expect(createStore(loadEnv({ ...prod, ...r2 }))).toBeInstanceOf(R2Store);
  });

  it('keeps recordings in R2 only: no keys, no recording', () => {
    const r2 = { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 's' };
    expect(createRecordingStore(loadEnv({ ...base }))).toBeNull();
    const store = createRecordingStore(loadEnv({ ...base, ...r2 }));
    expect(store?.presign('GET', `${randomUUID()}/${randomUUID()}`, 60)).toContain(
      '.r2.cloudflarestorage.com/edura-recordings/',
    );
  });
});
