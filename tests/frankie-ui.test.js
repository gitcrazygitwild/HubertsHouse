import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { exportedNames } from './exported-names.js';
import { JSDOM, VirtualConsole } from 'jsdom';
process.env.TZ = 'America/New_York';
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const clean = source => source.replace(/^import\b[\s\S]*?;\s*$/gm, '').replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|class|let))/g, '');

// Regression: the live app renders the empty state before Huckleberry answers.
// The placeholder used to replace the chart containers, so the first real
// snapshot crashed with "null is not an object (evaluating '$(id).clientWidth')".
test('Frankie page survives the empty state and renders once a snapshot arrives', async t => {
  const errors = [], virtualConsole = new VirtualConsole(); virtualConsole.on('jsdomError', e => errors.push(e));
  const dom = new JSDOM(await read('index.html'), { url:'https://house.test/', runScripts:'outside-only', pretendToBeVisual:true, virtualConsole });
  t.after(() => dom.window.close());
  const w = dom.window;
  for (const [file, names] of [['household-model.js', ['escapeHTML', 'dateKey']], ['dom.js', ['renderHTML']], ['baby-history.js', ['dailySleep', 'dailyBottles', 'dailyPumps', 'timelineRows', 'babySummary', 'dayStart', 'dayKeys', 'localDay', 'sleepKind', 'dayStory', 'dayStoryText', 'nightLine', 'clockAt', 'DEFAULT_NIGHT_LINE', 'toOunces']], ['baby-model.js', ['purrfectWindow', 'miaForecast', 'huckleberryPrediction', 'bottleForecast', 'bottleSleepLinks', 'ageInDays', 'ageLabel', 'halfLifeFor']], ['mia-v1.js', ['miaForecastV1']], ['cat-challenges.js', ['CHALLENGES', 'MACK_EXCUSE', 'nightsFrom', 'currentBedtime', 'morningPicks', 'bottlePicks', 'scoreMornings', 'scoreBottles', 'scorePumps', 'pumpPicks', 'napNightPicks', 'nextSleepKind', 'scoreNapNight']],
    ['prediction-log.js', ['MODELS', 'scorePredictions', 'sweetspotEntry', 'MIA_V2_SINCE', 'isDaytimeWake', 'actualSleepStart', 'replayGuesses', 'predictionId', 'guessRounds']],
    ['baby-sample.js', ['sampleHistory', 'samplePredictions']], ['awards.js', ['frankieAwards']], ['bottle-pace.js', ['bottlePace']], ['mack-hat.js', ['seeded', 'HAT_LINES', 'hatGuess', 'hatSeed', 'scoreHat']], ['day-ring.js', ['dayRing', 'dayRingHTML']], ['week-story.js', ['weekStory', 'weekStoryText']], ['story-view.js', ['slideHTML', 'openStory']], ['night-insights.js', ['lastNight', 'weekdayLinks']], ['night-insights-view.js', ['lastNightTile', 'weekdayHTML']], ['frankie-charts.js', ['sleepChart', 'bottleChart', 'pumpChart', 'timeline']], ['frankie.js', ['renderFrankie', 'initFrankie', 'frankieDayText', 'challengeHTML', 'bottleLinksHTML', 'pumpsHTML', 'paceHTML', 'napNightHTML', 'hatHTML', 'callsSlides']]]) {
    const source = await read(file), all = [...new Set([...names, ...exportedNames(source)])]; // every export, not just the listed ones
    w.eval(`(() => { const esc = window.escapeHTML; ${clean(source)}\nObject.assign(window,{${all.join(',')}}); })();`);
  }
  const doc = w.document, timezone = 'America/New_York';
  w.initFrankie(() => {});
  w.renderFrankie({ snapshot:null, timezone, connected:true });
  assert.equal(doc.getElementById('frankieEmpty').hidden, false); assert.equal(doc.getElementById('frankieContent').hidden, true);
  assert.match(doc.getElementById('frankieEmpty').textContent, /trends will live here/);
  assert.ok(doc.getElementById('frankieTimeline'), 'chart containers must survive the empty state');
  const { sleeps, bottles } = w.sampleHistory(Date.now());
  const snapshot = { childId:'c', name:'Frankie', sleeps, bottles, timer:{ active:false }, historyComplete:true, feedsComplete:true, historyDays:60, checkedAt:new Date().toISOString() };
  w.renderFrankie({ snapshot, timezone, predictions:w.samplePredictions(sleeps, timezone), connected:true });
  assert.equal(doc.getElementById('frankieEmpty').hidden, true); assert.equal(doc.getElementById('frankieContent').hidden, false);
  assert.ok(doc.querySelector('#frankieTimeline svg .mark-night')); assert.ok(doc.querySelector('#frankieBottles svg .mark-bottle'));
  assert.ok(doc.querySelector('#frankieSleep svg .mark-nap')); assert.equal(doc.querySelectorAll('#frankieScore .score-card').length, 3);
  // No pumps logged: the pumps card explains how; the Pump Pool and its chart stay hidden.
  assert.match(doc.getElementById('frankiePumps').textContent, /No pumps logged yet/);
  assert.equal(doc.getElementById('pumpPoolCard').hidden, true); assert.equal(doc.getElementById('pumpChartCard').hidden, true);
  // With Karena's pumps: today's split, the challenge, and a stacked left/right chart.
  const { pumps } = w.sampleHistory(Date.now());
  w.renderFrankie({ snapshot:{ ...snapshot, pumps }, timezone, predictions:w.samplePredictions(sleeps, timezone), connected:true });
  assert.equal(doc.getElementById('pumpPoolCard').hidden, false); assert.equal(doc.getElementById('pumpChartCard').hidden, false);
  assert.match(doc.getElementById('frankiePumps').textContent, /Pumped today.*Left.*Right/s);
  assert.equal(doc.querySelectorAll('#frankiePumpPool .score-card').length, 3); assert.match(doc.getElementById('frankiePumpPool').textContent, /Copycat/);
  assert.ok(doc.querySelector('#frankiePumpChart svg .mark-left') && doc.querySelector('#frankiePumpChart svg .mark-right'));
  assert.match(doc.querySelector('#frankiePumpChart .chart-legend').textContent, /Left.*Right/);
  // And back to empty (e.g. disconnect), then data again.
  w.renderFrankie({ snapshot:null, timezone, connected:false });
  w.renderFrankie({ snapshot, timezone, connected:true });
  assert.ok(doc.querySelector('#frankieBottles svg .mark-bottle'));
  // The 24-hour ring: tap a piece to see it in the middle, tap again to go back; arrow keys go round.
  const ring = doc.getElementById('frankieRing'), main = ring.querySelector('[data-ring-main]'), detail = ring.querySelector('[data-ring-detail]');
  const hits = [...ring.querySelectorAll('.ring-hit')], tap = el => { el.dispatchEvent(new w.Event('pointerdown', { bubbles:true })); el.dispatchEvent(new w.MouseEvent('click', { bubbles:true })); };
  assert.ok(hits.some(h => h.classList.contains('is-sleep')) && hits.some(h => h.classList.contains('is-awake')) && hits.some(h => h.classList.contains('is-bottle')));
  assert.equal(hits.filter(h => h.getAttribute('tabindex') === '0').length, 1);
  const nap = hits.find(h => h.getAttribute('data-ring-kind') === 'nap');
  tap(nap);
  assert.equal(main.hidden, true); assert.equal(detail.hidden, false); assert.equal(nap.getAttribute('aria-pressed'), 'true');
  assert.equal(detail.querySelector('small').textContent, nap.getAttribute('data-ring-title')); assert.match(detail.querySelector('strong').textContent, /^\d+h \d\dm$|^\d+m$/);
  assert.equal(nap.getAttribute('tabindex'), '0'); assert.equal(detail.getAttribute('data-kind'), 'nap');
  // It stays picked when the ring redraws (a new bottle arrives).
  w.renderFrankie({ snapshot:{ ...snapshot, bottles:[...bottles, { start:new Date(Date.now() - 60000).toISOString(), amount:2, units:'oz' }] }, timezone, connected:true });
  assert.equal(ring.querySelector('[data-ring-detail]').hidden, false); assert.equal(ring.querySelector('.ring-hit.is-picked')?.getAttribute('data-ring-id'), nap.getAttribute('data-ring-id'));
  const picked = ring.querySelector('.ring-hit.is-picked'); tap(picked);
  assert.equal(ring.querySelector('[data-ring-main]').hidden, false, 'tapping it again shows her status');
  // Keyboard: arrows move to the next piece in time; Esc goes back.
  const order = [...ring.querySelectorAll('.ring-hit')].sort((a, b) => a.getAttribute('data-ring-order') - b.getAttribute('data-ring-order'));
  order[0].dispatchEvent(new w.KeyboardEvent('keydown', { key:'ArrowRight', bubbles:true }));
  assert.equal(ring.dataset.ringPick, order[1].getAttribute('data-ring-id'));
  order[1].dispatchEvent(new w.KeyboardEvent('keydown', { key:'ArrowLeft', bubbles:true }));
  order[0].dispatchEvent(new w.KeyboardEvent('keydown', { key:'ArrowLeft', bubbles:true }));
  assert.equal(ring.dataset.ringPick, order.at(-1).getAttribute('data-ring-id'), 'it goes round');
  order.at(-1).dispatchEvent(new w.KeyboardEvent('keydown', { key:'Escape', bubbles:true }));
  assert.equal(ring.dataset.ringPick, ''); assert.equal(ring.querySelector('[data-ring-detail]').hidden, true);
  // Tapping the middle also goes back.
  tap(order[2]); ring.querySelector('svg').dispatchEvent(new w.MouseEvent('click', { bubbles:true }));
  assert.equal(ring.dataset.ringPick, '');
  assert.deepEqual(errors, []);
});
