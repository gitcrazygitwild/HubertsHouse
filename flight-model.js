// Flights the household tracks: the pure logic behind their status, our delay call and
// the phone alerts. Shared with the server (functions/shared/, used by flightWatch), so the
// app and the server read a flight the same way. Nothing here touches the network.
//
// Sources (fetched by functions/flights.js):
//  · FlightAware AeroAPI: the flight, and the flight the same plane flies just before it
//  · FAA NAS status (nasstatus.faa.gov/api/airport-events): ground stops, delay programs
//  · Aviation Weather Center TAFs: the airport forecasts at both ends
// All times are ISO strings in UTC; they're shown in each airport's own time zone.

const MIN = 60000, HOUR = 60 * MIN;

// Airlines we recognise by code and by name. [IATA]: [name, ICAO]
export const AIRLINES = {
  AA:['American', 'AAL'], DL:['Delta', 'DAL'], UA:['United', 'UAL'], WN:['Southwest', 'SWA'], B6:['JetBlue', 'JBU'],
  AS:['Alaska', 'ASA'], NK:['Spirit', 'NKS'], F9:['Frontier', 'FFT'], G4:['Allegiant', 'AAY'], HA:['Hawaiian', 'HAL'],
  SY:['Sun Country', 'SCX'], MX:['Breeze', 'MXY'], AC:['Air Canada', 'ACA'], WS:['WestJet', 'WJA'], BA:['British Airways', 'BAW'],
  VS:['Virgin Atlantic', 'VIR'], AF:['Air France', 'AFR'], KL:['KLM', 'KLM'], LH:['Lufthansa', 'DLH'], EI:['Aer Lingus', 'EIN'],
  IB:['Iberia', 'IBE'], AM:['Aeroméxico', 'AMX'], LX:['Swiss', 'SWR'], TP:['TAP Air Portugal', 'TAP'], FI:['Icelandair', 'ICE'],
  AZ:['ITA Airways', 'ITY'], EK:['Emirates', 'UAE'], QR:['Qatar Airways', 'QTR'], TK:['Turkish Airlines', 'THY'], CM:['Copa', 'CMP']
};
const BY_ICAO = Object.fromEntries(Object.entries(AIRLINES).map(([iata, [, icao]]) => [icao, iata]));
// Codes that are also everyday words or times ("9 AM 10") are only read after "flight".
const BARE_SKIP = new Set(['AM', 'AS', 'HA', 'AC', 'CM', 'AZ']);
const NAMES = Object.entries(AIRLINES).map(([code, [name]]) => [name.replace(/ Air(?:lines|ways)$/, ''), code]).sort((a, b) => b[0].length - a[0].length);
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "AA 1234", "aa1234", "AAL1234", "American 1234" → { ident:'AA1234', airline:'AA', number:'1234', name:'American' }.
export function normalizeIdent(text) {
  const raw = String(text || '').trim();
  let match = raw.match(/^([A-Za-z][A-Za-z0-9]|[0-9][A-Za-z])\s*-?\s*0*(\d{1,4})$/), code, number;
  if (match) { code = match[1].toUpperCase(); number = match[2]; }
  else if ((match = raw.match(/^([A-Za-z]{3})\s*0*(\d{1,4})$/)) && BY_ICAO[match[1].toUpperCase()]) { code = BY_ICAO[match[1].toUpperCase()]; number = match[2]; }
  else {
    const named = NAMES.find(([name]) => new RegExp(`^${escapeRe(name)}(?:\\s+Air(?:lines|ways)?)?\\s*(?:flight|flt)?\\s*#?\\s*0*(\\d{1,4})$`, 'i').test(raw));
    if (!named) return null;
    code = named[1]; number = raw.match(/(\d{1,4})$/)[1].replace(/^0+(?=\d)/, '');
  }
  if (!/^[A-Z0-9]{2}$/.test(code) || !/[A-Z]/.test(code) || !Number(number)) return null;
  return { ident:`${code}${number}`, airline:code, number, name:AIRLINES[code]?.[0] || code };
}
export const flightLabel = ident => String(ident || '').replace(/^([A-Z0-9]{2})(\d+)$/, '$1 $2');

// Every flight number in a piece of text (an event's title, notes or place), first seen first.
export function findFlights(text) {
  const source = String(text || ''), found = new Map();
  const add = (index, code, number) => { const id = normalizeIdent(`${code}${number}`); if (id && !found.has(id.ident)) found.set(id.ident, { ...id, index }); };
  const codes = Object.keys(AIRLINES).join('|');
  // "flight AA 1234", "Flight aa1234", "flt #DL 123"
  for (const m of source.matchAll(new RegExp(`\\b(?:flight|flt)\\.?\\s*#?\\s*(${codes})\\s*-?\\s*(\\d{1,4})\\b`, 'gi'))) add(m.index, m[1].toUpperCase(), m[2]);
  // "AA 1234", "UA567", "B6 123" (capital codes only, so words don't count)
  for (const m of source.matchAll(new RegExp(`(?<![A-Za-z0-9])(${codes})\\s?-?\\s?(\\d{1,4})(?![\\d:])`, 'g'))) if (!BARE_SKIP.has(m[1])) add(m.index, m[1], m[2]);
  // Any case at the start of a line, where a phone capitalizes only the first letter: "Aa1234", "ua 567 at 7am".
  for (const m of source.matchAll(new RegExp(`^[ \\t]*#?[ \\t]*(${codes})[ \\t]?-?[ \\t]?(\\d{1,4})(?![\\d:])`, 'gim'))) if (!BARE_SKIP.has(m[1].toUpperCase())) add(m.index, m[1].toUpperCase(), m[2]);
  // "American 1234", "Delta flight 123", "Southwest #456", "United Airlines 88"
  for (const [name, code] of NAMES) for (const m of source.matchAll(new RegExp(`\\b${escapeRe(name)}(?:\\s+Air(?:lines|ways)?)?\\s*(?:flight|flt)?\\s*#?\\s*(\\d{1,4})\\b(?!:)`, 'gi'))) add(m.index, code, m[1]);
  return [...found.values()].sort((a, b) => a.index - b.index).map(({ index, ...rest }) => rest);
}

