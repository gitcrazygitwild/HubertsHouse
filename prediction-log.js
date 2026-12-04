// Nap prediction scoreboard.
// - Hubert's Purrfect Window and Mia's Catnap Forecast are deterministic, so
//   their guess for any wake-up is recomputed "as of" that wake-up from the sleeps
//   and bottles logged by then. Backfilled naps therefore get honest guesses too,
//   and nothing about them needs storing.
// - When a model is improved, the scoreboard keeps judging past naps by what was
//   actually forecast then: naps before MIA_V2_SINCE replay Mia's frozen version 1
//   (mia-v1.js), so the new model is never credited with naps it didn't predict.
// - Huckleberry's SweetSpot cannot be replayed. Its latest prediction is saved
//   per wake-up while the baby is awake (Huckleberry recalculates after a nap is
//   entered) and is no longer updated once the next sleep starts.
// - A nap is scored only when all three models have a guess for it.
// - Fairness: every model is judged on ONE predicted time (SweetSpot's time,
//   each window's center). A hit is falling asleep within ±15 min of it for
//   all three, so a wide window earns no easier hits. Window widths are shown
//   separately so a cautious, wide window is visible.
import { purrfectWindow, miaForecast } from './baby-model.js';
import { miaForecastV1 } from './mia-v1.js';
import { nightLine, sleepKind, localDay, dayStart } from './baby-history.js';

export const MODELS = [
  // Same order everywhere: Hubert, Mia, Mack.
  { key:'purrfect', name:'Purrfect Window', owner:'Hubert' },
  { key:'mia', name:'Catnap Forecast', owner:'Mia' },
  { key:'sweetspot', name:'SweetSpot (borrowed)', owner:'Mack' } // Mack copies Huckleberry's SweetSpot (see MACK_EXCUSE)
];
const MINUTE = 60000, MAX_WAIT = 8 * 3600000;
export const HIT_MINUTES = 15;
const ms = value => typeof value === 'number' ? value : Date.parse(value);
export const predictionId = lastWake => `w${ms(lastWake)}`;

// Only wake-ups before a nap are scored: the end of a nap, or the end of the night
// in the morning. A 3am feed wake followed by more night sleep is not a nap to score.
// With the sleep log, nap vs night follows Frankie's learned evening line (so a late
// catnap before a 10 PM bedtime counts); without it, the old 5am–8pm rule applies.
const hourFormats = new Map();
export function isDaytimeWake(lastWake, timezone = 'America/New_York', sleeps = null, line = null) {
  if (!hourFormats.has(timezone)) hourFormats.set(timezone, new Intl.DateTimeFormat('en-US', { timeZone:timezone, hour:'numeric', hourCycle:'h23' }));
  const wake = typeof lastWake === 'number' ? lastWake : ms(lastWake), hour = Number(hourFormats.get(timezone).format(new Date(wake)));
  const ended = sleeps?.find(sleep => ms(sleep.end) === wake);
  if (!ended) return hour >= 5 && hour < 20;
  if (sleepKind(ended, timezone, line ?? nightLine(sleeps, timezone, wake)) === 'nap') return true;
  return hour >= 5 && hour < 12;
}

