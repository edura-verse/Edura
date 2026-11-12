// Watermelon UI: labeled-progress-indicator (https://registry.watermelon.sh/r/labeled-progress-indicator-base.json), vendored.
// Edura changes: calm version for a dashboard that stays open. The original rotated its label every
// few seconds with a 3D blur and ran an endless shimmer over the bar, which made the page look like it
// kept refreshing. Now the label is still, the bar fills once, and reduced-motion users see no motion.
'use client';

import { motion, useReducedMotion } from 'motion/react';
import type { FC } from 'react';

export interface LabeledProgressIndicatorProps {
  /** First label is the headline ("29% done"); the second, if any, is shown beside it. */
  labels: string[];
  progress?: string;
}

export const LabeledProgressIndicator: FC<LabeledProgressIndicatorProps> = ({
  labels,
  progress = '0%',
}) => {
  const still = useReducedMotion();
  const [headline, next] = labels;

  return (
    <div className="theme-injected flex w-full flex-col items-start gap-2">
      <p className="text-sm">
        <span className="text-foreground font-semibold">{headline}</span>
        {next && <span className="text-muted-foreground"> · {next}</span>}
      </p>
      <div className="border-border bg-muted h-2.5 w-full max-w-[420px] overflow-hidden rounded-lg border shadow-inner">
        <motion.div
          initial={still ? false : { width: '0%' }}
          animate={{ width: progress }}
          transition={{ duration: 0.8, ease: 'easeOut' }}
          className="bg-primary h-full rounded-lg"
          style={still ? { width: progress } : undefined}
        />
      </div>
    </div>
  );
};
