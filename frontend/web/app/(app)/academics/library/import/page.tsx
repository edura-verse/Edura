import Link from 'next/link';
import { requirePermission } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { BookImporter } from './book-importer';

export const metadata = { title: 'Import books' };

export default async function ImportBooks() {
  await requirePermission('library:manage');
  return (
    <div className="stack narrow-wide">
      <p>
        <Link href="/academics/library">← Library</Link>
      </p>
      <PageHead
        title="Import books"
        sub="Add a whole catalogue at once. Books already in it are updated, not added twice: they are matched by ISBN, or by title and author when there is no ISBN."
      />
      <BookImporter />
    </div>
  );
}
