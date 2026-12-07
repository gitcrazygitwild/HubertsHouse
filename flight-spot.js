// Spotting flights in the household's plans, and "track AA 1234 Fri" in quick add.
// Nothing is tracked until someone taps Track: every lookup has a small FlightAware cost.
import { findFlights, normalizeIdent, flightLabel } from './flight-model.js';
import { parseQuickAdd } from './quick-add.js';

const dayKey = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// The flight a plan is about: its number(s), the day it starts and, for a timed plan, when.
export function eventFlights(event) {
  const props = event?.extendedProps || {}, start = event?.start ? new Date(event.start) : null;
  if (!start || Number.isNaN(+start)) return [];
  // The title and place first; the notes only when they're silent (notes often list the return flight too).
  const main = findFlights([event.title, props.location].filter(Boolean).join(' \n ')), found = main.length ? main : findFlights(props.notes || '').slice(0, 1);
  return found.map(f =>({ ...f, date:dayKey(start), departs:event.allDay ? null : start.toISOString(), eventId:props.sourceId || event.id || '', title:String(event.title || '').slice(0, 200) }));
}
// Flights in plans over the next `days` that aren't tracked or waved off yet.
export function spottedFlights(events, { now = new Date(), days = 60, tracked = [], dismissed = [] } = {}) {
  const from = new Date(now); from.setHours(0, 0, 0, 0); const to = new Date(+from + days * 86400000);
  const known = new Set([...tracked.map(f => `${f.ident}-${f.date}`), ...dismissed]), out = new Map();
  for (const event of events || []) {
    const start = new Date(event.start); if (!(start >= from && start < to)) continue;
    for (const f of eventFlights(event)) { const key = `${f.ident}-${f.date}`; if (!known.has(key) && !out.has(key)) out.set(key, { ...f, key }); }
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
}
// "track AA 1234 Fri", "flight dl123 tomorrow 7am", "AA 1234 Dec 20" → { ident, date, departs, label }.
// Without "track"/"flight" in front, the text must be nothing but the flight and a day.
export function parseFlightCommand(text, now = new Date()) {
  const raw = String(text || '').trim();
  const keyword = raw.match(/^(?:(?:track|follow|watch)\s+(?:my\s+|our\s+|the\s+)?(?:flight\s+)?|flight\s+|✈️?\s*)/i);
  const body = keyword ? raw.slice(keyword[0].length) : raw;
  let id = null, rest = '';
  const code = body.match(keyword ? /^([A-Za-z][A-Za-z0-9]|[0-9][A-Za-z]|[A-Za-z]{3})\s?-?\s?(\d{1,4})\b(.*)$/ : /^([A-Z][A-Z0-9]|[0-9][A-Z])\s?-?\s?(\d{1,4})\b(.*)$/);
  if (code) { id = normalizeIdent(`${code[1]}${code[2]}`); rest = code[3]; }
  if (!id && keyword) {
    const named = findFlights(body)[0];
    if (named) { id = named; rest = body.replace(new RegExp(`^.*?${named.number}\\b`), ''); }
  }
  if (!id) return null;
  const draft = parseQuickAdd(`x ${rest}`, now), leftover = draft ? draft.title.replace(/^X\s*/, '').trim() : rest.trim();
  if (!keyword && leftover) return null;
  const day = draft ? new Date(draft.start) : new Date(now);
  return { ident:id.ident, label:flightLabel(id.ident), name:id.name, date:dayKey(day), departs:draft && !draft.allDay ? new Date(draft.start).toISOString() : null, note:leftover.slice(0, 80) };
}
export function describeFlightCommand(cmd) {
  if (!cmd) return '';
  const [y, m, d] = cmd.date.split('-').map(Number), day = new Date(y, m - 1, d);
  return `Track ✈️ ${cmd.label}${cmd.name && cmd.name !== cmd.ident.slice(0, 2) ? ` (${cmd.name})` : ''} on ${day.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' })}${cmd.departs ? ` around ${new Date(cmd.departs).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' })}` : ''}`;
}