// ---------- Reading AeroAPI ----------
const iso = value => typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null;
const airportOf = a => a ? { code:a.code_iata || a.code_lid || a.code || '', icao:a.code_icao || a.code || '', faa:a.code_lid || a.code_iata || '', tz:a.timezone || null, city:a.city || '', name:a.name || '' } : null;
const times = (raw, part) => ({ scheduled:iso(raw[`scheduled_${part}`]), estimated:iso(raw[`estimated_${part}`]), actual:iso(raw[`actual_${part}`]) });
// One AeroAPI flight → what we keep. Everything else in the answer is dropped.
export function summarizeFlight(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const ident = normalizeIdent(raw.ident_iata || '')?.ident || normalizeIdent(raw.ident || '')?.ident || String(raw.ident_iata || raw.ident || '').slice(0, 12);
  return {
    faId:String(raw.fa_flight_id || '').slice(0, 120), ident, airline:AIRLINES[raw.operator_iata]?.[0] || raw.operator_iata || raw.operator || '',
    aircraft:raw.aircraft_type || null, registration:raw.registration || null, inboundId:raw.inbound_fa_flight_id || null,
    origin:airportOf(raw.origin), destination:airportOf(raw.destination),
    out:times(raw, 'out'), off:times(raw, 'off'), on:times(raw, 'on'), in:times(raw, 'in'),
    gate:{ origin:raw.gate_origin || null, destination:raw.gate_destination || null }, terminal:{ origin:raw.terminal_origin || null, destination:raw.terminal_destination || null },
    baggage:raw.baggage_claim || null, cancelled:raw.cancelled === true, diverted:raw.diverted === true,
    text:typeof raw.status === 'string' ? raw.status.slice(0, 80) : '', progress:Number.isFinite(raw.progress_percent) ? raw.progress_percent : null
  };
}
const first = (...values) => values.find(v => v) || null;
export const scheduledOut = f => f ? first(f.out?.scheduled, f.off?.scheduled) : null;
export const expectedOut = f => f ? first(f.out?.actual, f.out?.estimated, f.off?.actual, f.off?.estimated, f.out?.scheduled, f.off?.scheduled) : null;
export const scheduledIn = f => f ? first(f.in?.scheduled, f.on?.scheduled) : null;
export const expectedIn = f => f ? first(f.in?.actual, f.in?.estimated, f.on?.actual, f.on?.estimated, f.in?.scheduled, f.on?.scheduled) : null;
const minutesBetween = (later, earlier) => later && earlier ? Math.round((Date.parse(later) - Date.parse(earlier)) / MIN) : null;
// How late the airline says it leaves the gate (0 when on time or early).
export const airlineDelay = f => Math.max(0, minutesBetween(first(f?.out?.actual, f?.out?.estimated), f?.out?.scheduled) ?? minutesBetween(first(f?.off?.actual, f?.off?.estimated), f?.off?.scheduled) ?? 0);

