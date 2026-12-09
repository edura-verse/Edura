import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('../lib/client', async (orig) => ({
  ...(await orig<typeof import('../lib/client')>()),
  send: vi.fn(async () => ({ ok: true, data: {} })),
}));

import { Composer, kindOf } from '../app/(app)/messages/attach';

const file = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

it('shows the mic while empty and Send once something is typed', async () => {
  render(<Composer id="t1" />);
  expect(screen.getByRole('button', { name: 'Record voice message' })).toBeTruthy();
  await userEvent.type(screen.getByLabelText('Your message'), 'Salam');
  expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Record voice message' })).toBeNull();
});

it('offers Document, Photos & videos and Audio from the paperclip', async () => {
  render(<Composer id="t1" />);
  await userEvent.click(screen.getByRole('button', { name: 'Attach' }));
  const items = screen.getAllByRole('menuitem').map((b) => b.textContent);
  expect(items).toEqual(['Document', 'Photos & videos', 'Audio']); // Camera only on touch screens
  expect(screen.getByLabelText('Document').getAttribute('accept')).toContain('.docx');
});

it('flags a file that is too big or not allowed before uploading anything', async () => {
  const xhr = vi.fn();
  vi.stubGlobal('XMLHttpRequest', xhr);
  vi.stubGlobal(
    'URL',
    Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL() {} }),
  );
  render(<Composer id="t1" />);
  fireEvent.change(screen.getByLabelText('Photos & videos'), {
    target: { files: [file('long.mp4', 'video/mp4', 25 * 1024 * 1024)] },
  });
  expect(await screen.findByText(/Videos can be up to 20 MB/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Document'), {
    target: { files: [file('setup.exe', 'application/x-msdownload', 100)] },
  });
  expect(await screen.findByText(/That type of file cannot be sent/)).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Remove long.mp4' }));
  await userEvent.click(screen.getByRole('button', { name: 'Remove setup.exe' }));
  expect(screen.queryByLabelText('Files to send')).toBeNull();
  expect(xhr).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it('sorts files by what they are', () => {
  expect(kindOf({ type: 'video/quicktime', name: 'a.mov' })).toBe('video');
  expect(kindOf({ type: '', name: 'Marks.XLSX' })).toBe('doc');
  expect(kindOf({ type: 'image/heic', name: 'a.heic' })).toBe('image'); // converted to JPEG first
  expect(kindOf({ type: 'application/zip', name: 'a.zip' })).toBeNull();
});
