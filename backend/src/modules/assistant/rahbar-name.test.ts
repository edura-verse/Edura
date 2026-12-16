import { expect, it } from 'vitest';
import { understand } from './engine.js';

// The assistant is called Rahbar ("guide"; owner decision 2026-11-25): people greet it by name.
it('understands its own name in English, Roman Urdu and Urdu', () => {
  const ctx = { family: false, perms: new Set<string>() };
  for (const [q, intent] of [
    ['hi rahbar', 'greeting'],
    ['salam rahbar', 'greeting'],
    ['سلام رہبر', 'greeting'],
    ['what is rahbar', 'about'],
    ['who are you', 'about'],
    ['aap kaun ho', 'about'],
    ['آپ کون ہیں', 'about'],
    ['what can rahbar do', 'capabilities'],
  ] as const) {
    expect(understand(q, ctx), q).toMatchObject({ kind: 'intent', intent });
  }
});
