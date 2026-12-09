import { cleanup } from '@testing-library/react';
import { afterEach, beforeAll } from 'vitest';

// jsdom has no 2D drawing context; the canvas code simply skips painting when there is none.
beforeAll(() => {
  if (typeof HTMLCanvasElement === 'undefined') return; // a node-environment test (proxy)
  HTMLCanvasElement.prototype.getContext = (() =>
    null) as typeof HTMLCanvasElement.prototype.getContext;
});
afterEach(cleanup);