// Where a flight is: waiting (not looked up yet), scheduled, left-gate, in-air, landed, arrived, cancelled, diverted.
export function flightPhase(f) {
  if (!f) return 'waiting';
  if (f.cancelled) return 'cancelled';
  if (f.in?.actual) return 'arrived';
  if (f.on?.actual) return 'landed';
  if (f.diverted) return 'diverted';
  if (f.off?.actual) return 'in-air';
  if (f.out?.actual) return 'left-gate';
  return 'scheduled';
}
// Choose the flight that matches what the household asked for among AeroAPI's answers.
// With an event time: the one leaving closest to it (within 18 hours). Otherwise: the one
// leaving on that local date at its airport, preferring one from the home airport.
export function pickFlight(flights, { date, departs = null, home = 'RIC' } = {}) {
  const list = (flights || []).map(summarizeFlight).filter(f => f && scheduledOut(f));
  if (departs) {
    const target = Date.parse(departs), near = list.map(f => ({ f, gap:Math.abs(Date.parse(scheduledOut(f)) - target) })).filter(x => x.gap <= 18 * HOUR).sort((a, b) => a.gap - b.gap);
    if (near.length) return near[0].f;
  }
  const onDate = list.filter(f => airportDate(scheduledOut(f), f.origin?.tz) === date).sort((a, b) => Date.parse(scheduledOut(a)) - Date.parse(scheduledOut(b)));
  return onDate.find(f => f.origin?.code === home) || onDate[0] || null;
}
export function airportDate(stamp, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone:tz || undefined, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(new Date(stamp)).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// ---------- Turnarounds ----------
// The least time an airline needs between the plane arriving at the gate and leaving again.
export function turnMinutes(aircraft) {
  const type = String(aircraft || '').toUpperCase();
  if (/^(CRJ|E1[3-9]|E7|E45|E35|DH8|AT[47])/.test(type)) return 30;      // regional jets and turboprops
  if (/^(B7[4-8]|B77|B78|A3[3-5]|A38|B76|A30)/.test(type)) return 60;    // wide-bodies
  return 40;                                                             // A320s, 737s and the like
}

// ---------- FAA airport status ----------
// "1 hour and 15 minutes", "46 minutes", "1:15", 45 → minutes.
export function faaMinutes(value) {
  if (Number.isFinite(value)) return Math.round(value);
  const text = String(value || '').toLowerCase();
  if (!text) return null;
  const clock = text.match(/^(\d+):(\d{2})$/); if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const hours = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/), mins = text.match(/(\d+)\s*(?:minutes?|mins?|m)\b/);
  if (hours || mins) return Math.round((hours ? Number(hours[1]) * 60 : 0) + (mins ? Number(mins[1]) : 0));
  const bare = text.match(/^\d+$/); return bare ? Number(bare[0]) : null;
}
const reasonText = value => String(value || '').replace(/^(?:wx|weather)\s*[:/-]\s*/i, '').replace(/\s*\/\s*/g, ' / ').trim().toLowerCase().replace(/^./, c => c.toUpperCase()).slice(0, 80);
// One airport's problems from the FAA's airport-events list (an airport that isn't listed has none).
export function airportProblems(events, code) {
  if (!Array.isArray(events) || !code) return null;
  const a = events.find(e => String(e?.airportId || '').toUpperCase() === code.toUpperCase());
  if (!a) return { code, none:true };
  const span = d => d ? { min:faaMinutes(d.arrivalDeparture?.min), max:faaMinutes(d.arrivalDeparture?.max), avg:faaMinutes(d.averageDelay), trend:d.arrivalDeparture?.trend || null, reason:reasonText(d.reason) } : null;
  const closed = a.airportClosure || (a.freeForm && /\bCLSD\b/.test(a.freeForm.simpleText || '') ? a.freeForm : null);
  return {
    code, none:false,
    groundStop:a.groundStop ? { until:a.groundStop.endTime || null, reason:reasonText(a.groundStop.impactingCondition) } : null,
    groundDelay:a.groundDelay ? { avg:faaMinutes(a.groundDelay.avgDelay), max:faaMinutes(a.groundDelay.maxDelay), until:a.groundDelay.endTime || null, reason:reasonText(a.groundDelay.impactingCondition) } : null,
    departureDelay:span(a.departureDelay), arrivalDelay:span(a.arrivalDelay),
    closure:closed ? { until:closed.endTime || null, reason:String(closed.simpleText || '').slice(0, 120) } : null,
    deicing:!!a.deicing
  };
}