// The SweetSpot record for the current wake-up, or null when there is nothing
// new and valid to save. `previousTarget` is the SweetSpot saved for the wake-up
// before this one: seeing it again means Huckleberry has not recalculated yet.
export function sweetspotEntry({ lastWake, childId, sweetspot, previousTarget = null, timer = null, timezone, sleeps = null, now = new Date() }) {
  const wake = ms(lastWake);
  if (!Number.isFinite(wake) || +now - wake > MAX_WAIT || !isDaytimeWake(wake, timezone, sleeps) || timer?.active) return null;
  if (!sweetspot?.available || sweetspot.sleeping || !(ms(sweetspot.time) > wake) || sweetspot.time === previousTarget) return null;
  return { id:predictionId(lastWake), lastWake:new Date(wake).toISOString(), childId:String(childId || ''), sweetspot:{ target:sweetspot.time, loggedAt:new Date(+now).toISOString() } };
}
// What to write for an existing record: the latest SweetSpot wins while awake.
export function sweetspotPatch(existing, incoming) {
  if (!incoming) return null;
  if (!existing) return incoming;
  return existing.sweetspot?.target === incoming.sweetspot.target ? null : { sweetspot:incoming.sweetspot };
}
// A SweetSpot recovered for a missed nap (see baby.js recovery): Huckleberry's answer
// once the later sleeps were taken out. It must fall after that wake-up, within the
// usual 8 hours, and differ from what Huckleberry showed before (or it didn't recalculate).
export function recoveredEntry({ lastWake, childId, sweetspot, before = null, now = new Date() }) {
  const wake = ms(lastWake), target = ms(sweetspot);
  if (!Number.isFinite(wake) || !Number.isFinite(target) || target <= wake || target - wake > MAX_WAIT || (before && ms(before) === target)) return null;
  return { id:predictionId(lastWake), lastWake:new Date(wake).toISOString(), childId:String(childId || ''), sweetspot:{ target:new Date(target).toISOString(), loggedAt:new Date(+now).toISOString() } };
}
export function previousSweetspot(entries = [], lastWake) {
  const wake = ms(lastWake);
  return entries.filter(entry => ms(entry.lastWake) < wake && entry.sweetspot?.target).sort((a, b) => ms(b.lastWake) - ms(a.lastWake))[0]?.sweetspot.target || null;
}

// The first sleep that began after this wake-up (a running timer counts).
export function actualSleepStart(lastWake, sleeps = [], timer = null) {
  const wake = ms(lastWake);
  const starts = sleeps.map(sleep => ms(sleep.start)).filter(start => Number.isFinite(start) && start > wake);
  if (timer?.active && ms(timer.start) > wake) starts.push(ms(timer.start));
  const first = starts.length ? Math.min(...starts) : null;
  return first && first - wake <= MAX_WAIT ? first : null;
}

// Mia's version 2 (age, bottles) took over at midnight Richmond time on Nov 19, 2026.
export const MIA_V2_SINCE = Date.parse('2026-11-19T05:00:00Z');
export const miaVersionAt = lastWake => ms(lastWake) >= MIA_V2_SINCE ? 2 : 1;
// Hubert's and Mia's guesses as of one wake-up, from what had been logged by then,
// using the version of each model that was live at that moment.
export function replayGuesses(sleeps, lastWake, timezone, { bottles = [], birthdate = null } = {}) {
  const wake = ms(lastWake), known = sleeps.filter(sleep => ms(sleep.end) <= wake), at = new Date(wake + MINUTE);
  const pick = model => model.available ? { start:model.start, end:model.end, target:model.target, kind:model.kind } : null;
  const mia = miaVersionAt(wake) === 2 ? miaForecast({ sleeps:known, bottles:bottles.filter(bottle => ms(bottle.start) <= +at), birthdate, timezone }, at) : miaForecastV1({ sleeps:known, timezone }, at);
  return { purrfect:pick(purrfectWindow({ sleeps:known, timezone }, at)), mia:pick(mia) };
}

