// The household's own thermostat schedule: Hubert's House keeps it and changes the
// temperature at each time (warmer by day, cooler at night), instead of the thermostat's
// built-in program. Shared with the server (functions/shared), which applies it in the
// house's time zone; the app uses the same rules to check the form and show what's next.
export const DAY_SETS = { all:'Every day', weekdays:'Weekdays', weekends:'Weekends' };
const DAYS = { all:[0, 1, 2, 3, 4, 5, 6], weekdays:[1, 2, 3, 4, 5], weekends:[0, 6] };
export const MAX_PERIODS = 6;

// "22:00" → 1320 minutes since midnight (null if it isn't a time).
export const minutesOf = at => { const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(at ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const clock = at => { const m = minutesOf(at), h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const weekdayOf = date => new Date(`${date}T12:00:00Z`).getUTCDay();
const shift = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

// A sensible start: warmer from 7 AM, cooler from 10 PM (and cooler air for sleeping in summer).
export function defaultPeriods(unit = 'F') {
  return unit === 'C'
    ? [{ at:'07:00', days:'all', heat:21, cool:24 }, { at:'22:00', days:'all', heat:19, cool:22.5 }]
    : [{ at:'07:00', days:'all', heat:70, cool:76 }, { at:'22:00', days:'all', heat:66, cool:72 }];
}

// Checks a schedule against the thermostat (its unit, limits and the gap it keeps between
// heat and cool). Returns { plan } with the times in order, or { error } in plain words.
export function checkPlan(input = {}, t = {}) {
  const unit = t.unit === 'C' ? 'C' : 'F', round = v => unit === 'C' ? Math.round(v * 2) / 2 : Math.round(v);
  const list = Array.isArray(input?.periods) ? input.periods : null, on = input?.on === true;
  if (!list) return { error:'Add a time to the schedule.' };
  if (list.length > MAX_PERIODS) return { error:`Up to ${MAX_PERIODS} times a day.` };
  if (on && !list.length) return { error:'Add at least one time, or turn the schedule off.' };
  const fallback = unit === 'C' ? [4.5, 37] : [40, 99], periods = [];
  const usesBoth = !t.modes?.length || t.modes.includes('auto');
  const gap = Number(t.deadband) > 0 ? Number(t.deadband) : unit === 'C' ? 1 : 2;
  for (const raw of list) {
    const at = String(raw?.at ?? '').slice(0, 5), days = DAYS[raw?.days] ? raw.days : null;
    if (minutesOf(at) === null) return { error:'Choose a time for each change.' };
    if (!days) return { error:`Choose the days for ${clock(at)}.` };
    const period = { at, days };
    for (const side of ['heat', 'cool']) {
      const value = Number(raw?.[side]), range = (side === 'heat' ? t.heatRange : t.coolRange) || [];
      const [low, high] = [range[0] ?? fallback[0], range[1] ?? fallback[1]];
      if (raw?.[side] === '' || raw?.[side] == null || !Number.isFinite(value)) return { error:`Choose a ${side === 'heat' ? 'heating' : 'cooling'} temperature for ${clock(at)}.` };
      if (round(value) < low || round(value) > high) return { error:`At ${clock(at)}, ${side === 'heat' ? 'heat' : 'cool'} to ${low}° to ${high}°.` };
      period[side] = round(value);
    }
    if (usesBoth && period.cool - period.heat < gap) return { error:`At ${clock(at)}, keep cooling at least ${gap}° above heating.` };
    periods.push(period);
  }
  periods.sort((a, b) => minutesOf(a.at) - minutesOf(b.at));
  for (let i = 0; i < periods.length; i++) for (let j = i + 1; j < periods.length; j++)
    if (periods[i].at === periods[j].at && DAYS[periods[i].days].some(d => DAYS[periods[j].days].includes(d))) return { error:`There are two changes at ${clock(periods[i].at)}.` };
  return { plan:{ on, periods } };
}

// The house's date, weekday and minutes since midnight (in timeZone, or this device's zone).
export function houseClock(ms = Date.now(), timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' })
    .formatToParts(new Date(ms)).map(part => [part.type, part.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  return { date, weekday:weekdayOf(date), minutes:(Number(parts.hour) % 24) * 60 + Number(parts.minute) };
}
// The time in force now: { period, date it began, age in minutes }, or null for an empty schedule.
export function currentPeriod(periods = [], ms = Date.now(), timeZone) {
  const now = houseClock(ms, timeZone);
  for (let back = 0; back <= 7; back++) {
    const date = shift(now.date, -back), weekday = weekdayOf(date), limit = back ? 1440 : now.minutes;
    let best = null;
    for (const period of periods) { const m = minutesOf(period.at); if (m !== null && m <= limit && DAYS[period.days]?.includes(weekday) && (!best || m > minutesOf(best.at))) best = period; }
    if (best) return { period:best, date, age:back * 1440 + now.minutes - minutesOf(best.at) };
  }
  return null;
}
// The next change: { period, date, ahead (days from today), weekday }, or null.
export function nextPeriod(periods = [], ms = Date.now(), timeZone) {
  const now = houseClock(ms, timeZone);
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = shift(now.date, ahead), weekday = weekdayOf(date);
    let best = null;
    for (const period of periods) { const m = minutesOf(period.at); if (m !== null && (ahead || m > now.minutes) && DAYS[period.days]?.includes(weekday) && (!best || m < minutesOf(best.at))) best = period; }
    if (best) return { period:best, date, ahead, weekday };
  }
  return null;
}
// Names one occurrence of a time; a new key (a new time, or new temperatures) means apply again.
export const periodKey = current => current ? `${current.date}T${current.period.at}|${current.period.heat}|${current.period.cool}` : null;
// What to send for a time, by the mode the thermostat is in. Null when it's off (the schedule waits).
export function periodChange(period, mode) {
  if (!period) return null;
  if (mode === 'heat' || mode === 'emheat') return { heat:period.heat };
  if (mode === 'cool') return { cool:period.cool };
  if (mode === 'auto') return { heat:period.heat, cool:period.cool };
  return null;
}
