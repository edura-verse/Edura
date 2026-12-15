'use client';

import { useEffect, useState } from 'react';
import { play, setSoundsOn, soundsOn } from '../../../lib/sounds';

/** Turns Edura's interface sounds on or off for this browser. */
export function SoundsSwitch() {
  const [on, setOn] = useState<boolean | null>(null); // null until read: localStorage is browser-only
  useEffect(() => setOn(soundsOn()), []);
  return (
    <button
      type="button"
      className="btn small secondary"
      disabled={on === null}
      onClick={() => {
        setSoundsOn(!on);
        setOn(!on);
        if (!on) play('toggle-on');
      }}
    >
      {on === false ? 'Turn on' : 'Turn off'}
    </button>
  );
}
