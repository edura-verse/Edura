import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/** A tiny in-memory stand-in for R2's S3 API: path-style objects, and it checks the signed payload hash. */
export async function startMockS3(accessKeyId: string) {
  const objects = new Map<string, Buffer>();
  const seen: {
    method: string;
    path: string;
    headers: Record<string, string | string[] | undefined>;
  }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const path = req.url ?? '';
      seen.push({ method: req.method ?? '', path, headers: req.headers });
      if (
        !String(req.headers.authorization).startsWith(`AWS4-HMAC-SHA256 Credential=${accessKeyId}/`)
      ) {
        res.statusCode = 403;
        return res.end();
      }
      if (req.method === 'PUT') {
        if (
          req.headers['x-amz-content-sha256'] !== createHash('sha256').update(body).digest('hex')
        ) {
          res.statusCode = 400;
          return res.end();
        }
        objects.set(path, body);
        return res.end();
      }
      if (req.method === 'DELETE') {
        objects.delete(path);
        res.statusCode = 204;
        return res.end();
      }
      const found = objects.get(path);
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
    seen,
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}
