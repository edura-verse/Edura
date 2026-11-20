import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...r }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...r}>
      {children}
    </a>
  ),
}));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(),
}));

import { OutlineEditor, type TreeData } from '../app/(app)/courses/[id]/content/outline-editor';
import { send } from '../lib/client';

const node = (
  id: string,
  kind: 'chapter' | 'section' | 'lesson',
  title: string,
  parentId: string | null,
  status: 'draft' | 'published' = 'draft',
) => ({
  id,
  parentId,
  kind,
  title,
  description: null,
  status,
  skill: null,
  visibleFrom: null,
  blocks: 1,
});
const data: TreeData = {
  course: { id: 'c1', name: 'Maths', libraryShared: false },
  nodes: [
    node('ch1', 'chapter', 'Numbers', null, 'published'),
    node('s1', 'section', 'Counting', 'ch1', 'published'),
    node('l1', 'lesson', 'Count to ten', 's1'),
    node('ch2', 'chapter', 'Shapes', null),
  ],
};
beforeEach(() => {
  vi.mocked(send).mockReset();
  vi.mocked(send).mockResolvedValue({ ok: true, data: {} });
});
const render1 = (canManage = true) =>
  render(
    <OutlineEditor
      courseId="c1"
      data={data}
      library={[{ id: 'c9', name: 'Grade 5 Maths', teacher: 'Mr Ali', lessons: 12 }]}
      canManage={canManage}
    />,
  );

describe('course outline editor', () => {
  it('shows the chapters, sections and lessons with their state', () => {
    render1();
    expect(screen.getByText('Numbers')).toBeTruthy();
    expect(screen.getByText('Count to ten')).toBeTruthy();
    expect(screen.getAllByText('Published')).toHaveLength(2);
    expect(screen.getAllByText('Draft')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Edit lesson' }).getAttribute('href')).toBe(
      '/courses/c1/content/lesson/l1',
    );
  });

  it('publishes, moves and adds through the content API, then refreshes', async () => {
    render1();
    const row = screen.getByText('Shapes').closest('li') as HTMLElement;
    await userEvent.click(within(row).getByRole('button', { name: 'Publish' }));
    expect(send).toHaveBeenLastCalledWith('PATCH', '/content/nodes/ch2', { status: 'published' });
    await userEvent.click(within(row).getByRole('button', { name: 'Move Shapes up' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/content/nodes/ch2/move', { direction: 'up' });
    await userEvent.type(screen.getByLabelText('New chapter title'), 'Fractions');
    await userEvent.click(screen.getByRole('button', { name: 'Add chapter' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/content/courses/c1/nodes', {
      kind: 'chapter',
      parentId: null,
      title: 'Fractions',
    });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it('keeps what you were typing in one row while another row is being changed', async () => {
    render1();
    const first = screen.getByText('Numbers').closest('li') as HTMLElement;
    const title = within(first).getAllByLabelText('Title')[0] as HTMLInputElement;
    await userEvent.clear(title);
    await userEvent.type(title, 'Whole numbers');
    // Changing a different row re-renders the whole editor.
    const other = screen.getByText('Shapes').closest('li') as HTMLElement;
    await userEvent.click(within(other).getByRole('button', { name: 'Publish' }));
    expect((within(first).getAllByLabelText('Title')[0] as HTMLInputElement).value).toBe(
      'Whole numbers',
    );
  });

  it('only lets chapters hold sections and lessons hold nothing, and shows API errors', async () => {
    render1();
    const lesson = screen.getByText('Count to ten').closest('li') as HTMLElement;
    expect(within(lesson).queryByLabelText(/Add inside/)).toBeNull();
    const section = screen.getByText('Counting').closest('li') as HTMLElement;
    expect(within(section).queryByRole('button', { name: 'Add section' })).toBeNull(); // a section holds lessons only
    vi.mocked(send).mockResolvedValueOnce({ ok: false, data: { code: 'CONTENT_HAS_PROGRESS' } });
    window.confirm = () => true;
    await userEvent.click(within(lesson).getByRole('button', { name: 'Delete' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/already worked on this/);
  });

  it('is read-only without permission to manage', () => {
    render1(false);
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByLabelText('New chapter title')).toBeNull();
    expect(screen.queryByText('Course library')).toBeNull();
  });

  it('shares the course and copies from the library', async () => {
    render1();
    await userEvent.click(screen.getByLabelText(/Let other teachers in this campus/));
    expect(send).toHaveBeenLastCalledWith('POST', '/content/courses/c1/share', { shared: true });
    await userEvent.selectOptions(screen.getByLabelText('Copy lessons from'), 'c9');
    await userEvent.click(screen.getByRole('button', { name: 'Copy into this course' }));
    expect(send).toHaveBeenLastCalledWith('POST', '/content/courses/c1/copy-from/c9', undefined);
    expect(await screen.findByText(/Quizzes are not copied/)).toBeTruthy();
  });
});
