// Flights the household tracks (Today → Flights). One household FlightAware AeroAPI key,
// entered in Settings and stored encrypted in server-only `privateFlightSettings/home`
// with the month's lookup count. Each tracked flight is a `flights/{id}` document that
// members can read and only the server writes. The flightWatch job (every 15 minutes)
// looks again at flights that are due (see nextCheck in flight-model.js), sends phone
// alerts for changes (push.notify) and the "leave for the airport" nudge.
//
// Every AeroAPI request counts toward a monthly cap (default 400) so the bill can't run
// away; the FAA and Aviation Weather Center data are free and need no key.
// Never logs the key, and never sends household details anywhere.
//
// "Leaving from" can be a real address (Google Maps, maps.js): the search in the form, and
// each such flight's drive with traffic for its day and time, kept on the flight as `route`
// (see routePlan in flight-model.js for when it's asked again). Those count toward MAPS_CAP.
import { summarizeFlight, pickFlight, flightCall, nextCheck, flightAlerts, leaveAlert, flightOutcome, airportProblems, parseTaf, weatherAround,
  scheduledOut, expectedOut, expectedIn, flightPhase, normalizeIdent, routePlan, FLIGHT_SETTINGS, MAX_PLACES, MAPS_CAP } from './shared/flight-model.js';
import { createMaps } from './maps.js';

export class FlightError extends Error { constructor(code, message) { super(message); this.code = code; } }
const AERO = 'https://aeroapi.flightaware.com/aeroapi';
const FAA = 'https://nasstatus.faa.gov/api/airport-events';
const TAF = 'https://aviationweather.gov/api/data/taf';
const AGENT = 'HubertsHouse/1.0 (household flight tracker)';
const MIN = 60000, HOUR = 60 * MIN, OWNER = 'flights-aeroapi', ACTIVE_LIMIT = 20;
const monthOf = (now = new Date()) => now.toISOString().slice(0, 7);
const flightId = (ident, date) => `${ident}-${date}`.toLowerCase();

