import { type HintId, hintProps } from '../../lib/hints';
import { Icon } from '../icons';

/**
 * The small ⓘ beside a button whose result is not obvious (hints marked `info` in lib/hints.ts).
 * Clicking or tapping it shows the hint (HintLayer); screen readers hear it as the description.
 */
export function InfoHint({ id }: { id: HintId }) {
  return (
    <button
      type="button"
      className="info-hint"
      data-hint-info=""
      aria-label="What does this do?"
      {...hintProps(id)}
    >
      <Icon name="info" size={16} />
    </button>
  );
}
