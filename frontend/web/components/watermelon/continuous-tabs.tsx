// Watermelon UI: continuous-tabs (https://registry.watermelon.sh/r/continuous-tabs-base.json), vendored.
// Edura changes: renders at once (the original showed nothing until mounted, so the toolbar
// jumped on load), unique pill per bar, type="button" + aria-pressed, Edura green pill, toolbar size,
// wraps to a second row on narrow phones instead of running off the screen.
'use client';

import { LayoutGroup, motion } from 'motion/react';
import { type FC, useId, useState } from 'react';

interface TabItem {
  id: string;
  label: string;
}

interface ContinuousTabsProps {
  ariaLabel?: string;
  tabs?: TabItem[];
  defaultActiveId?: string;
  onChange?: (id: string) => void;
}

const DEFAULT_TABS: TabItem[] = [
  { id: 'home', label: 'Home' },
  { id: 'interactions', label: 'Interactions' },
  { id: 'resources', label: 'Resources' },
  { id: 'docs', label: 'Docs' },
];

export const ContinuousTabs: FC<ContinuousTabsProps> = ({
  ariaLabel,
  tabs = DEFAULT_TABS,
  defaultActiveId = 'home',
  onChange,
}) => {
  const [active, setActive] = useState<string>(defaultActiveId);
  // One pill per tab bar: a shared id would animate the pill between bars on the same page.
  const pillId = useId();

  const handleChange = (id: string) => {
    setActive(id);
    onChange?.(id);
  };

  return (
    <LayoutGroup>
      <nav
        aria-label={ariaLabel}
        className="theme-injected border border-border bg-background shadow-[inset_0_-2px_4px_hsl(var(--foreground)/0.08), inset_0_1px_0_hsl(var(--background)/0.9), 0_4px_12px_hsl(var(--foreground)/0.03)] relative flex flex-wrap items-center gap-0.5 rounded-lg border p-1 transition-all duration-300 sm:gap-1 sm:p-1.5"
      >
        {tabs.map((tab) => {
          const isActive = active === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => handleChange(tab.id)}
              className="relative whitespace-nowrap rounded-lg px-3 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4 sm:py-2"
            >
              {isActive && (
                <motion.div
                  layoutId={`pill-${pillId}`}
                  transition={{
                    type: 'spring',
                    stiffness: 380,
                    damping: 30,
                    mass: 0.9,
                  }}
                  className="bg-primary absolute inset-0 rounded-lg shadow-xs"
                />
              )}

              <motion.span
                layout="position"
                className={`relative z-10 text-sm font-semibold transition-colors duration-200 ${
                  isActive
                    ? 'text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                } `}
              >
                {tab.label}
              </motion.span>
            </button>
          );
        })}
      </nav>
    </LayoutGroup>
  );
};
