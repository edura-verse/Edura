'use client';

import { useEffect, useRef, useState } from 'react';

export type Pose = 'front' | 'left' | 'right';

const SAY: Record<Pose, string> = {
  front: 'Look straight at the camera',
  left: 'Turn your head a little to your left',
  right: 'Turn your head a little to your right',
};

/** The browser's location for check-in, or null when refused or unavailable. */
export function currentLocation(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((done) => {
    if (!navigator.geolocation) return done(null);
    navigator.geolocation.getCurrentPosition(
      (p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => done(null),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}

/**
 * Guided camera captures, one JPEG (640 px wide) per pose, in the order given. The preview is
 * mirrored like a selfie; the photos sent are not (the server expects the camera's own view).
 */
export function FaceCapture({
  poses,
  onDone,
  onCancel,
}: {
  poses: Pose[];
  onDone: (frames: string[]) => void;
  onCancel: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 } }, audio: false })
      .then((s) => {
        stream = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch(() =>
        setError(
          'Edura could not use your camera. Allow camera access for this site in your browser settings, then try again.',
        ),
      );
    if (!navigator.mediaDevices) setError('This browser cannot use a camera.');
    return () => {
      for (const t of stream?.getTracks() ?? []) t.stop();
    };
  }, []);

  const pose = poses[frames.length];

  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = Math.round((640 * v.videoHeight) / v.videoWidth);
    c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
    const next = [...frames, c.toDataURL('image/jpeg', 0.8).split(',')[1] ?? ''];
    setFrames(next);
    if (next.length === poses.length) onDone(next);
  };

  return (
    <div className="face-capture stack">
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <video
            ref={video}
            autoPlay
            playsInline
            muted
            className="face-capture-video"
            style={{ transform: 'scaleX(-1)', width: '100%', maxWidth: 360, borderRadius: 12 }}
          />
          {pose && (
            <p aria-live="polite">
              <b>
                Photo {frames.length + 1} of {poses.length}:
              </b>{' '}
              {SAY[pose]}
            </p>
          )}
        </>
      )}
      <div className="mfa-prompt-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
        {!error && pose && (
          <button type="button" className="btn" onClick={take}>
            Take photo
          </button>
        )}
      </div>
    </div>
  );
}
