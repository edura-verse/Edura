import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TimeInput } from '../app/time-input';

afterEach(cleanup);
const shown = (name: string) => (screen.getByLabelText(name) as HTMLSelectElement).value;

describe('TimeInput', () => {
  it('starts empty, with no hour or minutes picked for you', () => {
    render(<TimeInput />);
    expect([shown('Hour'), shown('Minutes')]).toEqual(['', '']);
    expect(screen.queryByText('undefined')).toBeNull();
  });

  it('keeps a saved time that is off the five-minute steps', () => {
    render(<TimeInput defaultValue="14:03" />);
    expect([shown('Hour'), shown('Minutes'), shown('AM or PM')]).toEqual(['2', '03', 'PM']);
  });
});
