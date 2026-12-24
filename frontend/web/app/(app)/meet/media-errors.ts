import type { MediaKind } from './rtc';

/**
 * What to tell a person when their browser could not start the microphone, camera or screen share.
 * The browser says why (permission, no device, device busy); the page must not call every one of
 * those "your browser did not allow it". Null for anything that is not a browser device error.
 */
export function deviceProblem(e: unknown, kind: MediaKind): string | null {
  if (!(e instanceof DOMException)) return null;
  if (kind === 'screen') return 'Screen sharing was cancelled or is not allowed by this browser.';
  const what = kind === 'audio' ? 'microphone' : 'camera';
  switch (e.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Your browser did not allow the microphone or camera. Check its permission for this site.';
    case 'NotFoundError':
      return `No ${what} was found on this device. Plug one in, then try again.`;
    case 'OverconstrainedError':
      return `Your ${what} cannot be used in this class. Try another ${what}.`;
    case 'NotReadableError':
    case 'AbortError':
      return `Your ${what} could not start. Another app may be using it: close that app, then try again.`;
    default:
      return `Something went wrong with your ${what}. Please try again.`;
  }
}