// Scores are recomputed only when the logs, saved SweetSpots or timer change.
let memo = { key:null, value:null };
export function scorePredictions(entries = [], sleeps = [], timer = null, timezone = 'America/New_York', extra = {}) {
  const bottles = extra.bottles || [];
  const key = JSON.stringify([timezone, timer?.active ? timer.start : null, sleeps.length, sleeps.at(-1)?.start, sleeps.at(-1)?.end, sleeps[0]?.start, bottles.length, bottles.at(-1)?.start, extra.birthdate || null, entries.map(entry => `${entry.id}:${entry.sweetspot?.target}`)]);
  if (memo.key === key) return memo.value;
  const value = computeScores(entries, sleeps, timer, timezone, { bottles, birthdate:extra.birthdate || null }); memo = { key, value }; return value;
}
function computeScores(entries, sleeps, timer, timezone, extra) {
  const saved = new Map(entries.map(entry => [entry.id, entry]));
  // Naps before the first saved SweetSpot predate the scoreboard; ignore them.
  const since = Math.min(...entries.map(entry => ms(entry.lastWake)).filter(Number.isFinite));
  const latest = Math.max(0, ...sleeps.map(sleep => ms(sleep.end)).filter(Number.isFinite)), line = nightLine(sleeps, timezone, latest, 60);
  const wakes = [...new Set(sleeps.map(sleep => sleep.end))].filter(end => ms(end) >= since && isDaytimeWake(end, timezone, sleeps, line));
  const results = [], missed = []; let skipped = 0;
  for (const lastWake of wakes) {
    const actual = actualSleepStart(lastWake, sleeps, timer);
    if (!actual) continue;
    // Without a saved SweetSpot a nap can never be scored, so skip the replay.
    const sweetspot = saved.get(predictionId(lastWake))?.sweetspot;
    if (!sweetspot) { skipped++; if (ms(lastWake) >= Date.now() - 7 * 86400000) missed.push({ lastWake, actual:new Date(actual).toISOString() }); continue; }
    const replay = replayGuesses(sleeps, lastWake, timezone, extra);
    const guesses = { sweetspot:sweetspot ? { target:sweetspot.target } : null, purrfect:replay.purrfect, mia:replay.mia };
    if (!MODELS.every(model => guesses[model.key])) { skipped++; continue; }
    const row = { id:predictionId(lastWake), lastWake, actual:new Date(actual).toISOString(), miaVersion:miaVersionAt(lastWake), models:{} };
    for (const model of MODELS) {
      const guess = guesses[model.key], error = (actual - ms(guess.target)) / MINUTE;
      const width = guess.start && guess.end ? Math.round((ms(guess.end) - ms(guess.start)) / MINUTE) : null;
      row.models[model.key] = { error:Math.round(error) || 0, hit:Math.abs(error) <= HIT_MINUTES, width, inWindow:width != null ? actual >= ms(guess.start) && actual <= ms(guess.end) : null };
    }
    const best = Math.min(...MODELS.map(model => Math.abs(row.models[model.key].error)));
    row.winners = MODELS.filter(model => Math.abs(row.models[model.key].error) === best).map(model => model.key);
    results.push(row);
  }
  results.sort((a, b) => ms(b.actual) - ms(a.actual));
  const n = results.length;
  const summary = MODELS.map(model => {
    const scored = results.map(row => row.models[model.key]);
    return { ...model, n, mae:n ? Math.round(scored.reduce((sum, value) => sum + Math.abs(value.error), 0) / n) : null,
      bias:n ? Math.round(scored.reduce((sum, value) => sum + value.error, 0) / n) || 0 : null,
      hitRate:n ? Math.round(100 * scored.filter(value => value.hit).length / n) : null,
      wins:results.filter(row => row.winners.length === 1 && row.winners[0] === model.key).length,
      avgWidth:n && scored.every(value => value.width != null) ? Math.round(scored.reduce((sum, value) => sum + value.width, 0) / n) : null };
  });
  const leader = n >= 3 ? [...summary].sort((a, b) => a.mae - b.mae || b.hitRate - a.hitRate)[0].key : null;
  missed.sort((a, b) => ms(b.lastWake) - ms(a.lastWake));
  return { results, summary, leader, scoredNaps:n, skipped, missed:missed.slice(0, 6) };
}

// Today's earlier wake-ups and each cat's guess for the sleep that followed, for the
// Frankie page strip: { wake, actual, hubert, mia, mack } (null = that cat had no call).
// The wake-up she's awake from now isn't here; its guesses are the live ones.
export function guessRounds(entries = [], sleeps = [], timer = null, timezone = 'America/New_York', now = Date.now(), extra = {}) {
  const day = dayStart(localDay(+now, timezone), timezone), saved = new Map(entries.map(entry => [entry.id, entry]));
  const line = nightLine(sleeps, timezone, now);
  const wakes = [...new Set(sleeps.map(sleep => ms(sleep.end)))].filter(end => end >= day && end <= +now && isDaytimeWake(end, timezone, sleeps, line)).sort((a, b) => a - b);
  const label = kind => kind === 'bedtime' ? 'bedtime' : 'nap';
  return wakes.map(wake => {
    const actual = actualSleepStart(wake, sleeps, timer);
    if (!actual) return null;
    const replay = replayGuesses(sleeps, wake, timezone, extra), sweet = saved.get(predictionId(wake))?.sweetspot;
    return { wake:new Date(wake).toISOString(), actual:new Date(actual).toISOString(),
      hubert:replay.purrfect ? { ...replay.purrfect, label:label(replay.purrfect.kind) } : null,
      mia:replay.mia ? { ...replay.mia, label:label(replay.mia.kind) } : null,
      mack:sweet?.target ? { target:sweet.target, label:'SweetSpot' } : null };
  }).filter(Boolean);
}

