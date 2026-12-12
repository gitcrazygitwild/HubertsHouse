// "For the doctor": Frankie's last two weeks in the numbers a pediatrician asks about
// (sleep a day, naps, bedtime and wake-up, the longest stretch at night, milk a day), next
// to the two weeks before. doctorSummary() works out the numbers, doctorRows() words them
// for the window, doctorText() for a message. Pure: no DOM, no network.
import { dailySleep, dailyBottles, dailyPumps, localDay, toOunces } from './baby-history.js';
import { nightsFrom } from './cat-challenges.js';
import { ageInDays, ageLabel } from './baby-model.js';

const MIN = 60000;
const mean = list => list.length ? list.reduce((s, v) => s + v, 0) / list.length : null;
const median = list => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const stamp = v => typeof v === 'number' ? v : Date.parse(v);
const round1 = n => Math.round(n * 10) / 10;

// The longest unbroken sleep between bedtime and the morning wake-up, in minutes.
function longestStretch(night, sleeps) {
  return sleeps.reduce((best, s) => Math.max(best, (Math.min(s.end, night.morning) - Math.max(s.start, night.bedtime)) / MIN), 0);
}
function sleepPart(rows) {
  const days = rows.filter(r => r.total > 0);
  return days.length ? { days:days.length, total:mean(days.map(r => r.total)), night:mean(days.map(r => r.night)), nap:mean(days.map(r => r.nap)), naps:mean(days.map(r => r.naps)) } : null;
}
function nightPart(nights, sleeps) {
  const done = nights.filter(n => n.morning);
  if (!done.length) return null;
  const stretches = done.map(n => longestStretch(n, sleeps));
  return { count:done.length, bedtime:median(done.map(n => n.bedClock)), wake:median(done.map(n => n.wakeClock)), longest:mean(stretches), best:Math.max(...stretches) };
}
function feedPart(rows, bottles) {
  const days = rows.filter(r => r.count > 0);
  if (!days.length) return null;
  const ounces = days.map(r => r.ounces);
  return { days:days.length, ounces:mean(ounces), low:Math.min(...ounces), high:Math.max(...ounces), bottles:mean(days.map(r => r.count)), size:median(bottles.map(b => toOunces(Number(b.amount) || 0, b.units)).filter(v => v > 0)) };
}

// days: how many whole days to look at (today is still going, so it's left out).
export function doctorSummary(snapshot = {}, timezone = 'America/New_York', now = Date.now(), days = 14) {
  const sleeps = (snapshot.sleeps || []).map(s => ({ start:stamp(s.start), end:stamp(s.end) })).filter(s => Number.isFinite(s.start) && s.end > s.start);
  const bottles = snapshot.bottles || [], pumps = snapshot.pumps || [], span = days * 2 + 1;
  const sleepRows = dailySleep(snapshot.sleeps || [], timezone, span, now).slice(0, -1), bottleRows = dailyBottles(bottles, timezone, span, now).slice(0, -1);
  const pumpRows = dailyPumps(pumps, timezone, span, now).slice(0, -1);
  const recentKeys = sleepRows.slice(-days).map(r => r.key), first = recentKeys[0], last = recentKeys.at(-1), priorFirst = sleepRows[0]?.key;
  const inRecent = key => key >= first && key <= last, inPrior = key => key >= priorFirst && key < first;
  const nights = nightsFrom(snapshot.sleeps || [], timezone, now, span + 1);
  const bottlesIn = test => bottles.filter(b => { const t = stamp(b.start); return Number.isFinite(t) && t <= +now && test(localDay(t, timezone)); });
  const summary = {
    name:snapshot.name || 'Frankie', age:ageLabel(ageInDays(snapshot.birthdate, now)), days, from:first, to:last,
    sleep:sleepPart(sleepRows.slice(-days)), priorSleep:sleepPart(sleepRows.slice(0, -days)),
    nights:nightPart(nights.filter(n => inRecent(n.key)), sleeps), priorNights:nightPart(nights.filter(n => inPrior(n.key)), sleeps),
    feeding:feedPart(bottleRows.slice(-days), bottlesIn(inRecent)), priorFeeding:feedPart(bottleRows.slice(0, -days), bottlesIn(inPrior)),
    pumping:(() => { const d = pumpRows.slice(-days).filter(r => r.count > 0); return d.length ? { days:d.length, ounces:mean(d.map(r => r.ounces)) } : null; })()
  };
  summary.available = !!(summary.sleep || summary.feeding);
  if (!summary.available) summary.reason = `No sleeps or bottles logged for ${summary.name} in the last two weeks.`;
  return summary;
}