// ---------- Airport forecasts (TAF) ----------
const WX = /^(?:[-+]|VC)?(?:MI|PR|BC|DR|BL|SH|TS|FZ)*(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)*$/;
// Day-hour(-minute) groups carry no month: the one closest to `ref` is meant.
function tafTime(day, hour, minute, ref) {
  const r = new Date(ref); let best = null;
  for (const shift of [-1, 0, 1]) {
    const d = Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + shift, Number(day), Number(hour), Number(minute || 0));
    if (best == null || Math.abs(d - +r) < Math.abs(best - +r)) best = d;
  }
  return best;
}
function conditions(tokens) {
  const out = { wx:[], visMiles:null, ceilingFt:null, windKt:null, gustKt:null, cb:false };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    let m;
    if ((m = t.match(/^(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT$/))) { out.windKt = Number(m[2]); out.gustKt = m[3] ? Number(m[3]) : null; continue; }
    if (t === 'P6SM') { out.visMiles = 6; continue; }
    if ((m = t.match(/^(\d+)\/(\d+)SM$/))) { const whole = /^\d+$/.test(tokens[i - 1] || '') ? Number(tokens[i - 1]) : 0; out.visMiles = whole + Number(m[1]) / Number(m[2]); continue; }
    if ((m = t.match(/^(\d+)SM$/))) { out.visMiles = Number(m[1]); continue; }
    if ((m = t.match(/^(BKN|OVC|VV)(\d{3})(CB|TCU)?$/)) || (m = t.match(/^(VV)(\d{3})$/))) { const ft = Number(m[2]) * 100; out.ceilingFt = out.ceilingFt == null ? ft : Math.min(out.ceilingFt, ft); if (m[3] === 'CB') out.cb = true; continue; }
    if ((m = t.match(/^(?:FEW|SCT)\d{3}(CB)?$/))) { if (m[1]) out.cb = true; continue; }
    if (t.length >= 2 && WX.test(t) && !/^\d/.test(t) && t !== 'NSW') out.wx.push(t);
  }
  return out;
}
// A raw TAF → its forecast groups: { kind:'BASE'|'FM'|'BECMG'|'TEMPO'|'PROB', prob, from, to, ...conditions } (times in ms).
export function parseTaf(raw, ref = Date.now()) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  const issued = text.match(/\b(\d{2})(\d{2})(\d{2})Z\b/), valid = text.match(/\b(\d{2})(\d{2})\/(\d{2})(\d{2})\b/);
  if (!valid) return null;
  const base = issued ? tafTime(issued[1], issued[2], issued[3], ref) : +new Date(ref);
  const from = tafTime(valid[1], valid[2], 0, base), to = tafTime(valid[3], valid[4], 0, base); // hour 24 rolls to the next day
  const body = text.slice(valid.index + valid[0].length).replace(/\bRMK\b.*$/, '').trim().split(' ').filter(Boolean);
  const groups = [{ kind:'BASE', prob:null, from, to, tokens:[] }];
  for (let i = 0; i < body.length; i++) {
    const t = body[i]; let m;
    if ((m = t.match(/^FM(\d{2})(\d{2})(\d{2})$/))) { const at = tafTime(m[1], m[2], m[3], base); groups.push({ kind:'FM', prob:null, from:at, to, tokens:[] }); continue; }
    const span = (body[i + 1] || '').match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/);
    if ((t === 'TEMPO' || t === 'BECMG' || /^PROB\d{2}$/.test(t)) && span) {
      const prob = /^PROB(\d{2})$/.test(t) ? Number(t.slice(4)) : null;
      groups.push({ kind:prob ? 'PROB' : t, prob, from:tafTime(span[1], span[2], 0, base), to:tafTime(span[3], span[4], 0, base), tokens:[] }); i++; continue;
    }
    if (/^PROB\d{2}$/.test(t) && body[i + 1] === 'TEMPO') { const s = (body[i + 2] || '').match(/^(\d{2})(\d{2})\/(\d{2})(\d{2})$/); if (s) { groups.push({ kind:'PROB', prob:Number(t.slice(4)), from:tafTime(s[1], s[2], 0, base), to:tafTime(s[3], s[4], 0, base), tokens:[] }); i += 2; continue; } }
    groups.at(-1).tokens.push(t);
  }
  // An FM group runs until the next FM; the base runs until the first FM.
  const main = groups.filter(g => g.kind === 'BASE' || g.kind === 'FM');
  main.forEach((g, i) => { g.to = main[i + 1]?.from ?? to; });
  return { from, to, groups:groups.map(({ tokens, ...g }) => ({ ...g, ...conditions(tokens) })) };
}
// How much a forecast group could slow flights: 0 none, 1 minor, 2 significant, 3 severe.
function groupSeverity(g) {
  const temp = g.kind === 'TEMPO' || g.kind === 'PROB', weak = g.kind === 'PROB' && (g.prob || 0) < 40;
  const wx = g.wx.join(' '), found = [];
  const add = (level, text) => found.push({ level:Math.max(0, level - (weak ? 1 : 0)), text });
  if (/TS/.test(wx) || g.cb) add(temp ? 2 : 3, `thunderstorms ${temp ? `possible${g.prob ? ` (${g.prob}%)` : ''}` : 'forecast'}`);
  if (/FZ(?:RA|DZ)|PL|GR|\+SN|BLSN/.test(wx)) add(temp ? 2 : 3, /FZ/.test(wx) ? 'freezing rain' : /\+SN|BLSN/.test(wx) ? 'heavy snow' : 'ice pellets or hail');
  else if (/SN/.test(wx)) add(temp ? 1 : 2, 'snow');
  const ceiling = g.ceilingFt, vis = g.visMiles;
  if ((ceiling != null && ceiling < 500) || (vis != null && vis < 1)) add(temp ? 1 : 2, 'very low clouds or fog');
  else if ((ceiling != null && ceiling < 1000) || (vis != null && vis < 3)) add(1, 'low clouds');
  const gust = g.gustKt ?? 0, mph = Math.round(gust * 1.15);
  if (gust >= 35) add(temp ? 1 : 2, `gusts to ${mph} mph`);
  else if (gust >= 25 && !temp) add(1, `gusts to ${mph} mph`);
  return found;
}
// The weather around a moment (an hour either side) from a parsed TAF, or null when the
// moment is outside the forecast (TAFs reach about 24–30 hours ahead).
export function weatherAround(taf, at, { before = HOUR, after = HOUR } = {}) {
  if (!taf || !at) return null;
  const t = Date.parse(at); if (t < taf.from - before || t > taf.to) return null;
  const hits = taf.groups.filter(g => g.from < t + after && g.to > t - before).flatMap(groupSeverity).filter(x => x.level > 0);
  const level = hits.reduce((max, x) => Math.max(max, x.level), 0);
  const reasons = [...new Set(hits.sort((a, b) => b.level - a.level).map(x => x.text))].slice(0, 3);
  return { level, reasons };
}

