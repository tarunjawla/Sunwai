import { metresBetween, sameSpot } from './same-spot.js';

const pot = (more: object) => ({ category: 'roads', city: 'Jaipur', location: 'शिव मंदिर के पास, मालवीय नगर', ...more }) as never;

describe('same spot', () => {
  it('measures distance between pins', () => {
    expect(Math.round(metresBetween({ lat: 26.85, lng: 75.81 }, { lat: 26.851, lng: 75.81 }))).toBe(111);
  });

  it('matches pins within 150 m for the same problem', () => {
    expect(sameSpot(pot({ geo: { lat: 26.85, lng: 75.81 } }), pot({ geo: { lat: 26.851, lng: 75.81 } }))).toBe(true);
    expect(sameSpot(pot({ geo: { lat: 26.85, lng: 75.81 } }), pot({ geo: { lat: 26.853, lng: 75.81 } }))).toBe(false);
    expect(sameSpot(pot({ geo: { lat: 26.85, lng: 75.81 } }), pot({ category: 'garbage', geo: { lat: 26.85, lng: 75.81 } }))).toBe(false);
  });

  it('without pins, needs the same city and mostly the same place words', () => {
    expect(sameSpot(pot({}), pot({ city: 'जयपुर', location: 'मालवीय नगर, शिव मंदिर' }))).toBe(true);
    expect(sameSpot(pot({}), pot({ city: 'Kota' }))).toBe(false);
    expect(sameSpot(pot({}), pot({ location: 'राजा पार्क, गली नंबर 3' }))).toBe(false);
    expect(sameSpot(pot({ category: 'other' }), pot({ category: 'other' }))).toBe(false);
  });
});
