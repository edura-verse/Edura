'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { currentLocation } from '../../face-capture';

export interface CampusLocation {
  id: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  wifiIps: string[];
  requireWifi: boolean;
  staffArriveBy: string | null;
  lateGraceMin: number;
  schoolStarts: string | null;
  schoolEnds: string | null;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

/**
 * Where the campus is, its school networks and its hours (spec 2026-12-05). Setting the location
 * turns on face check-in for staff of this campus.
 */
export function LocationForm({ c }: { c: CampusLocation }) {
  const router = useRouter();
  const [v, setV] = useState({
    lat: c.lat?.toString() ?? '',
    lng: c.lng?.toString() ?? '',
    radiusM: String(c.radiusM),
    wifiIps: c.wifiIps.join('\n'),
    requireWifi: c.requireWifi,
    staffArriveBy: hhmm(c.staffArriveBy),
    lateGraceMin: String(c.lateGraceMin),
    schoolStarts: hhmm(c.schoolStarts),
    schoolEnds: hhmm(c.schoolEnds),
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set =
    (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setV({
        ...v,
        [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value,
      });

  const here = async () => {
    setMsg({ ok: true, text: 'Finding your location…' });
    const p = await currentLocation();
    if (!p) return setMsg({ ok: false, text: 'Your browser did not share a location.' });
    setV({ ...v, lat: p.lat.toFixed(6), lng: p.lng.toFixed(6) });
    setMsg({ ok: true, text: `Location found (±${Math.round(p.accuracy)} m). Save to keep it.` });
  };

  const addNetwork = async () => {
    const r = await send('POST', `/campuses/${c.id}/networks`);
    if (!r.ok) return setMsg({ ok: false, text: messageFor(r.data.code) });
    const net = String(r.data.network);
    setV((x) => ({
      ...x,
      wifiIps: x.wifiIps.split('\n').includes(net) ? x.wifiIps : `${x.wifiIps}\n${net}`.trim(),
    }));
    setMsg({ ok: true, text: `Added ${net}.` });
    router.refresh();
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = (s: string) => (s.trim() === '' ? null : Number(s));
    const r = await send('PATCH', `/campuses/${c.id}/location`, {
      lat: num(v.lat),
      lng: num(v.lng),
      radiusM: Number(v.radiusM),
      wifiIps: v.wifiIps
        .split(/\s+/)
        .map((x) => x.trim())
        .filter(Boolean),
      requireWifi: v.requireWifi,
      staffArriveBy: v.staffArriveBy || null,
      lateGraceMin: Number(v.lateGraceMin),
      schoolStarts: v.schoolStarts || null,
      schoolEnds: v.schoolEnds || null,
    });
    setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: messageFor(r.data.code) });
    if (r.ok) router.refresh();
  };

  return (
    <form className="form stack-sm" onSubmit={save}>
      <div className="row">
        <label>
          Latitude
          <input inputMode="decimal" value={v.lat} onChange={set('lat')} />
        </label>
        <label>
          Longitude
          <input inputMode="decimal" value={v.lng} onChange={set('lng')} />
        </label>
        <button type="button" className="btn secondary" onClick={here}>
          Use my current location
        </button>
      </div>
      <label>
        Campus boundary radius (metres, 50 to 1000)
        <input type="number" min={50} max={1000} value={v.radiusM} onChange={set('radiusM')} />
      </label>
      <label>
        Campus network addresses (one per line)
        <textarea rows={3} value={v.wifiIps} onChange={set('wifiIps')} />
        <span className="hint">
          Open this page on the campus Wi-Fi and press Add this network. Re-add it if the campus's
          internet address changes.
        </span>
      </label>
      <p>
        <button type="button" className="btn secondary" onClick={addNetwork}>
          Add this network
        </button>
      </p>
      <label className="row">
        <input
          className="switch"
          type="checkbox"
          checked={v.requireWifi}
          onChange={set('requireWifi')}
        />{' '}
        Teachers may only check in on the campus Wi-Fi
      </label>
      <div className="row">
        <label>
          Staff arrive by
          <input type="time" value={v.staffArriveBy} onChange={set('staffArriveBy')} />
        </label>
        <label>
          Grace (minutes)
          <input
            type="number"
            min={0}
            max={240}
            value={v.lateGraceMin}
            onChange={set('lateGraceMin')}
          />
        </label>
      </div>
      <div className="row">
        <label>
          Classes start
          <input type="time" value={v.schoolStarts} onChange={set('schoolStarts')} />
        </label>
        <label>
          Classes end
          <input type="time" value={v.schoolEnds} onChange={set('schoolEnds')} />
        </label>
      </div>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'muted' : 'error'}>
          {msg.text}
        </p>
      )}
      <p>
        <button className="btn" type="submit">
          Save location and hours
        </button>
      </p>
    </form>
  );
}