// ---------- Our call ----------
const add = (stamp, minutes) => new Date(Date.parse(stamp) + minutes * MIN).toISOString();
export const flightClock = (stamp, tz) => stamp ? new Date(stamp).toLocaleTimeString('en-US', { hour:'numeric', minute:'2-digit', timeZone:tz || undefined }) : '';
export const flightDay = (stamp, tz) => stamp ? new Date(stamp).toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric', timeZone:tz || undefined }) : '';
const late = m => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
// What we expect: { risk, minutes, projectedOut, reasons:[{ icon, tone, text }], sources }.
//  risk: 'early' (too early to call), 'low', 'some', 'high', 'final' (it has left), 'cancelled'
// minutes is our expected departure delay: the latest of the airline's own estimate, the
// plane coming in plus its turnaround, and the FAA's delays for this airport and route.
export function flightCall({ flight, inbound = null, airports = {}, weather = {}, now = new Date() }) {
  if (!flight) return null;
  const sched = scheduledOut(flight); if (!sched) return null;
  const tz = flight.origin?.tz, reasons = [], sources = new Set(['airline']), untilOut = (Date.parse(sched) - +now) / HOUR;
  if (flight.cancelled) return { risk:'cancelled', minutes:null, projectedOut:null, reasons:[{ icon:'✕', tone:'bad', text:'The airline cancelled this flight.' }], sources:['airline'] };
  if (flight.out?.actual || flight.off?.actual) {
    const minutes = airlineDelay(flight);
    return { risk:'final', minutes, projectedOut:first(flight.out?.actual, flight.off?.actual), reasons:[{ icon:'🛫', tone:minutes >= 15 ? 'warn' : 'good', text:minutes >= 5 ? `It left ${late(minutes)} late.` : 'It left on time.' }], sources:['airline'] };
  }
  let minutes = airlineDelay(flight), worst = 0;
  if (minutes >= 5) reasons.push({ icon:'🕑', tone:minutes >= 15 ? 'warn' : 'plain', text:`The airline now says ${flightClock(add(sched, minutes), tz)} (${late(minutes)} late).` });
  // The plane before yours.
  if (inbound && !inbound.cancelled) {
    sources.add('inbound');
    const from = inbound.origin?.code ? ` from ${inbound.origin.code}` : '', who = `${inbound.ident ? flightLabel(inbound.ident) : 'The plane'}${from}`;
    if (inbound.in?.actual || inbound.on?.actual) reasons.push({ icon:'✈︎', tone:'good', text:`Your plane is already here (${who} landed at ${flightClock(first(inbound.in?.actual, inbound.on?.actual), tz)}).` });
    else {
      const arrives = first(inbound.in?.estimated, inbound.on?.estimated && add(inbound.on.estimated, 8), inbound.in?.scheduled);
      if (arrives) {
        const turn = turnMinutes(flight.aircraft || inbound.aircraft), ready = add(arrives, turn), behind = Math.max(0, minutesBetween(ready, sched));
        minutes = Math.max(minutes, behind);
        reasons.push(behind >= 5
          ? { icon:'✈︎', tone:behind >= 15 ? 'warn' : 'plain', text:`Your plane (${who}) gets in about ${flightClock(arrives, tz)}; with ~${turn} min to turn it around, the earliest it can leave is ${flightClock(ready, tz)} (${late(behind)} late).` }
          : { icon:'✈︎', tone:'good', text:`Your plane (${who}) is due at ${flightClock(arrives, tz)}, in time for an on-time departure.` });
      }
    }
  } else if (inbound?.cancelled) { worst = Math.max(worst, 1); reasons.push({ icon:'✈︎', tone:'warn', text:'The flight bringing your plane was cancelled, so the airline has to find another one.' }); }
  else if (untilOut <= 5 && !flight.inboundId) reasons.push({ icon:'✈︎', tone:'plain', text:'FlightAware hasn’t named the plane for this flight yet.' });
  // The FAA: only current programs mean anything, so only on the day.
  const here = airports.origin, there = airports.destination;
  if (untilOut <= 8) {
    if (here || there) sources.add('faa');
    if (here?.closure) { worst = 3; reasons.push({ icon:'⛔', tone:'bad', text:`${here.code} is closed${here.closure.until ? ` until ${here.closure.until}` : ''}.` }); }
    if (there?.closure) { worst = 3; reasons.push({ icon:'⛔', tone:'bad', text:`${there.code} is closed${there.closure.until ? ` until ${there.closure.until}` : ''}.` }); }
    for (const a of [here, there]) if (a?.groundStop) {
      worst = 3; const end = Date.parse(a.groundStop.until);
      if (Number.isFinite(end)) minutes = Math.max(minutes, minutesBetween(new Date(end).toISOString(), sched));
      reasons.push({ icon:'🛑', tone:'bad', text:`Ground stop ${a === here ? `at ${a.code}` : `for flights to ${a.code}`}${a.groundStop.reason ? ` (${a.groundStop.reason.toLowerCase()})` : ''}${a.groundStop.until ? ` until ${a.groundStop.until}` : ''}.` });
    }
    if (there?.groundDelay) { worst = Math.max(worst, 2); minutes = Math.max(minutes, there.groundDelay.avg || 0); reasons.push({ icon:'⏳', tone:'warn', text:`Flights to ${there.code} are being held for ${there.groundDelay.avg ? `about ${late(there.groundDelay.avg)} on average` : 'a while'}${there.groundDelay.reason ? ` (${there.groundDelay.reason.toLowerCase()})` : ''}.` }); }
    if (here?.departureDelay) { const d = here.departureDelay, avg = d.avg ?? (d.min != null && d.max != null ? Math.round((d.min + d.max) / 2) : d.max ?? d.min ?? 0); worst = Math.max(worst, 1); minutes = Math.max(minutes, avg); reasons.push({ icon:'⏳', tone:'warn', text:`Departures from ${here.code} are running ${d.min != null && d.max != null ? `${d.min}–${d.max} min` : `about ${avg} min`} late${d.reason ? ` (${d.reason.toLowerCase()})` : ''}.` }); }
    if (there?.arrivalDelay) { const d = there.arrivalDelay; worst = Math.max(worst, 1); reasons.push({ icon:'⏳', tone:'plain', text:`Arrivals at ${there.code} are running ${d.min != null && d.max != null ? `${d.min}–${d.max} min` : d.avg ? `about ${d.avg} min` : 'a little'} late.` }); }
    if (here?.deicing) reasons.push({ icon:'❄︎', tone:'plain', text:`Planes are being de-iced at ${here.code}, which adds time.` });
  }
  // The airport forecasts at both ends.
  for (const [where, w] of [[flight.origin?.code, weather.origin], [flight.destination?.code, weather.destination]]) {
    if (!w) continue;
    sources.add('weather');
    if (w.level > 0) { worst = Math.max(worst, w.level); reasons.push({ icon:w.reasons.some(r => /thunder/.test(r)) ? '⛈' : /snow|freez|ice/.test(w.reasons.join()) ? '🌨' : '🌥', tone:w.level >= 2 ? 'warn' : 'plain', text:`${where} forecast ${where === flight.origin?.code ? 'around takeoff' : 'around landing'}: ${w.reasons.join(', ')}.` }); }
  }
  if (untilOut > 30 && !sources.has('weather')) return { risk:'early', minutes:minutes >= 5 ? minutes : 0, projectedOut:add(sched, minutes), reasons:[...reasons, { icon:'🗓', tone:'plain', text:'Too early to call: airport forecasts start about a day ahead, and the plane is assigned on the day.' }], sources:[...sources] };
  const risk = minutes >= 45 || worst >= 3 ? 'high' : minutes >= 15 || worst >= 2 ? 'some' : worst >= 1 && minutes >= 5 ? 'some' : 'low';
  if (!reasons.length) reasons.push({ icon:'✓', tone:'good', text:'Nothing we can see points to a delay.' });
  return { risk, minutes, projectedOut:add(sched, minutes), reasons:reasons.slice(0, 8), sources:[...sources] };
}
export const RISK_LABEL = { early:'Too early to call', low:'Low delay risk', some:'Some delay risk', high:'High delay risk', final:'Departed', cancelled:'Cancelled' };

