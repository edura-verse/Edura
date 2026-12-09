'use client';

import { useEffect, useState } from 'react';

const DEVICE_KEY = 'edura-device-id';
const EVERY_MS = 5 * 60_000;

type Loc = { lat: number; lng: number; accuracy: number } | 'denied' | 'unavailable';

function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

function locate(): Promise<Loc> {
  return new Promise((done) => {
    if (!navigator.geolocation) return done('unavailable');
    navigator.geolocation.getCurrentPosition(
      (p) => done({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (e) => done(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  });
}

/**
 * Students' phones in school hours (spec 2026-12-05 part B): while Edura is open and visible on a
 * phone or tablet, report it on load and every 5 minutes. The server decides whether it is school
 * hours; laptops and desktops send nothing. Location is asked once, after a one-line explanation.
 */
export function PresencePing() {
  const [ask, setAsk] = useState(false);

  useEffect(() => {
    const touch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const coarse = window.matchMedia('(pointer: coarse)').matches;
    const phone = /Mobi|Android|iPhone|iPad|iPod|Tablet/i.test(navigator.userAgent);
    if (!phone && !(touch && coarse)) return;

    let allowed = false;
    const send = async () => {
      if (document.visibilityState !== 'visible') return;
      const location: Loc = allowed ? await locate() : 'unavailable';
      await fetch('/api/presence', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ deviceId: deviceId(), touch, coarse, location }),
      }).catch(() => {});
    };
    const start = async () => {
      const state = await navigator.permissions
        ?.query({ name: 'geolocation' })
        .then((p) => p.state)
        .catch(() => 'prompt');
      allowed = state === 'granted';
      if (state === 'prompt') setAsk(true);
      void send();
    };
    void start();
    const t = setInterval(send, EVERY_MS);
    const onAllow = () => {
      allowed = true;
      setAsk(false);
      void send();
    };
    window.addEventListener('edura-allow-location', onAllow);
    return () => {
      clearInterval(t);
      window.removeEventListener('edura-allow-location', onAllow);
    };
  }, []);

  if (!ask) return null;
  return (
    <div
      className="notice row"
      role="status"
      style={{ position: 'fixed', bottom: 12, left: 12, right: 12, zIndex: 50 }}
    >
      <span>
        Your organization checks phone use during class hours. Edura will ask for your location.
      </span>
      <button
        type="button"
        className="btn"
        onClick={() => window.dispatchEvent(new Event('edura-allow-location'))}
      >
        OK
      </button>
    </div>
  );
}
