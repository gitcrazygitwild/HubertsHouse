// Flights on Today, in Settings and in an event's details. The server (functions/flights.js)
// looks flights up and keeps `flights/{id}` up to date; this page reads them, shows our call
// (flight-model.js) and asks the server to add, check or stop tracking one. Flight numbers in
// the calendar are offered with a Track button (flight-spot.js); nothing is tracked unasked.
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { escapeHTML as esc } from './household-model.js';
import { renderHTML } from './dom.js';
import { showNotice, showView } from './household.js';
import { flightLabel, flightHeadline, flightPhase, flightClock, flightDay, leaveBy, leaveText, departurePlace, RISK_LABEL, scheduledOut, expectedOut, scheduledIn, expectedIn, airlineDelay,
  flightRecord, FLIGHT_SETTINGS, MAX_PLACES, MAPS_CAP, flightCall, summarizeFlight, AIRLINES, routePlan, busyTravel, trafficText } from './flight-model.js';
import { spottedFlights, eventFlights } from './flight-spot.js';
import { addressBoxHTML, addressValue, addressQuery, wireAddressBoxes } from './address-search.js';

const $ = id => document.getElementById(id);
const HOUR = 3600000, DISMISSED = 'hh_flight_dismissed';
const readList = key => { try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; } };
const writeList = (key, list) => { try { localStorage.setItem(key, JSON.stringify(list.slice(-50))); } catch { /* optional */ } };
let call = null, demo = false, records = [], status = { configured:false, settings:FLIGHT_SETTINGS, usage:null }, getEvents = () => [], busy = new Set(), detailsEvent = null, editing = null, glow = null;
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
// Why a drive with traffic couldn't be worked out (the flight's routeProblem).
const ROUTE_TROUBLE = { 'maps-off':'Google Maps isn’t switched on yet (Settings → Flights)', 'maps-denied':'Google Maps turned the request down (Settings → Flights)',
  'maps-cap':'this month’s Google Maps lookups are used up', 'no-route':'Google Maps couldn’t find a drive from there', unavailable:'Google Maps didn’t answer; trying again soon' };
