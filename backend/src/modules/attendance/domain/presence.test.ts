import { describe, expect, it } from 'vitest';
import {
  type CampusPlace,
  campusAround,
  campusOnNetwork,
  distanceM,
  insideCampus,
  isPhoneUa,
  lateness,
  networkKey,
} from './presence.js';

const school: CampusPlace = {
  id: 'c1',
  lat: 31.5204,
  lng: 74.3587,
  radiusM: 150,
  wifiIps: ['203.0.113.7', '2001:db8:1:2::/64'],
};

describe('location', () => {
  it('measures distance', () => {
    // 0.001 degree of latitude is about 111 m
    expect(Math.round(distanceM({ lat: 31.52, lng: 74.35 }, { lat: 31.521, lng: 74.35 }))).toBe(
      111,
    );
  });
  it('counts the reading accuracy in the boundary', () => {
    const at200m = { lat: 31.5204 + 0.0018, lng: 74.3587 };
    expect(insideCampus({ ...at200m, accuracy: 10 }, school).inside).toBe(false);
    expect(insideCampus({ ...at200m, accuracy: 60 }, school).inside).toBe(true);
  });
  it('a campus without a location matches nothing', () => {
    const r = insideCampus({ lat: 0, lng: 0, accuracy: 5 }, { ...school, lat: null, lng: null });
    expect(r.inside).toBe(false);
  });
  it('picks the nearest campus the reading is inside', () => {
    const far = { ...school, id: 'c2', lat: 24.86, lng: 67.0 };
    const r = campusAround({ lat: 31.5205, lng: 74.3587, accuracy: 20 }, [far, school]);
    expect(r.campus?.id).toBe('c1');
    expect(
      campusAround({ lat: 33.6, lng: 73.0, accuracy: 20 }, [far, school]).campus,
    ).toBeUndefined();
  });
});

describe('school network', () => {
  it('matches IPv4 exactly and IPv6 by /64', () => {
    expect(campusOnNetwork('203.0.113.7', [school])?.id).toBe('c1');
    expect(campusOnNetwork('203.0.113.8', [school])).toBeUndefined();
    expect(campusOnNetwork('2001:db8:1:2:abcd::9', [school])?.id).toBe('c1');
    expect(campusOnNetwork('2001:db8:1:3::9', [school])).toBeUndefined();
    expect(campusOnNetwork('::ffff:203.0.113.7', [school])?.id).toBe('c1');
  });
  it('stores IPv6 as its /64', () => {
    expect(networkKey('2001:db8:1:2:abcd::9')).toBe('2001:db8:1:2::/64');
  });
});

describe('lateness', () => {
  it('uses arrive-by plus grace', () => {
    expect(lateness('07:59:59', '08:00:00', 0)).toEqual({ late: false, minutes: 0 });
    expect(lateness('08:10:00', '08:00:00', 10)).toEqual({ late: false, minutes: 0 });
    expect(lateness('08:10:01', '08:00:00', 10)).toEqual({ late: true, minutes: 10 });
    expect(lateness('09:30:00', '08:00:00', 0)).toEqual({ late: true, minutes: 90 });
    expect(lateness('09:30:00', null, 0)).toEqual({ late: false, minutes: 0 });
  });
});

describe('phone classification', () => {
  it('tells phones and tablets from computers', () => {
    expect(isPhoneUa('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36')).toBe(true);
    expect(isPhoneUa('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe(true);
    expect(isPhoneUa('Mozilla/5.0 (Linux; Android 13; SM-X200) Safari/537.36')).toBe(true);
    expect(isPhoneUa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130')).toBe(false);
    expect(isPhoneUa(undefined)).toBe(false);
  });
});
