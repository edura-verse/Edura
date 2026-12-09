/**
 * Renders every built-in certificate template with a sample name and saves a small PNG of each for
 * the template picker (web and mobile). Run after changing a template:
 *   corepack pnpm exec tsx scripts/certificate-thumbs.ts   (needs pdftoppm from poppler-utils)
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  renderCertificates,
  TEMPLATES,
} from '../src/modules/certificates/application/certificate-pdf.js';

const out = join(import.meta.dirname, '../../frontend/web/public/certificate-templates');
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'cert-thumbs-'));
try {
  for (const t of TEMPLATES) {
    const pdf = await renderCertificates([
      {
        text: {
          school: 'Greenfield School',
          student: 'Ayesha Khan',
          title: 'Certificate of Merit',
          body: 'For outstanding performance in Term 1.',
          date: '8 December 2026',
          serial: 'SAMPLE',
        },
        look: { template: t, logo: null },
      },
    ]);
    const file = join(work, `${t.key}.pdf`);
    writeFileSync(file, pdf);
    execFileSync('pdftoppm', ['-png', '-singlefile', '-scale-to', '360', file, join(out, t.key)]);
  }
  console.log(`${TEMPLATES.length} thumbnails in ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