// One line for a flight right now: "On time · 1:40 PM", "Delayed 25 min · now 2:05 PM", "In the air · lands 3:25 PM"…
export function flightHeadline(f) {
  const phase = flightPhase(f), tz = f?.origin?.tz, dtz = f?.destination?.tz;
  if (phase === 'waiting') return 'Waiting for FlightAware';
  if (phase === 'cancelled') return 'Cancelled';
  if (phase === 'diverted') return 'Diverted';
  if (phase === 'arrived' || phase === 'landed') {
    const at = phase === 'arrived' ? f.in.actual : f.on.actual, diff = minutesBetween(at, phase === 'arrived' ? f.in.scheduled : f.on.scheduled);
    return `${phase === 'arrived' ? 'Arrived' : 'Landed'} ${flightClock(at, dtz)}${diff == null ? '' : diff >= 5 ? ` · ${late(diff)} late` : diff <= -5 ? ` · ${late(-diff)} early` : ' · on time'}`;
  }
  if (phase === 'in-air') return `In the air · lands ${flightClock(expectedIn(f), dtz)}`;
  if (phase === 'left-gate') return `Left the gate ${flightClock(f.out.actual, tz)}`;
  const delay = airlineDelay(f);
  return delay >= 5 ? `Delayed ${late(delay)} · now ${flightClock(expectedOut(f), tz)}` : `On time · ${flightClock(scheduledOut(f), tz)}`;
}

// Where you leave from, and how long the drive and the airport take. In order: what was set
// on this flight ("Leaving from" on its card: own), home for the home airport, then a place
// saved for that airport in Settings → Flights (like Mom & Dad’s for DCA). Null when we don't
// know (another airport with nothing saved).
//
// A place can be a real address (a Google place: placeId + address, found by the search in
// the form). Then the drive comes from Google Maps with traffic for that day and time (the
// flight's `route`, worked out by the server) and the minutes typed are only the fallback.
export const FLIGHT_SETTINGS = { homeAirport:'RIC', driveMinutes:25, airportMinutes:90, cap:400, places:[], homePlace:null };
export const MAX_PLACES = 12;
export const MAPS_CAP = 500; // Google Maps lookups (searches + drives) a month; well inside Google's free use
const wholeMinutes = v => Number.isInteger(v) && v >= 0;
export const routeKey = (placeId, airport) => placeId && airport ? `${placeId}>${airport}` : null;
const spot = p => ({ placeId:typeof p?.placeId === 'string' && p.placeId ? p.placeId : null, address:typeof p?.address === 'string' && p.address ? p.address : null });
export function departurePlace(origin, settings = FLIGHT_SETTINGS, own = null, route = null) {
  const s = { ...FLIGHT_SETTINGS, ...(settings || {}) };
  const place = origin && origin !== s.homeAirport ? (s.places || []).find(p => p?.airport === origin) : null;
  const usual = origin && origin === s.homeAirport ? { name:'', drive:s.driveMinutes, airport:s.airportMinutes, source:'home', ...spot(s.homePlace) }
    : place ? { name:place.name || '', drive:wholeMinutes(place.driveMinutes) ? place.driveMinutes : null, airport:place.airportMinutes ?? s.airportMinutes, source:'place', ...spot(place) } : null;
  const mine = own && (wholeMinutes(own.driveMinutes) || spot(own).placeId) ? { name:own.name || '', drive:wholeMinutes(own.driveMinutes) ? own.driveMinutes : null,
    airport:wholeMinutes(own.airportMinutes) ? own.airportMinutes : usual?.airport ?? s.airportMinutes, source:'flight', ...spot(own) } : null;
  const pick = mine || usual; if (!pick) return null;
  const key = routeKey(pick.placeId, origin);
  return key && route?.key === key && wholeMinutes(route.minutes) ? { ...pick, drive:route.minutes, traffic:route } : { ...pick, traffic:null };
}
// When to leave: the scheduled time (or, once the airline says it's 30+ minutes late, 15
// minutes before its new time) minus the time at the airport and the drive. `route` is the
// flight's drive with traffic, when it has one. Null when the drive isn't known yet.
const leaveBase = f => { const sched = scheduledOut(f), delay = airlineDelay(f); return sched ? { base:delay >= 30 ? add(sched, delay - 15) : sched, adjusted:delay >= 30 } : null; };
export function leaveBy(f, settings = FLIGHT_SETTINGS, own = null, route = null) {
  if (!f || f.cancelled || f.out?.actual) return null;
  const from = departurePlace(f.origin?.code, settings, own, route); if (!from || !wholeMinutes(from.drive)) return null;
  const when = leaveBase(f); if (!when) return null;
  return { at:add(when.base, -(from.airport + from.drive)), base:when.base, drive:from.drive, airport:from.airport, adjusted:when.adjusted, from:from.name || null, source:from.source,
    traffic:from.traffic ? { at:from.traffic.departAt, busy:from.traffic.busy || null, live:!!from.traffic.live, typical:from.traffic.typical ?? null } : null };
}
// "35 min drive from Mom & Dad’s with Fri 3:10 PM traffic + 120 min at the airport"
export const trafficText = (traffic, tz) => !traffic ? '' : `with ${traffic.live ? 'today’s' : `${new Date(traffic.at).toLocaleDateString('en-US', { weekday:'short', timeZone:tz || undefined })} ${flightClock(traffic.at, tz)}`} traffic${traffic.busy ? ` (cautious for ${traffic.busy})` : ''}`;
export const leaveText = (leave, tz) => `${leave.drive} min drive${leave.from ? ` from ${leave.from}` : ''}${leave.traffic ? ` ${trafficText(leave.traffic, tz)}` : ''} + ${leave.airport} min at the airport`;

