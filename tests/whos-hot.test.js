import test from 'node:test';
import assert from 'node:assert/strict';
import { whosHot, miaHeadToHead, MIA_V2_SINCE, replayGuesses } from '../prediction-log.js';
import { miaForecastV1 } from '../mia-v1.js';
import { hotHTML, headToHeadHTML } from '../frankie.js';

// Scored rows, newest first: errors (minutes) for Hubert, Mia, Mack.
const rows = list => list.map(([p, m, s], i) => ({ actual:new Date(Date.UTC(2026, 11, 3, 18) - i * 3 * 3600000).toISOString(),
  models:{ purrfect:{ error:p, hit:Math.abs(p) <= 15 }, mia:{ error:m, hit:Math.abs(m) <= 15 }, sweetspot:{ error:s, hit:Math.abs(s) <= 15 } } }));

test('who’s hot: the smallest recent miss is hot, the largest cold, with streaks', () => {
  const hot = whosHot(rows([[20, 4, 30], [-18, -6, 25], [12, 3, -40], [25, 9, 22], [-30, -2, 35], [5, 50, 5]]));
  assert.equal(hot.naps, 5, 'only the last five naps');
  assert.equal(hot.hot, 'mia'); assert.equal(hot.cold, 'sweetspot');
  assert.equal(hot.headline, '🔥 Mia is on fire: 5 naps in a row within 15 minutes');
  const mia = hot.cats.find(c => c.key === 'mia');
  assert.equal(mia.mae, 5); assert.equal(mia.hits, 5); assert.deepEqual(mia.streak, { hit:true, n:5 }, 'the 6th nap was a miss');
  assert.match(hot.chill, /^🧊 Mack has gone cold/);
  assert.deepEqual(hot.cats.map(c => c.owner), ['Hubert', 'Mia', 'Mack'], 'always Hubert, Mia, Mack');
  assert.equal(whosHot(rows([[1, 2, 3], [4, 5, 6]])), null, 'needs three naps');
  const even = whosHot(rows([[5, 6, 5], [-5, -6, -5], [4, 5, 6]]));
  assert.equal(even.hot, null); assert.match(even.headline, /^Neck and neck/);
});

test('the who’s hot strip draws form dots, newest first', () => {
  const html = hotHTML(whosHot(rows([[20, 4, 30], [-18, -6, 25], [12, 3, -40]])));
  assert.match(html, /WHO’S HOT · LAST 3 NAPS/);
  assert.match(html, /🔥 Mia/); assert.equal((html.match(/<i class="is-hit"/g) || []).length, 3 + 1, 'Mia’s three hits and Hubert’s one');
  assert.equal(hotHTML(null), '');
});

// Ten days of steady naps around version 2's start (UTC, so local = UTC).
function sleepsAround() {
  const sleeps = [], iso = ms => new Date(ms).toISOString();
  for (let d = -6; d < 4; d++) {
    const base = MIA_V2_SINCE + d * 86400000 - 5 * 3600000; // midnight UTC
    sleeps.push({ start:iso(base - 4 * 3600000), end:iso(base + 7 * 3600000) });
    let cursor = base + 7 * 3600000;
    for (const [w, n] of [[100 + (d % 3) * 5, 60], [130, 70], [150, 45]]) { const start = cursor + w * 60000; sleeps.push({ start:iso(start), end:iso(start + n * 60000) }); cursor = start + n * 60000; }
  }
  return sleeps;
}

test('Mia’s head-to-head re-guesses the same naps since version 2 with both versions', () => {
  const sleeps = sleepsAround(), now = MIA_V2_SINCE + 4 * 86400000;
  const h2h = miaHeadToHead(sleeps, 'UTC', { now });
  assert.ok(h2h.n >= 6, `naps compared: ${h2h.n}`);
  assert.ok(h2h.results.every(r => Date.parse(r.wake) >= MIA_V2_SINCE), 'only since version 2');
  assert.equal(h2h.closer.v1 + h2h.closer.v2 + h2h.closer.tie, h2h.n);
  const row = h2h.results.at(-1), wake = Date.parse(row.wake), known = sleeps.filter(s => Date.parse(s.end) <= wake);
  const v1 = miaForecastV1({ sleeps:known, timezone:'UTC' }, new Date(wake + 60000));
  assert.equal(row.v1, Math.round((Date.parse(row.actual) - Date.parse(v1.target)) / 60000) || 0, 'version 1 as frozen');
  assert.equal(row.v2, Math.round((Date.parse(row.actual) - Date.parse(replayGuesses(sleeps, row.wake, 'UTC').mia.target)) / 60000) || 0, 'version 2 as the scoreboard replays it');
  const html = headToHeadHTML(h2h, 'UTC');
  assert.match(html, /Mia: version 2 vs version 1/); assert.match(html, /Version 2 \(live\)/);
  assert.match(headToHeadHTML({ ...h2h, n:1 }, 'UTC'), /appears after three/);
});