// Who's hot: each cat's form over its last few scored naps (results are newest first).
// The hot cat has the smallest average miss over those naps (more hits breaks a tie);
// the cold one the largest. A streak is how many naps in a row ended the same way.
export const HOT_NAPS = 5;
export function whosHot(results = [], count = HOT_NAPS) {
  const recent = results.slice(0, count);
  if (recent.length < 3) return null;
  const cats = MODELS.map(model => {
    const form = recent.map(row => row.models[model.key]), hit = results[0].models[model.key].hit;
    let streak = 0; for (const row of results) { if (row.models[model.key].hit !== hit) break; streak++; }
    return { key:model.key, owner:model.owner, name:model.name, form:form.map(r => ({ hit:r.hit, error:r.error })), hits:form.filter(r => r.hit).length,
      mae:Math.round(form.reduce((sum, r) => sum + Math.abs(r.error), 0) / form.length), streak:{ hit, n:streak } };
  });
  const ranked = [...cats].sort((a, b) => a.mae - b.mae || b.hits - a.hits);
  const hot = ranked[0], cold = ranked.at(-1), clear = cold.mae - hot.mae >= 3 || cold.hits < hot.hits;
  const headline = hot.streak.hit && hot.streak.n >= 3 ? `🔥 ${hot.owner} is on fire: ${hot.streak.n} naps in a row within ${HIT_MINUTES} minutes`
    : `🔥 ${hot.owner} is hot: ±${hot.mae} min over the last ${recent.length} naps`;
  const chill = !clear ? null : !cold.streak.hit && cold.streak.n >= 3 ? `🧊 ${cold.owner} has gone cold: off by more than ${HIT_MINUTES} minutes ${cold.streak.n} naps running`
    : `🧊 ${cold.owner} is cold: ±${cold.mae} min over the same naps`;
  return { naps:recent.length, cats, hot:clear ? hot.key : null, cold:clear ? cold.key : null, headline:clear ? headline : `Neck and neck: all three within a few minutes over the last ${recent.length} naps`, chill };
}