export function cleanFlightSettings(input = {}, current = FLIGHT_SETTINGS) {
  const out = { ...FLIGHT_SETTINGS, ...Object.fromEntries(Object.entries(current || {}).filter(([, v]) => v !== undefined && v !== null)) };
  if (input.homeAirport !== undefined) { const code = String(input.homeAirport).trim().toUpperCase(); if (!/^[A-Z]{3}$/.test(code)) throw new FlightError('invalid-argument', 'Use the three-letter airport code, like RIC.'); out.homeAirport = code; }
  if (input.driveMinutes !== undefined) { if (!whole(input.driveMinutes, 0, 240)) throw new FlightError('invalid-argument', 'The drive should be 0 to 240 minutes.'); out.driveMinutes = input.driveMinutes; }
  if (input.airportMinutes !== undefined) { if (!whole(input.airportMinutes, 20, 240)) throw new FlightError('invalid-argument', 'Time at the airport should be 20 to 240 minutes.'); out.airportMinutes = input.airportMinutes; }
  if (input.cap !== undefined) { if (!whole(input.cap, 50, 3000)) throw new FlightError('invalid-argument', 'The monthly cap should be 50 to 3,000 lookups.'); out.cap = input.cap; }
  // Other airports you fly from, each with where you leave from (Mom & Dad’s for DCA). One per
  // airport; the home airport keeps its own drive above, so a place for it is dropped.
  if (input.places !== undefined) {
    if (!Array.isArray(input.places)) throw new FlightError('invalid-argument', 'Places should be a list.');
    const byAirport = new Map();
    for (const raw of input.places) {
      const place = cleanPlace(raw);
      if (place.airport !== out.homeAirport) { byAirport.delete(place.airport); byAirport.set(place.airport, place); }
    }
    if (byAirport.size > MAX_PLACES) throw new FlightError('invalid-argument', `Save up to ${MAX_PLACES} other airports.`);
    out.places = [...byAirport.values()];
  }
  out.places = (out.places || []).filter(p => p.airport !== out.homeAirport);
  // Home's address, so drives from home use traffic too (driveMinutes above is the fallback).
  if (input.homePlace !== undefined) out.homePlace = input.homePlace === null ? null : { name:'', ...cleanSpot(input.homePlace, true) };
  return out;
}
// A Google place picked in the search: its id and address (both or neither).
function cleanSpot(raw, required = false) {
  const placeId = typeof raw?.placeId === 'string' ? raw.placeId.trim() : '';
  if (!placeId) { if (required) throw new FlightError('invalid-argument', 'Pick the address from the list.'); return {}; }
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) throw new FlightError('invalid-argument', 'Pick the address from the list.');
  return { placeId, address:cleanText(raw.address, 160) };
}
const cleanText = (value, max) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '';
const whole = (value, lo, hi) => Number.isInteger(value) && value >= lo && value <= hi;
// How long you need at the airport, or null for the household's usual time.
function cleanAirportMinutes(value) {
  if (value === undefined || value === null || value === '') return null;
  if (!whole(value, 20, 240)) throw new FlightError('invalid-argument', 'Time at the airport should be 20 to 240 minutes.');
  return value;
}
function cleanDrive(value) {
  if (!whole(value, 0, 480)) throw new FlightError('invalid-argument', 'The drive should be 0 to 480 minutes.');
  return value;
}
// With an address the drive minutes are optional (Google Maps works them out; typed ones are the fallback).
const driveFor = (raw, spot) => spot.placeId && (raw?.driveMinutes === undefined || raw?.driveMinutes === null || raw?.driveMinutes === '') ? null : cleanDrive(raw?.driveMinutes);
export function cleanPlace(raw = {}) {
  const airport = String(raw?.airport || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(airport)) throw new FlightError('invalid-argument', 'Use the three-letter airport code, like DCA.');
  const spot = cleanSpot(raw);
  return { airport, name:cleanText(raw.name, 40), driveMinutes:driveFor(raw, spot), airportMinutes:cleanAirportMinutes(raw.airportMinutes), ...spot };
}
// Where you leave from for one flight ("Leaving from" on its card), or null for the usual.
export function cleanLeaveFrom(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') throw new FlightError('invalid-argument', 'Where are you leaving from?');
  const spot = cleanSpot(raw);
  return { name:cleanText(raw.name, 40), driveMinutes:driveFor(raw, spot), airportMinutes:cleanAirportMinutes(raw.airportMinutes), ...spot };
}
const ROUTE_PROBLEM = { 'failed-precondition':'maps-off', 'permission-denied':'maps-denied', 'resource-exhausted':'maps-cap', 'not-found':'no-route' };