const routeTrouble = record => ROUTE_TROUBLE[record.routeProblem] || '';
// "Leaving from" for one flight: where you start (an address from the search, or just a name
// and minutes), the drive and the time at the airport. Opens under the leave-by line (hidden
// until asked); saving can also remember it for every flight from that airport (Settings →
// Flights → Other airports). With an address the drive is worked out with traffic.
function leaveFromFormHTML(record, settings, { open = false, working = false } = {}) {
  const s = { ...FLIGHT_SETTINGS, ...(settings || {}) }, id = esc(record.id), code = record.status?.origin?.code || '';
  const own = record.leaveFrom || null, usual = code ? departurePlace(code, s) : null, now = departurePlace(code, s, own) || { name:'', drive:null, airport:s.airportMinutes };
  const remember = code && code !== s.homeAirport ? `<label class="flight-from-remember"><input type="checkbox" data-from-remember /> Use for every flight from ${esc(code)}</label>` : '';
  const back = own ? `<button type="button" class="btn" data-flight-from-reset="${id}"${working ? ' disabled' : ''}>${usual ? `Back to ${esc(usual.source === 'home' ? 'home' : usual.name || code)}` : 'Clear'}</button>` : '';
  return `<form class="flight-from" data-flight-from-form="${id}"${open ? '' : ' hidden'}>
    ${addressBoxHTML({ key:`from-${record.id}`, label:'Leaving from', placeId:now.placeId || '', address:now.address || '', placeholder:'Search an address, hotel or place' })}
    <div class="flight-fields">
      <label class="field"><span>Call it</span><input data-from-name maxlength="40" value="${esc(now.name)}" placeholder="${now.source === 'home' ? 'Home' : 'Mom & Dad’s'}" /></label>
      <label class="field"><span>Drive (min)</span><input data-from-drive type="number" inputmode="numeric" min="0" max="480" value="${esc(now.drive ?? '')}" placeholder="${now.placeId ? 'Auto' : ''}" /></label>
      <label class="field"><span>At the airport (min)</span><input data-from-airport type="number" inputmode="numeric" min="20" max="240" value="${esc(now.airport)}" /></label>
    </div>
    <p class="tiny muted flight-from-hint">Pick an address and the drive${code ? ` to ${esc(code)}` : ''} is worked out with traffic for that day and time. Minutes typed are used only if it can’t be.</p>${remember}
    <div class="flight-actions"><button type="submit" class="btn btn-primary"${working ? ' disabled' : ''}>Save</button>${back}<button type="button" class="btn" data-flight-from-cancel="${id}">Cancel</button></div>
  </form>`;
}
// One tracked flight.
export function flightCardHTML(record, { settings = FLIGHT_SETTINGS, now = new Date(), busy:working = false, editing:open = false } = {}) {
  const f = record.status, id = esc(record.id), label = esc(flightLabel(record.ident)), airline = esc(f?.airline || AIRLINES[record.ident.slice(0, 2)]?.[0] || '');
  const form = leaveFromFormHTML(record, settings, { open, working });
  if (!f) {
    // FlightAware doesn't list it yet, so the airport isn't known: say where you're starting from ahead of time.
    const own = record.leaveFrom, ownAirport = own?.airportMinutes ?? settings?.airportMinutes ?? FLIGHT_SETTINGS.airportMinutes;
    const ownText = own?.placeId ? `drive worked out with traffic once FlightAware lists the flight + ${ownAirport} min at the airport` : leaveText({ drive:own?.driveMinutes, airport:ownAirport, from:null });
    const ownLine = own ? `🚗 Leaving from <strong>${esc(own.name || own.address || 'somewhere else')}</strong> <small>${esc(ownText)}</small> <button type="button" class="text-link" data-flight-from-edit="${id}">Change</button>`
      : `🚗 <button type="button" class="text-link" data-flight-from-edit="${id}">Not leaving from home?</button>`;
    return `<article class="flight" data-flight="${id}" data-tone="plain"><header class="flight-head"><div class="flight-name"><strong>✈️ ${label}</strong><span>${airline}${record.label ? ` · ${esc(record.label)}` : ''}</span></div><span class="flight-badge">${esc(dateLabel(record.date))}</span></header>
    <p class="flight-note">${problemHTML(record)}</p><p class="flight-leave">${ownLine}</p>${form}<div class="flight-actions"><button type="button" class="btn" data-flight-remove="${id}"${working ? ' disabled' : ''}>Stop tracking</button></div></article>`;
  }
  const phase = flightPhase(f), tz = f.origin?.tz, dtz = f.destination?.tz, leave = leaveBy(f, settings, record.leaveFrom, record.route), c = record.call, t = tone(record);
  const ahead = phase === 'scheduled' && !f.cancelled && Date.parse(expectedOut(f)) > +now;
  const place = departurePlace(f.origin?.code, settings, record.leaveFrom, record.route), trouble = place?.placeId && !place.traffic ? routeTrouble(record) : '';
  const change = `<button type="button" class="text-link" data-flight-from-edit="${id}">Change</button>`;
  const leaveLine = leave && Date.parse(leave.at) > +now - HOUR ? `<p class="flight-leave">🚗 <strong>Leave by ${esc(at(leave.at, tz))}</strong> <small>${esc(leaveText(leave, tz))}${leave.adjusted ? ', using the airline’s new time' : ''}${trouble ? ` · traffic not checked: ${esc(trouble)}` : ''}</small> ${change}</p>${form}`
    : !leave && ahead && place?.placeId ? `<p class="flight-leave">🚗 ${trouble ? `Couldn’t work out the drive from <strong>${esc(place.name || place.address)}</strong> <small>${esc(trouble)}; add the minutes to use meanwhile</small>` : `Working out the drive from <strong>${esc(place.name || place.address)}</strong> with traffic…`} ${change}</p>${form}`
    : !leave && ahead ? `<p class="flight-leave">🚗 <button type="button" class="text-link" data-flight-from-edit="${id}">Set your drive to ${esc(f.origin?.code || 'the airport')}</button> <small>for a leave-by time</small></p>${form}` : '';
  const route = place?.traffic, routeNote = route ? `<p class="tiny muted">Drive from ${esc(place.name || place.address || 'home')}: ${route.minutes} min ${route.live ? 'with today’s traffic' : `with traffic for ${esc(flightDay(route.departAt, tz))}, ${esc(at(route.departAt, tz))}`}${route.typical ? ` (${route.typical} min with none)` : ''}${route.miles ? `, ${route.miles} mi` : ''}${route.busy ? `, cautious for ${esc(route.busy)}` : ''}. From Google Maps, checked ${esc(flightClock(route.checkedAt))}.</p>` : '';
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
    ${leaveLine}
    ${callLine}
    <details class="flight-more"><summary>Details</summary>
      <dl class="flight-times">${timeRow('Leaves the gate', f.out, tz)}${timeRow('Takes off', f.off, tz)}${timeRow('Lands', f.on, dtz)}${timeRow('At the gate', f.in, dtz)}</dl>
      ${routeNote}
      ${f.aircraft || f.registration ? `<p class="tiny muted">Plane: ${esc([f.aircraft, f.registration].filter(Boolean).join(' · '))}${record.inbound ? ` · comes in as ${esc(flightLabel(record.inbound.ident))} from ${esc(record.inbound.origin?.code || '?')}` : ''}</p>` : ''}
      ${earlier.length > 1 ? `<p class="tiny muted">Our calls so far: ${earlier.map(x => `${esc(flightClock(x.at))} ${x.minutes >= 5 ? `+${x.minutes}m` : 'on time'}`).join(' → ')}</p>` : ''}
      ${record.outcome?.hit != null ? `<p class="tiny muted">${record.outcome.hit ? '🎯' : '🙈'} We said ${record.outcome.called >= 5 ? `about ${esc(late(record.outcome.called))} late` : 'on time'}; it left ${record.outcome.actual >= 5 ? `${esc(late(record.outcome.actual))} late` : 'on time'}.</p>` : ''}
      <p class="tiny muted">${record.checkedAt ? `Checked ${esc(flightClock(record.checkedAt))}` : 'Not checked yet'}${record.nextCheckAt && !record.done ? ` · next look about ${esc(flightClock(new Date(record.nextCheckAt).toISOString()))}` : ''}. Times are local to each airport. From FlightAware, the FAA and the Aviation Weather Center.</p>
      ${record.problem && record.problem !== 'not-found' ? `<p class="tiny flight-problem">${problemHTML(record)}</p>` : ''}
      <div class="flight-actions"><button type="button" class="btn" data-flight-refresh="${id}"${working ? ' disabled' : ''}>↻ Check now</button><button type="button" class="btn" data-flight-remove="${id}"${working ? ' disabled' : ''}>Stop tracking</button></div>
    </details></article>`;
}
// The whole Today card: tracked flights, then flights spotted in the calendar.
export function flightsPanelHTML({ flights = [], spotted = [], configured = false, settings = FLIGHT_SETTINGS, history = [], now = new Date(), working = new Set(), editing = null, glow = null } = {}) {
  const cards = flights.map(r => { const html = flightCardHTML(r, { settings, now, busy:working.has(r.id), editing:editing === r.id }); return r.id === glow ? html.replace('<article class="flight"', '<article class="flight is-new"') : html; }).join('');
  const spots = spotted.length ? `<div class="flight-spotted"><span class="flight-spotted-label">Spotted in your calendar</span>${spotted.map(s => `<div class="flight-spot"><span>✈️ <strong>${esc(flightLabel(s.ident))}</strong> · ${esc(dateLabel(s.date))}${s.title ? ` <small>${esc(s.title)}</small>` : ''}</span><span class="flight-spot-actions"><button type="button" class="btn btn-primary" data-flight-track="${esc(s.key)}"${working.has(s.key) ? ' disabled' : ''}>Track</button><button type="button" class="btn" data-flight-dismiss="${esc(s.key)}" aria-label="Not a flight to track">✕</button></span></div>`).join('')}${configured ? '' : '<p class="tiny muted">Add a FlightAware key in <button type="button" class="text-link" data-open-setting="flightSettings">Settings → Flights</button> and tracked flights start updating.</p>'}</div>` : '';
  const record = flightRecord(history);
  const score = record.flights ? `<p class="tiny muted flight-record">Our delay calls so far: within 15 minutes on ${record.hits} of ${record.flights} flight${record.flights === 1 ? '' : 's'}.</p>` : '';
  return cards + spots + (cards ? score : '');
}
export function flightSettingsHTML(s, { demo:preview = false, tracked = 0 } = {}) {
  const st = { ...FLIGHT_SETTINGS, ...(s?.settings || {}) };
  // Google Maps (addresses, drives with traffic): this month's use, and how to switch it on if it isn't.
  const maps = s?.maps, mapsLine = `<p class="tiny muted flight-maps">${maps?.problem === 'maps-off' || maps?.problem === 'maps-denied'
    ? `⚠️ Drive times with traffic need Google Maps switched on once. In Google Cloud Shell, run <code>gcloud services enable places.googleapis.com routes.googleapis.com --project huberts-house</code>.`
    : `Addresses and drives with traffic come from Google Maps${maps ? `: ${maps.calls} of ${maps.cap || MAPS_CAP} lookups this month` : ''}.`}</p>`;
  const home = `<div class="flight-home-address">${addressBoxHTML({ key:'flight-home', label:'Home address (for drives with traffic)', placeId:st.homePlace?.placeId || '', address:st.homePlace?.address || '', placeholder:'Search your street address' })}
    ${st.homePlace ? '<button type="button" class="text-link" data-flight-home-clear>Clear</button>' : ''}</div>`;
  const fields = `${home}<div class="flight-fields">
    <label class="field"><span>Home airport</span><input data-flight-setting="homeAirport" value="${esc(st.homeAirport)}" maxlength="3" autocapitalize="characters" /></label>
    <label class="field"><span>Drive to the airport (min)${st.homePlace ? ' if traffic can’t be checked' : ''}</span><input data-flight-setting="driveMinutes" type="number" min="0" max="240" value="${st.driveMinutes}" /></label>
    <label class="field"><span>At the airport before takeoff (min)</span><input data-flight-setting="airportMinutes" type="number" min="20" max="240" value="${st.airportMinutes}" /></label>
    <label class="field"><span>Monthly lookup cap</span><input data-flight-setting="cap" type="number" min="50" max="3000" step="50" value="${st.cap}" /></label>
  </div>`;
  // Other airports, each with where you leave from (Mom & Dad’s for DCA).
  const places = st.places || [];
  const placeList = places.length ? `<ul class="flight-place-list">${places.map(p => `<li><span><strong>${esc(p.airport)}</strong>${p.name || p.address ? ` from ${esc(p.name || p.address)}` : ''} <small>${p.placeId ? `${p.address && p.name ? `${esc(p.address)} · ` : ''}drive with traffic${p.driveMinutes != null ? ` (else ${p.driveMinutes} min)` : ''}` : `${p.driveMinutes} min drive`} + ${p.airportMinutes ?? st.airportMinutes} min at the airport</small></span><button type="button" class="btn" data-flight-place-remove="${esc(p.airport)}" aria-label="Remove ${esc(p.airport)}">✕</button></li>`).join('')}</ul>` : '';
  const placesPart = `<div class="flight-places"><h3>Other airports you fly from</h3>
    <p class="tiny muted">For trips that start somewhere else, like Mom & Dad’s near DCA: flights from these airports get their leave-by time from this place. Pick its address and the drive is worked out with traffic for each flight’s day and time. Any one flight can have its own too: tap Change under Leave by on Today.</p>
    ${placeList}${places.length < MAX_PLACES ? `<form class="flight-fields flight-place-form" data-flight-place-form>
      ${addressBoxHTML({ key:'flight-place', label:'Leaving from', placeholder:'Search an address or place' })}
      <label class="field"><span>Airport</span><input data-place="airport" maxlength="3" autocapitalize="characters" placeholder="DCA" required /></label>
      <label class="field"><span>Call it</span><input data-place="name" maxlength="40" placeholder="Mom & Dad’s" /></label>
      <label class="field"><span>Drive to the airport (min)</span><input data-place="driveMinutes" type="number" inputmode="numeric" min="0" max="480" placeholder="Auto with an address" /></label>
      <label class="field"><span>At the airport before takeoff (min)</span><input data-place="airportMinutes" type="number" inputmode="numeric" min="20" max="240" placeholder="${st.airportMinutes}" /></label>
      <div class="flight-place-add"><button type="submit" class="btn">Add airport</button></div>
    </form>` : ''}</div>`;
  if (preview) return `<p class="tiny muted">In the household app, the FlightAware key goes here. This preview shows sample flights on Today.</p>${fields}${mapsLine}${placesPart}`;
  if (!s?.configured) return `<ol class="flight-steps"><li>Make a free <b>Personal</b> account at <a href="https://www.flightaware.com/aeroapi/portal/" target="_blank" rel="noopener">flightaware.com/aeroapi</a> (no monthly fee; the first $5 of lookups each month are free).</li><li>In the AeroAPI portal, open <b>API Keys</b> and copy your key.</li><li>Paste it here. It’s stored encrypted, for the whole household.</li></ol>
    <form class="connection-form" data-flight-key-form><label class="field"><span>AeroAPI key</span><input data-flight-key type="password" autocomplete="off" spellcheck="false" placeholder="Paste the key" /></label><button class="btn btn-primary" type="submit">Save key</button></form>`;
  const used = s.usage?.calls || 0, cap = s.usage?.cap || st.cap;
  return `<p><span class="status-badge connected">✓ FlightAware connected</span>${s.keyAddedAt ? ` <small class="muted">since ${esc(new Date(s.keyAddedAt).toLocaleDateString([], { month:'short', day:'numeric' }))}</small>` : ''}</p>
    <p class="tiny">Lookups this month: <b>${used}</b> of ${cap}${tracked ? ` · tracking ${tracked} flight${tracked === 1 ? '' : 's'}` : ''}</p><div class="flight-meter" role="presentation"><i style="width:${Math.min(100, Math.round(used / cap * 100))}%"></i></div>
    ${fields}${mapsLine}<div class="connection-actions"><button type="button" class="btn btn-primary" data-flight-save>Save</button><button type="button" class="btn btn-danger" data-flight-forget>Remove key</button></div>
    <p class="tiny muted">Each check is one FlightAware lookup (two in the last five hours, for the plane coming in). Checks get closer together as departure nears: twice a day two days out, every 15 minutes in the last two hours.</p>
    ${placesPart}`;
}
// The flight line in an event's details window.
export function detailsFlightHTML(found, tracked, settings = FLIGHT_SETTINGS, now = new Date()) {
  return found.slice(0, 2).map(f => {
    const record = tracked.find(r => r.ident === f.ident && r.date === f.date);
    const leave = record?.status && flightPhase(record.status) === 'scheduled' ? leaveBy(record.status, settings, record.leaveFrom, record.route) : null;
    const leaveLine = leave && Date.parse(leave.at) > +now - HOUR ? ` · leave by ${esc(at(leave.at, record.status.origin?.tz))}${leave.from ? ` from ${esc(leave.from)}` : ''}` : '';
    if (record) return `<div class="details-flight-row"><span>✈️ <strong>${esc(flightLabel(f.ident))}</strong> · ${esc(record.status ? flightHeadline(record.status) : problemText(record))}${leaveLine}${record.call && RISK_LABEL[record.call.risk] && record.call.risk !== 'final' ? ` · ${esc(RISK_LABEL[record.call.risk])}` : ''}</span><button type="button" class="text-link" data-flight-show="${esc(record.id)}">Show on Today →</button></div>`;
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
    { id:`aa2231-${date(back)}`, ident:'AA2231', date:date(back), label:'Home again', status:null, calls:[], done:false, problem:null, leaveFrom:{ name:'the hotel', driveMinutes:30, airportMinutes:null } },
    { id:'aa880-sample', ident:'AA880', date:'2026-11-02', done:true, status:{ ...status, ident:'AA880' }, outcome:{ actual:12, called:10, hit:true } }
  ];
}

// Preview stand-ins for Google Maps: a few places to find, and a made-up drive that's longer
// at rush hour and in the busy holiday weeks (the real one comes from the server).
const DEMO_PLACES = [
  { placeId:'demo-hyatt-jax', name:'Hyatt Regency Jacksonville Riverfront', detail:'East Coast Drive, Jacksonville, FL, USA' },
  { placeId:'demo-jax-beach', name:'Jacksonville Beach Pier', detail:'1st Street North, Jacksonville Beach, FL, USA' },
  { placeId:'demo-omni-dc', name:'Omni Shoreham Hotel', detail:'Calvert Street Northwest, Washington, DC, USA' },
  { placeId:'demo-union-stn', name:'Union Station', detail:'Massachusetts Avenue Northeast, Washington, DC, USA' },
  { placeId:'demo-carytown', name:'Carytown', detail:'West Cary Street, Richmond, VA, USA' }
].map(p => ({ ...p, address:`${p.name}, ${p.detail}` }));
export const DEMO_HOME = { name:'', placeId:'demo-home-fan', address:'Monument Avenue, Richmond, VA, USA' };
export function demoSearch(query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const hits = DEMO_PLACES.filter(p => words.every(w => p.address.toLowerCase().includes(w)));
  if (hits.length) return hits;
  const name = String(query).trim().slice(0, 60), slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30);
  return [{ placeId:`demo-${slug}-ric`, name, detail:'Richmond, VA, USA', address:`${name}, Richmond, VA, USA` }, { placeId:`demo-${slug}-dc`, name, detail:'Arlington, VA, USA', address:`${name}, Arlington, VA, USA` }];
}
export function demoRoute(record, settings, now = new Date()) {
  const plan = routePlan(record, settings, now, { force:true }); if (!plan) return record;
  const seed = [...plan.placeId].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 997, 7), typical = 16 + seed % 28;
  const local = new Date(plan.departAt), hour = local.getHours(), weekday = local.getDay() % 6 !== 0;
  const minutes = Math.round(typical * (weekday && ((hour >= 7 && hour < 9) || (hour >= 16 && hour < 18)) ? 1.45 : weekday ? 1.15 : 1.05) * (plan.busy ? 1.25 : 1));
  const departAt = new Date(plan.base - (plan.airportMinutes + minutes) * 60000).toISOString();
  return { ...record, route:{ key:plan.key, minutes, typical, miles:Math.round(typical * 0.6 * 10) / 10, departAt, busy:busyTravel(Date.parse(departAt), record.status?.origin?.tz), live:plan.live, model:plan.model, checkedAt:now.toISOString(), count:1 }, routeProblem:null };
}

// ---------- Wiring ----------
function trackedOnly(list) { return list.filter(r => !r.id.endsWith('-sample')); }
// The places the address search offers before Google's: home, saved airports, other flights'.
function savedPlaces() {
  const st = { ...FLIGHT_SETTINGS, ...(status.settings || {}) }, seen = new Set(), out = [];
  const add = (placeId, address, name, detail) => { if (placeId && !seen.has(placeId)) { seen.add(placeId); out.push({ placeId, address:address || name, name:name || address, detail }); } };
  if (st.homePlace?.placeId) add(st.homePlace.placeId, st.homePlace.address, 'Home', st.homePlace.address);
  for (const p of st.places || []) add(p.placeId, p.address, p.name || p.address, `${p.address || ''} · for ${p.airport}`);
  for (const r of records) add(r.leaveFrom?.placeId, r.leaveFrom?.address, r.leaveFrom?.name || r.leaveFrom?.address, r.leaveFrom?.address);
  return out;
}
async function searchPlaces(query, session) {
  if (demo) return demoSearch(query);
  try { return (await call({ action:'placeSearch', query, session })).data?.suggestions || []; }
  catch (error) { throw new Error(message(error)); }
}
// A pick fills "Call it" (unless you've typed your own) and turns the minutes box into a fallback.
function fillFromPick(form, detail, nameSelector, driveSelector) {
  const name = form?.querySelector(nameSelector), drive = form?.querySelector(driveSelector);
  if (name && (!name.value.trim() || name.value === name.dataset.auto)) { name.value = (detail.name || '').slice(0, 40); name.dataset.auto = name.value; }
  if (drive && !drive.dataset.typed) drive.value = '';   // minutes left from before were for somewhere else
  drive?.setAttribute('placeholder', 'Auto');
}
// Minutes typed by hand stay when an address is picked.
const markTyped = event => { if (event.target.matches?.('[data-from-drive],[data-place="driveMinutes"]')) event.target.dataset.typed = '1'; };
function render() {
  const now = new Date(), up = upcomingFlights(trackedOnly(records), now);
  const spotted = spottedFlights(getEvents(), { now, tracked:records, dismissed:readList(DISMISSED) });
  const panel = $('flightsPanel'), card = $('flightsCard');
  // Not while someone is typing in a flight's "Leaving from" form.
  if (panel && !panel.querySelector('[data-flight-from-form]:not([hidden])')?.contains(document.activeElement)) renderHTML(panel, flightsPanelHTML({ flights:up, spotted, configured:status.configured || demo, settings:status.settings, history:records, now, working:busy, editing, glow:glow && glow.until > Date.now() ? glow.id : null }));
  if (card) card.hidden = !up.length && !spotted.length;
  const settingsPanel = $('flightSettingsPanel');
  if (settingsPanel && !settingsPanel.contains(document.activeElement)) renderHTML(settingsPanel, flightSettingsHTML(status, { demo, tracked:up.length }));
  if (detailsEvent) renderDetails();
  window.dispatchEvent(new CustomEvent('hh:flights', { detail:{ flights:up, settings:status.settings } }));
}
function renderDetails() {
  const box = $('detailsFlight'); if (!box) return;
  const found = detailsEvent ? eventFlights(detailsEvent) : [];
  box.hidden = !found.length; renderHTML(box, found.length ? detailsFlightHTML(found, records, status.settings) : '');
}
async function run(key, work, done) {
  if (busy.has(key)) return; busy.add(key); render();
  try { const result = await work(); done?.(result); }
  catch (error) { showNotice(message(error)); }
  finally { busy.delete(key); render(); }
}
// Today, scrolled to one flight, which glows for a moment (its card sits below Frankie's, so
// a flight tracked from quick add or an event would otherwise land out of sight).
export function showFlight(id) {
  const clean = String(id || '').replace(/[^a-z0-9-]/g, '');
  showView('today'); glow = { id:clean, until:Date.now() + 2500 }; render();
  requestAnimationFrame(() => document.querySelector(`[data-flight="${clean}"]`)?.scrollIntoView?.({ behavior:'smooth', block:'center' }));
}
// Tracks a flight. `go` takes you to it on Today; otherwise the notice offers to.
async function track(f, { go = false } = {}) {
  const key = `${f.ident}-${f.date}`;
  const done = id => { if (go) { showFlight(id); showNotice(`Tracking ✈️ ${flightLabel(f.ident)}${demo ? ' (preview)' : ''}`); } else showNotice(`Tracking ✈️ ${flightLabel(f.ident)}${demo ? ' (preview)' : ''}`, { label:'Show', run:() => showFlight(id) }); };
  if (demo) { records = [...records.filter(r => r.id !== key.toLowerCase()), { id:key.toLowerCase(), ident:f.ident, date:f.date, departs:f.departs || null, label:f.title || '', status:null, calls:[], done:false, problem:null }]; render(); done(key.toLowerCase()); return; }
  await run(key, () => call({ action:'add', ident:f.ident, date:f.date, departs:f.departs || null, label:(f.note || f.title || '').slice(0, 80), source:f.eventId ? { eventId:f.eventId, title:f.title || '' } : null }), result => {
    if (result?.data?.flight) { records = [...records.filter(r => r.id !== result.data.flight.id), result.data.flight]; render(); done(result.data.flight.id); }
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
// A number box: whole minutes, or null when it's left empty.
const minutesIn = input => { const v = String(input?.value ?? '').trim(); return v === '' ? null : Math.round(Number(v)); };
// Saves the household's other airports (the whole list).
function savePlaces(places, done) {
  if (demo) { status = { ...status, settings:{ ...status.settings, places } }; render(); done?.(); return; }
  run('places', () => call({ action:'settings', settings:{ places } }), result => { status = result.data; done?.(); });
}
// Home's address (null clears it). Saved as soon as it's picked; flights from home then get their drive with traffic.
function saveHome(spot) {
  const done = () => { document.activeElement?.blur(); render(); showNotice(spot ? `Home address saved: drives from home now use traffic${demo ? ' (preview)' : ''}.` : `Home address cleared${demo ? ' (preview)' : ''}.`); };
  if (demo) { status = { ...status, settings:{ ...status.settings, homePlace:spot ? { name:'', ...spot } : null } }; records = records.map(r => demoRoute(r, status.settings)); done(); return; }
  run('home', () => call({ action:'settings', settings:{ homePlace:spot } }), result => { status = result.data; done(); });
}
// Where you leave from for one flight (null: back to the usual).
function saveLeaveFrom(id, leaveFrom, remember = false) {
  const finish = (record, next) => { records = records.map(r => r.id === id ? record : r); if (next) status = next; editing = null; document.activeElement?.blur(); };
  // "Saved for this flight. 48 min drive with Fri 3:10 PM traffic."
  const said = (base, record) => { const leave = record?.status ? leaveBy(record.status, status.settings, record.leaveFrom, record.route) : null; return leave?.traffic ? `${base} ${leave.drive} min drive ${trafficText(leave.traffic, record.status.origin?.tz)}.` : base; };
  if (demo) {
    const record = records.find(r => r.id === id), code = record?.status?.origin?.code, places = status.settings.places || [];
    if (remember && leaveFrom && code && code !== status.settings.homeAirport) finish({ ...record, leaveFrom:null }, { ...status, settings:{ ...status.settings, places:[...places.filter(p => p.airport !== code), { airport:code, ...leaveFrom }] } });
    else finish({ ...record, leaveFrom });
    records = records.map(r => demoRoute(r, status.settings));
    const now = records.find(r => r.id === id);
    showNotice(said(!leaveFrom ? 'Back to the usual (preview).' : remember ? `Saved for every flight from ${code} (preview).` : 'Saved (preview).', now));
    render(); return;
  }
  run(id, () => call({ action:'leaveFrom', id, leaveFrom, remember }), result => {
    if (result?.data?.flight) finish(result.data.flight, result.data.status);
    const base = !leaveFrom ? 'Back to the usual drive.' : remember ? 'Saved for every flight from that airport.' : 'Saved for this flight.';
    showNotice(result?.data?.routeMessage ? `${base} The drive couldn’t be worked out: ${result.data.routeMessage}` : said(base, result?.data?.flight));
  });
}
export function initFlights(app, { demo:preview = false, store = null, getEvents:events = () => [] } = {}) {
  demo = preview; getEvents = events;
  call = !demo && app ? httpsCallable(getFunctions(app, config.functionsRegion), 'flights', { timeout:90000 }) : null;
  if (demo) {
    status = { configured:true, settings:{ ...FLIGHT_SETTINGS, homePlace:DEMO_HOME, places:[{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:35, airportMinutes:120, placeId:'demo-arlington', address:'North Kenmore Street, Arlington, VA, USA' }] },
      usage:{ calls:37, cap:400 }, maps:{ calls:23, cap:MAPS_CAP, problem:null } };
    records = sampleFlights().map(r => demoRoute(r, status.settings));
  }
  // The address boxes (a flight's "Leaving from", Settings → Flights).
  for (const root of [$('flightsPanel'), $('flightSettingsPanel')]) { wireAddressBoxes(root, { search:searchPlaces, saved:savedPlaces }); root?.addEventListener('input', markTyped); }
  $('flightsPanel')?.addEventListener('address-picked', event => fillFromPick(event.target.closest('[data-flight-from-form]'), event.detail, '[data-from-name]', '[data-from-drive]'));
  $('flightsPanel')?.addEventListener('address-cleared', event => event.target.closest('[data-flight-from-form]')?.querySelector('[data-from-drive]')?.setAttribute('placeholder', ''));
  $('flightSettingsPanel')?.addEventListener('address-picked', event => {
    if (event.target.closest('.flight-home-address')) saveHome({ placeId:event.detail.placeId, address:event.detail.address });
    else fillFromPick(event.target.closest('[data-flight-place-form]'), event.detail, '[data-place="name"]', '[data-place="driveMinutes"]');
  });
  store?.subscribe(list => { if (list) { records = list; render(); } });
  // A flight's "Leaving from" form: open (by showing it, not redrawing), save, back to the usual.
  $('flightsPanel')?.addEventListener('click', event => {
    const open = event.target.closest('[data-flight-from-edit]'), cancel = event.target.closest('[data-flight-from-cancel]'), reset = event.target.closest('[data-flight-from-reset]');
    if (!open && !cancel && !reset) return;
    const id = (open || cancel || reset).dataset.flightFromEdit || (open || cancel || reset).dataset.flightFromCancel || (open || cancel || reset).dataset.flightFromReset;
    const form = [...event.currentTarget.querySelectorAll('[data-flight-from-form]')].find(f => f.dataset.flightFromForm === id);
    if (open) {
      editing = form?.hidden === false ? null : id;
      for (const other of event.currentTarget.querySelectorAll('[data-flight-from-form]')) other.hidden = other !== form || editing !== id;
      if (editing === id) form?.querySelector('[data-address-query]')?.focus({ preventScroll:true });
    }
    else if (cancel) { editing = null; if (form) form.hidden = true; }
    else saveLeaveFrom(id, null);
  });
  $('flightsPanel')?.addEventListener('submit', event => {
    const form = event.target.closest('[data-flight-from-form]'); if (!form) return; event.preventDefault();
    const box = form.querySelector('[data-address-box]'), spot = addressValue(box), drive = minutesIn(form.querySelector('[data-from-drive]'));
    let name = form.querySelector('[data-from-name]')?.value.trim().slice(0, 40) || '';
    if (!spot) {
      if (!name) name = addressQuery(box).slice(0, 40);   // typed but not picked: it's just a name
      if (drive == null) { showNotice('Pick the address from the list, or type how long the drive is.'); return; }
    }
    saveLeaveFrom(form.dataset.flightFromForm, { name, driveMinutes:drive, airportMinutes:minutesIn(form.querySelector('[data-from-airport]')), ...(spot || {}) },
      !!form.querySelector('[data-from-remember]')?.checked);
  });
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
    const placeForm = event.target.closest('[data-flight-place-form]');
    if (placeForm) {
      event.preventDefault();
      const read = name => placeForm.querySelector(`[data-place="${name}"]`), airport = String(read('airport')?.value || '').trim().toUpperCase(), drive = minutesIn(read('driveMinutes'));
      const st = { ...FLIGHT_SETTINGS, ...(status.settings || {}) }, box = placeForm.querySelector('[data-address-box]'), spot = addressValue(box);
      if (!/^[A-Z]{3}$/.test(airport)) { showNotice('Use the three-letter airport code, like DCA.'); return; }
      if (airport === st.homeAirport) { showNotice(`${airport} is your home airport: set its drive above.`); return; }
      if (!spot && drive == null) { showNotice('Pick the address from the list, or type how long the drive is.'); return; }
      const place = { airport, name:String(read('name')?.value || '').trim().slice(0, 40) || (spot ? '' : addressQuery(box).slice(0, 40)), driveMinutes:drive, airportMinutes:minutesIn(read('airportMinutes')), ...(spot || {}) };
      if (demo) { status = { ...status, settings:{ ...st, places:[...(st.places || []).filter(p => p.airport !== airport), place] } }; records = records.map(r => demoRoute(r, status.settings)); document.activeElement?.blur(); render(); showNotice(`Saved ${airport} (preview).`); return; }
      savePlaces([...(st.places || []).filter(p => p.airport !== airport), place], () => { document.activeElement?.blur(); render(); showNotice(`Saved ${airport}${place.name ? ` from ${place.name}` : ''}.`); });
      return;
    }
    if (!event.target.closest('[data-flight-key-form]')) return; event.preventDefault();
    const input = settings.querySelector('[data-flight-key]'), key = input?.value.trim(); if (!key) return;
    run('key', () => call({ action:'saveKey', key }), result => { status = result.data; input.value = ''; showNotice('FlightAware is connected ✈️'); });
  });
  settings?.addEventListener('click', event => {
    if (event.target.closest('[data-flight-home-clear]')) { saveHome(null); return; }
    const drop = event.target.closest('[data-flight-place-remove]');
    if (drop) { const code = drop.dataset.flightPlaceRemove; savePlaces((status.settings?.places || []).filter(p => p.airport !== code), () => { document.activeElement?.blur(); render(); showNotice(`Removed ${code}.`); }); return; }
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
    if (show) { document.getElementById('detailsClose')?.click(); showFlight(show.dataset.flightShow); }
  });
  // "track AA 1234 Fri" in quick add.
  window.addEventListener('hh:flight-add', event => { if (event.detail) track(event.detail, { go:true }); });
  window.addEventListener('hh:events', () => render());
  setInterval(() => { if (document.visibilityState === 'visible') render(); }, 60000);
  render(); loadStatus();
}