// The busiest travel stretches of the year, when the roads to the airport are worse than a
// usual week (Google's traffic model is asked for its cautious estimate then).
const nthWeekday = (y, month, weekday, n) => { const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay(); return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7; };
const lastWeekday = (y, month, weekday) => { const days = new Date(Date.UTC(y, month, 0)).getUTCDate(), last = new Date(Date.UTC(y, month - 1, days)).getUTCDay(); return days - ((last - weekday + 7) % 7); };
export function busyTravel(stamp, tz) {
  if (!Number.isFinite(+new Date(stamp))) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { year:'numeric', month:'numeric', day:'numeric', timeZone:tz || undefined }).formatToParts(new Date(stamp)).map(p => [p.type, Number(p.value)]));
  const { year:y, month:m, day:d } = parts, day = Date.UTC(y, m - 1, d), on = (month, date) => Date.UTC(y, month - 1, date), DAY = 24 * HOUR;
  const within = (from, to) => day >= from && day <= to;
  const thanks = on(11, nthWeekday(y, 11, 4, 4)), memorial = on(5, lastWeekday(y, 5, 1)), labor = on(9, nthWeekday(y, 9, 1, 1));
  if (within(thanks - 2 * DAY, thanks + 4 * DAY)) return 'Thanksgiving week';
  if ((m === 12 && d >= 19) || (m === 1 && d <= 3)) return 'the holidays';
  if (within(memorial - 3 * DAY, memorial)) return 'Memorial Day weekend';
  if (within(labor - 3 * DAY, labor)) return 'Labor Day weekend';
  if (m === 7 && d >= 1 && d <= 6) return 'the Fourth of July';
  return null;
}
// Whether to ask Google Maps for this flight's drive now, and what to ask: the place's
// address to the airport, leaving at our leave-by time. Asked again when the leave-by moves
// half an hour, and every 45 minutes in the last three hours (today's traffic). Null when
// there's nothing to ask (no address, no departure yet, time to go already).
export function routePlan(record, settings = FLIGHT_SETTINGS, now = new Date(), { force = false } = {}) {
  const f = record?.status; if (!f || f.cancelled || f.out?.actual) return null;
  const origin = f.origin?.code, place = departurePlace(origin, settings, record.leaveFrom);
  if (!place?.placeId) return null;
  const when = leaveBase(f); if (!when) return null;
  const key = routeKey(place.placeId, origin), had = record.route?.key === key ? record.route : null, t = +now;
  if (!force && record.routeProblemAt && t - Date.parse(record.routeProblemAt) < 2 * HOUR) return null;
  const base = Date.parse(when.base), leaveAt = base - (place.airport + (had?.minutes ?? place.drive ?? 40)) * MIN;
  if (leaveAt <= t + 5 * MIN) return null;
  const live = leaveAt - t <= 3 * HOUR;
  const due = force || !had || Math.abs(Date.parse(had.departAt) - leaveAt) > 30 * MIN || (live && (!had.live || t - Date.parse(had.checkedAt) > 45 * MIN));
  if (!due || (had && !force && (had.count || 0) >= 12)) return null;
  const busy = busyTravel(leaveAt, f.origin?.tz);
  return { key, placeId:place.placeId, airport:{ code:origin, city:f.origin?.city || '', name:f.origin?.name || '' }, departAt:leaveAt, base, airportMinutes:place.airport,
    live, model:busy ? 'PESSIMISTIC' : 'BEST_GUESS', busy, count:(had?.count || 0) + 1 };
}

// ---------- When to look again ----------
// Each look is one or two AeroAPI lookups, so the schedule tightens only near departure.
// Returns the next time (ms), or null when the flight is finished.
export function nextCheck(record, now = new Date()) {
  const t = +now, f = record.status, phase = flightPhase(f);
  const target = Date.parse(scheduledOut(f) || record.departs || `${record.date}T12:00:00Z`);
  if (phase === 'arrived' || phase === 'cancelled' || (phase === 'landed' && t - Date.parse(f.on.actual) > HOUR)) return null;
  if (!f) {
    if (target - t > 47 * HOUR) return target - 47 * HOUR;                 // AeroAPI lists flights about two days ahead
    if (t - target > 18 * HOUR) return null;                               // never found, and long gone
    return t + (target - t > 24 * HOUR ? 6 * HOUR : HOUR);
  }
  if (phase === 'landed') return t + 15 * MIN;
  if (phase === 'in-air' || phase === 'left-gate' || phase === 'diverted') {
    const lands = Date.parse(expectedIn(f) || '') || t + HOUR;
    if (t - lands > 6 * HOUR) return null;
    return t + (lands - t > HOUR ? 45 * MIN : 15 * MIN);
  }
  const until = Date.parse(expectedOut(f)) - t;
  if (until < -12 * HOUR) return null;
  if (until <= 2 * HOUR) return t + 15 * MIN;
  if (until <= 6 * HOUR) return t + 30 * MIN;
  if (until <= 24 * HOUR) return t + Math.max(15 * MIN, Math.min(3 * HOUR, until - 6 * HOUR));
  return t + Math.max(15 * MIN, Math.min(12 * HOUR, until - 24 * HOUR));
}

