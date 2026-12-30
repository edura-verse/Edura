import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Chooses a day in the app's date picker the way a person does: year, month, then day. */
export async function pickDate(label: string | RegExp, iso: string) {
  await userEvent.click(screen.getByLabelText(label));
  const popup = screen.getByRole('dialog', { name: 'Choose a date' });
  const title = () => popup.querySelector('button.date-title') as HTMLButtonElement;
  const cell = (text: string) =>
    [...popup.querySelectorAll<HTMLButtonElement>('.date-cell')].find(
      (b) => b.textContent === text,
    ) as HTMLButtonElement;
  await userEvent.click(title()); // months
  await userEvent.click(title()); // years
  await userEvent.click(cell(iso.slice(0, 4)));
  const month = new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'short',
    timeZone: 'UTC',
  });
  await userEvent.click(cell(month));
  await userEvent.click(popup.querySelector(`[data-day="${iso}"]`) as HTMLButtonElement);
}
