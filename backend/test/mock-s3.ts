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
        return xml(
          `<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`,
        );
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
          return xml(
            `<ListPartsResult><UploadId>${uploadId}</UploadId>${parts.join('')}</ListPartsResult>`,
          );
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
