# Meeting Recording, Live Subtitles, 72-Hour Access: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The host of a live meeting can record it. While a recording runs, everyone sees live subtitles with the speaker's name. For 72 hours after the meeting ends, the host, the invited students and history staff can watch the recording and download the video, the `.srt` file, or the video with burned-in subtitles. After that, the recording is deleted from R2.

**Architecture:**
- **Recording.** The host's browser draws the meeting onto a 1280×720 canvas and mixes all audio with an `AudioContext`. `MediaRecorder` encodes it as MP4. The browser uploads exact 5 MiB pieces straight to a new R2 bucket (`edura-recordings`) through presigned multipart links that the API hands out. The API never handles video bytes. On stop, it builds the file from R2's own list of pieces.
- **Subtitles.** Every browser that supports speech recognition turns its owner's speech into sentences and posts them to the API. The API takes the name from the session, timestamps each sentence against the recording start, stores it and broadcasts it on the room's event stream.
- **Clean-up.** An hourly job deletes expired recordings and finishes uploads whose host vanished. An R2 lifecycle rule is the backstop.

**Tech Stack:**
- Backend: NestJS + Fastify, Drizzle + Postgres (row-level security), vitest.
- R2: the existing hand-written SigV4 signer (`sigv4.ts`).
- Web: Next.js (React), `MediaRecorder`, Web Speech API, WebCodecs via `mediabunny@1.66.5` for burn-in.
- Infrastructure: Terraform (cloudflare provider ~> 5.28).

**Spec:** `docs/superpowers/specs/2026-12-09-meeting-recording-design.md`. Read the "Changes after approval" section: it overrides sections 1, 3 and 4 where they differ.

## Global Constraints