// Mia, version 2 against version 1: both re-guess every nap since version 2 took over,
// from the same logs, so they're judged on exactly the same naps. (No SweetSpot needed.)
let h2hMemo = { key:null, value:null };
export function miaHeadToHead(sleeps = [], timezone = 'America/New_York', { bottles = [], birthdate = null, timer = null, now = Date.now() } = {}) {
  const key = JSON.stringify([timezone, timer?.active ? timer.start : null, sleeps.length, sleeps.at(-1)?.start, sleeps.at(-1)?.end, bottles.length, bottles.at(-1)?.start, birthdate, Math.floor(now / 86400000)]);
  if (h2hMemo.key === key) return h2hMemo.value;
  const latest = Math.max(0, ...sleeps.map(sleep => ms(sleep.end)).filter(Number.isFinite)), line = nightLine(sleeps, timezone, latest, 60);
  const wakes = [...new Set(sleeps.map(sleep => ms(sleep.end)))].filter(end => end >= MIA_V2_SINCE && isDaytimeWake(end, timezone, sleeps, line)).sort((a, b) => b - a);
  const results = [];
  for (const wake of wakes) {
    const actual = actualSleepStart(wake, sleeps, timer);
    if (!actual) continue;
    const known = sleeps.filter(sleep => ms(sleep.end) <= wake), at = new Date(wake + MINUTE);
    const v2 = miaForecast({ sleeps:known, bottles:bottles.filter(bottle => ms(bottle.start) <= +at), birthdate, timezone }, at), v1 = miaForecastV1({ sleeps:known, timezone }, at);
    if (!v1.available || !v2.available) continue;
    results.push({ wake:new Date(wake).toISOString(), actual:new Date(actual).toISOString(), v1:Math.round((actual - ms(v1.target)) / MINUTE) || 0, v2:Math.round((actual - ms(v2.target)) / MINUTE) || 0 });
  }
  const stats = rows => {
    const n = rows.length, avg = (v, f) => n ? Math.round(rows.reduce((s, r) => s + f(r[v]), 0) / n) || 0 : null;
    const side = v => ({ mae:avg(v, Math.abs), bias:avg(v, x => x), hitRate:n ? Math.round(100 * rows.filter(r => Math.abs(r[v]) <= HIT_MINUTES).length / n) : null });
    return { n, v1:side('v1'), v2:side('v2'), closer:{ v1:rows.filter(r => Math.abs(r.v1) < Math.abs(r.v2)).length, v2:rows.filter(r => Math.abs(r.v2) < Math.abs(r.v1)).length, tie:rows.filter(r => Math.abs(r.v1) === Math.abs(r.v2)).length } };
  };
  const value = { since:new Date(MIA_V2_SINCE).toISOString(), ...stats(results), week:stats(results.filter(r => ms(r.actual) >= now - 7 * 86400000)), results };
  h2hMemo = { key, value }; return value;
}

// Do the cats agree, and are they right when they do? "Agree" means all three picks fall
// within AGREE_MINUTES of each other. Their shared call is the average of the three picks;
// it's right when Frankie falls asleep within HIT_MINUTES of it. (A row's errors are
// actual − pick, so the spread of the errors is the spread of the picks.)
export const AGREE_MINUTES = 15;
export function rowAgreement(row) {
  const errors = MODELS.map(model => row.models[model.key].error);
  const spread = Math.max(...errors) - Math.min(...errors), error = Math.round(errors.reduce((s, e) => s + e, 0) / errors.length) || 0;
  return { spread, agree:spread <= AGREE_MINUTES, error, hit:Math.abs(error) <= HIT_MINUTES, closest:row.winners?.length === 1 ? row.winners[0] : null };
}
export function catsAgree(results = []) {
  const rows = results.map(row => ({ actual:row.actual, ...rowAgreement(row) }));
  const group = list => {
    const n = list.length;
    return { n, hits:list.filter(r => r.hit).length, hitRate:n ? Math.round(100 * list.filter(r => r.hit).length / n) : null,
      mae:n ? Math.round(list.reduce((s, r) => s + Math.abs(r.error), 0) / n) : null, spread:n ? Math.round(list.reduce((s, r) => s + r.spread, 0) / n) : null };
  };
  const agree = rows.filter(r => r.agree), split = rows.filter(r => !r.agree);
  // When they're split, who has been closest most often?
  const tally = MODELS.map(model => ({ key:model.key, owner:model.owner, wins:split.filter(r => r.closest === model.key).length })).sort((a, b) => b.wins - a.wins);
  return { n:rows.length, share:rows.length ? Math.round(100 * agree.length / rows.length) : null, agree:group(agree), split:group(split),
    splitBest:split.length >= 3 && tally[0].wins > tally[1].wins ? tally[0] : null, recent:rows.slice(0, 8) };
}
// Right now: the three live picks (ms). { agree, spread, target } or null without all three.
export function liveAgreement(picks = []) {
  const times = picks.map(p => typeof p === 'number' ? p : Date.parse(p)).filter(Number.isFinite);
  if (times.length < MODELS.length) return null;
  const spread = Math.round((Math.max(...times) - Math.min(...times)) / MINUTE);
  return { agree:spread <= AGREE_MINUTES, spread, target:new Date(Math.round(times.reduce((s, t) => s + t, 0) / times.length)).toISOString(), from:new Date(Math.min(...times)).toISOString(), to:new Date(Math.max(...times)).toISOString() };
}