export function createFlights({ db, key, encrypt, decrypt, fetch:get = globalThis.fetch, notify = async () => 0, now:clock = () => new Date(), maps = createMaps({ fetch:get }) }) {
  const settingsRef = () => db.doc('privateFlightSettings/home');
  const col = () => db.collection('flights');
  async function loadSettings() {
    const data = (await settingsRef().get()).data() || {};
    return { data, settings:cleanFlightSettings({}, { homeAirport:data.homeAirport, driveMinutes:data.driveMinutes, airportMinutes:data.airportMinutes, cap:data.cap, places:Array.isArray(data.places) ? data.places : [], homePlace:data.homePlace || null }) };
  }
  // Counts one Google Maps request against the month's cap, before it's made.
  async function spendMaps() {
    return db.runTransaction(async tx => {
      const snap = await tx.get(settingsRef()), data = snap.data() || {}, month = monthOf(clock());
      const used = data.mapsUsage?.month === month ? data.mapsUsage.calls || 0 : 0;
      if (used >= MAPS_CAP) throw new FlightError('resource-exhausted', `This month’s ${MAPS_CAP} Google Maps lookups are used up; drives use the minutes you typed until next month.`);
      tx.set(settingsRef(), { mapsUsage:{ month, calls:used + 1 } }, { merge:true });
      return used + 1;
    });
  }
  // Remembers (or clears) the last Maps problem, for Settings → Flights.
  const mapsHealth = problem => settingsRef().set({ mapsProblem:problem || null, mapsProblemAt:problem ? clock().toISOString() : null }, { merge:true }).catch(() => {});
  // A flight's drive with traffic: two asks at most (the second at the leave time the first implies).
  async function computeRoute(plan) {
    await spendMaps();
    let got = await maps.drive({ placeId:plan.placeId, airport:plan.airport, departAt:plan.departAt, model:plan.model }), departAt = plan.departAt;
    const better = plan.base - (plan.airportMinutes + got.minutes) * MIN;
    if (Math.abs(better - departAt) > 10 * MIN && better > +clock() + 5 * MIN) { await spendMaps(); got = await maps.drive({ placeId:plan.placeId, airport:plan.airport, departAt:better, model:plan.model }); departAt = better; }
    return { key:plan.key, minutes:got.minutes, typical:got.typical, miles:got.miles, departAt:new Date(departAt).toISOString(), busy:plan.busy || null, live:plan.live, model:plan.model, checkedAt:clock().toISOString(), count:plan.count };
  }
  // Works out the drive when it's due (or always, with force); a failure is kept on the flight
  // (routeProblem) and the typed minutes stay in use.
  async function updateRoute(ref, record, settings, { force = false } = {}) {
    const plan = routePlan(record, settings, clock(), { force }); if (!plan) return record;
    try {
      const route = await computeRoute(plan);
      await ref.update({ route, routeProblem:null, routeProblemAt:null });
      if (record.routeProblem || force) await mapsHealth(null);
      return { ...record, route, routeProblem:null, routeProblemAt:null };
    } catch (error) {
      const routeProblem = ROUTE_PROBLEM[error.code] || 'unavailable', at = clock().toISOString();
      await ref.update({ routeProblem, routeProblemAt:at }).catch(() => {});
      if (routeProblem === 'maps-off' || routeProblem === 'maps-denied') await mapsHealth(routeProblem);
      return { ...record, routeProblem, routeProblemAt:at, routeMessage:error.message };
    }
  }
  const apiKey = data => data.credential ? decrypt(data.credential, key(), OWNER).key : null;
  // Counts one AeroAPI lookup against the month's cap, before it's made.
  async function spend(cap) {
    return db.runTransaction(async tx => {
      const snap = await tx.get(settingsRef()), data = snap.data() || {}, month = monthOf(clock());
      const used = data.usage?.month === month ? data.usage.calls || 0 : 0;
      if (used >= cap) throw new FlightError('resource-exhausted', `This month’s ${cap} FlightAware lookups are used up. Raise the cap in Settings → Flights, or wait for next month.`);
      tx.set(settingsRef(), { usage:{ month, calls:used + 1 } }, { merge:true });
      return used + 1;
    });
  }
  async function aero(path, params, apiKeyValue, cap) {
    await spend(cap);
    const url = `${AERO}${path}${params ? `?${new URLSearchParams(params)}` : ''}`;
    let response;
    try { response = await get(url, { headers:{ 'x-apikey':apiKeyValue, accept:'application/json' }, signal:AbortSignal.timeout(15000) }); }
    catch { throw new FlightError('unavailable', 'FlightAware didn’t answer. Trying again shortly.'); }
    if (response.status === 401 || response.status === 403) throw new FlightError('failed-precondition', 'FlightAware turned down the key. Check it in Settings → Flights.');
    if (response.status === 429) throw new FlightError('resource-exhausted', 'FlightAware asked us to slow down. Trying again shortly.');
    if (response.status === 404) return null;
    if (!response.ok) throw new FlightError('unavailable', `FlightAware had a problem (${response.status}). Trying again shortly.`);
    return response.json();
  }
  // The free sources, once per job run.
  function freeSources() {
    let faa = null; const tafs = new Map();
    return {
      faa:() => faa ??= get(FAA, { headers:{ accept:'application/json', 'user-agent':AGENT }, signal:AbortSignal.timeout(10000) }).then(r => r.ok ? r.json() : null).catch(() => null),
      async taf(icaos) {
        const want = [...new Set(icaos.filter(code => /^[A-Z0-9]{4}$/.test(code || '')))].filter(code => !tafs.has(code));
        if (want.length) {
          const list = await get(`${TAF}?${new URLSearchParams({ ids:want.join(','), format:'json' })}`, { headers:{ accept:'application/json', 'user-agent':AGENT }, signal:AbortSignal.timeout(10000) })
            .then(r => r.ok ? r.json() : []).catch(() => []);
          for (const code of want) tafs.set(code, null);
          for (const item of Array.isArray(list) ? list : []) {
            const code = item?.icaoId || item?.stationId, raw = item?.rawTAF || item?.rawOb;
            if (code && raw && !tafs.get(code)) tafs.set(code, parseTaf(raw, Date.parse(item.issueTime || '') || +clock()));
          }
        }
        return Object.fromEntries(icaos.map(code => [code, tafs.get(code) || null]));
      }
    };
  }

  // Looks at one flight again: FlightAware (the flight, then the plane coming in), the FAA
  // and the forecasts; makes our call; saves; sends any alerts.
  async function refresh(doc, { data, settings, sources = freeSources() } = {}) {
    const record = { id:doc.id, ...doc.data() }, now = clock(), update = { checkedAt:now.toISOString() };
    const keyValue = apiKey(data);
    if (!keyValue) { await doc.ref.update({ ...update, problem:'no-key', nextCheckAt:+now + 6 * HOUR }); return { ...record, ...update, problem:'no-key' }; }
    const target = Date.parse(scheduledOut(record.status) || record.departs || `${record.date}T12:00:00Z`);
    if (!record.status && target - +now > 47 * HOUR) { const next = nextCheck(record, now); await doc.ref.update({ nextCheckAt:next, problem:null }); return { ...record, nextCheckAt:next, problem:null }; } // FlightAware lists flights about two days ahead
    let status = null;
    try {
      if (record.status?.faId) status = summarizeFlight((await aero(`/flights/${encodeURIComponent(record.status.faId)}`, { ident_type:'fa_flight_id' }, keyValue, settings.cap))?.flights?.[0]);
      if (!status) {
        const start = new Date(Math.max(target - 20 * HOUR, +now - 9 * 24 * HOUR)), end = new Date(Math.min(target + 20 * HOUR, +now + 47 * HOUR));
        const answer = end > start ? await aero(`/flights/${encodeURIComponent(record.ident)}`, { ident_type:'designator', start:start.toISOString().replace(/\.\d{3}Z$/, 'Z'), end:end.toISOString().replace(/\.\d{3}Z$/, 'Z') }, keyValue, settings.cap) : null;
        status = pickFlight(answer?.flights, { date:record.date, departs:record.departs, home:settings.homeAirport });
      }
    } catch (error) {
      const next = Math.max(+now + 15 * MIN, nextCheck(record, now) ?? +now + HOUR);
      await doc.ref.update({ ...update, problem:error.code === 'failed-precondition' ? 'bad-key' : error.code === 'resource-exhausted' ? 'cap' : 'unavailable', nextCheckAt:next });
      throw error;
    }
    if (!status) {
      const next = nextCheck({ ...record, status:null }, now);
      await doc.ref.update({ ...update, problem:'not-found', nextCheckAt:next, done:next == null });
      return { ...record, ...update, problem:'not-found' };
    }
    // The plane coming in, while it can still matter (the last five hours before leaving).
    const untilOut = Date.parse(expectedOut(status)) - +now, phase = flightPhase(status);
    let inbound = record.inbound || null;
    if (status.inboundId && phase === 'scheduled' && untilOut <= 5 * HOUR && untilOut > -3 * HOUR) {
      const fresh = inbound?.faId === status.inboundId && +now - Date.parse(record.inboundAt || 0) < 25 * MIN;
      if (!fresh) { inbound = summarizeFlight((await aero(`/flights/${encodeURIComponent(status.inboundId)}`, { ident_type:'fa_flight_id' }, keyValue, settings.cap).catch(() => null))?.flights?.[0]) || inbound; update.inboundAt = now.toISOString(); }
    } else if (phase !== 'scheduled') inbound = record.inbound || null;
    // The FAA (on the day) and the airport forecasts (about a day ahead).
    const airports = {}, weather = {};
    if (phase === 'scheduled' && untilOut <= 8 * HOUR) {
      const events = await sources.faa();
      if (events) { airports.origin = airportProblems(events, status.origin?.faa); airports.destination = airportProblems(events, status.destination?.faa); }
    }
    if ((phase === 'scheduled' || phase === 'left-gate') && untilOut <= 30 * HOUR) {
      const tafs = await sources.taf([status.origin?.icao, status.destination?.icao]);
      weather.origin = weatherAround(tafs[status.origin?.icao], expectedOut(status));
      weather.destination = weatherAround(tafs[status.destination?.icao], expectedIn(status));
    }
    const call = flightCall({ flight:status, inbound, airports, weather, now });
    const calls = [...(record.calls || [])];
    if (call && call.minutes != null && call.risk !== 'final' && call.risk !== 'cancelled') {
      const last = calls.at(-1);
      if (!last || last.minutes !== call.minutes || last.risk !== call.risk || +now - Date.parse(last.at) > HOUR) calls.push({ at:now.toISOString(), minutes:call.minutes, risk:call.risk });
    }
    const { alerts, notified } = flightAlerts(record.status, status, { id:record.id, call, prevCall:record.call, notified:record.notified || {} });
    const next = { ...record, status, inbound, airports, weather, call, calls:calls.slice(-16) };
    const outcome = flightOutcome(next), nextAt = nextCheck(next, now);
    Object.assign(update, { status, inbound:inbound || null, airports, weather, call, calls:next.calls, outcome:outcome || null, notified, problem:null, nextCheckAt:nextAt, done:nextAt == null });
    await doc.ref.update(update);
    if (alerts.length) await notify(alerts).catch(() => 0);
    return updateRoute(doc.ref, { ...record, ...update }, settings);
  }

  const publicFlight = record => ({ id:record.id, ident:record.ident, date:record.date, departs:record.departs || null, label:record.label || '', source:record.source || null,
    status:record.status || null, inbound:record.inbound || null, airports:record.airports || {}, weather:record.weather || {}, call:record.call || null, calls:record.calls || [],
    outcome:record.outcome || null, problem:record.problem || null, checkedAt:record.checkedAt || null, nextCheckAt:record.nextCheckAt || null, done:!!record.done, leaveFrom:record.leaveFrom || null,
    route:record.route || null, routeProblem:record.routeProblem || null });

  async function handle(uid, input = {}) {
    const action = input.action, { data, settings } = await loadSettings();
    if (action === 'status') {
      const month = monthOf(clock());
      return { configured:!!data.credential, keyAddedAt:data.keyAddedAt || null, settings, usage:{ month, calls:data.usage?.month === month ? data.usage.calls || 0 : 0, cap:settings.cap },
        maps:{ month, calls:data.mapsUsage?.month === month ? data.mapsUsage.calls || 0 : 0, cap:MAPS_CAP, problem:data.mapsProblem || null } };
    }
    // The address search in "Leaving from" (and Settings → Flights).
    if (action === 'placeSearch') {
      const query = cleanText(input.query, 120), session = String(input.session || '');
      if (query.length < 3) return { suggestions:[] };
      if (!/^[A-Za-z0-9_-]{8,36}$/.test(session)) throw new FlightError('invalid-argument', 'Start the search again.');
      try { await spendMaps(); const suggestions = await maps.suggest(query, session); if (data.mapsProblem) await mapsHealth(null); return { suggestions }; }
      catch (error) {
        if (error.code === 'failed-precondition' || error.code === 'permission-denied') await mapsHealth(ROUTE_PROBLEM[error.code]);
        throw error instanceof FlightError ? error : new FlightError(error.code === 'not-found' ? 'unavailable' : error.code || 'unavailable', error.message);
      }
    }
    if (action === 'saveKey') {
      const value = String(input.key || '').trim();
      if (!/^[A-Za-z0-9]{20,64}$/.test(value)) throw new FlightError('invalid-argument', 'That doesn’t look like an AeroAPI key. Copy it from FlightAware → AeroAPI → API Keys.');
      // One cheap lookup to make sure FlightAware accepts it.
      await aero('/airports/KRIC', null, value, settings.cap);
      await settingsRef().set({ credential:encrypt({ key:value }, key(), OWNER), keyAddedAt:clock().toISOString(), keyAddedBy:uid }, { merge:true });
      return handle(uid, { action:'status' });
    }
    if (action === 'removeKey') {
      await settingsRef().set({ credential:null, keyAddedAt:null, keyAddedBy:null }, { merge:true });
      return handle(uid, { action:'status' });
    }
    if (action === 'settings') {
      const next = cleanFlightSettings(input.settings || {}, settings);
      await settingsRef().set(next, { merge:true });
      // Flights that now leave from an address get their drive worked out straight away.
      if (input.settings?.homePlace !== undefined || input.settings?.places !== undefined) {
        const active = (await col().where('done', '==', false).get()).docs.filter(d => d.data().status).slice(0, 4);
        for (const doc of active) await updateRoute(doc.ref, { id:doc.id, ...doc.data() }, next);
      }
      return handle(uid, { action:'status' });
    }
    if (action === 'add') {
      const id = normalizeIdent(input.ident), date = String(input.date || '');
      if (!id) throw new FlightError('invalid-argument', 'Use a flight number like AA 1234.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00Z`))) throw new FlightError('invalid-argument', 'Choose the day the flight leaves.');
      const day = Date.parse(`${date}T12:00:00Z`), now = +clock();
      if (day < now - 2 * 24 * HOUR || day > now + 330 * 24 * HOUR) throw new FlightError('invalid-argument', 'Track flights from yesterday up to about a year ahead.');
      const departs = typeof input.departs === 'string' && !Number.isNaN(Date.parse(input.departs)) ? new Date(input.departs).toISOString() : null;
      const ref = col().doc(flightId(id.ident, date)), existing = await ref.get();
      const source = input.source && typeof input.source === 'object' ? { eventId:cleanText(input.source.eventId, 200), title:cleanText(input.source.title, 200) } : null;
      if (!existing.exists) {
        const active = await col().where('done', '==', false).get();
        if (active.size >= ACTIVE_LIMIT) throw new FlightError('resource-exhausted', `Hubert’s House follows up to ${ACTIVE_LIMIT} flights at a time. Remove one you don’t need.`);
        await ref.set({ ident:id.ident, date, departs, label:cleanText(input.label, 80), source, addedBy:uid, addedAt:clock().toISOString(), done:false, nextCheckAt:now, status:null, calls:[] });
      } else await ref.set({ ...(departs ? { departs } : {}), ...(input.label !== undefined ? { label:cleanText(input.label, 80) } : {}), ...(source ? { source } : {}), done:false }, { merge:true });
      const snap = await ref.get();
      let record = { id:snap.id, ...snap.data() };
      if (data.credential && !record.status) record = await refresh(snap, { data, settings }).catch(async () => ({ id:snap.id, ...(await ref.get()).data() }));
      return { flight:publicFlight(record) };
    }
    if (action === 'remove') {
      const id = String(input.id || ''); if (!/^[a-z0-9]{3,8}-\d{4}-\d{2}-\d{2}$/.test(id)) throw new FlightError('invalid-argument', 'Which flight?');
      await col().doc(id).delete(); return { removed:true };
    }
    if (action === 'refresh') {
      const id = String(input.id || ''); if (!/^[a-z0-9]{3,8}-\d{4}-\d{2}-\d{2}$/.test(id)) throw new FlightError('invalid-argument', 'Which flight?');
      const snap = await col().doc(id).get(); if (!snap.exists) throw new FlightError('not-found', 'That flight isn’t tracked any more.');
      const record = snap.data();
      if (record.status && record.checkedAt && +clock() - Date.parse(record.checkedAt) < 5 * MIN) return { flight:publicFlight({ id, ...record }), fresh:true };
      return { flight:publicFlight(await refresh(snap, { data, settings })) };
    }
    // Where you leave from for this flight (null goes back to the usual). With remember, it's
    // also saved for every flight from that airport (not the home airport, which has its own).
    if (action === 'leaveFrom') {
      const id = String(input.id || ''); if (!/^[a-z0-9]{3,8}-\d{4}-\d{2}-\d{2}$/.test(id)) throw new FlightError('invalid-argument', 'Which flight?');
      const ref = col().doc(id), snap = await ref.get(); if (!snap.exists) throw new FlightError('not-found', 'That flight isn’t tracked any more.');
      const leaveFrom = cleanLeaveFrom(input.leaveFrom), airport = snap.data().status?.origin?.code;
      let using = settings;
      if (input.remember && leaveFrom && airport && airport !== settings.homeAirport) {
        const places = [...settings.places.filter(p => p.airport !== airport), { airport, ...leaveFrom }];
        using = { ...settings, places:cleanFlightSettings({ places }, settings).places };
        await settingsRef().set({ places:using.places }, { merge:true });
        await ref.update({ leaveFrom:null });   // the saved place covers it
      } else await ref.update({ leaveFrom });
      // An address: work out the drive with traffic now, so the card shows it right away.
      const record = await updateRoute(ref, { id, ...(await ref.get()).data() }, using, { force:true });
      return { flight:publicFlight(record), status:await handle(uid, { action:'status' }), routeMessage:record.routeMessage || null };
    }
    throw new FlightError('invalid-argument', 'Choose a flights action.');
  }

  // The 15-minute job. Nothing tracked: one Firestore read and done.
  async function watch() {
    const active = (await col().where('done', '==', false).get()).docs;
    if (!active.length) return { checked:0, flights:0 };
    const { data, settings } = await loadSettings(), now = +clock(), sources = freeSources();
    let checked = 0, failed = 0;
    const due = active.filter(d => (d.data().nextCheckAt ?? 0) <= now + MIN).sort((a, b) => (a.data().nextCheckAt ?? 0) - (b.data().nextCheckAt ?? 0)).slice(0, 12);
    const fresh = new Map();
    for (const doc of due) {
      try { fresh.set(doc.id, await refresh(doc, { data, settings, sources })); checked++; }
      catch (error) { failed++; if (error.code === 'resource-exhausted' || error.code === 'failed-precondition') break; }
    }
    // Drives with traffic that are due between FlightAware looks (today's traffic, a moved leave-by).
    let routes = 0;
    for (const doc of active) {
      if (fresh.has(doc.id) || routes >= 4) continue;
      const record = { id:doc.id, ...doc.data() };
      if (!routePlan(record, settings, new Date(now))) continue;
      fresh.set(doc.id, await updateRoute(doc.ref, record, settings)); routes++;
    }
    // The "leave for the airport" nudge comes from what we already know: no lookup needed.
    const leave = active.map(d => leaveAlert(fresh.get(d.id) || { id:d.id, ...d.data() }, settings, new Date(now))).filter(Boolean);
    if (leave.length) await notify(leave).catch(() => 0);
    // Forget finished flights after four months (the scoreboard reads the rest).
    const old = await col().where('done', '==', true).get().catch(() => null);
    for (const doc of old?.docs || []) if (Date.parse(`${doc.data().date}T12:00:00Z`) < now - 120 * 24 * HOUR) await doc.ref.delete().catch(() => {});
    return { checked, failed, flights:active.length, leave:leave.length, routes };
  }
  return { handle, watch, refresh };
}
