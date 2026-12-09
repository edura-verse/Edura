// Downloads the face check-in models (OpenCV Zoo: YuNet MIT, SFace Apache-2.0) into backend/models,
// checking each file's SHA-256. Run: node backend/scripts/fetch-face-models.mjs [dir]
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ZOO = 'https://github.com/opencv/opencv_zoo/raw/main/models';
const MODELS = [
  {
    file: 'face_detection_yunet_2023mar.onnx',
    url: `${ZOO}/face_detection_yunet/face_detection_yunet_2023mar.onnx`,
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  },
  {
    file: 'face_recognition_sface_2021dec.onnx',
    url: `${ZOO}/face_recognition_sface/face_recognition_sface_2021dec.onnx`,
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
  },
];

const dir = resolve(
  process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'models'),
);
const sha = (b) => createHash('sha256').update(b).digest('hex');
await mkdir(dir, { recursive: true });
for (const m of MODELS) {
  const path = join(dir, m.file);
  if (existsSync(path) && sha(await readFile(path)) === m.sha256) continue;
  const r = await fetch(m.url);
  if (!r.ok) throw new Error(`${m.file}: download failed (${r.status})`);
  const body = Buffer.from(await r.arrayBuffer());
  if (sha(body) !== m.sha256) throw new Error(`${m.file}: checksum mismatch`);
  await writeFile(path, body);
  console.log(`fetched ${m.file}`);
}