// ---------- Alerts ----------
// What changed since the last look that's worth a tap on the shoulder. `notified` remembers
// the delay we last told you about, so a wobble of a few minutes doesn't buzz again.
export function flightAlerts(prev, next, { id, call = null, prevCall = null, notified = {} } = {}) {
  const out = [], f = next, label = flightLabel(f?.ident || ''), to = f?.destination?.city || f?.destination?.code || '', tz = f?.origin?.tz;
  if (!f) return { alerts:out, notified };
  const was = prev || {}, note = { ...notified };
  const push = (key, title, body) => out.push({ kind:'flight', key:`flight:${id}:${key}`, title, body, url:'./#today' });
  if (f.cancelled && !was.cancelled) push('cancelled', `✈️ ${label} is cancelled`, `Your flight to ${to} on ${flightDay(scheduledOut(f), tz)} was cancelled. Check the ${f.airline || 'airline'} app to rebook.`);
  if (f.diverted && !was.diverted) push('diverted', `✈️ ${label} was diverted`, `Your flight to ${to} is landing somewhere else. The airline will share the plan.`);
  if (!f.cancelled && !f.out?.actual) {
    const delay = airlineDelay(f), told = note.delay || 0;
    if (delay >= 15 && Math.abs(delay - told) >= 15) { push(`delay:${delay}`, `✈️ ${label} delayed ${late(delay)}`, `Now leaving ${f.origin?.code || ''} around ${flightClock(expectedOut(f), tz)} (was ${flightClock(scheduledOut(f), tz)}).${f.gate?.origin ? ` Gate ${f.gate.origin}.` : ''}`); note.delay = delay; }
    else if (delay < 5 && told >= 15) { push(`ontime:${Date.parse(expectedOut(f))}`, `✈️ ${label} is back on time`, `Leaving ${f.origin?.code || ''} at ${flightClock(scheduledOut(f), tz)}.`); note.delay = 0; }
    if (was.gate?.origin && f.gate?.origin && was.gate.origin !== f.gate.origin) push(`gate:${f.gate.origin}`, `✈️ Gate change for ${label}`, `Now leaving from gate ${f.gate.origin}${f.terminal?.origin ? ` (terminal ${f.terminal.origin})` : ''}, not ${was.gate.origin}.`);
    if (call?.risk === 'high' && prevCall?.risk !== 'high' && !note.high) { push('risk-high', `✈️ ${label} may be delayed`, call.reasons.find(r => r.tone === 'bad' || r.tone === 'warn')?.text || 'Several things point to a delay.'); note.high = true; }
  }
  const landed = f.in?.actual || f.on?.actual;
  if (landed && !(was.in?.actual || was.on?.actual)) {
    const diff = minutesBetween(landed, f.in?.actual ? f.in.scheduled : f.on.scheduled), dtz = f.destination?.tz;
    push('landed', `✈️ ${label} landed in ${to}`, `${f.in?.actual ? 'At the gate' : 'Touched down'} at ${flightClock(landed, dtz)}${diff == null ? '' : diff >= 5 ? `, ${late(diff)} late` : diff <= -5 ? `, ${late(-diff)} early` : ', on time'}.${f.baggage ? ` Bags at carousel ${f.baggage}.` : ''}`);
  }
  return { alerts:out, notified:note };
}
// The "leave for the airport" nudge, 15–30 minutes before the leave-by time (the job runs every 15).
export function leaveAlert(record, settings, now = new Date()) {
  const f = record.status, leave = leaveBy(f, settings, record.leaveFrom, record.route); if (!leave) return null;
  const lead = (Date.parse(leave.at) - +now) / MIN; if (!(lead > 15 && lead <= 30)) return null;
  const tz = f.origin?.tz, delay = airlineDelay(f);
  return { kind:'flight', key:`flight:${record.id}:leave`, title:`Leave for the airport by ${flightClock(leave.at, tz)} 🚗`,
    body:`${flightLabel(f.ident)} to ${f.destination?.city || f.destination?.code} leaves ${f.origin.code} at ${flightClock(expectedOut(f), tz)}${delay >= 5 ? ` (${late(delay)} late)` : ', on time'}${f.gate?.origin ? ` · gate ${f.gate.origin}` : ''}. ${leaveText(leave, tz)}.`, url:'./#today' };
}

// ---------- Keeping score ----------
// Our last call made at least an hour before the scheduled departure, against what happened.
export function flightOutcome(record) {
  const f = record.status; if (!f || !(f.out?.actual || f.off?.actual) || f.cancelled) return null;
  const sched = Date.parse(scheduledOut(f)), actual = airlineDelay(f);
  const call = [...(record.calls || [])].filter(c => Date.parse(c.at) <= sched - HOUR && c.minutes != null && c.risk !== 'early').sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];
  if (!call) return { actual, called:null, hit:null };
  return { actual, called:call.minutes, risk:call.risk, at:call.at, hit:Math.abs(actual - call.minutes) <= 15 };
}
export function flightRecord(records) {
  const scored = (records || []).map(r => r.outcome).filter(o => o && o.hit != null);
  return { flights:scored.length, hits:scored.filter(o => o.hit).length };
}
