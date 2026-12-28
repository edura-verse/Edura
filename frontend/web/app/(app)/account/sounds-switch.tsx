'use client';

import { useEffect, useState } from 'react';
import { play, setSoundsOn, soundsOn } from '../../../lib/sounds';

/** Turns Edura's interface sounds on or off for this browser. */
export function SoundsSwitch() {
  const [on, setOn] = useState<boolean | null>(null); // null until read: localStorage is browser-only
  useEffect(() => setOn(soundsOn()), []);
  return (
    <input
      type="checkbox"
      role="switch"
      aria-checked={on === true}
      className="switch"
      aria-label="Sounds"
      checked={on === true}
      disabled={on === null}
      onChange={(e) => {
        setSoundsOn(e.target.checked);
        setOn(e.target.checked);
        // UiSounds ran first, while sounds were still off, so the "on" click is played here
        if (e.target.checked) play('toggle-on');
      }}
    />
  );
}
