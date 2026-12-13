import test from 'node:test';
import assert from 'node:assert/strict';
import { dayRing, dayRingHTML, ringItems } from '../day-ring.js';

const tz = 'America/New_York', now = Date.parse('2026-11-24T12:00:00-05:00');
const iso = (h, m = 0, day = 24) => new Date(`2026-11-${day}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-05:00`).toISOString();

test('the ring keeps only the last 24 hours, clipped at both ends', () => {
  const sleeps = [
    { start:iso(19, 0, 22), end:iso(6, 0, 23) },  // too old
    { start:iso(10, 0, 23), end:iso(13, 0, 23) }, // straddles 24 hours ago (noon yesterday)
    { start:iso(19, 30, 23), end:iso(5, 30) },    // last night
    { start:iso(8, 0), end:iso(9, 15) }           // a nap this morning
  ];
  const ring = dayRing({ sleeps, bottles:[{ start:iso(7), amount:4, units:'oz' }, { start:iso(10, 0, 23), amount:3, units:'oz' }], timezone:tz, now });
  assert.equal(ring.pieces.length, 3);
  assert.equal(ring.pieces[0].minutes, 60, 'clipped to start 24 hours ago');
  assert.equal(ring.slept, 60 + 600 + 75);
  assert.equal(ring.longest, 600);
  assert.equal(ring.pieces.at(-1).kind, 'nap'); assert.equal(ring.pieces[1].kind, 'night');
  assert.deepEqual([ring.bottles, ring.ounces], [1, 4], 'the bottle from 26 hours ago is left out');
});

test('a sleep in progress runs up to now, and the next call shows only when awake and soon', () => {
  const asleep = dayRing({ sleeps:[], timer:{ active:true, start:iso(11, 0) }, timezone:tz, now, next:{ at:iso(13), label:'next nap' } });
  assert.equal(asleep.pieces.length, 1); assert.equal(asleep.pieces[0].minutes, 60); assert.equal(asleep.pieces[0].live, true); assert.equal(asleep.asleep, true);
  const awake = dayRing({ sleeps:[], timezone:tz, now, next:{ at:iso(13), label:'next nap' } });
  assert.equal(awake.next.label, 'next nap');
  assert.equal(dayRing({ sleeps:[], timezone:tz, now, next:{ at:iso(11) } }).next, null, 'a call in the past is not drawn');
});

test('the drawing labels itself and escapes text', () => {
  const ring = dayRing({ sleeps:[{ start:iso(8), end:iso(9) }], bottles:[{ start:iso(7), amount:120, units:'ml' }], timezone:tz, now, next:{ at:iso(13), label:'<b>nap</b>' } });
  const html = dayRingHTML(ring, { timezone:tz, now, status:'3h', since:'since 9:00 AM' });
  assert.match(html, /aria-label="Frankie’s last 24 hours: slept 1h 00m, 1 bottle, 4.1 oz"/);
  assert.match(html, /class="ring-sleep is-nap"/);
  assert.match(html, /&lt;b&gt;nap&lt;\/b&gt;/); assert.doesNotMatch(html, /<b>nap/);
  assert.match(html, /ring-now/);
});

test('every piece of the ring says what it was when tapped: sleeps, awake stretches, bottles, the cats’ call', () => {
  const sleeps = [
    { start:iso(19, 30, 23), end:iso(5, 30) }, // last night
    { start:iso(8, 0), end:iso(9, 15) },       // a nap this morning
    { start:iso(13, 0, 23), end:iso(14, 0, 23) } // a nap yesterday afternoon (still on the ring)
  ];
  const bottles = [{ start:iso(6), amount:4, units:'oz' }, { start:iso(9, 5), amount:3, units:'oz' }];
  const ring = dayRing({ sleeps, bottles, timezone:tz, now, next:{ at:iso(13, 10), label:'next nap' } });
  assert.deepEqual(ring.awake.map(a => [a.minutes, a.current]), [[330, false], [150, false], [165, true]], 'yesterday 2–7:30 PM, 5:30–8 AM, and since 9:15');
  const items = ringItems(ring, { timezone:tz, now });
  const say = items.map(i => `${i.title} | ${i.value} | ${i.note}`.replace(/ /g, ' '));
  assert.deepEqual(say, [
    'Nap · yesterday | 1h 00m | 1:00–2:00 PM',
    'Awake · yesterday | 5h 30m | 2:00–7:30 PM',
    'Last night | 10h 00m | 7:30 PM–5:30 AM',
    'Awake | 2h 30m | 5:30–8:00 AM',
    'Bottle | 4 oz | 6:00 AM',
    'Nap | 1h 15m | 8:00–9:15 AM',
    'Bottle | 3 oz | 9:05 AM · 3h 05m after the one before',
    'Awake now | 2h 45m | since 9:15 AM',
    'Cats’ call | ~1:10 PM | next nap · in 1h 10m'
  ]);
  // A sleep in progress, and a long blank stretch reads as missing logs, not a 30-hour wake.
  const live = ringItems(dayRing({ sleeps:[{ start:iso(2, 0, 23), end:iso(3, 0, 23) }], timer:{ active:true, start:iso(11) }, timezone:tz, now }), { timezone:tz, now });
  assert.deepEqual(live.map(i => [i.title, i.value]), [['No sleep logged', '32h 00m'], ['Sleeping now', '1h 00m']]);
});

test('the drawing has a tap target per piece, one of them in the Tab order, and a hidden details readout', () => {
  const ring = dayRing({ sleeps:[{ start:iso(8), end:iso(9) }], bottles:[{ start:iso(7), amount:4, units:'oz' }], timezone:tz, now, next:{ at:iso(13), label:'next nap' } });
  const html = dayRingHTML(ring, { timezone:tz, now, status:'3h', since:'since 9:00 AM' });
  const hits = [...html.matchAll(/<(?:path|circle)[^>]*? class="ring-hit is-(\w+)"[^>]*tabindex="(-?\d)"/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(hits.map(h => h[0]).sort(), ['awake', 'bottle', 'next', 'sleep']);
  assert.deepEqual(hits.filter(h => h[1] === '0').map(h => h[0]), ['awake'], 'the stretch she is in now is the way in');
  assert.match(html, /role="group" aria-label="Frankie’s last 24 hours/);
  assert.match(html, /aria-label="Nap: 1h 00m, 8:00\s?–9:00\s?AM"/);
  assert.match(html, /data-ring-detail hidden/);
  assert.match(html, /tap the ring for details/);
});
