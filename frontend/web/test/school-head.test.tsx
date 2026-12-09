import { fireEvent, render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { SchoolHead } from '../app/login/school-head';

it("a broken logo on the school's sign-in page hides itself", () => {
  const { container } = render(
    <SchoolHead brand={{ code: 'beacon', name: 'Beacon', brandColor: null, hasLogo: true }} />,
  );
  const img = container.querySelector('img');
  if (img) fireEvent.error(img);
  expect(img?.style.display).toBe('none');
});