// ---------- Words ----------
export const hoursText = h => { const m = Math.round(h * 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const minutesText = m => hoursText(m / 60);
const clockText = minutes => { const m = Math.round(minutes) % 1440, h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const dayText = key => new Date(`${key}T12:00:00Z`).toLocaleDateString('en-US', { month:'short', day:'numeric', timeZone:'UTC' });
// "up 25m" against the two weeks before (`short` for the window, whose fine print says what
// it compares with; `text` for a message); small differences read as "about the same".
function change(now, before, { unit = 'h', small }) {
  if (now == null || before == null) return null;
  const diff = now - before;
  if (Math.abs(diff) < small) return { dir:'same', short:'about the same', text:'about the same as the 2 weeks before' };
  const amount = unit === 'h' ? hoursText(Math.abs(diff)).replace(/^0h /, '') : `${round1(Math.abs(diff))} oz`, short = `${diff > 0 ? 'up' : 'down'} ${amount}`;
  return { dir:diff > 0 ? 'up' : 'down', short, text:`${short} from the 2 weeks before` };
}

// [{ group, label, value, detail, change }] for the window and the message.
export function doctorRows(s) {
  const rows = [];
  if (s.sleep) {
    rows.push({ group:'Sleep', label:'Sleep a day', value:hoursText(s.sleep.total), detail:`${hoursText(s.sleep.night)} at night · ${hoursText(s.sleep.nap)} in naps`, change:change(s.sleep.total, s.priorSleep?.total, { small:10 / 60 }) });
    rows.push({ group:'Sleep', label:'Naps', value:`${round1(s.sleep.naps)} a day`, detail:'', change:null });
  }
  if (s.nights) {
    rows.push({ group:'Sleep', label:'Bedtime', value:`around ${clockText(s.nights.bedtime)}`, detail:s.nights.wake != null ? `up around ${clockText(s.nights.wake)}` : '', change:null });
    rows.push({ group:'Sleep', label:'Longest stretch at night', value:minutesText(s.nights.longest), detail:`average · best ${minutesText(s.nights.best)}`, change:change(s.nights.longest / 60, s.priorNights ? s.priorNights.longest / 60 : null, { small:10 / 60 }) });
  }
  if (s.feeding) {
    const f = s.feeding, range = Math.round(f.low) === Math.round(f.high) ? '' : `${round1(f.low)}–${round1(f.high)} oz · `;
    rows.push({ group:'Feeding', label:'Milk a day', value:`${round1(f.ounces)} oz`, detail:`${range}${round1(f.bottles)} bottle${round1(f.bottles) === 1 ? '' : 's'}${f.size ? ` of about ${round1(f.size)} oz` : ''}`, change:change(f.ounces, s.priorFeeding?.ounces, { unit:'oz', small:0.5 }) });
  }
  if (s.pumping) rows.push({ group:'Feeding', label:'Pumped a day', value:`${round1(s.pumping.ounces)} oz`, detail:s.pumping.days < s.days ? `on the ${s.pumping.days} days with a pump logged` : '', change:null });
  return rows;
}
// The heading line: "Frankie, 4 months old · Nov 28 – Dec 11".
export function doctorHeading(s) {
  const logged = Math.max(s.sleep?.days || 0, s.feeding?.days || 0);
  return `${s.name}${s.age ? `, ${s.age}` : ''} · ${dayText(s.from)} – ${dayText(s.to)}${logged && logged < s.days ? ` (${logged} of ${s.days} days logged)` : ''}`;
}
// Plain text to paste into a message or the doctor's portal.
export function doctorText(s) {
  if (!s.available) return s.reason;
  const lines = doctorRows(s).map(r => `${r.label}: ${r.value}${r.detail ? ` (${r.detail})` : ''}${r.change ? `, ${r.change.text}` : ''}`);
  return [`${doctorHeading(s)}, averages from her Huckleberry logs`, ...lines].join('\n');
}