- Branch `feat/meeting-recording`, worktree `/home/hassan-ali/Eduverse-recording`. Never merge to `main`; the owner merges.
- Never edit files in `/home/hassan-ali/Eduverse` (the owner's checkout has uncommitted work). Work only in the worktree.
- Migration file `database/migrations/0054_m46_meeting_recordings.sql`. If `main` has a 0054 by merge time, renumber.
- Keep recordings for **72 hours** (`interval '72 hours'`, `KEEP_MS = 72 * 3600_000`).
- Signed links are valid for **5 minutes** (`LINK_S = 300`).
- A recording that has gone **10 minutes** without a new piece, while its host is not in the room, is finished by the clean-up job.
- R2 piece size is **exactly 5 MiB** (`5 * 1024 * 1024`) for every piece except the last. R2 requires equal-size pieces.
- Recording uses MP4 only: try `video/mp4;codecs=avc1,mp4a.40.2` first, then `video/mp4;codecs=avc1,opus`. If neither is supported, the button says "Recording needs Chrome or Edge".
- The canvas is 1280×720 at 15 fps, about 1 Mbps (video 900 kbps + audio 64 kbps).
- Subtitle sentences are at most 500 characters. Each person may send at most 30 a minute.
- Subtitle languages: `en-US` (English) and `ur-PK` (Urdu). The choice is stored in `localStorage` under `edura.captionLang`.
- Bucket `edura-recordings`:
  - location `apac`;
  - lifecycle: delete objects after 4 days (345600 s), abort unfinished uploads after 1 day (86400 s).
- New env setting `R2_RECORDINGS_BUCKET`, default `edura-recordings`. With no R2 keys, recording is off and the button says "Recording is not set up for Edura yet."
- No new permission:
  - **Host:** `meetings.host_user_id`.
  - **Viewers:** the host, invited students who are not banned (`assertInvited`), or staff with `academics:manage` (`Who.all`).
- Meetings, and so recordings, are an Enterprise feature (`@RequireFeature('meetings')` is already on the controller).
- Starting and stopping a recording are written to the audit log, with readable sentences in `describe.ts`.
- Run biome only on changed files (`corepack pnpm biome check --write <files>`), never on a whole folder.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **A quiet picture.** A title card or a still screen encodes to very few bytes, so 5 MiB can take more than 10 minutes. The clean-up job must leave a recording alone while its host is still in the room. Test in Task 8.
2. **The meeting ends before the last piece is uploaded.** "End for all" deletes the room, and the host's browser then finishes uploading and calls `complete`. `complete` must work without the room and still give 72 h from the stop time. Test in Task 7.
3. **The host reloads or reopens the tab mid-recording.** The room still says "Recording", but the new tab has no recorder. The host must see **Stop recording**, which finishes the old recording from what R2 has. Test in Task 5 (backend side); manual check in Task 11.
4. **Subtitle text from the browser is untrusted.** A muted person, a made-up name, or text containing new lines, `-->`, `<` or `&` must not get onto others' screens or break the `.srt` or `.vtt` files. Tests in Tasks 4 and 6.
5. **The host's tab is in the background** (for example while sharing another tab). Chrome slows timers in hidden tabs to about one a second, which would freeze the recording. The draw loop is driven by a Web Worker, which isn't slowed. Manual check in Task 11.

---

## File map

| File | Change | Responsibility |
|---|---|---|
| `backend/src/platform/storage/sigv4.ts` | modify | Query-string signing, presigned URLs |
| `backend/src/platform/storage/storage.ts` | modify | `R2Store`: presign, multipart; `createRecordingStore`, `RECORDING_STORE` |
| `backend/src/platform/storage/storage.test.ts` | modify | Signer vectors, multipart round trip |
| `backend/test/mock-s3.ts` | modify | Multipart, presigned requests, R2's equal-size rule |
| `backend/src/platform/config/env.ts` | modify | `R2_RECORDINGS_BUCKET` |
| `backend/src/modules/meetings/infrastructure/schema.ts` | modify | `meetingRecordings`, `meetingCaptions` |
| `database/migrations/0054_m46_meeting_recordings.sql` (+ `meta/`) | create | Tables, RLS, `recording_due_institutions()` |
| `backend/src/modules/meetings/application/recording-files.ts` | create | Cue timing, SRT/VTT, file names (pure) |
| `backend/src/modules/meetings/application/recording-files.test.ts` | create | Tests of the above |
| `backend/src/modules/meetings/application/recordings.service.ts` | create | Start, parts, complete, captions, list, links, sweep |
| `backend/src/modules/meetings/application/rooms.ts` | modify | `Room.recording`, shown in the room view |
| `backend/src/modules/meetings/application/meetings.service.ts` | modify | Expose `rooms`, `present`, `assertInvited`; load recording into a room; expiry on end; recordings count in list |
| `backend/src/modules/meetings/http/meetings.controller.ts` | modify | New routes; `recording` flag on join |
| `backend/src/platform/errors/error-codes.ts` | modify | `RECORDING_*` codes |
| `backend/src/platform/audit/describe.ts` | modify | Two audit sentences |
| `backend/src/app.module.ts` | modify | Providers |
| `backend/test/meetings.test.ts` | modify | Recording, captions, viewing, sweep tests |
| `infra/cloudflare/main.tf` | modify | Bucket, lifecycle, CORS |
| `frontend/web/lib/recording.ts` | create | Pure helpers: mime, pieces, time left, grid, cues, wrapping |
| `frontend/web/test/meetings.test.ts` | modify | Tests of the above |
| `frontend/web/next.config.ts` | modify | CSP: R2 for `connect-src` and `media-src` |
| `frontend/web/public/meet-tick.js` | create | Unthrottled 15 fps tick (Web Worker) |
| `frontend/web/app/(app)/meet/recorder.ts` | create | Canvas, audio mix, `MediaRecorder`, uploader |
| `frontend/web/app/(app)/meet/captions.ts` | create | Speech recognition with restart, language choice |
| `frontend/web/app/(app)/meet/rtc.ts` | modify | `localTrack(kind)` |
| `frontend/web/app/(app)/meet/room.tsx` | modify | Record button, banner, subtitles, CC, language |
| `frontend/web/app/(app)/meetings/[id]/recordings/page.tsx` | create | Recordings page (server) |
| `frontend/web/app/(app)/meetings/[id]/recordings/recordings-list.tsx` | create | Player, downloads (client) |
| `frontend/web/app/(app)/meetings/[id]/recordings/burn.ts` | create | Burned-in subtitles (mediabunny) |
| `frontend/web/app/(app)/meetings/page.tsx`, `meetings/[id]/page.tsx` | modify | Links to recordings |
| `frontend/web/app/globals.css` | modify | `.mt-rec`, `.mt-cc`, `.rec-*` styles |
| `docs/user-guide/build.py`, `export-assistant.py` (+ generated files) | modify | Guide |

---

### Task 0: Worktree ready

**Files:** none (setup)

- [ ] **Step 1: Commit the spec's "Changes after approval" section**

```bash
cd /home/hassan-ali/Eduverse-recording
git add docs/superpowers/specs/2026-12-09-meeting-recording-design.md docs/superpowers/plans/2026-12-09-meeting-recording.md
git commit -m "docs: meeting recording spec changes and implementation plan

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 2: Install dependencies in the worktree**

Run: `cd /home/hassan-ali/Eduverse-recording && corepack pnpm install --frozen-lockfile`
Expected: completes without errors.

- [ ] **Step 3: Baseline: the meetings and storage tests pass before any change**

Run: `cd /home/hassan-ali/Eduverse-recording/backend && corepack pnpm vitest run test/meetings.test.ts src/platform/storage/storage.test.ts`
Expected: all PASS. The tests need the local Postgres that `test/global-setup.ts` uses. If it isn't running, start it as described in the project's local verification notes (`corepack pnpm db:dev`).

---

### Task 1: SigV4 query strings and presigned URLs

**Files:**
- Modify: `backend/src/platform/storage/sigv4.ts`
- Test: `backend/src/platform/storage/storage.test.ts`

**Interfaces:**
- Produces:
  - `awsEncode(s: string): string`
  - `canonicalQuery(q?: Record<string, string>): string`
  - `signV4({... , query?: Record<string, string>})`: the existing function, with the query now signed
  - `presignV4(r: { method: string; host: string; path: string; query?: Record<string, string>; expiresS: number; accessKeyId: string; secretAccessKey: string; region: string; now?: Date }): string`: the full query string including `X-Amz-Signature`

- [ ] **Step 1: Write the failing tests** (add to the `describe('SigV4 signer…')` block in `storage.test.ts`; import `presignV4` next to `signV4`)

```ts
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
```

Both expected signatures come from the AWS S3 documentation ("Signature Calculations for the Authorization Header" and "Authenticating Requests: Using Query Parameters"). Don't change them to make a test pass.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && corepack pnpm vitest run src/platform/storage/storage.test.ts`
Expected: FAIL. The first test fails because the query isn't signed (wrong signature). The second fails because `presignV4` is not exported.

- [ ] **Step 3: Implement.** Replace `sigv4.ts` with:

```ts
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
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run src/platform/storage/storage.test.ts`
Expected: PASS (all 4 signer tests and the existing store tests).

- [ ] **Step 5: Commit**

```bash
corepack pnpm biome check --write backend/src/platform/storage/sigv4.ts backend/src/platform/storage/storage.test.ts
git add backend/src/platform/storage/sigv4.ts backend/src/platform/storage/storage.test.ts
git commit -m "feat(storage): SigV4 query signing and presigned URLs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: R2 multipart uploads, presigned links and the recordings store

**Files:**
- Modify: `backend/src/platform/storage/storage.ts`
- Modify: `backend/test/mock-s3.ts`
- Modify: `backend/src/platform/config/env.ts`
- Test: `backend/src/platform/storage/storage.test.ts`

**Interfaces:**
- Consumes: `signV4`, `presignV4`, `canonicalQuery` (Task 1)
- Produces, on `R2Store`:
  - `presign(method: 'GET' | 'PUT', key: string, expiresS: number, query?: Record<string, string>): string`: a full URL
  - `startUpload(key: string, contentType: string): Promise<string>`: returns the uploadId
  - `partUrl(key: string, uploadId: string, n: number, expiresS: number): string`
  - `listParts(key: string, uploadId: string): Promise<{ n: number; etag: string; size: number }[]>`: `[]` when the upload is gone
  - `finishUpload(key: string, uploadId: string, parts: { n: number; etag: string }[]): Promise<void>`
  - `abortUpload(key: string, uploadId: string): Promise<void>`
- Also produces:
  - `RECORDING_STORE` (a DI token)
  - `createRecordingStore(env: Env): R2Store | null`
  - `env.R2_RECORDINGS_BUCKET`
  - from `mock-s3.ts`: `startMockS3()` additionally returns `uploads` and supports all of the above

- [ ] **Step 1: Write the failing tests** (add to `storage.test.ts`, in `describe('R2 store')`. Also import `createRecordingStore` from `./storage.js`.)

```ts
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
```

And in `describe('local store and driver choice')`, add:

```ts
  it('keeps recordings in R2 only: no keys, no recording', () => {
    const r2 = { R2_ACCOUNT_ID: 'acct', R2_ACCESS_KEY_ID: 'a', R2_SECRET_ACCESS_KEY: 's' };
    expect(createRecordingStore(loadEnv({ ...base }))).toBeNull();
    const store = createRecordingStore(loadEnv({ ...base, ...r2 }));
    expect(store?.presign('GET', `${randomUUID()}/${randomUUID()}`, 60)).toContain(
      '.r2.cloudflarestorage.com/edura-recordings/',
    );
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && corepack pnpm vitest run src/platform/storage/storage.test.ts`
Expected: FAIL ("store.startUpload is not a function", "createRecordingStore is not exported").

- [ ] **Step 3: Replace `backend/test/mock-s3.ts`**

```ts
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const md5 = (b: Buffer) => createHash('md5').update(b).digest('hex');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** 20130524T000000Z -> epoch ms */
const amzTime = (s: string | null) =>
  Date.parse(
    (s ?? '').replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z'),
  );

/**
 * A tiny in-memory stand-in for R2's S3 API: path-style objects, multipart uploads (with R2's rule
 * that every part but the last has the same size, at least 5 MiB), header-signed requests (it
 * checks the signed payload hash) and presigned ones (credential and expiry only: the signature
 * itself is pinned by the AWS vectors in storage.test.ts).
 */
export async function startMockS3(accessKeyId: string) {
  const objects = new Map<string, Buffer>();
  const uploads = new Map<string, { key: string; parts: Map<number, Buffer> }>();
  const seen: {
    method: string;
    path: string;
    headers: Record<string, string | string[] | undefined>;
  }[] = [];
  let nextUpload = 0;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url ?? '/', 'http://mock');
      const key = url.pathname;
      const q = url.searchParams;
      seen.push({ method: req.method ?? '', path: req.url ?? '', headers: req.headers });
      const presigned = q.has('X-Amz-Signature');
      const allowed = presigned
        ? (q.get('X-Amz-Credential') ?? '').startsWith(`${accessKeyId}/`) &&
          Date.now() <= amzTime(q.get('X-Amz-Date')) + Number(q.get('X-Amz-Expires')) * 1000
        : String(req.headers.authorization).startsWith(
            `AWS4-HMAC-SHA256 Credential=${accessKeyId}/`,
          );
      if (!allowed) {
        res.statusCode = 403;
        return res.end();
      }
      if (!presigned && req.headers['x-amz-content-sha256'] !== sha(body)) {
        res.statusCode = 400;
        return res.end();
      }
      const xml = (s: string, status = 200) => {
        res.statusCode = status;
        res.setHeader('content-type', 'application/xml');
        res.end(`<?xml version="1.0" encoding="UTF-8"?>${s}`);
      };
      if (req.method === 'POST' && q.has('uploads')) {
        const id = `up${++nextUpload}`;
        uploads.set(id, { key, parts: new Map() });
        return xml(`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      const uploadId = q.get('uploadId');
      if (uploadId) {
        const u = uploads.get(uploadId);
        if (!u || u.key !== key) return xml('<Error><Code>NoSuchUpload</Code></Error>', 404);
        if (req.method === 'PUT') {
          u.parts.set(Number(q.get('partNumber')), body);
          res.setHeader('etag', `"${md5(body)}"`);
          return res.end();
        }
        if (req.method === 'GET') {
          const parts = [...u.parts]
            .sort(([a], [b]) => a - b)
            .map(
              ([n, b]) =>
                `<Part><PartNumber>${n}</PartNumber><LastModified>2026-12-09T00:00:00.000Z</LastModified><ETag>&quot;${md5(b)}&quot;</ETag><Size>${b.length}</Size></Part>`,
            );
          return xml(`<ListPartsResult><UploadId>${uploadId}</UploadId>${parts.join('')}</ListPartsResult>`);
        }
        if (req.method === 'POST') {
          const ns = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((m) =>
            Number(m[1]),
          );
          const bufs = ns.map((n) => u.parts.get(n));
          const sizes = bufs.map((b) => b?.length ?? -1);
          const first = sizes[0] ?? 0;
          if (
            bufs.some((b) => !b) ||
            sizes.slice(0, -1).some((s) => s !== first || s < 5 * 1024 * 1024)
          )
            return xml('<Error><Code>InvalidPart</Code></Error>', 400);
          objects.set(key, Buffer.concat(bufs as Buffer[]));
          uploads.delete(uploadId);
          return xml('<CompleteMultipartUploadResult></CompleteMultipartUploadResult>');
        }
        if (req.method === 'DELETE') {
          uploads.delete(uploadId);
          res.statusCode = 204;
          return res.end();
        }
      }
      if (req.method === 'PUT') {
        objects.set(key, body);
        return res.end();
      }
      if (req.method === 'DELETE') {
        objects.delete(key);
        res.statusCode = 204;
        return res.end();
      }
      const found = objects.get(key);
      const disposition = q.get('response-content-disposition');
      if (found && disposition) res.setHeader('content-disposition', disposition);
      res.statusCode = found ? 200 : 404;
      res.end(found);
    });
  });
  const endpoint = await new Promise<string>((ok) =>
    server.listen(0, '127.0.0.1', () =>
      ok(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
    ),
  );
  return {
    endpoint,
    objects,
    uploads,
    seen,
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}
```

**Behaviour change:** objects are now keyed by the path *without* the query string. The existing storage tests never send a query, so they're unaffected.

- [ ] **Step 4: Add the env setting** (`env.ts`, right after the `R2_BUCKET` line)

```ts
  /** Meeting recordings (spec 2026-12-09): browsers upload to and play from this bucket directly. */
  R2_RECORDINGS_BUCKET: z.string().min(1).default('edura-recordings'),
```

- [ ] **Step 5: Extend `storage.ts`**

Change the imports to `import { canonicalQuery, presignV4, signV4 } from './sigv4.js';`.

In `R2Store`, replace `call` and add the new methods:

```ts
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
```

Replace `createStore` and the token block at the bottom with:

```ts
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
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run src/platform/storage/storage.test.ts`
Expected: PASS (all tests, the old ones included).

- [ ] **Step 7: Commit**

```bash
corepack pnpm biome check --write backend/src/platform/storage/storage.ts backend/src/platform/storage/storage.test.ts backend/test/mock-s3.ts backend/src/platform/config/env.ts
git add backend/src/platform/storage/storage.ts backend/src/platform/storage/storage.test.ts backend/test/mock-s3.ts backend/src/platform/config/env.ts
git commit -m "feat(storage): R2 multipart uploads, presigned links, recordings bucket

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Tables, row-level security and the sweep's tenant finder

**Files:**
- Modify: `backend/src/modules/meetings/infrastructure/schema.ts`
- Create: `database/migrations/0054_m46_meeting_recordings.sql` (generated, then appended)
- Create: `database/migrations/meta/0054_snapshot.json` (generated); Modify: `database/migrations/meta/_journal.json` (generated)

**Interfaces:**
- Produces:
  - table `meeting_recordings`, with columns `institution_id, campus_id, id, meeting_id, started_at, stopped_at, expires_at, status, object_key, upload_id, parts, bytes, last_part_at`
  - table `meeting_captions`, with columns `institution_id, campus_id, id, recording_id, at_ms, user_id, name, text`
  - SQL function `recording_due_institutions() RETURNS TABLE (o_institution_id uuid)`
  - Drizzle exports `meetingRecordings`, `meetingCaptions`
- **Deviation from the spec's table:** there is no `mime` column. Recording is MP4 only (spec change 2), so it would always be `video/mp4`.

- [ ] **Step 1: Add the tables to `schema.ts`** (append at the end of the file; add `check`, `integer`, `bigint`, `index`, `unique` to the imports if they're missing; all are already imported)

```ts
/**
 * A recording made in the host's browser and uploaded straight to R2 (bucket edura-recordings) in
 * 5 MiB parts. Watchable until expires_at (72 h after the meeting or the recording ends, the later);
 * then the hourly sweep deletes the object and the captions, and the row stays as a small record.
 */
export const meetingRecordings = pgTable(
  'meeting_recordings',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    meetingId: uuid('meeting_id').notNull(),
    startedAt: at('started_at').notNull().defaultNow(),
    stoppedAt: at('stopped_at'),
    /** Null while recording: it can't be watched yet. */
    expiresAt: at('expires_at'),
    status: text('status').notNull().default('recording'),
    /** `<institutionId>/<recordingId>` in the recordings bucket. */
    objectKey: text('object_key').notNull(),
    uploadId: text('upload_id').notNull(),
    /** Highest part number handed out. */
    parts: integer('parts').notNull().default(0),
    bytes: bigint('bytes', { mode: 'number' }),
    /** When the last part link was handed out: a quiet upload is finished by the sweep. */
    lastPartAt: at('last_part_at'),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    unique('meeting_recordings_tenant_id_key').on(t.institutionId, t.id),
    index('meeting_recordings_meeting_idx').on(t.meetingId, t.startedAt),
    tenantFk(t, t.meetingId, meetings),
    check(
      'meeting_recordings_status',
      sql`${t.status} in ('recording', 'ready', 'deleted', 'failed')`,
    ),
  ],
);

/** One spoken sentence while a recording ran. at_ms: server time since the recording started. */
export const meetingCaptions = pgTable(
  'meeting_captions',
  {
    institutionId: tenantCol(),
    campusId: campusCol(),
    id: idCol(),
    recordingId: uuid('recording_id').notNull(),
    atMs: integer('at_ms').notNull(),
    userId: uuid('user_id').notNull(),
    /** The speaker's name when they spoke, from the signed-in account (never from the browser). */
    name: text('name').notNull(),
    text: text('text').notNull(),
  },
  (t) => [
    campusFk(t),
    primaryKey({ columns: [t.id] }),
    index('meeting_captions_recording_idx').on(t.recordingId, t.atMs),
    tenantFk(t, t.recordingId, meetingRecordings),
    memberFk(t, t.userId),
    check('meeting_captions_text', sql`length(${t.text}) between 1 and 500`),
  ],
);
```

- [ ] **Step 2: Generate the migration**

Run: `cd backend && corepack pnpm db:generate --name m46_meeting_recordings`
Expected: it creates `database/migrations/0054_m46_meeting_recordings.sql` and `meta/0054_snapshot.json`, and adds a journal entry with tag `0054_m46_meeting_recordings`.

Check the journal: the new entry's `when` must be greater than 0053's (`1796803068462`). If it isn't, set it to `1796803068462 + 1000`; drizzle skips migrations whose `when` is older.

- [ ] **Step 3: Append the hand-written SQL to `0054_m46_meeting_recordings.sql`**

```sql
--> statement-breakpoint
-- Meeting recordings: tenant tables owned by the campus the meeting was made in.
SELECT enable_tenant_rls(t::regclass) FROM unnest(ARRAY['meeting_recordings', 'meeting_captions']) AS t;
--> statement-breakpoint
SELECT enable_campus_rls(t::regclass, false) FROM unnest(ARRAY['meeting_recordings', 'meeting_captions']) AS t;
--> statement-breakpoint
-- The hourly recordings sweep (spec 2026-12-09 §4) asks which organizations have work: a recording
-- past its 72 hours, or an upload with no new part for 10 minutes. It then works inside each one
-- with that tenant set. Same shape as webhook_due_institutions (0051).
CREATE FUNCTION recording_due_institutions()
RETURNS TABLE (o_institution_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_tenant text := current_setting('app.tenant_id', true);
  v_org text := current_setting('app.org_level', true);
  i record;
  l_ids uuid[] := '{}';
BEGIN
  PERFORM set_config('app.org_level', 'on', true);
  FOR i IN SELECT id FROM institutions LOOP
    PERFORM set_config('app.tenant_id', i.id::text, true);
    IF EXISTS (
      SELECT 1 FROM meeting_recordings r
      WHERE r.institution_id = i.id AND (
        (r.status = 'ready' AND r.expires_at <= now())
        OR (r.status = 'recording' AND coalesce(r.last_part_at, r.started_at) < now() - interval '10 minutes'))
    ) THEN
      l_ids := l_ids || i.id;
    END IF;
  END LOOP;
  PERFORM set_config('app.tenant_id', coalesce(v_tenant, ''), true);
  PERFORM set_config('app.org_level', coalesce(v_org, ''), true);
  RETURN QUERY SELECT unnest(l_ids);
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION recording_due_institutions() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION recording_due_institutions() TO app_runtime;
```

- [ ] **Step 4: Apply it to the local and test databases**

Run: `cd /home/hassan-ali/Eduverse-recording && corepack pnpm db:migrate`
Expected: "0054_m46_meeting_recordings" applied, no error. The test database is migrated by `test/global-setup.ts` on the next test run.

- [ ] **Step 5: Verify the tests still pass and the tables are tenant-protected**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts test/rls*.test.ts`
Expected: PASS. If a repository test lists every tenant table and requires RLS (grep `enable_tenant_rls` in `backend/test`), it must now include the two new tables. Update it if it lists them by name.

- [ ] **Step 6: Commit**

```bash
git add backend/src/modules/meetings/infrastructure/schema.ts database/migrations/0054_m46_meeting_recordings.sql database/migrations/meta/
git commit -m "feat(meetings): recordings and captions tables (migration 0054)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Subtitle timing, SRT/VTT and file names (pure)

**Files:**
- Create: `backend/src/modules/meetings/application/recording-files.ts`
- Test: `backend/src/modules/meetings/application/recording-files.test.ts`

**Interfaces:**
- Produces:
  - `interface Cue { startMs: number; endMs: number; name: string; text: string }`
  - `cues(rows: { atMs: number; name: string; text: string }[]): Cue[]`
  - `toSrt(list: Cue[]): string`
  - `toVtt(list: Cue[]): string`
  - `fileName(title: string, startedAt: Date, ext: 'mp4' | 'srt'): string`
  - `contentDisposition(name: string): string`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { contentDisposition, cues, fileName, toSrt, toVtt } from './recording-files.js';

describe('subtitle cues', () => {
  it('starts each cue before the moment the sentence was finished, by its length', () => {
    const list = cues([
      { atMs: 30_000, name: 'Ali', text: 'x'.repeat(40) }, // 40 × 65 ms = 2.6 s
      { atMs: 5_000, name: 'Sara', text: 'Hi' }, // short: at least 1 s
      { atMs: 500, name: 'Sara', text: 'y'.repeat(400) }, // long, near the start: from 0
    ]);
    expect(list.map((c) => [c.startMs, c.endMs, c.name])).toEqual([
      [0, 2_500, 'Sara'],
      [4_000, 7_000, 'Sara'],
      [27_400, 32_000, 'Ali'],
    ]);
  });
});

describe('subtitle files', () => {
  const list = cues([
    { atMs: 3_000, name: 'Ali <b>', text: 'one & two --> three\nfour' },
    { atMs: 3_725_500, name: 'Sara', text: 'Later' },
  ]);
  it('writes SRT that a player can parse, whatever the text says', () => {
    expect(toSrt(list)).toBe(
      '1\n00:00:01,440 --> 00:00:05,000\nAli <b>: one & two -> three four\n\n' +
        '2\n01:02:04,500 --> 01:02:07,500\nSara: Later\n',
    );
  });
  it('writes WebVTT with the speaker as a voice and the text escaped', () => {
    expect(toVtt(list)).toBe(
      'WEBVTT\n\n' +
        '00:00:01.440 --> 00:00:05.000\n<v Ali &lt;b&gt;>one &amp; two -&gt; three four\n\n' +
        '01:02:04.500 --> 01:02:07.500\n<v Sara>Later\n',
    );
  });
  it('names files after the meeting and its Pakistan date, safely', () => {
    const d = new Date('2026-12-09T20:30:00Z'); // 10 December in Karachi
    expect(fileName('Maths: "Algebra" / 9B', d, 'mp4')).toBe('Maths Algebra 9B 2026-12-10.mp4');
    expect(fileName('ریاضی', d, 'srt')).toBe('ریاضی 2026-12-10.srt');
    expect(contentDisposition('ریاضی 2026-12-10.mp4')).toBe(
      `attachment; filename="_____ 2026-12-10.mp4"; filename*=UTF-8''%D8%B1%DB%8C%D8%A7%D8%B6%DB%8C%202026-12-10.mp4`,
    );
  });
});
```

Every expected time comes from one rule: start = `max(0, atMs − clamp(chars × 65, 1000, 8000))`, end = `atMs + 2000`.

| Cue | Characters | Lead time | Start | End |
|---|---|---|---|---|
| Sara "Hi" | 2 | 1000 (the floor) | 5000 − 1000 = 4000 | 7000 |
| Ali | 40 | 2600 | 30000 − 2600 = 27400 | 32000 |
| The 400-character one | 400 | 26000, capped at 8000 | 0 (500 − 8000 is below 0) | 2500 |
| "one & two --> three\nfour" | 24 | 1560 | 1440 | 5000 |
| "Later" | 5 | 1000 | 3724500 (01:02:04.500) | 3727500 |

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && corepack pnpm vitest run src/modules/meetings/application/recording-files.test.ts`
Expected: FAIL ("Cannot find module './recording-files.js'").

- [ ] **Step 3: Implement `recording-files.ts`**

```ts
import { awsEncode } from '../../../platform/storage/sigv4.js';

/** One subtitle on screen: from startMs to endMs of the recording. */
export interface Cue {
  startMs: number;
  endMs: number;
  name: string;
  text: string;
}

/** Normal speech is about 15 characters a second. */
const MS_PER_CHAR = 65;
const AFTER_MS = 2000;

/**
 * Subtitle timing (the only place it is worked out). Speech recognition reports a sentence once
 * it is finished, so the cue starts before at_ms by roughly the time it took to say (1 to 8 s)
 * and stays 2 s after. Two people talking at once give overlapping cues; players stack them.
 */
export function cues(rows: { atMs: number; name: string; text: string }[]): Cue[] {
  return [...rows]
    .sort((a, b) => a.atMs - b.atMs)
    .map((r) => ({
      startMs: Math.max(0, r.atMs - Math.min(8000, Math.max(1000, r.text.length * MS_PER_CHAR))),
      endMs: r.atMs + AFTER_MS,
      name: r.name,
      text: r.text,
    }));
}

/** One line, and never the "-->" that separates cue times. */
const line = (s: string) => s.replace(/\s+/g, ' ').replace(/-->/g, '->').trim();
const stamp = (ms: number, sep: ',' | '.') => {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`;
};

export function toSrt(list: Cue[]): string {
  return list
    .map(
      (c, i) =>
        `${i + 1}\n${stamp(c.startMs, ',')} --> ${stamp(c.endMs, ',')}\n${line(`${c.name}: ${c.text}`)}\n`,
    )
    .join('\n');
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function toVtt(list: Cue[]): string {
  return `WEBVTT\n\n${list
    .map(
      (c) =>
        `${stamp(c.startMs, '.')} --> ${stamp(c.endMs, '.')}\n<v ${esc(line(c.name))}>${esc(line(c.text))}\n`,
    )
    .join('\n')}`;
}

/** "Maths class 2026-12-09.mp4": the meeting's title and its date in Pakistan. */
export function fileName(title: string, startedAt: Date, ext: 'mp4' | 'srt'): string {
  const day = startedAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });
  const safe = title
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return `${safe || 'Meeting'} ${day}.${ext}`;
}

/** A download header that keeps non-English titles (RFC 6266 filename*). */
export function contentDisposition(name: string): string {
  return `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, '_')}"; filename*=UTF-8''${awsEncode(name)}`;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd backend && corepack pnpm vitest run src/modules/meetings/application/recording-files.test.ts`
Expected: PASS. If a timing expectation is off, recompute it by hand from the rule above; don't change the rule to fit a number.

- [ ] **Step 5: Commit**

```bash
corepack pnpm biome check --write backend/src/modules/meetings/application/recording-files.ts backend/src/modules/meetings/application/recording-files.test.ts
git add backend/src/modules/meetings/application/recording-files.ts backend/src/modules/meetings/application/recording-files.test.ts
git commit -m "feat(meetings): subtitle timing, SRT and WebVTT

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Start, upload and stop a recording (host only)

**Files:**
- Create: `backend/src/modules/meetings/application/recordings.service.ts`
- Modify: `backend/src/modules/meetings/application/rooms.ts`
- Modify: `backend/src/modules/meetings/application/meetings.service.ts`
- Modify: `backend/src/modules/meetings/http/meetings.controller.ts`
- Modify: `backend/src/platform/errors/error-codes.ts`
- Modify: `backend/src/platform/audit/describe.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/meetings.test.ts`

**Interfaces:**
- Consumes:
  - `R2Store`, `RECORDING_STORE`, `createRecordingStore` (Task 2)
  - table `meeting_recordings` (Task 3)
- Produces:
  - `Room.recording: { id: string; startedAt: number } | null`; the room view (event `type: 'room'`) gains `recording: { id: string; startedAt: string } | null`
  - `MeetingsService`: `readonly rooms: Rooms`; public `present(id, userId)`; public `assertInvited(tx, meetingId, userId)`
  - `RecordingsService` (exported constants `PART_BYTES = 5 * 1024 * 1024`, `LINK_S = 300`):
    - `enabled: boolean`
    - `start(a: Actor, id: string): Promise<{ id: string; partBytes: number }>`
    - `part(a: Actor, id: string, rid: string, n: number): Promise<{ url: string }>`
    - `complete(a: Actor, id: string, rid: string): Promise<{ ok: true }>`
  - HTTP:
    - `POST /meetings/:id/recordings` → 201 `{id, partBytes}`
    - `POST /meetings/:id/recordings/:rid/part` `{n}` → 200 `{url}`
    - `POST /meetings/:id/recordings/:rid/complete` → 200 `{ok}`
    - `GET /meetings/join/:code` gains `recording: boolean`
  - Error codes: `RECORDING_NOT_CONFIGURED` 503, `RECORDING_BUSY` 409, `RECORDING_NOT_RUNNING` 409, `RECORDING_NOT_READY` 409, `RECORDING_EXPIRED` 410
  - Audit actions: `meeting.recording_started`, `meeting.recording_stopped`

- [ ] **Step 1: Point the meetings tests at a mock R2 and add helpers**

In `backend/test/meetings.test.ts`:
- add `import { startMockS3 } from './mock-s3.js';`
- add `let s3: Awaited<ReturnType<typeof startMockS3>>;` next to the other `let`s.

In `beforeAll`, before `h = await harness({`, add `s3 = await startMockS3('ACCESS');`. Then add to the harness env object:

```ts
    R2_ACCESS_KEY_ID: 'ACCESS',
    R2_SECRET_ACCESS_KEY: 'SECRET',
    R2_ENDPOINT: s3.endpoint,
```

In `afterAll`, after `await h?.close();`, add `await s3?.close();`.

After the `attendance` helper, add:

```ts
const MiB5 = 5 * 1024 * 1024;
const startRec = (cookie: string, id: string) =>
  h.call('POST', `/meetings/${id}/recordings`, cookie);
const finishRec = (cookie: string, id: string, rid: string) =>
  h.call('POST', `/meetings/${id}/recordings/${rid}/complete`, cookie);
/** Plays the host's browser: asks for a part link, then PUTs the bytes straight to "R2". */
async function putPart(cookie: string, id: string, rid: string, n: number, body: Buffer) {
  const { url } = await made<{ url: string }>(
    h.call('POST', `/meetings/${id}/recordings/${rid}/part`, cookie, { n }),
  );
  expect(url).toContain('X-Amz-Expires=300');
  const r = await fetch(url, { method: 'PUT', body: new Uint8Array(body) });
  expect(r.status).toBe(200);
}
const recRow = async (rid: string) =>
  (
    await asPlatform<
      {
        status: string;
        bytes: string | null;
        expires_at: Date | null;
        stopped_at: Date | null;
        object_key: string;
      }[]
    >(
      async (tx) =>
        (
          await tx.execute(
            sql`select status, bytes, expires_at, stopped_at, object_key from meeting_recordings where id = ${rid}`,
          )
        ).rows,
    )
  )[0];
/** A live meeting with the teacher in the room and one finished recording (5 MiB + 4 bytes). */
async function recorded() {
  const m = await live();
  const t = await enter(W.teacher.cookie, m.id);
  await t.waitFor((e) => e.type === 'room');
  const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
  await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 7));
  await putPart(W.teacher.cookie, m.id, rid, 2, Buffer.from('tail'));
  await made(finishRec(W.teacher.cookie, m.id, rid));
  return { m, rid, t };
}
```

- [ ] **Step 2: Write the failing tests** (new `describe` before `describe('plans', …)`)

```ts
describe('recording', () => {
  it('lets only the host start, upload and stop; everyone sees the recording state', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await s.waitFor((e) => e.type === 'room');
    expect((await startRec(W.s1.cookie, m.id)).statusCode).toBe(403);
    const { id: rid, partBytes } = await made<{ id: string; partBytes: number }>(
      startRec(W.teacher.cookie, m.id),
    );
    expect(partBytes).toBe(MiB5);
    await s.waitFor(
      (e) => e.type === 'room' && (e.recording as { id: string } | null)?.id === rid,
    );
    const again = await startRec(W.teacher.cookie, m.id);
    expect([again.statusCode, again.json().code]).toEqual([409, 'RECORDING_BUSY']);
    // a student can't get part links or stop it
    expect(
      (await h.call('POST', `/meetings/${m.id}/recordings/${rid}/part`, W.s1.cookie, { n: 1 }))
        .statusCode,
    ).toBe(404);
    expect((await finishRec(W.s1.cookie, m.id, rid)).statusCode).toBe(404);
    // parts in order: skipping ahead is refused, asking again for the same part (a retry) is fine
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 1));
    expect(
      (await h.call('POST', `/meetings/${m.id}/recordings/${rid}/part`, W.teacher.cookie, { n: 3 }))
        .statusCode,
    ).toBe(400);
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 2));
    await putPart(W.teacher.cookie, m.id, rid, 2, Buffer.from('end'));
    await made(finishRec(W.teacher.cookie, m.id, rid));
    await s.waitFor((e) => e.type === 'room' && e.recording === null);
    const row = await recRow(rid);
    expect(row?.status).toBe('ready');
    expect(Number(row?.bytes)).toBe(MiB5 + 3);
    expect(s3.objects.get(`/edura-recordings/${row?.object_key}`)?.length).toBe(MiB5 + 3);
    const left = (row?.expires_at as Date).getTime() - Date.now();
    expect(left).toBeGreaterThan(71.9 * 3600_000);
    expect(left).toBeLessThanOrEqual(72 * 3600_000);
    // stopping twice is harmless
    expect((await finishRec(W.teacher.cookie, m.id, rid)).statusCode).toBe(200);
    t.leave();
    s.leave();
  });

  it('lets the host stop a recording their closed tab left running (from what R2 already has)', async () => {
    const m = await live();
    const t1 = await enter(W.teacher.cookie, m.id);
    await t1.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 3));
    t1.leave(); // the tab died; the host opens the meeting again
    const t2 = await enter(W.teacher.cookie, m.id);
    const view = (await t2.waitFor((e) => e.type === 'room')) as {
      recording: { id: string } | null;
    };
    expect(view.recording?.id).toBe(rid);
    await made(finishRec(W.teacher.cookie, m.id, rid));
    expect((await recRow(rid))?.status).toBe('ready');
    t2.leave();
  });

  it('gives up cleanly when nothing was uploaded', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await made(finishRec(W.teacher.cookie, m.id, rid));
    expect((await recRow(rid))?.status).toBe('failed');
    t.leave();
  });

  it('says on join whether recording is available', async () => {
    const m = await live();
    const j = await made<{ recording: boolean }>(
      h.call('GET', `/meetings/join/${m.joinCode}`, W.teacher.cookie),
    );
    expect(j.recording).toBe(true);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts -t "recording"`
Expected: FAIL (404 on `POST /meetings/:id/recordings`).

- [ ] **Step 4: Add the error codes** (`error-codes.ts`, right after `MEETING_VIDEO_NOT_CONFIGURED`). If that file's entries have gained a `canonical` field by now (PR #88), give these `FAILED_PRECONDITION` for 409, `UNAVAILABLE` for 503 and `NOT_FOUND` for 410, the way the neighbouring meeting codes are mapped.

```ts
  RECORDING_NOT_CONFIGURED: { status: 503, title: 'Recording is not set up for Edura yet' },
  RECORDING_BUSY: { status: 409, title: 'This meeting is already being recorded' },
  RECORDING_NOT_RUNNING: { status: 409, title: 'Nothing is being recorded right now' },
  RECORDING_NOT_READY: { status: 409, title: 'This recording is still being made' },
  RECORDING_EXPIRED: { status: 410, title: 'This recording was deleted after 72 hours' },
```

- [ ] **Step 5: Add the audit sentences** (`describe.ts`, after `'meeting.ended'`, keeping the list in alphabetical order)

```ts
  'meeting.recording_started': (m) => `started recording ${the('meeting', m)}`,
  'meeting.recording_stopped': (m) => `stopped recording ${the('meeting', m)}`,
```

- [ ] **Step 6: Room state** (`rooms.ts`)

In `interface Room`, after `trackCounter: number;`, add:

```ts
  /** The recording running now (the host's browser makes it), shown to everyone as a banner. */
  recording: { id: string; startedAt: number } | null;
```

In `view()`, after `requested: room.requests.has(userId),`, add:

```ts
      recording: room.recording && {
        id: room.recording.id,
        startedAt: new Date(room.recording.startedAt).toISOString(),
      },
```

- [ ] **Step 7: `MeetingsService` changes** (`meetings.service.ts`)

1. `private readonly rooms = new Rooms();` → `readonly rooms = new Rooms();`
2. `private async assertInvited(` → `async assertInvited(`
3. `private present(id: string, userId: string)` → `present(id: string, userId: string)`
4. In `ensureRoom`, inside `if (!room) {` and before `room = {`, add:

```ts
      // A recording that was running before a server restart is still running in the host's browser.
      const [rec] = (
        await tx.execute<{ id: string; started_at: string }>(sql`
          select id, started_at from meeting_recordings
          where meeting_id = ${m.id} and status = 'recording' order by started_at desc limit 1`)
      ).rows;
```

   Then in the object literal, after `trackCounter: 0,`, add:

```ts
        recording: rec ? { id: rec.id, startedAt: new Date(rec.started_at).getTime() } : null,
```

- [ ] **Step 8: Create `recordings.service.ts`**

```ts
import { randomUUID } from 'node:crypto';
import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type SQL, sql } from 'drizzle-orm';
import { recordAudit } from '../../../platform/audit/audit.js';
import { type Actor, tenantCtx } from '../../../platform/authz/actor.js';
import { Db, type TenantContext, type Tx } from '../../../platform/db/db.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { RECORDING_STORE, type R2Store } from '../../../platform/storage/storage.js';
import { MeetingsService } from './meetings.service.js';

/** R2 needs every part but the last to be the same size, at least 5 MiB. */
export const PART_BYTES = 5 * 1024 * 1024;
/** Signed links (part uploads, playback, downloads) last this long. */
export const LINK_S = 300;

export type RecRow = {
  id: string;
  institution_id: string;
  meeting_id: string;
  status: 'recording' | 'ready' | 'deleted' | 'failed';
  object_key: string;
  upload_id: string;
  parts: number;
  started_at: string;
  stopped_at: string | null;
  expires_at: string | null;
  /** bigint: node-postgres returns it as a string. */
  bytes: string | null;
  last_part_at: string | null;
};

/**
 * Meeting recordings (spec 2026-12-09). The host's browser records and uploads straight to R2 in
 * parts through links signed here; Edura never handles the video. Kept 72 hours after the meeting
 * (or the recording) ends, then deleted by the hourly sweep.
 */
@Injectable()
export class RecordingsService implements OnApplicationBootstrap, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  /** Meetings whose recording is being started (between the two awaits in start()). */
  private readonly starting = new Set<string>();

  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(RECORDING_STORE) private readonly store: R2Store | null,
    @Inject(MeetingsService) private readonly meetings: MeetingsService,
  ) {}

  onApplicationBootstrap() {}

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  get enabled(): boolean {
    return this.store !== null;
  }

  private get r2(): R2Store {
    if (!this.store) throw new AppError('RECORDING_NOT_CONFIGURED');
    return this.store;
  }

  private tenant<T>(a: Actor, fn: (tx: Tx) => Promise<T>) {
    return this.db.withTenant(tenantCtx(a), fn);
  }

  /** The recording, if it belongs to this meeting and the signed-in person hosts the meeting. */
  private async hostRecording(tx: Tx, a: Actor, id: string, rid: string): Promise<RecRow> {
    const [r] = (
      await tx.execute<RecRow>(sql`
        select r.* from meeting_recordings r join meetings m on m.id = r.meeting_id
        where r.id = ${rid} and r.meeting_id = ${id} and m.host_user_id = ${a.userId}`)
    ).rows;
    if (!r) throw new AppError('RESOURCE_NOT_FOUND');
    return r;
  }

  /** The host presses Record: one recording at a time per meeting. */
  async start(a: Actor, id: string) {
    const { room, p } = this.meetings.present(id, a.userId);
    if (!p.host) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const store = this.r2;
    if (room.recording || this.starting.has(id)) throw new AppError('RECORDING_BUSY');
    const rid = randomUUID();
    this.starting.add(id);
    try {
      const key = `${room.institutionId}/${rid}`;
      // If the insert below fails, this upload is left open; the bucket aborts it after a day.
      const uploadId = await store.startUpload(key, 'video/mp4');
      const startedAt = new Date();
      await this.tenant(a, async (tx) => {
        await tx.execute(sql`
          insert into meeting_recordings (institution_id, campus_id, id, meeting_id, started_at, object_key, upload_id)
          values (${room.institutionId}, ${room.campusId}, ${rid}, ${id}, ${startedAt.toISOString()}, ${key}, ${uploadId})`);
        await recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'meeting.recording_started',
          entityType: 'meeting',
          entityId: id,
          meta: { recordingId: rid },
        });
      });
      room.recording = { id: rid, startedAt: startedAt.getTime() };
    } finally {
      this.starting.delete(id);
    }
    this.meetings.rooms.changed(room);
    return { id: rid, partBytes: PART_BYTES };
  }

  /** A signed link for part n. Parts go in order; asking again for the current one is a retry. */
  async part(a: Actor, id: string, rid: string, n: number) {
    const store = this.r2;
    const rec = await this.tenant(a, async (tx) => {
      const r = await this.hostRecording(tx, a, id, rid);
      if (r.status !== 'recording') throw new AppError('RECORDING_NOT_RUNNING');
      if (n > r.parts + 1) throw new AppError('VALIDATION_FAILED');
      await tx.execute(sql`
        update meeting_recordings set parts = greatest(parts, ${n}), last_part_at = now() where id = ${rid}`);
      return r;
    });
    return { url: store.partUrl(rec.object_key, rec.upload_id, n, LINK_S) };
  }

  /** Stop: joins the parts R2 has. Works after the meeting ended, and for a tab that closed. */
  async complete(a: Actor, id: string, rid: string) {
    const rec = await this.tenant(a, (tx) => this.hostRecording(tx, a, id, rid));
    if (rec.status === 'recording') {
      const status = await this.finish(tenantCtx(a), rec, sql`now()`);
      await this.tenant(a, (tx) =>
        recordAudit(tx, {
          institutionId: a.institutionId,
          actorUserId: a.userId,
          action: 'meeting.recording_stopped',
          entityType: 'meeting',
          entityId: id,
          meta: { recordingId: rid, ok: status === 'ready' },
        }),
      );
    }
    this.cleared(id, rid);
    return { ok: true as const };
  }

  /**
   * Turns the uploaded parts into the video, or gives up when there are none. Expires 72 hours
   * after the later of the stop and the meeting's end (the meeting may still be live: then
   * MeetingsService.end moves it to 72 hours after the end).
   */
  private async finish(ctx: TenantContext, rec: RecRow, stopped: SQL): Promise<'ready' | 'failed'> {
    const store = this.r2;
    const parts = await store.listParts(rec.object_key, rec.upload_id);
    if (parts.length) await store.finishUpload(rec.object_key, rec.upload_id, parts);
    else await store.abortUpload(rec.object_key, rec.upload_id);
    const status = parts.length ? 'ready' : 'failed';
    await this.db.withTenant(ctx, async (tx) => {
      await tx.execute(sql`
        update meeting_recordings r set status = ${status}, stopped_at = ${stopped},
          bytes = ${parts.reduce((s, p) => s + p.size, 0)},
          expires_at = case when ${status}::text = 'ready'
            then greatest(${stopped}, m.ended_at) + interval '72 hours' end
        from meetings m where m.id = r.meeting_id and r.id = ${rec.id} and r.status = 'recording'`);
      if (status === 'failed')
        await tx.execute(sql`delete from meeting_captions where recording_id = ${rec.id}`);
    });
    return status;
  }

  /** The room stops showing "Recording" (if it is still showing this one). */
  private cleared(id: string, rid: string) {
    const room = this.meetings.rooms.all.get(id);
    if (room?.recording?.id !== rid) return;
    room.recording = null;
    this.meetings.rooms.changed(room);
  }
}
```

`onApplicationBootstrap` stays empty until Task 8.

- [ ] **Step 9: Controller routes** (`meetings.controller.ts`)

Add the import `import { RecordingsService } from '../application/recordings.service.js';` and change the constructor:

```ts
  constructor(
    @Inject(MeetingsService) private readonly svc: MeetingsService,
    @Inject(RecordingsService) private readonly rec: RecordingsService,
  ) {}
```

Replace the `join` handler body:

```ts
  async join(@Auth() a: AuthContext, @Param('code') code: string) {
    this.who(a);
    return {
      ...(await this.svc.join(
        actorOf(a),
        z
          .string()
          .regex(/^[A-Za-z0-9_-]{22}$/)
          .parse(code),
      )),
      recording: this.rec.enabled,
    };
  }
```

Add after `rtcClose`:

```ts
  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings')
  @HttpCode(201)
  startRecording(@Auth() a: AuthContext, @Param('id') mid_: string) {
    this.who(a);
    return this.rec.start(actorOf(a), id.parse(mid_));
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings/:rid/part')
  @HttpCode(200)
  recordingPart(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Body() raw: unknown,
  ) {
    this.who(a);
    return this.rec.part(
      actorOf(a),
      id.parse(mid_),
      id.parse(rid),
      z.object({ n: z.number().int().min(1).max(10_000) }).parse(raw).n,
    );
  }

  @SessionOnly()
  @LiveWrites()
  @Post(':id/recordings/:rid/complete')
  @HttpCode(200)
  recordingComplete(@Auth() a: AuthContext, @Param('id') mid_: string, @Param('rid') rid: string) {
    this.who(a);
    return this.rec.complete(actorOf(a), id.parse(mid_), id.parse(rid));
  }
```

- [ ] **Step 10: Wire the providers** (`app.module.ts`)

- Import `RecordingsService` from `./modules/meetings/application/recordings.service.js`.
- Extend the storage import to `import { createRecordingStore, createStore, FILE_STORE, RECORDING_STORE } from './platform/storage/storage.js';`.
- In `providers`, after `Sfu,`, add `RecordingsService,`.
- After the `FILE_STORE` provider, add `{ provide: RECORDING_STORE, useFactory: () => createRecordingStore(env) },`.

- [ ] **Step 11: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts src/platform/audit/describe.test.ts`
Expected: PASS (the new `recording` tests and all the old meeting tests; the audit sentence test finds both new actions).

- [ ] **Step 12: Typecheck and commit**

```bash
cd backend && corepack pnpm tsc --noEmit -p . && cd ..
corepack pnpm biome check --write backend/src/modules/meetings/application/recordings.service.ts backend/src/modules/meetings/application/rooms.ts backend/src/modules/meetings/application/meetings.service.ts backend/src/modules/meetings/http/meetings.controller.ts backend/src/platform/errors/error-codes.ts backend/src/platform/audit/describe.ts backend/src/app.module.ts backend/test/meetings.test.ts
git add backend/src backend/test/meetings.test.ts
git commit -m "feat(meetings): host records a meeting, uploaded in parts straight to R2

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Live subtitles

**Files:**
- Modify: `backend/src/modules/meetings/application/recordings.service.ts`
- Modify: `backend/src/modules/meetings/http/meetings.controller.ts`
- Test: `backend/test/meetings.test.ts`

**Interfaces:**
- Consumes: `Room.recording`, `present()` (Task 5)
- Produces:
  - `RecordingsService.caption(a: Actor, id: string, text: string): Promise<void>`
  - `POST /meetings/:id/captions` `{text}` → 204
  - room event `{ type: 'caption', userId: string, name: string, text: string }`
  - error `RATE_LIMITED` after 30 a minute per person per meeting

- [ ] **Step 1: Write the failing test** (inside `describe('recording', …)`)

```ts
  it('subtitles a speaker under their own name, only while recording and unmuted', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    const s = await enter(W.s1.cookie, m.id);
    await s.waitFor((e) => e.type === 'room');
    const say = (cookie: string, body: Record<string, unknown>) =>
      h.call('POST', `/meetings/${m.id}/captions`, cookie, body);
    // not recording yet
    expect((await say(W.s1.cookie, { text: 'Hello' })).json().code).toBe('RECORDING_NOT_RUNNING');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    // muted (no microphone track published): nothing to subtitle
    expect((await say(W.s1.cookie, { text: 'Hello' })).statusCode).toBe(403);
    await made(h.call('POST', `/meetings/${m.id}/rtc/session`, W.s1.cookie));
    await made(
      h.call('POST', `/meetings/${m.id}/rtc/push`, W.s1.cookie, {
        offer: { type: 'offer', sdp: 'v=0 local offer' },
        tracks: [{ mid: '0', kind: 'audio' }],
      }),
    );
    // a made-up name and a multi-line text: the name is ignored, the text becomes one line
    expect(
      (await say(W.s1.cookie, { text: '  The answer\n\n is  12 ', name: 'Principal' })).statusCode,
    ).toBe(204);
    const [me] = await asPlatform<{ name: string }[]>(
      async (tx) =>
        (await tx.execute(sql`select display_name as name from users where id = ${W.s1.userId}`))
          .rows,
    );
    const ev = await t.waitFor((e) => e.type === 'caption');
    expect(ev).toEqual({
      type: 'caption',
      userId: W.s1.userId,
      name: me?.name,
      text: 'The answer is 12',
    });
    const [row] = await asPlatform<{ name: string; at_ms: number; text: string }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select name, at_ms, text from meeting_captions where recording_id = ${rid}`,
          )
        ).rows,
    );
    expect(row?.name).toBe(me?.name);
    expect(row?.text).toBe('The answer is 12');
    expect(row?.at_ms).toBeGreaterThanOrEqual(0);
    // too long, or empty after trimming
    expect((await say(W.s1.cookie, { text: 'x'.repeat(501) })).statusCode).toBe(400);
    expect((await say(W.s1.cookie, { text: ' \n ' })).statusCode).toBe(400);
    // someone not in the room
    expect((await say(W.s2.cookie, { text: 'Hi' })).json().code).toBe('MEETING_NOT_IN_ROOM');
    // 30 a minute each
    const codes: number[] = [];
    for (let i = 0; i < 31; i++) codes.push((await say(W.s1.cookie, { text: `n${i}` })).statusCode);
    expect(codes.filter((c) => c === 429)).toHaveLength(2); // the first one above counted too
    t.leave();
    s.leave();
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts -t "subtitles a speaker"`
Expected: FAIL (404 on `POST /meetings/:id/captions`).

- [ ] **Step 3: Implement**

In `recordings.service.ts`, add the constant next to `LINK_S`:

```ts
/** Each person's subtitle sentences per minute (speech gives one every few seconds). */
const CAPTIONS_PER_MIN = 30;
```

Add the field next to `starting`:

```ts
  // ponytail: in-process window per (meeting, person), like the rooms; cleared when the recording stops.
  private readonly said = new Map<string, { at: number; n: number }>();
```

Add the method:

```ts
  /**
   * One finished sentence from a participant's speech recognition. The name comes from the
   * session (the room), the time from the server clock; the text is shown to everyone at once.
   */
  async caption(a: Actor, id: string, text: string) {
    const { room, p } = this.meetings.present(id, a.userId);
    const rec = room.recording;
    if (!rec) throw new AppError('RECORDING_NOT_RUNNING');
    if (!p.tracks.audio) throw new AppError('AUTHZ_PERMISSION_DENIED');
    const k = `${id}:${a.userId}`;
    const now = Date.now();
    const w = this.said.get(k);
    if (w && now - w.at < 60_000) {
      if (++w.n > CAPTIONS_PER_MIN) throw new AppError('RATE_LIMITED');
    } else this.said.set(k, { at: now, n: 1 });
    await this.tenant(a, (tx) =>
      tx.execute(sql`
        insert into meeting_captions (institution_id, campus_id, recording_id, at_ms, user_id, name, text)
        values (${room.institutionId}, ${room.campusId}, ${rec.id}, ${Math.max(0, now - rec.startedAt)},
          ${a.userId}, ${p.name}, ${text})`),
    );
    this.meetings.rooms.broadcast(room, { type: 'caption', userId: a.userId, name: p.name, text });
  }
```

In `cleared()`, before `this.meetings.rooms.changed(room);`, add:

```ts
    for (const k of this.said.keys()) if (k.startsWith(`${id}:`)) this.said.delete(k);
```

In the controller, add:

```ts
  @SessionOnly()
  @LiveWrites()
  @Post(':id/captions')
  @HttpCode(204)
  async caption(@Auth() a: AuthContext, @Param('id') mid_: string, @Body() raw: unknown) {
    this.who(a);
    const text = z
      .object({
        text: z
          .string()
          .max(2000)
          .transform((s) => s.replace(/\s+/g, ' ').trim())
          .pipe(z.string().min(1).max(500)),
      })
      .parse(raw).text;
    await this.rec.caption(actorOf(a), id.parse(mid_), text);
  }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
corepack pnpm biome check --write backend/src/modules/meetings/application/recordings.service.ts backend/src/modules/meetings/http/meetings.controller.ts backend/test/meetings.test.ts
git add backend/src/modules/meetings backend/test/meetings.test.ts
git commit -m "feat(meetings): live subtitles with the speaker's name from the session

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Watching, downloading, and 72 hours from the end

**Files:**
- Modify: `backend/src/modules/meetings/application/recordings.service.ts`
- Modify: `backend/src/modules/meetings/application/meetings.service.ts` (`end()`, `list()`)
- Modify: `backend/src/modules/meetings/http/meetings.controller.ts`
- Test: `backend/test/meetings.test.ts`

**Interfaces:**
- Consumes: `cues`, `toSrt`, `toVtt`, `fileName`, `contentDisposition` (Task 4); `assertInvited` (Task 5)
- Produces, on `RecordingsService`:
  - `list(a: Actor, w: Who, id: string): Promise<{ title: string; recordings: RecordingItem[] }>`, where `RecordingItem = { id: string; startedAt: string; stoppedAt: string | null; expiresAt: string | null; bytes: number | null; state: 'recording' | 'ready' | 'expired' }`
  - `video(a, w, id, rid, download: boolean): Promise<{ url: string }>`
  - `captions(a, w, id, rid, format: 'json' | 'vtt' | 'srt'): Promise<{ body: Cue[] | string; name: string }>`
- Produces, over HTTP:
  - `GET /meetings/:id/recordings`
  - `GET /meetings/:id/recordings/:rid/video?download=1`
  - `GET /meetings/:id/recordings/:rid/captions?format=json|vtt|srt`
- Produces: `GET /meetings` items gain `recordings: number` (how many can be watched now)

- [ ] **Step 1: Write the failing tests** (inside `describe('recording', …)`)

```ts
  it('lets the host, invited students and history staff watch and download; nobody else', async () => {
    const { m, rid, t } = await recorded();
    const get = (cookie: string, p = '') =>
      h.call('GET', `/meetings/${m.id}/recordings${p}`, cookie);
    const list = await made<{ title: string; recordings: { id: string; state: string }[] }>(
      get(W.s1.cookie),
    );
    expect(list.title).toBe('Algebra');
    expect(list.recordings.map((r) => [r.id, r.state])).toEqual([[rid, 'ready']]);
    await made(get(W.admin)); // academics:manage sees every meeting's recordings
    expect((await get(W.outsider.cookie)).statusCode).toBe(404); // not invited
    expect((await get(W.otherTeacher.cookie)).statusCode).toBe(404); // a teacher, not the host
    expect((await get(WB.teacher.cookie)).statusCode).toBe(404); // another school
    expect((await get(W.outsider.cookie, `/${rid}/video`)).statusCode).toBe(404);
    // watch: a 5-minute link straight to R2 that serves the whole file
    const { url } = await made<{ url: string }>(get(W.s1.cookie, `/${rid}/video`));
    expect(url).toContain('X-Amz-Expires=300');
    expect((await (await fetch(url)).arrayBuffer()).byteLength).toBe(MiB5 + 4);
    const dl = await made<{ url: string }>(get(W.s1.cookie, `/${rid}/video?download=1`));
    expect(decodeURIComponent(dl.url)).toMatch(/response-content-disposition=attachment; filename="Algebra \d{4}-\d{2}-\d{2}\.mp4"/);
    // subtitles in three forms from one timing function
    const srt = await get(W.s1.cookie, `/${rid}/captions?format=srt`);
    expect(srt.headers['content-type']).toContain('application/x-subrip');
    expect(srt.headers['content-disposition']).toMatch(/^attachment; filename="Algebra .*\.srt"/);
    const vtt = await get(W.s1.cookie, `/${rid}/captions?format=vtt`);
    expect(vtt.headers['content-type']).toContain('text/vtt');
    expect(vtt.body.startsWith('WEBVTT')).toBe(true);
    expect((await get(W.s1.cookie, `/${rid}/captions?format=json`)).json()).toEqual([]);
    t.leave();
  });

  it('stops all access at the 72-hour mark', async () => {
    const { m, rid, t } = await recorded();
    await asPlatform(async (tx) =>
      tx.execute(
        sql`update meeting_recordings set expires_at = now() - interval '1 second' where id = ${rid}`,
      ),
    );
    const get = (p: string) => h.call('GET', `/meetings/${m.id}/recordings${p}`, W.s1.cookie);
    for (const p of [`/${rid}/video`, `/${rid}/video?download=1`, `/${rid}/captions?format=srt`]) {
      const r = await get(p);
      expect([r.statusCode, r.json().code]).toEqual([410, 'RECORDING_EXPIRED']);
    }
    const list = await made<{ recordings: { state: string }[] }>(get(''));
    expect(list.recordings[0]?.state).toBe('expired');
    t.leave();
  });

  it('counts 72 hours from the end of the meeting, and from a stop that comes after the end', async () => {
    const { m, rid } = await recorded(); // stopped while live
    const { id: late } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, late, 1, Buffer.from('x'));
    await sleep(1100);
    await made(host(W.teacher.cookie, m.id, { action: 'end' }));
    // the meeting has ended (the room is gone); the host's browser finishes its upload
    await sleep(1100);
    await made(finishRec(W.teacher.cookie, m.id, late));
    const [ended] = await asPlatform<{ ended_at: Date }[]>(
      async (tx) =>
        (await tx.execute(sql`select ended_at from meetings where id = ${m.id}`)).rows,
    );
    const H72 = 72 * 3600_000;
    const a = await recRow(rid);
    expect((a?.expires_at as Date).getTime()).toBe((ended?.ended_at as Date).getTime() + H72);
    const b = await recRow(late);
    expect((b?.expires_at as Date).getTime()).toBe((b?.stopped_at as Date).getTime() + H72);
    expect((b?.stopped_at as Date).getTime()).toBeGreaterThan((ended?.ended_at as Date).getTime());
    const listed = await made<{ id: string; recordings: number }[]>(
      h.call('GET', '/meetings', W.s1.cookie),
    );
    expect(listed.find((x) => x.id === m.id)?.recordings).toBe(2);
  });

  it('refuses to play a recording that is still being made', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    const r = await h.call('GET', `/meetings/${m.id}/recordings/${rid}/video`, W.s1.cookie);
    expect(r.json().code).toBe('RECORDING_NOT_READY');
    t.leave();
  });
```

The meeting-end assertion compares `ended_at` and `expires_at` exactly. Both are set by `now()` in the same transaction as `end()` (Step 3), so they're equal to the microsecond.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts -t "recording"`
Expected: FAIL (404 on `GET /meetings/:id/recordings`).

- [ ] **Step 3: Meeting end and list** (`meetings.service.ts`)

In `end()`, inside `this.tenant(a, async (tx) => {` and right after the `update meetings set status = 'ended'…` statement, add:

```ts
      // Finished recordings are kept 72 hours from the end of the meeting (spec 2026-12-09 §4).
      await tx.execute(sql`
        update meeting_recordings set expires_at = now() + interval '72 hours'
        where meeting_id = ${room.id} and status = 'ready'`);
```

In `list()`:
- Add `recordings: number;` to the row type.
- Add this select column after `my_seconds`:

```sql
            (select count(*)::int from meeting_recordings r
               where r.meeting_id = m.id and r.status = 'ready' and r.expires_at > now()) as recordings
```

- In the returned object, after `mine: …,`, add `recordings: m.recordings,`.

- [ ] **Step 4: Viewing in `recordings.service.ts`**

Add the imports:

```ts
import type { Who } from './meetings.service.js';
import { contentDisposition, type Cue, cues, fileName, toSrt, toVtt } from './recording-files.js';
```

Add the methods:

```ts
  /** Who may watch: the host, invited students (not banned), staff who see every meeting. */
  private async viewable(tx: Tx, a: Actor, w: Who, id: string) {
    const [m] = (
      await tx.execute<{ host_user_id: string; title: string }>(
        sql`select host_user_id, title from meetings where id = ${id}`,
      )
    ).rows;
    if (!m) throw new AppError('RESOURCE_NOT_FOUND');
    if (m.host_user_id !== a.userId && !w.all)
      await this.meetings.assertInvited(tx, id, a.userId);
    return m;
  }

  /** A finished recording within its 72 hours (checked on every call; links last 5 minutes more). */
  private async available(tx: Tx, id: string, rid: string): Promise<RecRow> {
    const [r] = (
      await tx.execute<RecRow & { expired: boolean }>(sql`
        select *, coalesce(expires_at <= now(), false) as expired from meeting_recordings
        where id = ${rid} and meeting_id = ${id}`)
    ).rows;
    if (!r || r.status === 'failed') throw new AppError('RESOURCE_NOT_FOUND');
    if (r.status === 'recording') throw new AppError('RECORDING_NOT_READY');
    if (r.status === 'deleted' || r.expired) throw new AppError('RECORDING_EXPIRED');
    return r;
  }

  list(a: Actor, w: Who, id: string) {
    return this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      const rows = (
        await tx.execute<RecRow & { expired: boolean }>(sql`
          select *, coalesce(expires_at <= now(), false) as expired from meeting_recordings
          where meeting_id = ${id} and status <> 'failed' order by started_at`)
      ).rows;
      return {
        title: m.title,
        recordings: rows.map((r) => ({
          id: r.id,
          startedAt: new Date(r.started_at).toISOString(),
          stoppedAt: r.stopped_at && new Date(r.stopped_at).toISOString(),
          expiresAt: r.expires_at && new Date(r.expires_at).toISOString(),
          bytes: r.bytes === null ? null : Number(r.bytes),
          state:
            r.status === 'recording'
              ? ('recording' as const)
              : r.status === 'deleted' || r.expired
                ? ('expired' as const)
                : ('ready' as const),
        })),
      };
    });
  }

  /** A 5-minute link straight to R2 (range requests for jumping around work there). */
  async video(a: Actor, w: Who, id: string, rid: string, download: boolean) {
    const store = this.r2;
    const { rec, title } = await this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      return { rec: await this.available(tx, id, rid), title: m.title };
    });
    const name = fileName(title, new Date(rec.started_at), 'mp4');
    return {
      url: store.presign(
        'GET',
        rec.object_key,
        LINK_S,
        download ? { 'response-content-disposition': contentDisposition(name) } : {},
      ),
    };
  }

  /** The subtitles as cues (for burning in), WebVTT (for the player) or SRT (to download). */
  captions(a: Actor, w: Who, id: string, rid: string, format: 'json' | 'vtt' | 'srt') {
    return this.tenant(a, async (tx) => {
      const m = await this.viewable(tx, a, w, id);
      const rec = await this.available(tx, id, rid);
      const rows = (
        await tx.execute<{ at_ms: number; name: string; text: string }>(sql`
          select at_ms, name, text from meeting_captions where recording_id = ${rid} order by at_ms, id`)
      ).rows;
      const list = cues(rows.map((r) => ({ atMs: r.at_ms, name: r.name, text: r.text })));
      const body: Cue[] | string =
        format === 'json' ? list : format === 'vtt' ? toVtt(list) : toSrt(list);
      return { body, name: fileName(m.title, new Date(rec.started_at), 'srt') };
    });
  }
```

- [ ] **Step 5: Controller routes**

Add `Query` to the `@nestjs/common` import. Add the import `import { contentDisposition } from '../application/recording-files.js';`. Then add:

```ts
  @SessionOnly()
  @Get(':id/recordings')
  recordings(@Auth() a: AuthContext, @Param('id') mid_: string) {
    return this.rec.list(actorOf(a), this.who(a), id.parse(mid_));
  }

  @SessionOnly()
  @Get(':id/recordings/:rid/video')
  recordingVideo(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Query('download') download?: string,
  ) {
    return this.rec.video(actorOf(a), this.who(a), id.parse(mid_), id.parse(rid), download === '1');
  }

  @SessionOnly()
  @Get(':id/recordings/:rid/captions')
  async recordingCaptions(
    @Auth() a: AuthContext,
    @Param('id') mid_: string,
    @Param('rid') rid: string,
    @Query('format') format: string | undefined,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const f = z.enum(['json', 'vtt', 'srt']).default('json').parse(format);
    const r = await this.rec.captions(actorOf(a), this.who(a), id.parse(mid_), id.parse(rid), f);
    if (f === 'json') return r.body;
    reply.header(
      'content-type',
      f === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
    );
    if (f === 'srt') reply.header('content-disposition', contentDisposition(r.name));
    return r.body;
  }
```

If the string body comes back JSON-quoted (a global serializer wrapping string returns), switch this handler to `@Res() reply` and `reply.type(…).send(r.body)` for the vtt/srt branches. The test in Step 1 tells you which.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
corepack pnpm biome check --write backend/src/modules/meetings/application/recordings.service.ts backend/src/modules/meetings/application/meetings.service.ts backend/src/modules/meetings/http/meetings.controller.ts backend/test/meetings.test.ts
git add backend/src/modules/meetings backend/test/meetings.test.ts
git commit -m "feat(meetings): watch and download recordings for 72 hours after the meeting

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: The hourly sweep

**Files:**
- Modify: `backend/src/modules/meetings/application/recordings.service.ts`
- Test: `backend/test/meetings.test.ts`

**Interfaces:**
- Consumes: `recording_due_institutions()` (Task 3); `finish`, `cleared` (Task 5)
- Produces: `RecordingsService.sweep(): Promise<{ deleted: number; finished: number }>`, run at start-up and every hour

- [ ] **Step 1: Write the failing tests**

Add `import { RecordingsService } from '../src/modules/meetings/application/recordings.service.js';` at the top of `meetings.test.ts`. Then add a new describe:

```ts
describe('recording clean-up', () => {
  const sweep = () => h.app.get(RecordingsService).sweep();
  const age = (rid: string, col: 'expires_at' | 'last_part_at', by: string) =>
    asPlatform(async (tx) =>
      tx.execute(
        sql`update meeting_recordings set ${sql.raw(col)} = now() - ${by}::interval where id = ${rid}`,
      ),
    );

  it('deletes an expired recording from R2 with its subtitles, keeping a small record', async () => {
    const { m, rid, t } = await recorded();
    await asPlatform(async (tx) =>
      tx.execute(sql`
        insert into meeting_captions (institution_id, campus_id, recording_id, at_ms, user_id, name, text)
        select institution_id, campus_id, id, 1000, ${W.teacher.userId}, 'T', 'hello'
        from meeting_recordings where id = ${rid}`),
    );
    const key = `/edura-recordings/${(await recRow(rid))?.object_key}`;
    expect(s3.objects.has(key)).toBe(true);
    await age(rid, 'expires_at', '1 minute');
    expect((await sweep()).deleted).toBeGreaterThanOrEqual(1);
    expect(s3.objects.has(key)).toBe(false);
    expect((await recRow(rid))?.status).toBe('deleted');
    const [n] = await asPlatform<{ n: number }[]>(
      async (tx) =>
        (
          await tx.execute(
            sql`select count(*)::int as n from meeting_captions where recording_id = ${rid}`,
          )
        ).rows,
    );
    expect(n?.n).toBe(0);
    const r = await h.call('GET', `/meetings/${m.id}/recordings/${rid}/video`, W.s1.cookie);
    expect(r.json().code).toBe('RECORDING_EXPIRED');
    t.leave();
  });

  it('finishes an upload whose host has gone, but leaves a quiet one whose host is still here', async () => {
    const m = await live();
    const t = await enter(W.teacher.cookie, m.id);
    await t.waitFor((e) => e.type === 'room');
    const { id: rid } = await made<{ id: string }>(startRec(W.teacher.cookie, m.id));
    await putPart(W.teacher.cookie, m.id, rid, 1, Buffer.alloc(MiB5, 9));
    await age(rid, 'last_part_at', '11 minutes');
    // the host is in the room: a title card can take more than 10 minutes to fill 5 MiB
    await sweep();
    expect((await recRow(rid))?.status).toBe('recording');
    t.leave();
    await sleep(500); // past the 300 ms test grace: the host has left the room
    await sweep();
    const row = await recRow(rid);
    expect(row?.status).toBe('ready');
    expect(Number(row?.bytes)).toBe(MiB5);
    expect(row?.expires_at).not.toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts -t "clean-up"`
Expected: FAIL ("sweep is not a function").

- [ ] **Step 3: Implement** (`recordings.service.ts`)

Replace the empty `onApplicationBootstrap() {}` with:

```ts
  onApplicationBootstrap() {
    void this.sweep().catch(() => undefined);
    this.timer = setInterval(() => void this.sweep().catch(() => undefined), 3600_000);
    this.timer.unref();
  }
```

Add:

```ts
  private sweeping?: Promise<{ deleted: number; finished: number }>;

  /**
   * At start-up and hourly: deletes recordings past their 72 hours (R2 object and subtitles; the
   * row stays as a record), and finishes uploads with no new part for 10 minutes whose host is not
   * in the room (their tab closed). R2's lifecycle rule (4 days) covers a server that was off.
   */
  sweep(): Promise<{ deleted: number; finished: number }> {
    this.sweeping ??= this.sweepOnce().finally(() => {
      this.sweeping = undefined;
    });
    return this.sweeping;
  }

  private async sweepOnce() {
    const done = { deleted: 0, finished: 0 };
    const store = this.store;
    if (!store) return done;
    const due = (
      await this.db.global((tx) =>
        tx.execute<{ o_institution_id: string }>(sql`select * from recording_due_institutions()`),
      )
    ).rows;
    for (const { o_institution_id: tenantId } of due) {
      const ctx: TenantContext = { tenantId, campus: ALL_CAMPUSES };
      const rows = (
        await this.db.withTenant(ctx, (tx) =>
          tx.execute<RecRow & { expired: boolean }>(sql`
            select *, status = 'ready' as expired from meeting_recordings
            where (status = 'ready' and expires_at <= now())
               or (status = 'recording' and coalesce(last_part_at, started_at) < now() - interval '10 minutes')`),
        )
      ).rows;
      for (const r of rows) {
        try {
          if (r.expired) {
            await store.delete(r.object_key);
            await this.db.withTenant(ctx, async (tx) => {
              await tx.execute(sql`delete from meeting_captions where recording_id = ${r.id}`);
              await tx.execute(
                sql`update meeting_recordings set status = 'deleted' where id = ${r.id}`,
              );
            });
            done.deleted++;
            continue;
          }
          const room = this.meetings.rooms.all.get(r.meeting_id);
          if (room?.recording?.id === r.id && room.people.get(room.hostId)?.streams.size) continue;
          await this.finish(ctx, r, sql`coalesce(r.last_part_at, r.started_at)`);
          this.cleared(r.meeting_id, r.id);
          done.finished++;
        } catch {
          // R2 or the database failed for this one: the next hour tries again.
        }
      }
    }
    return done;
  }
```

Change the `db.js` import to `import { ALL_CAMPUSES, Db, type TenantContext, type Tx } from '../../../platform/db/db.js';`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd backend && corepack pnpm vitest run test/meetings.test.ts`
Expected: PASS.

If the sweep finds nothing (deleted stays 0), the due-institutions function isn't seeing the rows. Run `select * from recording_due_institutions()` in the test database as `app_runtime` and check the tenant and campus settings against `enable_campus_rls` in the earlier migrations.

- [ ] **Step 5: Run the whole backend suite**

Run: `cd backend && corepack pnpm vitest run`
Expected: PASS. (A failure that also fails on `main` isn't caused by this branch; note it in the hand-over.)

- [ ] **Step 6: Commit**

```bash
corepack pnpm biome check --write backend/src/modules/meetings/application/recordings.service.ts backend/test/meetings.test.ts
git add backend/src/modules/meetings/application/recordings.service.ts backend/test/meetings.test.ts
git commit -m "feat(meetings): hourly sweep deletes expired recordings and finishes abandoned uploads

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: The `edura-recordings` bucket in Terraform

**Files:**
- Modify: `infra/cloudflare/main.tf`

**Interfaces:**
- Produces:
  - bucket `edura-recordings` (apac)
  - lifecycle: abort unfinished uploads after 1 day; delete objects after 4 days
  - CORS: `GET` and `PUT` from the web origin
- **Deviation from the spec:** the CORS rule doesn't expose `ETag`. The server finishes uploads from R2's own part list (`listParts`), so the browser never reads an ETag.

- [ ] **Step 1: Add the bucket to `local.buckets`**

```hcl
    "edura-recordings" = "meeting recordings; browsers upload and play through 5-minute signed links; kept 72 h"
```

- [ ] **Step 2: Add the delete rule to the lifecycle `rules = concat(…)`** (as a third list, after the backups one)

```hcl
    each.key != "edura-recordings" ? [] : [{
      id         = "delete-recordings-after-4-days"
      enabled    = true
      conditions = { prefix = "" }
      delete_objects_transition = {
        condition = { type = "Age", max_age = 345600 }
      }
    }],
```

The existing `abort-incomplete-uploads` rule (1 day) already applies to every bucket in the map.

- [ ] **Step 3: Add the CORS rule** (after the lifecycle resource)

```hcl
# Browsers upload recording parts (PUT) and fetch the video for "Download with subtitles" (GET)
# straight from R2. Every request still needs a 5-minute signed link; CORS only lets the page read
# the answer. Until the product domain exists the site's address is a new random trycloudflare.com
# one on every start, so the rule allows any origin; with `domain` set it allows only the site.
resource "cloudflare_r2_bucket_cors" "recordings" {
  account_id  = var.account_id
  bucket_name = cloudflare_r2_bucket.b["edura-recordings"].name
  rules = [{
    allowed = {
      methods = ["GET", "PUT"]
      origins = var.domain == "" ? ["*"] : ["https://${var.domain}"]
      headers = ["content-type", "range"]
    }
    max_age_seconds = 3600
  }]
}
```

- [ ] **Step 4: Validate**

Run: `cd infra/cloudflare && terraform fmt -check && terraform init -backend=false -input=false >/dev/null && terraform validate`
Expected: "Success! The configuration is valid."

If `terraform` isn't installed, use `docker run --rm -v "$PWD":/w -w /w hashicorp/terraform:1.10 validate` after the same `init -backend=false`. If neither is available, note it in the hand-over for the owner's `cloudflare.yml` plan run.

If the provider rejects an attribute name in `cloudflare_r2_bucket_cors`, check the provider's v5 schema: `terraform providers schema -json | jq '.provider_schemas[].resource_schemas.cloudflare_r2_bucket_cors'`. Rename the attribute to match; keep the same values.

- [ ] **Step 5: Commit**

```bash
git add infra/cloudflare/main.tf
git commit -m "infra(cloudflare): edura-recordings bucket with 4-day expiry and CORS

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 10: Web helpers, CSP and the tick worker

**Files:**
- Create: `frontend/web/lib/recording.ts`
- Create: `frontend/web/public/meet-tick.js`
- Modify: `frontend/web/next.config.ts`
- Test: `frontend/web/test/meetings.test.ts`

**Interfaces:**
- Produces, from `lib/recording.ts`:
  - `PART_BYTES`
  - `MP4_TYPES`
  - `pickMime(isSupported: (t: string) => boolean): string | null`
  - `class PartBuffer { add(b: Blob): void; take(last?: boolean): { n: number; blob: Blob }[] }`
  - `timeLeft(expiresAt: string | null, now: number): string | null`
  - `gridRects(n: number, w: number, h: number, gap?: number): { x: number; y: number; w: number; h: number }[]`
  - `interface Cue { startMs: number; endMs: number; name: string; text: string }`
  - `activeCues(list: Cue[], tMs: number, max?: number): Cue[]`
  - `wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[]`
- Produces: `/meet-tick.js`, a worker that posts a message 15 times a second

- [ ] **Step 1: Write the failing tests** (append to `frontend/web/test/meetings.test.ts`, and add the import at the top)

```ts
import {
  activeCues,
  gridRects,
  PART_BYTES,
  PartBuffer,
  pickMime,
  timeLeft,
  wrapLines,
} from '../lib/recording';

describe('recording helpers', () => {
  it('records MP4 only, preferring AAC audio', () => {
    expect(pickMime(() => true)).toBe('video/mp4;codecs=avc1,mp4a.40.2');
    expect(pickMime((t) => t.endsWith('opus'))).toBe('video/mp4;codecs=avc1,opus');
    expect(pickMime((t) => t.startsWith('video/webm'))).toBeNull();
  });

  it('cuts the stream into equal 5 MiB parts with only the last one smaller', async () => {
    const b = new PartBuffer();
    b.add(new Blob([new Uint8Array(3 * 1024 * 1024)]));
    expect(b.take()).toEqual([]);
    b.add(new Blob([new Uint8Array(8 * 1024 * 1024)])); // 11 MiB held
    const full = b.take();
    expect(full.map((p) => [p.n, p.blob.size])).toEqual([
      [1, PART_BYTES],
      [2, PART_BYTES],
    ]);
    b.add(new Blob([new Uint8Array(10)]));
    const last = b.take(true);
    expect(last.map((p) => [p.n, p.blob.size])).toEqual([[3, 1024 * 1024 + 10]]);
    expect(b.take(true)).toEqual([]); // nothing left
    // the bytes come out in order
    const c = new PartBuffer(4);
    c.add(new Blob(['abc']));
    c.add(new Blob(['defgh']));
    const parts = c.take(true);
    expect(await Promise.all(parts.map((p) => p.blob.text()))).toEqual(['abcd', 'efgh']);
  });

  it('says how long a recording stays, then that it is gone', () => {
    const now = Date.parse('2026-12-09T10:00:00Z');
    const at = (ms: number) => new Date(now + ms).toISOString();
    expect(timeLeft(at(51.5 * 3600_000), now)).toBe('Available for 51 more hours');
    expect(timeLeft(at(1 * 3600_000 + 5), now)).toBe('Available for 1 more hour');
    expect(timeLeft(at(40 * 60_000), now)).toBe('Available for 40 more minutes');
    expect(timeLeft(at(20_000), now)).toBe('Available for 1 more minute');
    expect(timeLeft(at(0), now)).toBeNull();
    expect(timeLeft(null, now)).toBeNull();
  });

  it('lays out up to 9 cameras in a grid', () => {
    expect(gridRects(1, 1280, 720, 0)).toEqual([{ x: 0, y: 0, w: 1280, h: 720 }]);
    const four = gridRects(4, 1280, 720, 0);
    expect(four.map((r) => [r.x, r.y, r.w, r.h])).toEqual([
      [0, 0, 640, 360],
      [640, 0, 640, 360],
      [0, 360, 640, 360],
      [640, 360, 640, 360],
    ]);
    expect(gridRects(12, 1280, 720)).toHaveLength(9);
    expect(gridRects(0, 1280, 720)).toEqual([]);
  });

  it('shows the cues on screen at a moment, the latest two', () => {
    const c = (s: number, e: number, text: string) => ({
      startMs: s,
      endMs: e,
      name: 'A',
      text,
    });
    const list = [c(0, 3000, 'a'), c(1000, 4000, 'b'), c(2000, 5000, 'c'), c(6000, 8000, 'd')];
    expect(activeCues(list, 2500).map((x) => x.text)).toEqual(['b', 'c']);
    expect(activeCues(list, 5500)).toEqual([]);
    expect(activeCues(list, 3000).map((x) => x.text)).toEqual(['b', 'c']); // end is exclusive
  });

  it('wraps a subtitle to the frame width', () => {
    const measure = (s: string) => s.length * 10;
    expect(wrapLines('one two three four', 90, measure)).toEqual(['one two', 'three four']);
    expect(wrapLines('supercalifragilistic', 50, measure)).toEqual(['supercalifragilistic']);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd frontend/web && corepack pnpm vitest run test/meetings.test.ts`
Expected: FAIL ("Failed to resolve import '../lib/recording'").

- [ ] **Step 3: Implement `lib/recording.ts`**

```ts
/** R2 needs every part but the last to be the same size, at least 5 MiB. */
export const PART_BYTES = 5 * 1024 * 1024;
/** MP4 only: Chrome's MP4 has a length and can be jumped around in; its WebM can't (spec change 2). */
export const MP4_TYPES = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4;codecs=avc1,opus'];

export function pickMime(isSupported: (t: string) => boolean): string | null {
  return MP4_TYPES.find(isSupported) ?? null;
}

/** Holds what MediaRecorder produced and hands out R2 parts: all PART_BYTES except the last. */
export class PartBuffer {
  private held: Blob = new Blob([]);
  private next = 1;
  constructor(private readonly partBytes = PART_BYTES) {}

  add(b: Blob): void {
    if (b.size) this.held = new Blob([this.held, b]);
  }

  /** The full parts ready now; with last, also what is left (the final, smaller part). */
  take(last = false): { n: number; blob: Blob }[] {
    const out: { n: number; blob: Blob }[] = [];
    let at = 0;
    while (this.held.size - at >= this.partBytes) {
      out.push({ n: this.next++, blob: this.held.slice(at, at + this.partBytes) });
      at += this.partBytes;
    }
    if (last && this.held.size > at) {
      out.push({ n: this.next++, blob: this.held.slice(at) });
      at = this.held.size;
    }
    this.held = this.held.slice(at);
    return out;
  }
}

/** "Available for 51 more hours"; null once it has expired (or has no expiry yet). */
export function timeLeft(expiresAt: string | null, now: number): string | null {
  if (!expiresAt) return null;
  const ms = Date.parse(expiresAt) - now;
  if (ms <= 0) return null;
  const h = Math.floor(ms / 3600_000);
  if (h >= 1) return `Available for ${h} more hour${h === 1 ? '' : 's'}`;
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return `Available for ${m} more minute${m === 1 ? '' : 's'}`;
}

/** Tiles for up to 9 cameras, left to right, top to bottom. */
export function gridRects(n: number, w: number, h: number, gap = 8) {
  const k = Math.min(9, n);
  if (!k) return [];
  const cols = Math.ceil(Math.sqrt(k));
  const rows = Math.ceil(k / cols);
  const tw = (w - gap * (cols - 1)) / cols;
  const th = (h - gap * (rows - 1)) / rows;
  return Array.from({ length: k }, (_, i) => ({
    x: (i % cols) * (tw + gap),
    y: Math.floor(i / cols) * (th + gap),
    w: tw,
    h: th,
  }));
}

/** One subtitle, as the server times it (GET …/captions?format=json). */
export interface Cue {
  startMs: number;
  endMs: number;
  name: string;
  text: string;
}

export function activeCues(list: Cue[], tMs: number, max = 2): Cue[] {
  return list.filter((c) => c.startMs <= tMs && tMs < c.endMs).slice(-max);
}

/** Splits at spaces so each line fits maxWidth (a single long word stays whole). */
export function wrapLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && measure(next) > maxWidth) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd frontend/web && corepack pnpm vitest run test/meetings.test.ts`
Expected: PASS. If the vitest environment has no `Blob.text()` (older Node), the test file's environment needs no change: Node 20+ has it.

- [ ] **Step 5: Create `frontend/web/public/meet-tick.js`**

```js
// The meeting recorder's frame clock. A worker's timer keeps 15 ticks a second when the tab is in
// the background (the page's own timers drop to one a second there, which would freeze the video).
setInterval(() => postMessage(0), 1000 / 15);
```

- [ ] **Step 6: Allow R2 in the CSP** (`next.config.ts`)

Replace `"connect-src 'self'",` with:

```ts
      // Meeting recordings go straight between the browser and R2 through signed links.
      "connect-src 'self' https://*.r2.cloudflarestorage.com",
      "media-src 'self' blob: https://*.r2.cloudflarestorage.com",
```

`worker-src` falls back to `'self'` (through `script-src`, then `default-src`), which allows `/meet-tick.js`.

- [ ] **Step 7: Commit**

```bash
corepack pnpm biome check --write frontend/web/lib/recording.ts frontend/web/test/meetings.test.ts frontend/web/next.config.ts frontend/web/public/meet-tick.js
git add frontend/web/lib/recording.ts frontend/web/test/meetings.test.ts frontend/web/next.config.ts frontend/web/public/meet-tick.js
git commit -m "feat(web): recording helpers, R2 in the CSP, background-proof frame clock

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 11: The recorder and the Record button

**Files:**
- Create: `frontend/web/app/(app)/meet/recorder.ts`
- Modify: `frontend/web/app/(app)/meet/rtc.ts`
- Modify: `frontend/web/app/(app)/meet/room.tsx`
- Modify: `frontend/web/app/globals.css`

**Interfaces:**
- Consumes:
  - `PART_BYTES`, `PartBuffer`, `pickMime`, `gridRects` (Task 10)
  - `render` from `lib/board`
  - HTTP from Task 5
  - room view `recording`
  - `JoinInfo.recording`
- Produces:
  - `MeetingRtc.localTrack(kind: MediaKind): MediaStreamTrack | null`
  - `class MeetingRecorder`:
    - `constructor(o: RecorderOptions)`
    - `start(): Promise<void>`: throws `Error` with a readable message
    - `stop(): Promise<void>`: uploads the rest and calls complete
  - ```ts
    interface Picture {
      screen?: MediaStream;
      board?: boolean;
      presenter?: { stream: MediaStream; name: string };
      cams: { stream: MediaStream; name: string }[];
    }
    interface RecorderOptions {
      meetingId: string;
      title: string;
      picture: () => Picture;
      audio: () => MediaStream[];
      subscribe: (fn: OpsListener) => () => void;
      onFailed: (message: string) => void;
    }
    ```

- [ ] **Step 1: `rtc.ts`: expose the host's own tracks.** Add this to `class MeetingRtc`, after `get state()`:

```ts
  /** What this browser is sending of a kind (the recorder mixes the host's own microphone). */
  localTrack(kind: MediaKind): MediaStreamTrack | null {
    return this.sending.get(kind)?.sender.track ?? null;
  }
```

- [ ] **Step 2: Create `recorder.ts`**

```ts
import { type Board, applyOp, render } from '../../../lib/board';
import { messageFor, send } from '../../../lib/client';
import { gridRects, PartBuffer, pickMime } from '../../../lib/recording';
import type { OpsListener } from './whiteboard';

const W = 1280;
const H = 720;

/** What the recording shows right now (spec change 1). */
export interface Picture {
  screen?: MediaStream;
  /** The whiteboard is open and nothing is screen-shared. */
  board?: boolean;
  /** The sharer's camera (or the host's, for the whiteboard), in a corner box. */
  presenter?: { stream: MediaStream; name: string };
  cams: { stream: MediaStream; name: string }[];
}

export interface RecorderOptions {
  meetingId: string;
  title: string;
  picture: () => Picture;
  /** Every audio stream to mix: the host's microphone and everything pulled. */
  audio: () => MediaStream[];
  subscribe: (fn: OpsListener) => () => void;
  onFailed: (message: string) => void;
}

const OWN = {
  RECORDING_NOT_CONFIGURED: 'Recording is not set up for Edura yet.',
  RECORDING_BUSY: 'This meeting is already being recorded.',
};

/**
 * Records the meeting in the host's browser (spec 2026-12-09 §1): a 1280×720 canvas at 15 fps and
 * one mixed audio track, encoded to MP4 by MediaRecorder and uploaded straight to R2 in 5 MiB parts.
 */
export class MeetingRecorder {
  private id = '';
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly videos = new Map<MediaStream, HTMLVideoElement>();
  private readonly mixed = new Map<MediaStream, MediaStreamAudioSourceNode>();
  private ac: AudioContext | null = null;
  private dest: MediaStreamAudioDestinationNode | null = null;
  private rec: MediaRecorder | null = null;
  private tick: Worker | null = null;
  private readonly parts = new PartBuffer();
  private uploads: Promise<void> = Promise.resolve();
  private failed = false;
  private board: Board = {};
  private boardSeq = 0;
  private boardImg: HTMLCanvasElement | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private readonly o: RecorderOptions) {
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d') as CanvasRenderingContext2D;
  }

  /** Call from the Record click (the AudioContext needs a user gesture). */
  async start(): Promise<void> {
    const mimeType = pickMime((t) => MediaRecorder.isTypeSupported(t));
    if (!mimeType) throw new Error('Recording needs Chrome or Edge.');
    this.ac = new AudioContext();
    this.dest = this.ac.createMediaStreamDestination();
    await this.loadBoard();
    this.draw();
    const { ok, data } = await send('POST', `/meetings/${this.o.meetingId}/recordings`);
    if (!ok) {
      this.teardown();
      throw new Error(messageFor(data.code as string | undefined, OWN));
    }
    this.id = data.id as string;
    const stream = new MediaStream([
      ...this.canvas.captureStream(15).getVideoTracks(),
      ...this.dest.stream.getAudioTracks(),
    ]);
    this.rec = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 900_000,
      audioBitsPerSecond: 64_000,
    });
    this.rec.ondataavailable = (e) => {
      this.parts.add(e.data);
      this.pump(false);
    };
    this.rec.start(10_000);
    this.tick = new Worker('/meet-tick.js');
    this.tick.onmessage = () => this.draw();
  }

  /** Stop (button, meeting end or leaving): uploads what is left, then the server joins the parts. */
  async stop(): Promise<void> {
    const rec = this.rec;
    this.rec = null;
    if (rec && rec.state !== 'inactive') {
      const stopped = new Promise<void>((ok) => {
        rec.onstop = () => ok();
      });
      rec.stop(); // fires a last dataavailable, then stop
      await stopped;
    }
    this.pump(true);
    await this.uploads;
    this.teardown();
    if (this.id)
      await send('POST', `/meetings/${this.o.meetingId}/recordings/${this.id}/complete`);
  }

  private teardown() {
    this.tick?.terminate();
    this.tick = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    void this.ac?.close();
    for (const v of this.videos.values()) v.srcObject = null;
    this.videos.clear();
    this.mixed.clear();
  }

  /** Uploads the ready parts one after another (each with a fresh signed link, 3 tries). */
  private pump(last: boolean) {
    for (const { n, blob } of this.parts.take(last)) {
      this.uploads = this.uploads.then(async () => {
        if (this.failed) return;
        for (let attempt = 1; ; attempt++) {
          const { ok, data } = await send(
            'POST',
            `/meetings/${this.o.meetingId}/recordings/${this.id}/part`,
            { n },
          );
          const put =
            ok &&
            (await fetch(data.url as string, { method: 'PUT', body: blob })
              .then((r) => r.ok)
              .catch(() => false));
          if (put) return;
          if (attempt === 3) {
            this.failed = true;
            this.o.onFailed('The recording could not be uploaded. Check your connection.');
            return;
          }
          await new Promise((r) => setTimeout(r, 2000 * attempt));
        }
      });
    }
  }

  // ── The picture ──────────────────────────────────────────────────────

  private async loadBoard() {
    const r = await fetch(`/api/meetings/${this.o.meetingId}/board`, { credentials: 'same-origin' });
    if (r.ok) {
      const b = (await r.json()) as { seq: number; objects: Board };
      this.board = b.objects;
      this.boardSeq = b.seq;
    }
    this.unsubscribe = this.o.subscribe((ops) => {
      for (const { seq, op } of ops)
        if (seq > this.boardSeq) {
          applyOp(this.board, op);
          this.boardSeq = seq;
          this.boardImg = null;
        }
    });
  }

  private video(stream: MediaStream): HTMLVideoElement | null {
    let v = this.videos.get(stream);
    if (!v) {
      v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.srcObject = stream;
      void v.play().catch(() => undefined);
      this.videos.set(stream, v);
    }
    return v.readyState >= 2 ? v : null;
  }

  /** Draws `src` inside the box, keeping its shape (cover = fill the box, cropping). */
  private fit(
    src: HTMLVideoElement | HTMLCanvasElement,
    x: number,
    y: number,
    w: number,
    h: number,
    cover = false,
  ) {
    const video = src instanceof HTMLVideoElement;
    const sw = (video ? src.videoWidth : src.width) || w;
    const sh = (video ? src.videoHeight : src.height) || h;
    const s = cover ? Math.max(w / sw, h / sh) : Math.min(w / sw, h / sh);
    const dw = sw * s;
    const dh = sh * s;
    this.g.save();
    this.g.beginPath();
    this.g.rect(x, y, w, h);
    this.g.clip();
    this.g.drawImage(src, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    this.g.restore();
  }

  private label(text: string, x: number, y: number) {
    const g = this.g;
    g.font = '600 20px system-ui, sans-serif';
    const w = g.measureText(text).width + 16;
    g.fillStyle = 'rgba(0,0,0,0.6)';
    g.fillRect(x, y - 30, w, 30);
    g.fillStyle = '#fff';
    g.fillText(text, x + 8, y - 8);
  }

  private draw() {
    this.mix();
    const g = this.g;
    const p = this.o.picture();
    g.fillStyle = '#111';
    g.fillRect(0, 0, W, H);
    const screen = p.screen && this.video(p.screen);
    if (screen || p.board) {
      if (screen) this.fit(screen, 0, 0, W, H);
      else {
        this.boardImg ??= render(this.board, W);
        g.fillStyle = '#fff';
        g.fillRect(0, 0, W, H);
        this.fit(this.boardImg, 0, 0, W, H);
      }
      const cam = p.presenter && this.video(p.presenter.stream);
      if (cam && p.presenter) {
        this.fit(cam, W - 336, H - 196, 320, 180, true);
        this.label(p.presenter.name, W - 336, H - 16);
      }
      return;
    }
    const cams = p.cams
      .map((c) => ({ v: this.video(c.stream), name: c.name }))
      .filter((c): c is { v: HTMLVideoElement; name: string } => c.v !== null);
    if (cams.length) {
      gridRects(cams.length, W, H).forEach((r, i) => {
        const c = cams[i];
        if (!c) return;
        this.fit(c.v, r.x, r.y, r.w, r.h, true);
        this.label(c.name, r.x + 8, r.y + r.h - 8);
      });
      return;
    }
    g.fillStyle = '#fff';
    g.font = '600 44px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(this.o.title, W / 2, H / 2);
    g.textAlign = 'start';
  }

  /** Keeps the mix in step with who is sending audio (people join, leave, mute). */
  private mix() {
    const ac = this.ac;
    const dest = this.dest;
    if (!ac || !dest) return;
    const now = new Set(this.o.audio().filter((s) => s.getAudioTracks().length));
    for (const [s, node] of this.mixed)
      if (!now.has(s)) {
        node.disconnect();
        this.mixed.delete(s);
      }
    for (const s of now)
      if (!this.mixed.has(s)) {
        const node = ac.createMediaStreamSource(s);
        node.connect(dest);
        this.mixed.set(s, node);
      }
  }
}
```

Notes for the implementer:
- `mix()` runs on every tick, so the cost is a `Set` build 15 times a second. That's fine for a meeting of up to ~50 people.
- Chrome only delivers sound from a remote WebRTC stream into an `AudioContext` while the stream is also attached to a media element. `room.tsx` already plays every pulled audio stream through `<Audio>`, so this holds.
- `fit()` reads the source size from `videoWidth`/`videoHeight` for videos and `width`/`height` for canvases; a video with no frame yet is skipped by `video()`.

- [ ] **Step 3: `room.tsx`: state, the picture, and the button**

All new hooks go **before** the first early `return` (right after the "Receive what the others send" `useEffect`), so the hook order stays fixed.

1. Imports: add `LuCircleDot` to the `react-icons/lu` import. Add:

```ts
import { pickMime } from '../../../lib/recording';
import { MeetingRecorder } from './recorder';
```

2. `JoinInfo`: add `recording: boolean;`. `RoomView`: add `recording: { id: string; startedAt: string } | null;`.

3. Refs and state, next to the other `useRef`s:

```ts
  const recorder = useRef<MeetingRecorder | null>(null);
  const localScreen = useRef<MediaStream | null>(null);
  const roomRef = useRef<RoomView | null>(null);
  const mineStream = useRef<{ track: MediaStreamTrack; stream: MediaStream } | null>(null);
  const [recBusy, setRecBusy] = useState(false);
```

   After `const panelRef = useRef(panel); panelRef.current = panel;`, add `roomRef.current = room;`.

4. In `media()`: in the `if (!on)` branch, after `await r.unpublish(kind);`, add `if (kind === 'screen') localScreen.current = null;`. In the else branch, after `if (kind === 'video') local.current = stream;`, add `if (kind === 'screen') localScreen.current = stream;`.

5. In `leaveRoom`, before `es.current?.close();`, add:

```ts
      // Leaving, ending or being cut off: the recording keeps what was made (stop() uploads the rest).
      const r = recorder.current;
      recorder.current = null;
      void r?.stop();
```

6. After the "Receive what the others send" effect, add:

```ts
  /** What the recording shows (spec change 1): shared screen, else the whiteboard, else cameras. */
  const picture = useCallback(() => {
    const v = roomRef.current;
    const r = rtc.current;
    const me = v?.you.userId;
    const streamOf = (p: Person, kind: MediaKind) =>
      p.userId === me
        ? kind === 'video'
          ? (local.current ?? undefined)
          : kind === 'screen'
            ? (localScreen.current ?? undefined)
            : undefined
        : p.tracks[kind]
          ? r?.streams.get(`${p.userId}:${p.tracks[kind]}`)
          : undefined;
    const people = v?.people ?? [];
    const sharer = people.find((p) => p.userId === v?.sharer);
    const hostP = people.find((p) => p.host);
    const screen = sharer && streamOf(sharer, 'screen');
    const board = !screen && !!v?.settings.boardOpen;
    const presenterP = screen ? sharer : board ? hostP : undefined;
    const presenterCam = presenterP && streamOf(presenterP, 'video');
    return {
      screen,
      board,
      presenter: presenterP && presenterCam ? { stream: presenterCam, name: presenterP.name } : undefined,
      cams: people.flatMap((p) => {
        const s = streamOf(p, 'video');
        return s ? [{ stream: s, name: p.name }] : [];
      }),
    };
  }, []);

  /** The host's microphone plus everyone's pulled audio. Same stream objects each tick (the mixer keys on them). */
  const recordAudio = useCallback(() => {
    const v = roomRef.current;
    const r = rtc.current;
    const mine = r?.localTrack('audio') ?? null;
    if (mine && mineStream.current?.track !== mine)
      mineStream.current = { track: mine, stream: new MediaStream([mine]) };
    const own = mine ? mineStream.current?.stream : undefined;
    return [
      ...(own ? [own] : []),
      ...(v?.people ?? []).flatMap((p) => {
        const s =
          p.userId !== v?.you.userId && p.tracks.audio
            ? r?.streams.get(`${p.userId}:${p.tracks.audio}`)
            : undefined;
        return s ? [s] : [];
      }),
    ];
  }, []);
```

`mineStream` is the ref added in item 3. Then:

```ts
  const toggleRecord = async () => {
    setRecBusy(true);
    try {
      if (recorder.current) {
        const r = recorder.current;
        recorder.current = null;
        await r.stop();
      } else if (roomRef.current?.recording) {
        // Left running by a tab that closed: finish it from what was uploaded.
        await send(
          'POST',
          `/meetings/${info.id}/recordings/${roomRef.current.recording.id}/complete`,
        );
      } else {
        const r = new MeetingRecorder({
          meetingId: info.id,
          title: info.title,
          picture,
          audio: recordAudio,
          subscribe,
          onFailed: toast,
        });
        await r.start();
        recorder.current = r;
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The recording could not start.');
    } finally {
      setRecBusy(false);
    }
  };
  const recordHint = !info.recording
    ? 'Recording is not set up for Edura yet.'
    : typeof MediaRecorder === 'undefined' || !pickMime((t) => MediaRecorder.isTypeSupported(t))
      ? 'Recording needs Chrome or Edge.'
      : null;
```

`toggleRecord` and `recordHint` are plain functions and values, not hooks, so they may sit anywhere before the JSX. Keep them here, next to `picture`.

7. Banner: in `<header className="mt-top">`, after the `mt-conn` span, add:

```tsx
        {room.recording && (
          <span className="mt-rec" role="status">
            ● Recording
          </span>
        )}
```

8. Button: in `<nav className="mt-bar">`, after the host's Whiteboard button, add:

```tsx
        {host && (
          <button
            type="button"
            className={`mt-btn${room.recording ? ' rec' : ''}`}
            disabled={recBusy || (!room.recording && recordHint !== null)}
            title={recordHint ?? ''}
            onClick={() => void toggleRecord()}
          >
            <LuCircleDot />
            <span>
              {recBusy ? 'Saving…' : room.recording ? 'Stop recording' : 'Record'}
            </span>
          </button>
        )}
```

- [ ] **Step 4: Styles** (`globals.css`, next to the other `.mt-` rules)

```css
.mt-rec {
  background: #c62828;
  color: #fff;
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 0.85rem;
  font-weight: 600;
}
.mt-btn.rec {
  color: #fff;
  background: #c62828;
}
```

- [ ] **Step 5: Typecheck, lint, unit tests**

Run: `cd frontend/web && corepack pnpm tsc --noEmit && corepack pnpm vitest run && cd ../.. && corepack pnpm biome check --write "frontend/web/app/(app)/meet/recorder.ts" "frontend/web/app/(app)/meet/rtc.ts" "frontend/web/app/(app)/meet/room.tsx" frontend/web/app/globals.css`
Expected: no type errors; tests PASS; biome clean.

- [ ] **Step 6: Manual check in Chrome** (the owner runs it, or with their go-ahead; don't sign in to Edura in the browser yourself)

With the local backend using real R2 keys and a bucket that has the CORS rule, run a live meeting with a second account and check:
- **Record.** Press Record. Both screens show **● Recording**.
- **Picture.** The recording follows what is happening: share a screen (presenter camera in the corner), then open the whiteboard, then close both (camera grid), then turn all cameras off (title card).
- **Background tab (Review Focus 5).** Switch the host to another tab for 1 minute. The recording must not freeze; check the length and the motion afterwards.
- **Reload (Review Focus 3).** Reload the host's tab while recording. The button says **Stop recording**; pressing it finishes the recording.
- **End.** Press **End for all** while recording. The recording is ready afterwards.
- **R2.** The bucket shows one object per recording.

- [ ] **Step 7: Commit**

```bash
git add "frontend/web/app/(app)/meet/recorder.ts" "frontend/web/app/(app)/meet/rtc.ts" "frontend/web/app/(app)/meet/room.tsx" frontend/web/app/globals.css
git commit -m "feat(web): record a meeting in the host's browser, uploaded straight to R2

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 12: Live subtitles in the room

**Files:**
- Create: `frontend/web/app/(app)/meet/captions.ts`
- Modify: `frontend/web/app/(app)/meet/room.tsx`
- Modify: `frontend/web/app/globals.css`

**Interfaces:**
- Consumes: `POST /meetings/:id/captions`, the room event `caption` (Task 6), `room.recording` (Task 5)
- Produces:
  - `speechSupported(): boolean`
  - `LANGS`
  - `savedLang(): string`
  - `saveLang(code: string): void`
  - `class LiveCaptions { constructor(onSentence: (text: string) => void); set(on: boolean, lang: string): void; stop(): void }`

- [ ] **Step 1: Create `captions.ts`**

```ts
/** The parts of the Web Speech API used here (not in every TypeScript DOM library). */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

const ctor = (): RecognitionCtor | undefined =>
  typeof window === 'undefined'
    ? undefined
    : ((window as unknown as { SpeechRecognition?: RecognitionCtor }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition);

export const speechSupported = () => ctor() !== undefined;

export const LANGS = [
  { code: 'en-US', label: 'English' },
  { code: 'ur-PK', label: 'اردو' },
] as const;
const KEY = 'edura.captionLang';
export const savedLang = (): string => {
  const v = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
  return LANGS.some((l) => l.code === v) ? (v as string) : 'en-US';
};
export const saveLang = (code: string) => localStorage.setItem(KEY, code);

/**
 * The browser's own speech recognition on this person's microphone, while a recording runs and
 * they are unmuted. In Chrome the audio goes to Google's speech service (the user guide says so).
 * Chrome ends a session about every minute; it is restarted while still wanted.
 */
export class LiveCaptions {
  private r: Recognition | null = null;
  private lang = '';

  constructor(private readonly onSentence: (text: string) => void) {}

  set(on: boolean, lang: string): void {
    if (on && this.r && this.lang === lang) return;
    this.stop();
    const C = ctor();
    if (!on || !C) return;
    const r = new C();
    r.lang = lang;
    r.continuous = true;
    r.interimResults = false;
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res?.isFinal ? res[0].transcript.replace(/\s+/g, ' ').trim() : '';
        if (text) this.onSentence(text.slice(0, 500));
      }
    };
    r.onend = () => {
      if (this.r !== r) return;
      setTimeout(() => {
        if (this.r === r)
          try {
            r.start();
          } catch {
            // already started
          }
      }, 250);
    };
    r.onerror = (e) => {
      // No microphone permission, or the speech service is blocked: stop trying.
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') this.stop();
    };
    this.r = r;
    this.lang = lang;
    r.start();
  }

  stop(): void {
    const r = this.r;
    this.r = null;
    r?.abort();
  }
}
```

- [ ] **Step 2: `room.tsx` changes**

1. Imports: add `LuCaptions, LuCaptionsOff` to the icons. Add `import { LANGS, LiveCaptions, saveLang, savedLang, speechSupported } from './captions';`.

2. State and refs (with the others):

```ts
  const [lines, setLines] = useState<{ key: number; name: string; text: string }[]>([]);
  const [showCc, setShowCc] = useState(true);
  const [lang, setLang] = useState('en-US');
  const [canSpeak, setCanSpeak] = useState(true);
  const captions = useRef<LiveCaptions | null>(null);
```

3. After mount, read the device settings. Add this as an effect before the early returns:

```ts
  useEffect(() => {
    setLang(savedLang());
    setShowCc(localStorage.getItem('edura.cc') !== 'off');
    setCanSpeak(speechSupported());
  }, []);
```

4. In `join`'s `switch (e.type)`, add a case:

```ts
        case 'caption': {
          const key = Date.now() + Math.random();
          setLines((l) => [...l, { key, name: e.name as string, text: e.text as string }].slice(-2));
          setTimeout(() => setLines((l) => l.filter((x) => x.key !== key)), 8000);
          break;
        }
```

5. Run recognition while recording and unmuted. Add this before the early returns; `micOn` reads the rtc the same way `sending()` does:

```ts
  const micOn = rtc.current?.isSending('audio') ?? false;
  const recordingId = room?.recording?.id ?? null;
  useEffect(() => {
    captions.current ??= new LiveCaptions(
      (text) => void send('POST', `/meetings/${info.id}/captions`, { text }),
    );
    captions.current.set(admitted && recordingId !== null && micOn, lang);
  }, [admitted, recordingId, micOn, lang, info.id]);
  useEffect(() => () => captions.current?.stop(), []);
```

6. Show the subtitles and the controls. Just before `<nav className="mt-bar" …>`, add:

```tsx
      {room.recording && (showCc || !canSpeak) && (
        <div className="mt-cc" aria-live="polite">
          {!canSpeak && (
            <p className="muted">
              This browser can't subtitle your own speech. You still see everyone else's subtitles.
            </p>
          )}
          {showCc &&
            lines.map((l) => (
              <p key={l.key}>
                <b>{l.name}:</b> {l.text}
              </p>
            ))}
        </div>
      )}
```

   In the nav, after the Record button, add:

```tsx
        {room.recording && (
          <button
            type="button"
            className={`mt-btn${showCc ? ' on' : ''}`}
            onClick={() => {
              localStorage.setItem('edura.cc', showCc ? 'off' : 'on');
              setShowCc(!showCc);
            }}
          >
            {showCc ? <LuCaptions /> : <LuCaptionsOff />}
            <span>CC</span>
          </button>
        )}
        {room.recording && canSpeak && (
          <select
            className="mt-lang"
            aria-label="Language you speak"
            value={lang}
            onChange={(e) => {
              saveLang(e.target.value);
              setLang(e.target.value);
            }}
          >
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        )}
```

- [ ] **Step 3: Styles** (`globals.css`)

```css
.mt-cc {
  position: absolute;
  left: 50%;
  bottom: 88px;
  transform: translateX(-50%);
  max-width: min(90%, 900px);
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  border-radius: 8px;
  padding: 8px 14px;
  font-size: 1.05rem;
  pointer-events: none;
}
.mt-cc p {
  margin: 2px 0;
}
.mt-cc .muted {
  color: #ddd;
  font-size: 0.85rem;
}
.mt-lang {
  align-self: center;
  max-width: 7rem;
}
```

`.mt-room` must be the positioning parent. If it isn't `position: relative` already, add that to its rule.

- [ ] **Step 4: Typecheck, lint, unit tests**

Run: `cd frontend/web && corepack pnpm tsc --noEmit && corepack pnpm vitest run && cd ../.. && corepack pnpm biome check --write "frontend/web/app/(app)/meet/captions.ts" "frontend/web/app/(app)/meet/room.tsx" frontend/web/app/globals.css`
Expected: clean, PASS.

- [ ] **Step 5: Manual check in Chrome** (owner-run, as in Task 11)

Two people, recording on. Check:
- Each person's speech shows on both screens as "**Name:** text".
- Muting stops your own subtitles.
- **CC** hides them on your screen only.
- Switching to Urdu subtitles Urdu speech.
- In Firefox, the one-line note shows and the other person's subtitles still appear.
- Leave a person talking for more than 2 minutes: the subtitles keep coming (Chrome's restart).

- [ ] **Step 6: Commit**

```bash
git add "frontend/web/app/(app)/meet/captions.ts" "frontend/web/app/(app)/meet/room.tsx" frontend/web/app/globals.css
git commit -m "feat(web): live subtitles with speaker names while recording

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 13: The recordings page: watch and three downloads

**Files:**
- Create: `frontend/web/app/(app)/meetings/[id]/recordings/page.tsx`
- Create: `frontend/web/app/(app)/meetings/[id]/recordings/recordings-list.tsx`
- Create: `frontend/web/app/(app)/meetings/[id]/recordings/burn.ts`
- Modify: `frontend/web/app/(app)/meetings/page.tsx`
- Modify: `frontend/web/app/(app)/meetings/[id]/page.tsx`
- Modify: `frontend/web/app/globals.css`
- Modify: `frontend/web/package.json` (+ lockfile)

**Interfaces:**
- Consumes:
  - HTTP from Task 7
  - `timeLeft`, `activeCues`, `wrapLines`, `Cue` (Task 10)
  - `mediabunny@1.66.5`
- Produces:
  - route `/meetings/[id]/recordings`
  - `burn(meetingId: string, rid: string, onProgress: (p: number) => void, signal: AbortSignal): Promise<Blob>`
  - `canBurn(): boolean`

- [ ] **Step 1: Add mediabunny**

Run: `cd frontend/web && corepack pnpm add mediabunny@1.66.5`
Expected: `package.json` lists `"mediabunny": "1.66.5"` and the lockfile updates.

- [ ] **Step 2: Create `burn.ts`**

```ts
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  Mp4OutputFormat,
  Output,
  VideoSample,
} from 'mediabunny';
import { activeCues, type Cue, wrapLines } from '../../../../../lib/recording';

/** WebCodecs is what draws the subtitles into the video; older Firefox lacks it. */
export const canBurn = () =>
  typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoDecoder' in window;

export class BurnError extends Error {
  constructor(readonly code: string | undefined) {
    super(code ?? 'burn failed');
  }
}

/**
 * The recording with its subtitles drawn into every frame, made in this browser (spec §3): the
 * video is fetched whole from a 5-minute link (the link is checked when the download starts, so a
 * long download still finishes), decoded, drawn on and encoded again as MP4. Audio is copied.
 */
export async function burn(
  meetingId: string,
  rid: string,
  onProgress: (p: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const api = async <T>(p: string): Promise<T> => {
    const r = await fetch(`/api/meetings/${meetingId}/recordings/${rid}/${p}`, {
      credentials: 'same-origin',
      signal,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new BurnError((body as { code?: string }).code);
    return body as T;
  };
  const cues = await api<Cue[]>('captions?format=json');
  const { url } = await api<{ url: string }>('video');
  const res = await fetch(url, { signal });
  if (!res.ok) throw new BurnError(undefined);
  const input = new Input({ source: new BlobSource(await res.blob()), formats: ALL_FORMATS });
  const output = new Output({ format: new Mp4OutputFormat(), target: new BufferTarget() });
  let canvas: OffscreenCanvas | null = null;
  const conversion = await Conversion.init({
    input,
    output,
    video: {
      forceTranscode: true,
      process: (sample) => {
        const w = sample.displayWidth;
        const h = sample.displayHeight;
        canvas ??= new OffscreenCanvas(w, h);
        const g = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D;
        sample.draw(g, 0, 0, w, h);
        drawCues(g, activeCues(cues, sample.timestamp * 1000), w, h);
        return new VideoSample(canvas, { timestamp: sample.timestamp, duration: sample.duration });
      },
    },
  });
  if (!conversion.isValid) throw new BurnError('UNSUPPORTED');
  conversion.onProgress = (p) => onProgress(p);
  signal.addEventListener('abort', () => void conversion.cancel(), { once: true });
  await conversion.execute();
  return new Blob([output.target.buffer as ArrayBuffer], { type: 'video/mp4' });
}

/** White text on a dark band at the bottom, like a TV subtitle; at most three lines. */
function drawCues(g: OffscreenCanvasRenderingContext2D, list: Cue[], w: number, h: number) {
  if (!list.length) return;
  const size = Math.round(h / 22);
  g.font = `600 ${size}px system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const lines = list
    .flatMap((c) => wrapLines(`${c.name}: ${c.text}`, w * 0.9, (s) => g.measureText(s).width))
    .slice(-3);
  let y = h - size;
  for (const line of [...lines].reverse()) {
    const tw = g.measureText(line).width;
    g.fillStyle = 'rgba(0,0,0,0.72)';
    g.fillRect((w - tw) / 2 - 10, y - size * 1.1, tw + 20, size * 1.45);
    g.fillStyle = '#fff';
    g.fillText(line, w / 2, y);
    y -= size * 1.5;
  }
}
```

- [ ] **Step 3: Create `recordings-list.tsx`**

```tsx
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { LuDownload } from 'react-icons/lu';
import { messageFor } from '../../../../../lib/client';
import { timeLeft } from '../../../../../lib/recording';
import { BurnError, burn, canBurn } from './burn';

export interface Rec {
  id: string;
  startedAt: string;
  stoppedAt: string | null;
  expiresAt: string | null;
  bytes: number | null;
  state: 'recording' | 'ready' | 'expired';
}

const GONE = 'This recording was deleted after 72 hours.';
const OWN = {
  RECORDING_EXPIRED: GONE,
  RECORDING_NOT_READY: 'This recording is still being made.',
  RECORDING_NOT_CONFIGURED: 'Recording is not set up for Edura yet.',
  UNSUPPORTED: 'This browser cannot add subtitles to the video. Use Chrome or Edge.',
};
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Karachi',
  });

async function link(meetingId: string, rid: string, download: boolean) {
  const r = await fetch(
    `/api/meetings/${meetingId}/recordings/${rid}/video${download ? '?download=1' : ''}`,
    { credentials: 'same-origin' },
  );
  const body = (await r.json().catch(() => ({}))) as { url?: string; code?: string };
  if (!r.ok || !body.url) throw new BurnError(body.code);
  return body.url;
}

/** The player gets a fresh 5-minute link whenever the old one stops working, at the same second. */
function Player({ meetingId, rid }: { meetingId: string; rid: string }) {
  const v = useRef<HTMLVideoElement>(null);
  const tries = useRef(0);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(
    async (at: number) => {
      try {
        const url = await link(meetingId, rid, false);
        const el = v.current;
        if (!el) return;
        el.src = url;
        if (at)
          el.addEventListener(
            'loadedmetadata',
            () => {
              el.currentTime = at;
              void el.play().catch(() => undefined);
            },
            { once: true },
          );
      } catch (e) {
        setErr(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
      }
    },
    [meetingId, rid],
  );
  useEffect(() => {
    void load(0);
  }, [load]);
  if (err) return <p className="status warn">{err}</p>;
  return (
    // biome-ignore lint/a11y/useMediaCaption: the subtitles track is the caption
    <video
      ref={v}
      className="rec-player"
      controls
      preload="metadata"
      onPlaying={() => {
        tries.current = 0;
      }}
      onError={() => {
        if (++tries.current > 3) setErr('The video could not be played. Try again later.');
        else void load(v.current?.currentTime ?? 0);
      }}
    >
      <track
        kind="subtitles"
        srcLang="en"
        label="Subtitles"
        src={`/api/meetings/${meetingId}/recordings/${rid}/captions?format=vtt`}
        default
      />
    </video>
  );
}

function Item({ meetingId, title, r }: { meetingId: string; title: string; r: Rec }) {
  const [now, setNow] = useState(Date.now());
  const [watching, setWatching] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  // Read after mount: the server render has no window (no hydration mismatch).
  const [burnable, setBurnable] = useState(false);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    setBurnable(canBurn());
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      clearInterval(t);
      abort.current?.abort();
    };
  }, []);
  const left = r.state === 'ready' ? timeLeft(r.expiresAt, now) : null;
  const minutes =
    r.stoppedAt && Math.max(1, Math.round((Date.parse(r.stoppedAt) - Date.parse(r.startedAt)) / 60_000));

  const downloadVideo = async () => {
    setMsg(null);
    try {
      window.location.href = await link(meetingId, r.id, true);
    } catch (e) {
      setMsg(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
    }
  };
  const downloadBurned = async () => {
    setMsg(null);
    setProgress(0);
    const ac = new AbortController();
    abort.current = ac;
    try {
      const blob = await burn(meetingId, r.id, setProgress, ac.signal);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title} with subtitles.mp4`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    } catch (e) {
      if (!ac.signal.aborted)
        setMsg(messageFor(e instanceof BurnError ? e.code : undefined, OWN));
    } finally {
      setProgress(null);
      abort.current = null;
    }
  };

  return (
    <li className="card">
      <div className="card-body stack-sm">
        <strong>
          {when(r.startedAt)}
          {minutes ? ` · ${minutes} min` : ''}
        </strong>
        {r.state === 'recording' && (
          <p className="muted">Still being recorded. You can watch it once the teacher stops.</p>
        )}
        {(r.state === 'expired' || (r.state === 'ready' && !left)) && <p className="muted">{GONE}</p>}
        {left && (
          <>
            <p className="muted">{left}</p>
            {watching && <Player meetingId={meetingId} rid={r.id} />}
            <div className="row">
              {!watching && (
                <button type="button" className="btn" onClick={() => setWatching(true)}>
                  Watch
                </button>
              )}
              <button type="button" className="btn secondary" onClick={() => void downloadVideo()}>
                <LuDownload /> Download video
              </button>
              <a
                className="btn secondary"
                href={`/api/meetings/${meetingId}/recordings/${r.id}/captions?format=srt`}
                download
              >
                <LuDownload /> Download subtitles
              </a>
              {burnable &&
                (progress === null ? (
                  <button type="button" className="btn secondary" onClick={() => void downloadBurned()}>
                    <LuDownload /> Download with subtitles
                  </button>
                ) : (
                  <button type="button" className="btn ghost" onClick={() => abort.current?.abort()}>
                    Cancel
                  </button>
                ))}
            </div>
            {progress !== null && (
              <div className="stack-sm">
                <progress className="rec-progress" value={progress} max={1} />
                <span className="muted">
                  Adding subtitles: {Math.round(progress * 100)}%. Keep this tab open.
                </span>
              </div>
            )}
          </>
        )}
        {msg && <p className="status warn">{msg}</p>}
      </div>
    </li>
  );
}

export function RecordingList({
  meetingId,
  title,
  recordings,
}: {
  meetingId: string;
  title: string;
  recordings: Rec[];
}) {
  if (!recordings.length) return <p className="muted">This meeting was not recorded.</p>;
  return (
    <ul className="rec-list stack">
      {recordings.map((r) => (
        <Item key={r.id} meetingId={meetingId} title={title} r={r} />
      ))}
    </ul>
  );
}
```

- [ ] **Step 4: Create `page.tsx`**

```tsx
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, forbiddenUnless, hasFeature, requireSession } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { type Rec, RecordingList } from './recordings-list';

export const metadata = { title: 'Meeting recordings' };

/** Recordings of one meeting: its host, invited students, and staff who see meeting history. */
export default async function Recordings({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  const student = session.roles.includes('student');
  forbiddenUnless(
    hasFeature(session, 'meetings') &&
      (student || can(session, 'meetings:host') || can(session, 'academics:manage')),
  );
  const id = (await params).id;
  const data = await apiGet<{ title: string; recordings: Rec[] }>(`/meetings/${id}/recordings`);
  if (!data) notFound();
  return (
    <div className="stack">
      <p>
        <Link href="/meetings">← All meetings</Link>
      </p>
      <PageHead
        title={`Recordings: ${data.title}`}
        sub="Watch or download within 72 hours of the end of the meeting. After that the recording is deleted."
      />
      <RecordingList meetingId={id} title={data.title} recordings={data.recordings} />
    </div>
  );
}
```

- [ ] **Step 5: Links**

In `meetings/page.tsx`:
- Add `recordings: number;` to the `M` interface.
- In `row`, after the `Attendance & board` link block, add:

```tsx
        {m.recordings > 0 && (
          <Link className="btn small ghost" href={`/meetings/${m.id}/recordings`}>
            Recordings ({m.recordings})
          </Link>
        )}
```

In `meetings/[id]/page.tsx`, in the `actions` of `PageHead`, wrap the existing expression and add the recordings link:

```tsx
        actions={
          <>
            {m.mine && (m.status === 'live' || m.status === 'scheduled') && (
              <Link className="btn" href={`/meet/${m.joinCode}`}>
                Open the meeting
              </Link>
            )}
            <Link className="btn secondary" href={`/meetings/${m.id}/recordings`}>
              Recordings
            </Link>
          </>
        }
```

- [ ] **Step 6: Styles** (`globals.css`)

```css
.rec-list {
  list-style: none;
  padding: 0;
}
.rec-player {
  width: 100%;
  max-height: 70vh;
  background: #000;
  border-radius: 8px;
}
.rec-progress {
  width: 100%;
}
```

- [ ] **Step 7: Typecheck, lint, tests, build**

Run: `cd frontend/web && corepack pnpm tsc --noEmit && corepack pnpm vitest run && corepack pnpm build`
Expected: no type errors; tests PASS; build succeeds (the route `/meetings/[id]/recordings` is listed).

Then: `corepack pnpm biome check --write` on the three new files, the two changed pages and `globals.css`.

- [ ] **Step 8: Manual check in Chrome** (owner-run)

After a recorded meeting, check:
- A student and the teacher each open **Recordings** and see "Available for 71 more hours".
- **Watch** plays with subtitles and jumping around works.
- **Download video** saves `<title> <date>.mp4`.
- **Download subtitles** saves a `.srt` that opens in VLC.
- **Download with subtitles** shows progress and saves an MP4 with the text in the picture.
- Leave the player paused for 6 minutes, then press play: it continues from the same second.
- Set `expires_at` in the past in the database: the page shows "This recording was deleted after 72 hours." and the buttons are gone.

- [ ] **Step 9: Commit**

```bash
git add "frontend/web/app/(app)/meetings" frontend/web/app/globals.css frontend/web/package.json pnpm-lock.yaml
git commit -m "feat(web): recordings page: watch, download video, subtitles, or both burned in

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 14: User guide, assistant and search

**Files:**
- Modify: `docs/user-guide/build.py`
- Modify: `docs/user-guide/export-assistant.py`
- Regenerate:
  - `docs/user-guide/Edura-User-Guide.pdf` and its HTML
  - `backend/src/modules/assistant/content/manual.ts`
  - `frontend/web/app/(app)/features.ts`

Before regenerating, run `git status` on those generated files. If they have changes you didn't make this session, stop and ask the owner (CLAUDE.md rule).

- [ ] **Step 1: Teacher feature** (`build.py`, directly after the `F("The meeting whiteboard", …)` entry)

```python
    F("Record a meeting, with live subtitles", "In a live meeting &rarr; Record", "Teachers (Enterprise plan)",
      "Record your online class so students can watch it again. While it records, everyone sees subtitles of what each person says, with their name.",
      ["In the meeting, press <b>Record</b>. Everyone sees a red <b>&#9679; Recording</b> label while it runs. Press <b>Stop recording</b> to finish; you can record again later in the same meeting.",
       "The recording shows the shared screen or the whiteboard (with the presenter's camera in a corner), otherwise the cameras that are on, with names. It includes everyone's sound.",
       "Recording works in Chrome or Edge on a computer. Keep the meeting tab open while it records; if the tab closes, Edura keeps what was already saved, which is all but the last few minutes.",
       "Subtitles: each person's own browser turns their speech into text while their microphone is on. Pick <b>English</b> or <b>اردو</b> from the list next to <b>CC</b>. <b>CC</b> hides or shows subtitles on your screen only.",
       "Afterwards, open the meeting's <b>Recordings</b> to watch it or download it. See <i>Watch a class recording</i>."],
      "Students who missed the class, or want to go over it again, can watch it with subtitles.",
      "Recordings are kept for 72 hours after the meeting ends and then deleted for good; a file someone downloaded stays on their device. In Chrome, speech for subtitles is sent to Google's speech service to be turned into text. Firefox and most iPhone browsers can't make subtitles of their own user's speech, but still show everyone else's."),
```

- [ ] **Step 2: Student feature** (`build.py`, directly after the `F("Join a live class", …)` entry)

```python
    F("Watch a class recording", "Academics &rarr; Live Meetings &rarr; Recordings", "Students and teachers (Enterprise plan)",
      "If your teacher recorded an online class you were invited to, you can watch it, or download it, for 72 hours after the class ends.",
      ["Open <b>Academics &rarr; Live Meetings</b> and press <b>Recordings</b> next to the class (staff can also open it from the meeting's history page).",
       "Each recording shows how long it is still available, for example <i>Available for 51 more hours</i>.",
       "<b>Watch</b> plays it with subtitles (turn them off in the player). You can jump to any point.",
       "<b>Download video</b> saves the video; <b>Download subtitles</b> saves an .srt file that VLC, phones and YouTube can open; <b>Download with subtitles</b> makes a copy with the subtitles in the picture, on your own computer, in Chrome or Edge (about 2 to 6 minutes for a 45-minute class; keep the tab open)."],
      "Catch up on a missed class or revise at your own pace.",
      "After 72 hours the recording is deleted and can't be watched or downloaded from Edura any more."),
```

- [ ] **Step 3: Quick reference** (in the rows next to "Teach an online class")

```python
        ["Record a class", "In a live meeting &rarr; Record", "Teacher"],
        ["Watch a class recording", "Academics &rarr; Live Meetings &rarr; Recordings", "Student, teacher"],
```

Glossary (next to "Waiting room"):

```python
        ["Recording", "A video of a live meeting with subtitles; kept for 72 hours after the meeting ends, then deleted"],
```

- [ ] **Step 4: Links** (`LINKS` in `build.py`, next to the meetings ones)

```python
    "Record a meeting, with live subtitles": "/meetings",
    "Watch a class recording": "/meetings",
```

- [ ] **Step 5: Gates** (`export-assistant.py`, `GATE`)

The teacher entry becomes 10.16 and the student entry 11.16. Change:
- `"10.14": P("meetings:host"), "10.15": P("meetings:host"),` → `"10.14": P("meetings:host"), "10.15": P("meetings:host"), "10.16": P("meetings:host"),`
- `**{f"11.{i}": R("student") for i in range(1, 16)},` → `range(1, 17)`.

If the build shows different numbers (because the whiteboard isn't 10.15, or "Join a live class" isn't 11.15), use the numbers the build prints. Re-check every gate after them in chapters 10 and 11. Add `"Record a class": "meetings:host",` to `QR_GATE`.

- [ ] **Step 6: Build and export**

Run: `python3 docs/user-guide/build.py && python3 docs/user-guide/export-assistant.py`
Expected: the build prints the feature count (two more than before) and says all features were located in the PDF. The export rewrites `manual.ts` and `features.ts` without errors. Open the PDF pages for 10.16 and 11.16 and check them.

- [ ] **Step 7: Backend and web tests still pass** (the assistant and search read the generated files)

Run: `cd backend && corepack pnpm vitest run src/modules/assistant && cd ../frontend/web && corepack pnpm vitest run`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add docs/user-guide backend/src/modules/assistant/content/manual.ts "frontend/web/app/(app)/features.ts"
git commit -m "docs(guide): meeting recording, live subtitles and 72-hour recordings

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 15: Whole-branch check and hand-over

**Files:** none new

- [ ] **Step 1: Everything green**

Run: `cd /home/hassan-ali/Eduverse-recording && corepack pnpm -r test && (cd backend && corepack pnpm tsc --noEmit -p .) && (cd frontend/web && corepack pnpm tsc --noEmit && corepack pnpm build)`
Expected: all PASS. Write down any failure that also happens on `main` as pre-existing.

- [ ] **Step 2: Push the branch and open a PR** (never merge it)

```bash
git push -u origin feat/meeting-recording
gh pr create --base main --title "Meeting recording, live subtitles, 72-hour access" --body "$(cat <<'EOF'
Spec: docs/superpowers/specs/2026-12-09-meeting-recording-design.md
Plan: docs/superpowers/plans/2026-12-09-meeting-recording.md

- Host records in the browser; MP4 uploaded straight to R2 (edura-recordings) in 5 MiB parts.
- Live subtitles with the speaker's name (browser speech recognition, en/ur), stored with server timing.
- Recordings page for host, invited students and history staff: watch, download video, .srt, or video with burned-in subtitles (in the browser, mediabunny).
- Kept 72 h after the meeting ends; hourly sweep deletes from R2; bucket lifecycle (4 days) as backstop.
- Migration 0054_m46_meeting_recordings.

Before it works in production (owner):
1. Run the Cloudflare workflow to create edura-recordings with its lifecycle and CORS rules.
2. Make sure the server has R2 keys (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) that can read and write edura-recordings; without them the Record button says recording isn't set up.
3. Manual checks in Chrome listed in the plan (Tasks 11-13).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```

- [ ] **Step 3: Hand-over notes to the owner**

- **User guide.** Updated (10.16, 11.16), the PDF rebuilt, the assistant and search regenerated.
- **Production setup** (none of this is done by Claude):
  - run the Terraform through `cloudflare.yml`;
  - give the server R2 app keys (the `main.tf` header says app keys for R2 aren't made yet).
- **CORS** allows any origin until the domain is set, then only the site. The signed links are what protect the files.
- **CSP** now allows `*.r2.cloudflarestorage.com` for `connect-src` and `media-src`.
- **Flutter:** none (no meeting screens there yet; spec §8). **Android:** none.
- **Migration number** 0054: renumber if `main` gets a 0054 first.
