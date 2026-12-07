// Flights on Today, in Settings and in an event's details. The server (functions/flights.js)
// looks flights up and keeps `flights/{id}` up to date; this page reads them, shows our call
// (flight-model.js) and asks the server to add, check or stop tracking one. Flight numbers in
// the calendar are offered with a Track button (flight-spot.js); nothing is tracked unasked.
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { escapeHTML as esc } from './household-model.js';
import { renderHTML } from './dom.js';
import { showNotice, showView } from './household.js';
import { flightLabel, flightHeadline, flightPhase, flightClock, flightDay, leaveBy, RISK_LABEL, scheduledOut, expectedOut, scheduledIn, expectedIn, airlineDelay,
  flightRecord, FLIGHT_SETTINGS, flightCall, summarizeFlight, AIRLINES } from './flight-model.js';
import { spottedFlights, eventFlights } from './flight-spot.js';

const $ = id => document.getElementById(id);
const HOUR = 3600000, DISMISSED = 'hh_flight_dismissed';
const readList = key => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
const writeList = (key, list) => { try { localStorage.setItem(key, JSON.stringify(list.slice(-50))); } catch { /* optional */ } };
let call = null, demo = false, records = [], status = { configured:false, settings:FLIGHT_SETTINGS, usage:null }, getEvents = () => [], busy = new Set(), detailsEvent = null;
const message = e => e?.code === 'functions/not-found' ? 'Flights are still deploying. Try again in a few minutes.' : e?.message || 'Flights couldn’t be reached. Try again shortly.';
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
// "1:40 PM", or "1:40 PM CST" when the airport keeps a different clock from this phone.
function at(stamp, tz) {
  if (!stamp) return '—';
  const base = flightClock(stamp, tz);
  if (!tz || tz === deviceZone()) return base;
  const zone = new Intl.DateTimeFormat('en-US', { timeZone:tz, timeZoneName:'short' }).formatToParts(new Date(stamp)).find(p => p.type === 'timeZoneName')?.value;
  return zone ? `${base} ${zone}` : base;
}
const late = m => m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`;
const dateLabel = date => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' }); };

// Flights worth showing: not finished, or landed in the last six hours. Soonest first.
export function upcomingFlights(list, now = new Date()) {
  const when = r => Date.parse(expectedOut(r.status) || r.departs || `${r.date}T12:00:00Z`);
  return (list || []).filter(r => !r.done || (!!r.status && Date.parse(expectedIn(r.status) || 0) > +now - 6 * HOUR)).sort((a, b) => when(a) - when(b));
}
const tone = record => {
  const f = record.status, phase = flightPhase(f), risk = record.call?.risk;
  if (phase === 'cancelled' || phase === 'diverted') return 'bad';
  if (phase === 'arrived' || phase === 'landed') return 'good';
  if (risk === 'high' || airlineDelay(f) >= 45) return 'bad';
  if (risk === 'some' || airlineDelay(f) >= 15) return 'warn';
  return f ? 'good' : 'plain';
};
function problemText(record) {
  const target = Date.parse(record.departs || `${record.date}T12:00:00Z`);
  if (!record.status && target - Date.now() > 47 * HOUR) return `Tracking starts ${flightDay(new Date(target - 47 * HOUR).toISOString())}: FlightAware lists flights about two days ahead.`;
  return { 'no-key':'Waiting for a FlightAware key (Settings → Flights).', 'bad-key':'FlightAware turned down the key. Check it in Settings → Flights.', cap:'This month’s FlightAware lookups are used up (Settings → Flights).',
    'not-found':`FlightAware doesn’t list ${flightLabel(record.ident)} on ${dateLabel(record.date)} yet. If a partner airline flies it, track its own flight number.`, unavailable:'FlightAware didn’t answer last time. Trying again shortly.' }[record.problem] || 'Looking it up…';
}
// The problem, with a link to Settings → Flights when that's where it gets fixed.
const problemHTML = record => `${esc(problemText(record))}${['no-key', 'bad-key', 'cap'].includes(record.problem) ? ` <button type="button" class="text-link" data-open-setting="flightSettings">Open Flights settings</button>` : ''}`;
const airportLine = (a, gate, terminal) => [a?.city || a?.name, terminal ? `Terminal ${terminal}` : '', gate ? `Gate ${gate}` : ''].filter(Boolean).map(esc).join(' · ');
function timeRow(label, part, tz) {
  if (!part || !(part.scheduled || part.estimated || part.actual)) return '';
  const shown = part.actual || part.estimated, moved = shown && part.scheduled && Math.abs(Date.parse(shown) - Date.parse(part.scheduled)) >= 5 * 60000;
  return `<div><dt>${label}</dt><dd>${part.actual ? `<b>${esc(at(part.actual, tz))}</b> <small>actual</small>` : esc(at(part.estimated || part.scheduled, tz))}${moved ? ` <s>${esc(at(part.scheduled, tz))}</s>` : ''}</dd></div>`;
}
// One tracked flight.
export function flightCardHTML(record, { settings = FLIGHT_SETTINGS, now = new Date(), busy:working = false } = {}) {
  const f = record.status, id = esc(record.id), label = esc(flightLabel(record.ident)), airline = esc(f?.airline || AIRLINES[record.ident.slice(0, 2)]?.[0] || '');
  if (!f) return `<article class="flight" data-flight="${id}" data-tone="plain"><header class="flight-head"><div class="flight-name"><strong>✈️ ${label}</strong><span>${airline}${record.label ? ` · ${esc(record.label)}` : ''}</span></div><span class="flight-badge">${esc(dateLabel(record.date))}</span></header>
    <p class="flight-note">${problemHTML(record)}</p><div class="flight-actions"><button type="button" class="btn" data-flight-remove="${id}"${working ? ' disabled' : ''}>Stop tracking</button></div></article>`;
  const phase = flightPhase(f), tz = f.origin?.tz, dtz = f.destination?.tz, leave = leaveBy(f, settings), c = record.call, t = tone(record);
  const progress = phase === 'in-air' && Number.isFinite(f.progress) ? Math.max(4, Math.min(96, f.progress)) : phase === 'arrived' || phase === 'landed' ? 100 : 0;
  const callLine = c && c.risk !== 'final' && c.risk !== 'cancelled' ? `<div class="flight-call is-${esc(c.risk)}"><strong>Our call: ${esc(RISK_LABEL[c.risk] || '')}${c.minutes >= 10 && c.minutes > airlineDelay(f) + 5 ? ` · likely ~${esc(late(c.minutes))} late` : ''}</strong>
    <ul>${c.reasons.slice(0, 4).map(r => `<li class="is-${esc(r.tone)}"><span aria-hidden="true">${esc(r.icon)}</span> ${esc(r.text)}</li>`).join('')}</ul></div>` : '';
  const earlier = (record.calls || []).filter(x => x.risk !== 'early').slice(-5);
  return `<article class="flight" data-flight="${id}" data-tone="${t}">
    <header class="flight-head"><div class="flight-name"><strong>✈️ ${label}</strong><span>${airline}${record.label ? ` · ${esc(record.label)}` : ''}</span></div><span class="flight-badge is-${t}">${esc(flightHeadline(f))}</span></header>
    <div class="flight-legs">
      <div class="flight-leg"><span class="flight-code">${esc(f.origin?.code || '')}</span><span class="flight-time">${esc(at(expectedOut(f), tz))}</span><small>${airportLine(f.origin, f.gate?.origin, f.terminal?.origin)}</small></div>
      <div class="flight-path" aria-hidden="true"><i style="width:${progress}%"></i><span style="left:${progress}%">✈︎</span></div>
      <div class="flight-leg is-to"><span class="flight-code">${esc(f.destination?.code || '')}</span><span class="flight-time">${esc(at(expectedIn(f), dtz))}</span><small>${airportLine(f.destination, f.gate?.destination, f.terminal?.destination)}${f.baggage ? ` · Bags ${esc(f.baggage)}` : ''}</small></div>
    </div>
    ${leave && Date.parse(leave.at) > +now - HOUR ? `<p class="flight-leave">🚗 <strong>Leave by ${esc(at(leave.at, tz))}</strong> <small>${leave.drive} min drive + ${leave.airport} min at the airport${leave.adjusted ? ', using the airline’s new time' : ''}</small></p>` : ''}
    ${callLine}
    <details class="flight-more"><summary>Details</summary>
      <dl class="flight-times">${timeRow('Leaves the gate', f.out, tz)}${timeRow('Takes off', f.off, tz)}${timeRow('Lands', f.on, dtz)}${timeRow('At the gate', f.in, dtz)}</dl>
      ${f.aircraft || f.registration ? `<p class="tiny muted">Plane: ${esc([f.aircraft, f.registration].filter(Boolean).join(' · '))}${record.inbound ? ` · comes in as ${esc(flightLabel(record.inbound.ident))} from ${esc(record.inbound.origin?.code || '?')}` : ''}</p>` : ''}
      ${earlier.length > 1 ? `<p class="tiny muted">Our calls so far: ${earlier.map(x => `${esc(flightClock(x.at))} ${x.minutes >= 5 ? `+${x.minutes}m` : 'on time'}`).join(' → ')}</p>` : ''}
      ${record.outcome?.hit != null ? `<p class="tiny muted">${record.outcome.hit ? '🎯' : '🙈'} We said ${record.outcome.called >= 5 ? `about ${esc(late(record.outcome.called))} late` : 'on time'}; it left ${record.outcome.actual >= 5 ? `${esc(late(record.outcome.actual))} late` : 'on time'}.</p>` : ''}
      <p class="tiny muted">${record.checkedAt ? `Checked ${esc(flightClock(record.checkedAt))}` : 'Not checked yet'}${record.nextCheckAt && !record.done ? ` · next look about ${esc(flightClock(new Date(record.nextCheckAt).toISOString()))}` : ''}. Times are local to each airport. From FlightAware, the FAA and the Aviation Weather Center.</p>
      ${record.problem && record.problem !== 'not-found' ? `<p class="tiny flight-problem">${problemHTML(record)}</p>` : ''}
      <div class="flight-actions"><button type="button" class="btn" data-flight-refresh="${id}"${working ? ' disabled' : ''}>↻ Check now</button><button type="button" class="btn" data-flight-remove="${id}"${working ? ' disabled' : ''}>Stop tracking</button></div>
    </details></article>`;
}
// The whole Today card: tracked flights, then flights spotted in the calendar.
export function flightsPanelHTML({ flights = [], spotted = [], configured = false, settings = FLIGHT_SETTINGS, history = [], now = new Date(), working = new Set() } = {}) {
  const cards = flights.map(r => flightCardHTML(r, { settings, now, busy:working.has(r.id) })).join('');
  const spots = spotted.length ? `<div class="flight-spotted"><span class="flight-spotted-label">Spotted in your calendar</span>${spotted.map(s => `<div class="flight-spot"><span>✈️ <strong>${esc(flightLabel(s.ident))}</strong> · ${esc(dateLabel(s.date))}${s.title ? ` <small>${esc(s.title)}</small>` : ''}</span><span class="flight-spot-actions"><button type="button" class="btn btn-primary" data-flight-track="${esc(s.key)}"${working.has(s.key) ? ' disabled' : ''}>Track</button><button type="button" class="btn" data-flight-dismiss="${esc(s.key)}" aria-label="Not a flight to track">✕</button></span></div>`).join('')}${configured ? '' : '<p class="tiny muted">Add a FlightAware key in <button type="button" class="text-link" data-open-setting="flightSettings">Settings → Flights</button> and tracked flights start updating.</p>'}</div>` : '';
  const record = flightRecord(history);
  const score = record.flights ? `<p class="tiny muted flight-record">Our delay calls so far: within 15 minutes on ${record.hits} of ${record.flights} flight${record.flights === 1 ? '' : 's'}.</p>` : '';
  return cards + spots + (cards ? score : '');
}
export function flightSettingsHTML(s, { demo:preview = false, tracked = 0 } = {}) {
  const st = { ...FLIGHT_SETTINGS, ...(s?.settings || {}) };
  const fields = `<div class="flight-fields">
    <label class="field"><span>Home airport</span><input data-flight-setting="homeAirport" value="${esc(st.homeAirport)}" maxlength="3" autocapitalize="characters" /></label>
    <label class="field"><span>Drive to the airport (min)</span><input data-flight-setting="driveMinutes" type="number" min="0" max="240" value="${st.driveMinutes}" /></label>
    <label class="field"><span>At the airport before takeoff (min)</span><input data-flight-setting="airportMinutes" type="number" min="20" max="240" value="${st.airportMinutes}" /></label>
    <label class="field"><span>Monthly lookup cap</span><input data-flight-setting="cap" type="number" min="50" max="3000" step="50" value="${st.cap}" /></label>
  </div>`;
  if (preview) return `<p class="tiny muted">In the household app, the FlightAware key goes here. This preview shows sample flights on Today.</p>${fields}`;
  if (!s?.configured) return `<ol class="flight-steps"><li>Make a free <b>Personal</b> account at <a href="https://www.flightaware.com/aeroapi/portal/" target="_blank" rel="noopener">flightaware.com/aeroapi</a> (no monthly fee; the first $5 of lookups each month are free).</li><li>In the AeroAPI portal, open <b>API Keys</b> and copy your key.</li><li>Paste it here. It’s stored encrypted, for the whole household.</li></ol>
    <form class="connection-form" data-flight-key-form><label class="field"><span>AeroAPI key</span><input data-flight-key type="password" autocomplete="off" spellcheck="false" placeholder="Paste the key" /></label><button class="btn btn-primary" type="submit">Save key</button></form>`;
  const used = s.usage?.calls || 0, cap = s.usage?.cap || st.cap;
  return `<p><span class="status-badge connected">✓ FlightAware connected</span>${s.keyAddedAt ? ` <small class="muted">since ${esc(new Date(s.keyAddedAt).toLocaleDateString([], { month:'short', day:'numeric' }))}</small>` : ''}</p>
    <p class="tiny">Lookups this month: <b>${used}</b> of ${cap}${tracked ? ` · tracking ${tracked} flight${tracked === 1 ? '' : 's'}` : ''}</p><div class="flight-meter" role="presentation"><i style="width:${Math.min(100, Math.round(used / cap * 100))}%"></i></div>
    ${fields}<div class="connection-actions"><button type="button" class="btn btn-primary" data-flight-save>Save</button><button type="button" class="btn btn-danger" data-flight-forget>Remove key</button></div>
    <p class="tiny muted">Each check is one FlightAware lookup (two in the last five hours, for the plane coming in). Checks get closer together as departure nears: twice a day two days out, every 15 minutes in the last two hours.</p>`;
}
// The flight line in an event's details window.
export function detailsFlightHTML(found, tracked) {
  return found.slice(0, 2).map(f => {
    const record = tracked.find(r => r.ident === f.ident && r.date === f.date);
    if (record) return `<div class="details-flight-row"><span>✈️ <strong>${esc(flightLabel(f.ident))}</strong> · ${esc(record.status ? flightHeadline(record.status) : problemText(record))}${record.call && RISK_LABEL[record.call.risk] && record.call.risk !== 'final' ? ` · ${esc(RISK_LABEL[record.call.risk])}` : ''}</span><button type="button" class="text-link" data-flight-show="${esc(record.id)}">Show on Today →</button></div>`;
    return `<div class="details-flight-row"><span>✈️ <strong>${esc(flightLabel(f.ident))}</strong> on ${esc(dateLabel(f.date))}</span><button type="button" class="btn" data-flight-track-detail="${esc(`${f.ident}-${f.date}`)}">Track this flight</button></div>`;
  }).join('');
}

// ---------- Preview ----------
// Sample flights for ?demo=1: one this afternoon whose plane is running late, one later in the week.
export function sampleFlights(now = new Date()) {
  const out = new Date(Math.ceil((+now + 3 * HOUR) / (20 * 60000)) * 20 * 60000), iso = d => new Date(d).toISOString(), min = 60000;
  const airport = (code, city) => ({ code_iata:code, code_icao:`K${code}`, code_lid:code, timezone:'America/New_York', city });
  const raw = { ident_iata:'AA1234', fa_flight_id:'sample-1', operator_iata:'AA', aircraft_type:'A321', registration:'N123AA', inbound_fa_flight_id:'sample-0', status:'Scheduled',
    origin:airport('RIC', 'Richmond'), destination:airport('BOS', 'Boston'), scheduled_out:iso(out), estimated_out:iso(out), scheduled_off:iso(+out + 15 * min),
    scheduled_on:iso(+out + 95 * min), scheduled_in:iso(+out + 105 * min), estimated_in:iso(+out + 105 * min), gate_origin:'B4', terminal_destination:'B' };
  const inbound = summarizeFlight({ ident_iata:'AA552', fa_flight_id:'sample-0', operator_iata:'AA', aircraft_type:'A321', origin:airport('CLT', 'Charlotte'), destination:airport('RIC', 'Richmond'),
    scheduled_in:iso(+out - 60 * min), estimated_in:iso(+out - 10 * min), off:null });
  const status = summarizeFlight(raw), airports = { origin:{ code:'RIC', none:true }, destination:{ code:'BOS', none:false, arrivalDelay:{ min:15, max:30, avg:null, reason:'Wind' } } };
  const weather = { origin:{ level:0, reasons:[] }, destination:{ level:1, reasons:['gusts to 32 mph'] } };
  const callNow = flightCall({ flight:status, inbound, airports, weather, now });
  const back = new Date(+now + 4 * 24 * HOUR), date = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return [
    { id:`aa1234-${date(out)}`, ident:'AA1234', date:date(out), label:'Boston trip', status, inbound, airports, weather, call:callNow,
      calls:[{ at:iso(+now - 3 * HOUR), minutes:0, risk:'low' }, { at:iso(+now - 30 * min), minutes:callNow.minutes, risk:callNow.risk }], checkedAt:iso(+now - 6 * min), nextCheckAt:+now + 24 * min, done:false },
    { id:`aa2231-${date(back)}`, ident:'AA2231', date:date(back), label:'Home again', status:null, calls:[], done:false, problem:null },
    { id:'aa880-sample', ident:'AA880', date:'2026-11-02', done:true, status:{ ...status, ident:'AA880' }, outcome:{ actual:12, called:10, hit:true } }
  ];
}

// ---------- Wiring ----------
function trackedOnly(list) { return list.filter(r => !r.id.endsWith('-sample')); }
function render() {
  const now = new Date(), up = upcomingFlights(trackedOnly(records), now);
  const spotted = spottedFlights(getEvents(), { now, tracked:records, dismissed:readList(DISMISSED) });
  const panel = $('flightsPanel'), card = $('flightsCard');
  if (panel) renderHTML(panel, flightsPanelHTML({ flights:up, spotted, configured:status.configured || demo, settings:status.settings, history:records, now, working:busy }));
  if (card) card.hidden = !up.length && !spotted.length;
  const settingsPanel = $('flightSettingsPanel');
  if (settingsPanel && !settingsPanel.contains(document.activeElement)) renderHTML(settingsPanel, flightSettingsHTML(status, { demo, tracked:up.length }));
  if (detailsEvent) renderDetails();
  window.dispatchEvent(new CustomEvent('hh:flights', { detail:{ flights:up, settings:status.settings } }));
}
function renderDetails() {
  const box = $('detailsFlight'); if (!box) return;
  const found = detailsEvent ? eventFlights(detailsEvent) : [];
  box.hidden = !found.length; renderHTML(box, found.length ? detailsFlightHTML(found, records) : '');
}
async function run(key, work, done) {
  if (busy.has(key)) return; busy.add(key); render();
  try { const result = await work(); done?.(result); }
  catch (error) { showNotice(message(error)); }
  finally { busy.delete(key); render(); }
}
async function track(f) {
  const key = `${f.ident}-${f.date}`;
  if (demo) { records = [...records.filter(r => r.id !== key.toLowerCase()), { id:key.toLowerCase(), ident:f.ident, date:f.date, departs:f.departs || null, label:f.title || '', status:null, calls:[], done:false, problem:null }]; render(); showNotice(`Tracking ✈️ ${flightLabel(f.ident)} (preview)`); return; }
  await run(key, () => call({ action:'add', ident:f.ident, date:f.date, departs:f.departs || null, label:(f.note || f.title || '').slice(0, 80), source:f.eventId ? { eventId:f.eventId, title:f.title || '' } : null }), result => {
    if (result?.data?.flight) { records = [...records.filter(r => r.id !== result.data.flight.id), result.data.flight]; showNotice(`Tracking ✈️ ${flightLabel(f.ident)}`); }
  });
}
async function loadStatus() {
  if (demo || !call) return;
  try { status = (await call({ action:'status' })).data; } catch { /* the card still works from Firestore */ }
  render();
}
function settingsInput(root) {
  const read = name => root.querySelector(`[data-flight-setting="${name}"]`)?.value;
  return { homeAirport:read('homeAirport'), driveMinutes:Number(read('driveMinutes')), airportMinutes:Number(read('airportMinutes')), cap:Number(read('cap')) };
}
export function initFlights(app, { demo:preview = false, store = null, getEvents:events = () => [] } = {}) {
  demo = preview; getEvents = events;
  call = !demo && app ? httpsCallable(getFunctions(app, config.functionsRegion), 'flights', { timeout:90000 }) : null;
  if (demo) { records = sampleFlights(); status = { configured:true, settings:FLIGHT_SETTINGS, usage:{ calls:37, cap:400 } }; }
  store?.subscribe(list => { if (list) { records = list; render(); } });
  $('flightsPanel')?.addEventListener('click', event => {
    const el = event.target.closest('[data-flight-track],[data-flight-dismiss],[data-flight-refresh],[data-flight-remove]'); if (!el) return;
    if (el.dataset.flightTrack) { const f = spottedFlights(getEvents(), { tracked:records, dismissed:readList(DISMISSED) }).find(s => s.key === el.dataset.flightTrack); if (f) track(f); }
    else if (el.dataset.flightDismiss) { writeList(DISMISSED, [...readList(DISMISSED), el.dataset.flightDismiss]); render(); }
    else if (el.dataset.flightRefresh) {
      const id = el.dataset.flightRefresh;
      if (demo) { showNotice('Checked just now (preview).'); return; }
      run(id, () => call({ action:'refresh', id }), result => { if (result?.data?.flight) records = records.map(r => r.id === id ? result.data.flight : r); if (result?.data?.fresh) showNotice('Checked a few minutes ago; that’s the latest.'); });
    } else if (el.dataset.flightRemove) {
      const id = el.dataset.flightRemove;
      if (demo) { records = records.filter(r => r.id !== id); render(); return; }
      run(id, () => call({ action:'remove', id }), () => { records = records.filter(r => r.id !== id); showNotice('Stopped tracking that flight.'); });
    }
  });
  const settings = $('flightSettingsPanel');
  settings?.addEventListener('submit', event => {
    if (!event.target.closest('[data-flight-key-form]')) return; event.preventDefault();
    const input = settings.querySelector('[data-flight-key]'), key = input?.value.trim(); if (!key) return;
    run('key', () => call({ action:'saveKey', key }), result => { status = result.data; input.value = ''; showNotice('FlightAware is connected ✈️'); });
  });
  settings?.addEventListener('click', event => {
    if (event.target.closest('[data-flight-save]')) {
      if (demo) { showNotice('Saved (preview).'); return; }
      run('settings', () => call({ action:'settings', settings:settingsInput(settings) }), result => { status = result.data; showNotice('Flight settings saved.'); document.activeElement?.blur(); });
    } else if (event.target.closest('[data-flight-forget]')) run('key', () => call({ action:'removeKey' }), result => { status = result.data; showNotice('FlightAware key removed.'); });
  });
  // An event's details window: offer to track a flight number in it, or show how it's doing.
  window.addEventListener('hh:details', event => { detailsEvent = event.detail || null; renderDetails(); });
  $('detailsFlight')?.addEventListener('click', event => {
    const trackBtn = event.target.closest('[data-flight-track-detail]'), show = event.target.closest('[data-flight-show]');
    if (trackBtn) { const f = eventFlights(detailsEvent).find(x => `${x.ident}-${x.date}` === trackBtn.dataset.flightTrackDetail); if (f) track(f); }
    if (show) { document.getElementById('detailsClose')?.click(); showView('today'); requestAnimationFrame(() => document.querySelector(`[data-flight="${show.dataset.flightShow.replace(/[^a-z0-9-]/g, '')}"]`)?.scrollIntoView({ behavior:'smooth', block:'center' })); }
  });
  // "track AA 1234 Fri" in quick add.
  window.addEventListener('hh:flight-add', event => { if (event.detail) track(event.detail); });
  window.addEventListener('hh:events', () => render());
  setInterval(() => { if (document.visibilityState === 'visible') render(); }, 60000);
  render(); loadStatus();
}
