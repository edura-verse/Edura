import { describe, expect, it } from 'vitest';
import { deviceProblem } from '../app/(app)/meet/media-errors';

const dom = (name: string) => new DOMException('x', name);

describe('what a person is told when the browser cannot start their microphone or camera', () => {
  it('says "not allowed" only for a refused permission', () => {
    for (const name of ['NotAllowedError', 'SecurityError'])
      expect(deviceProblem(dom(name), 'video')).toMatch(/did not allow/);
  });
  it('says the device is missing when there is none, naming the right device', () => {
    expect(deviceProblem(dom('NotFoundError'), 'audio')).toMatch(/No microphone was found/);
    expect(deviceProblem(dom('NotFoundError'), 'video')).toMatch(/No camera was found/);
  });
  it('says a device that exists but cannot do what the class asks (frame rate, size) is unsuitable', () => {
    expect(deviceProblem(dom('OverconstrainedError'), 'video')).toMatch(/camera cannot be used/);
  });
  it('says another app may be using it when the device cannot be read', () => {
    expect(deviceProblem(dom('NotReadableError'), 'video')).toMatch(/Another app may be using it/);
    expect(deviceProblem(dom('AbortError'), 'audio')).toMatch(/microphone could not start/);
  });
  it('never blames the permission for an unexpected browser error', () => {
    expect(deviceProblem(dom('InvalidStateError'), 'video')).toMatch(/Something went wrong/);
    expect(deviceProblem(dom('InvalidStateError'), 'video')).not.toMatch(/allow/);
  });
  it('keeps its one message for a screen share that was cancelled or refused', () => {
    for (const name of ['NotAllowedError', 'NotFoundError', 'AbortError'])
      expect(deviceProblem(dom(name), 'screen')).toMatch(/Screen sharing was cancelled/);
  });
  it('leaves server and network errors to the caller', () => {
    expect(deviceProblem(new Error('x'), 'audio')).toBeNull();
    expect(deviceProblem(undefined, 'video')).toBeNull();
  });
});
