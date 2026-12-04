import test from 'node:test';
import assert from 'node:assert/strict';
import { whosHot, miaHeadToHead, MIA_V2_SINCE, replayGuesses } from '../prediction-log.js';
import { miaForecastV1 } from '../mia-v1.js';
import { hotHTML, headToHeadHTML, agreeHTML } from '../frankie.js';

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

test('when the cats agree: their shared call against split decisions, and the live check', async () => {
  const { catsAgree, liveAgreement, rowAgreement } = await import('../prediction-log.js');
  // Agree (within 15 min of each other) and right; agree and wrong; split.
  const list = rows([[4, -2, 8], [3, 1, -5], [-20, -25, -30], [30, -10, 5], [-40, 2, 20], [25, 0, -35]]);
  list.forEach(r => { const best = Math.min(...Object.values(r.models).map(m => Math.abs(m.error))); r.winners = Object.keys(r.models).filter(k => Math.abs(r.models[k].error) === best); });
  assert.deepEqual(rowAgreement(list[0]), { spread:10, agree:true, error:3, hit:true, closest:'mia' });
  const a = catsAgree(list);
  assert.equal(a.agree.n, 3); assert.equal(a.agree.hits, 2); assert.equal(a.agree.hitRate, 67);
  assert.equal(a.split.n, 3); assert.equal(a.share, 50);
  assert.equal(a.splitBest.owner, 'Mia', 'closest most often when split');
  const html = agreeHTML(a);
  assert.match(html, /When the cats agree/); assert.match(html, /2 of 3 right/);
  const t = Date.parse('2026-12-04T14:00:00Z');
  assert.deepEqual(liveAgreement([t, t + 6 * 60000, new Date(t + 12 * 60000).toISOString()]), { agree:true, spread:12, target:new Date(t + 6 * 60000).toISOString(), from:new Date(t).toISOString(), to:new Date(t + 12 * 60000).toISOString() });
  assert.equal(liveAgreement([t, t + 40 * 60000, t + 5 * 60000]).agree, false);
  assert.equal(liveAgreement([t, null, t]), null, 'needs all three');
});
