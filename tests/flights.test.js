import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
process.env.TZ = 'America/New_York';
const { createFlights, cleanFlightSettings, cleanLeaveFrom } = await import('../functions/flights.js');
const { createMaps, MapsError, ENABLE_MAPS } = await import('../functions/maps.js');
const { leaveBy } = await import('../flight-model.js');
const { encryptCredential, decryptCredential } = await import('../functions/crypto.js');

// A tiny in-memory Firestore: enough for flights.js.
function fakeDb() {
  const store = new Map();
  const snap = path => ({ id:path.split('/').pop(), exists:store.has(path), data:() => store.has(path) ? structuredClone(store.get(path)) : undefined, ref:ref(path) });
  const ref = path => ({ path, id:path.split('/').pop(),
    async get() { return snap(path); },
    async set(value, opts) { store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...structuredClone(value) } : structuredClone(value)); },
    async update(value) { if (!store.has(path)) throw new Error('missing'); store.set(path, { ...store.get(path), ...structuredClone(value) }); },
    async delete() { store.delete(path); } });
  const docsOf = name => [...store.keys()].filter(k => k.startsWith(`${name}/`) && k.split('/').length === 2).map(snap);
  return { store, doc:path => ref(path),
    collection:name => ({ doc:id => ref(`${name}/${id}`), where:(field, op, value) => ({ async get() { const docs = docsOf(name).filter(d => d.data()[field] === value); return { docs, size:docs.length }; } }) }),
    async runTransaction(fn) { return fn({ get:r => r.get(), set:(r, v, o) => r.set(v, o) }); } };
}
const KEY = randomBytes(32).toString('base64'), APIKEY = 'abcdEFGH1234abcdEFGH1234abcdEFGH';
// AeroAPI's answer for AA 1234 RIC → BOS (sample shapes; times in UTC).
const flightRaw = (extra = {}) => ({ ident:'AAL1234', ident_iata:'AA1234', fa_flight_id:'AAL1234-1-0', operator_iata:'AA', flight_number:'1234', registration:'N123AA', aircraft_type:'A321',
  inbound_fa_flight_id:'AAL552-1-0', cancelled:false, diverted:false, status:'Scheduled', progress_percent:0,
  origin:{ code:'KRIC', code_icao:'KRIC', code_iata:'RIC', code_lid:'RIC', timezone:'America/New_York', city:'Richmond', name:'Richmond Intl' },
  destination:{ code:'KBOS', code_icao:'KBOS', code_iata:'BOS', code_lid:'BOS', timezone:'America/New_York', city:'Boston', name:'Logan Intl' },
  scheduled_out:'2026-12-20T18:40:00Z', estimated_out:'2026-12-20T18:40:00Z', actual_out:null, scheduled_off:'2026-12-20T18:55:00Z', estimated_off:null, actual_off:null,
  scheduled_on:'2026-12-20T20:15:00Z', estimated_on:null, actual_on:null, scheduled_in:'2026-12-20T20:25:00Z', estimated_in:'2026-12-20T20:25:00Z', actual_in:null,
  gate_origin:'B4', gate_destination:null, terminal_origin:null, terminal_destination:'B', baggage_claim:null, ...extra });
const inboundRaw = (extra = {}) => ({ ident:'AAL552', ident_iata:'AA552', fa_flight_id:'AAL552-1-0', operator_iata:'AA', aircraft_type:'A321', cancelled:false,
  origin:{ code_iata:'CLT', code_icao:'KCLT', timezone:'America/New_York' }, destination:{ code_iata:'RIC', code_icao:'KRIC', timezone:'America/New_York' },
  scheduled_in:'2026-12-20T17:30:00Z', estimated_in:'2026-12-20T18:25:00Z', actual_in:null, actual_on:null, ...extra });
function fakeFetch({ flight = flightRaw(), inbound = inboundRaw(), status = 200, faa = [], taf = [] } = {}) {
  const calls = [];
  const reply = (body, code = 200) => ({ ok:code < 400, status:code, json:async () => structuredClone(body) });
  const fetch = async (url, options) => {
    calls.push({ url, key:options?.headers?.['x-apikey'] });
    if (url.startsWith('https://aeroapi.flightaware.com/aeroapi')) {
      if (status !== 200) return reply({}, status);
      if (url.includes('/airports/KRIC')) return reply({ airport_code:'KRIC' });
      if (url.includes('/flights/AAL552-1-0')) return reply({ flights:[inbound] });
      if (url.includes('/flights/AAL1234-1-0') || url.includes('/flights/AA1234')) return reply({ flights:flight ? [flight] : [] });
      return reply({ flights:[] });
    }
    if (url.startsWith('https://nasstatus.faa.gov')) return reply(faa);
    if (url.startsWith('https://aviationweather.gov')) return reply(taf);
    throw new Error(`unexpected ${url}`);
  };
  return { fetch, calls, aero:() => calls.filter(c => c.url.includes('aeroapi')) };
}
// Google Maps stand-in: a drive of `minutes` (or what drive() says), and the asks it got.
function fakeMaps({ minutes = 60, fail = null } = {}) {
  const asks = [];
  return { asks,
    async suggest(query, session) { asks.push({ kind:'search', query, session }); if (fail) throw fail; return [{ placeId:'ChIJmomdad0001', name:'Mom & Dad’s street', detail:'Arlington, VA, USA', address:'N Kenmore St, Arlington, VA, USA' }]; },
    async drive(ask) { asks.push({ kind:'drive', ...ask }); if (fail) throw fail; return { minutes:typeof minutes === 'function' ? minutes(ask) : minutes, typical:30, miles:9.4 }; } };
}
function service({ now = '2026-12-20T15:40:00Z', fetch = fakeFetch(), db = fakeDb(), maps = fakeMaps() } = {}) {
  const clock = { t:new Date(now) }, sent = [];
  const flights = createFlights({ db, key:() => KEY, encrypt:encryptCredential, decrypt:decryptCredential, fetch:fetch.fetch, notify:async list => { sent.push(...list); return list.length; }, now:() => new Date(clock.t), maps });
  return { flights, db, fetch, sent, clock };
}

test('the FlightAware key is checked with one lookup, stored encrypted, and counted', async () => {
  const { flights, db, fetch } = service();
  await assert.rejects(flights.handle('m1', { action:'saveKey', key:'nope' }), /doesn’t look like an AeroAPI key/);
  const status = await flights.handle('m1', { action:'saveKey', key:APIKEY });
  assert.equal(status.configured, true); assert.deepEqual(status.usage, { month:'2026-12', calls:1, cap:400 });
  assert.equal(fetch.aero()[0].key, APIKEY); assert.match(fetch.aero()[0].url, /\/airports\/KRIC$/);
  const saved = db.store.get('privateFlightSettings/home');
  assert.ok(!JSON.stringify(saved).includes(APIKEY), 'only the encrypted key is stored');
  assert.equal(decryptCredential(saved.credential, KEY, 'flights-aeroapi').key, APIKEY);
  assert.equal((await flights.handle('m1', { action:'removeKey' })).configured, false);
});

test('a bad key is turned away with a plain reason', async () => {
  const { flights } = service({ fetch:fakeFetch({ status:401 }) });
  await assert.rejects(flights.handle('m1', { action:'saveKey', key:APIKEY }), /turned down the key/);
});

test('tracking a flight on the day: the flight, the plane coming in, the FAA and the forecasts make the call', async () => {
  const taf = [{ icaoId:'KBOS', issueTime:'2026-12-20T11:20:00Z', rawTAF:'TAF KBOS 201120Z 2012/2118 21008KT P6SM SCT250 FM201900 24012G20KT 3SM -SN OVC009' }];
  const { flights, db, fetch } = service({ fetch:fakeFetch({ taf, faa:[{ airportId:'BOS', groundDelay:{ avgDelay:'25 minutes', maxDelay:'1 hour', impactingCondition:'WEATHER / SNOW' } }] }) });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  const { flight } = await flights.handle('m1', { action:'add', ident:'aa 1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z', source:{ eventId:'e1', title:'Boston' } });
  assert.equal(flight.id, 'aa1234-2026-12-20'); assert.equal(flight.status.origin.code, 'RIC'); assert.equal(flight.status.gate.origin, 'B4');
  assert.equal(flight.inbound.ident, 'AA552', 'the plane coming in was looked up (under five hours to go)');
  // Inbound gets in 1:25 PM ET + 40 min to turn the A321 = 2:05 PM, 25 min after the 1:40 PM departure.
  assert.equal(flight.call.minutes, 25); assert.equal(flight.call.risk, 'some');
  assert.ok(flight.call.reasons.some(r => /earliest it can leave is 2:05 PM/.test(r.text)), JSON.stringify(flight.call.reasons));
  assert.ok(flight.call.reasons.some(r => /Flights to BOS are being held/.test(r.text)));
  assert.ok(flight.call.reasons.some(r => /BOS forecast around landing: snow, low clouds/.test(r.text)), JSON.stringify(flight.call.reasons));
  assert.equal(fetch.aero().length, 3, 'key check + the flight + the plane coming in');
  assert.equal(db.store.get('privateFlightSettings/home').usage.calls, 3);
  assert.match(fetch.aero()[1].url, /ident_type=designator&start=2026-12-19T22%3A40%3A00Z&end=2026-12-21T14%3A40%3A00Z/);
  assert.equal(db.store.get('flights/aa1234-2026-12-20').nextCheckAt, Date.parse('2026-12-20T16:10:00Z'), 'three hours out: every 30 minutes');
});

test('the job looks again only when a flight is due, and sends alerts for changes', async () => {
  const fetch = fakeFetch(), { flights, db, sent, clock } = service({ fetch });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  const before = fetch.aero().length;
  assert.deepEqual(await flights.watch(), { checked:0, failed:0, flights:1, leave:0, routes:0 }, 'not due yet: no lookups');
  assert.equal(fetch.aero().length, before);
  // 30 minutes later the airline posts a 40-minute delay and a gate change.
  clock.t = new Date('2026-12-20T16:11:00Z');
  const later = fakeFetch({ flight:flightRaw({ estimated_out:'2026-12-20T19:20:00Z', gate_origin:'B12' }) });
  const again = createFlights({ db, key:() => KEY, encrypt:encryptCredential, decrypt:decryptCredential, fetch:later.fetch, notify:async list => { sent.push(...list); }, now:() => new Date(clock.t) });
  const result = await again.watch();
  assert.equal(result.checked, 1);
  assert.match(later.aero()[0].url, /\/flights\/AAL1234-1-0\?ident_type=fa_flight_id/, 'once found, the flight is looked up by its FlightAware id');
  assert.deepEqual(sent.map(a => a.title), ['✈️ AA 1234 delayed 40 min', '✈️ Gate change for AA 1234']);
  assert.match(sent[0].body, /around 2:20 PM \(was 1:40 PM\)\. Gate B12\./);
  assert.equal(db.store.get('flights/aa1234-2026-12-20').notified.delay, 40);
});

test('the leave-for-the-airport nudge comes 15–30 minutes ahead, without a lookup', async () => {
  const fetch = fakeFetch(), { flights, sent, clock } = service({ now:'2026-12-20T14:00:00Z', fetch });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  await flights.handle('m1', { action:'settings', settings:{ driveMinutes:20, airportMinutes:90 } });
  // Leave by 1:40 PM − 110 min = 11:50 AM ET (16:50Z). At 11:25 AM it's 25 minutes away.
  clock.t = new Date('2026-12-20T16:25:00Z');
  const lookups = fetch.aero().length;
  await flights.watch();
  const nudge = sent.find(a => a.key === 'flight:aa1234-2026-12-20:leave');
  assert.equal(nudge.title, 'Leave for the airport by 11:50 AM 🚗');
  assert.match(nudge.body, /AA 1234 to Boston leaves RIC at 1:40 PM, on time · gate B4\. 20 min drive \+ 90 min at the airport\./);
  assert.ok(fetch.aero().length - lookups <= 2, 'the nudge itself needs no lookup');
});

test('far-off flights wait until FlightAware lists them; the monthly cap stops lookups', async () => {
  const fetch = fakeFetch(), { flights, db } = service({ fetch });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  const { flight } = await flights.handle('m1', { action:'add', ident:'DL1876', date:'2027-01-15' });
  assert.equal(flight.status, null); assert.equal(fetch.aero().length, 1, 'no lookup ten days out');
  assert.equal(db.store.get('flights/dl1876-2027-01-15').nextCheckAt, Date.parse('2027-01-15T12:00:00Z') - 47 * 3600000);
  assert.equal((await flights.handle('m1', { action:'refresh', id:'dl1876-2027-01-15' })).flight.problem, null, 'refreshing it early just waits');
  assert.equal(fetch.aero().length, 1);
  await flights.handle('m1', { action:'settings', settings:{ cap:50 } });
  await db.doc('privateFlightSettings/home').set({ usage:{ month:'2026-12', calls:50 } }, { merge:true });
  const capped = await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  assert.equal(capped.flight.problem, 'cap'); assert.equal(fetch.aero().length, 1, 'nothing sent to FlightAware past the cap');
  await assert.rejects(flights.handle('m1', { action:'refresh', id:'aa1234-2026-12-20' }), /50 FlightAware lookups are used up/);
});

test('leaving from somewhere else: for one flight, or saved for every flight from that airport', async () => {
  const dca = { code:'KDCA', code_icao:'KDCA', code_iata:'DCA', code_lid:'DCA', timezone:'America/New_York', city:'Washington', name:'Reagan National' };
  const { flights, db } = service({ fetch:fakeFetch({ flight:flightRaw({ origin:dca }) }) });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  const added = (await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' })).flight;
  assert.equal(added.status.origin.code, 'DCA'); assert.equal(added.leaveFrom, null);
  await assert.rejects(flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:{ name:'x', driveMinutes:999 } }), /0 to 480/);
  await assert.rejects(flights.handle('m1', { action:'leaveFrom', id:'aa9-2026-12-20', leaveFrom:null }), /isn’t tracked/);
  // Just this flight.
  let answer = await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:{ name:'  Mom & Dad’s ', driveMinutes:35, airportMinutes:120 } });
  assert.deepEqual(answer.flight.leaveFrom, { name:'Mom & Dad’s', driveMinutes:35, airportMinutes:120 });
  assert.deepEqual(answer.status.settings.places, [], 'not saved for the airport unless asked');
  // Remembered for every flight from DCA: the place is saved and the flight goes back to using it.
  answer = await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:{ name:'Mom & Dad’s', driveMinutes:40, airportMinutes:null }, remember:true });
  assert.equal(answer.flight.leaveFrom, null);
  assert.deepEqual(answer.status.settings.places, [{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:40, airportMinutes:null }]);
  assert.deepEqual(db.store.get('privateFlightSettings/home').places, answer.status.settings.places);
  // Other settings leave the places alone; null goes back to the usual.
  assert.equal((await flights.handle('m1', { action:'settings', settings:{ driveMinutes:20 } })).settings.places.length, 1);
  await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:{ name:'', driveMinutes:10 } });
  assert.equal((await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:null })).flight.leaveFrom, null);
  assert.deepEqual((await flights.handle('m1', { action:'settings', settings:{ places:[] } })).settings.places, []);
});

test('the leave nudge from the 15-minute job uses where you’re leaving from', async () => {
  const dca = { code:'KDCA', code_icao:'KDCA', code_iata:'DCA', code_lid:'DCA', timezone:'America/New_York', city:'Washington', name:'Reagan National' };
  const { flights, sent, clock } = service({ fetch:fakeFetch({ flight:flightRaw({ origin:dca }) }) });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  await flights.handle('m1', { action:'settings', settings:{ places:[{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:35, airportMinutes:120 }] } });
  clock.t = new Date('2026-12-20T15:45:00Z');   // leave by 16:05Z (18:40 less 35 + 120 min): the run 20 minutes ahead nudges
  await flights.watch();
  const nudge = sent.find(a => a.key.endsWith(':leave'));
  assert.equal(nudge?.title, 'Leave for the airport by 11:05 AM 🚗');
  assert.match(nudge.body, /35 min drive from Mom & Dad’s \+ 120 min at the airport\.$/);
});

test('settings and inputs are checked', async () => {
  assert.deepEqual(cleanFlightSettings({ homeAirport:'ric', driveMinutes:30 }), { homeAirport:'RIC', driveMinutes:30, airportMinutes:90, cap:400, places:[], homePlace:null });
  // Other airports: one per airport (the last wins), never the home airport, minutes checked.
  const places = cleanFlightSettings({ places:[{ airport:'dca', name:' Mom & Dad’s ', driveMinutes:35 }, { airport:'RIC', name:'home?', driveMinutes:5 }, { airport:'DCA', name:'Mom & Dad’s', driveMinutes:40, airportMinutes:120 }] }).places;
  assert.deepEqual(places, [{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:40, airportMinutes:120 }]);
  assert.throws(() => cleanFlightSettings({ places:[{ airport:'Dulles', driveMinutes:40 }] }), /three-letter/);
  assert.throws(() => cleanFlightSettings({ places:[{ airport:'IAD', driveMinutes:-1 }] }), /0 to 480/);
  assert.throws(() => cleanFlightSettings({ places:[{ airport:'IAD', driveMinutes:40, airportMinutes:5 }] }), /20 to 240/);
  assert.throws(() => cleanFlightSettings({ places:Array.from({ length:13 }, (_, i) => ({ airport:`A${String.fromCharCode(65 + i)}A`, driveMinutes:10 })) }), /up to 12/);
  assert.deepEqual(cleanFlightSettings({ homeAirport:'DCA' }, { places }).places, [], 'a place for what is now home is dropped');
  assert.throws(() => cleanFlightSettings({ homeAirport:'Richmond' }), /three-letter/);
  assert.throws(() => cleanFlightSettings({ cap:10 }), /50 to 3,000/);
  const { flights } = service();
  await assert.rejects(flights.handle('m1', { action:'add', ident:'hello', date:'2026-12-20' }), /flight number like AA 1234/);
  await assert.rejects(flights.handle('m1', { action:'add', ident:'AA1', date:'Dec 20' }), /day the flight leaves/);
  await assert.rejects(flights.handle('m1', { action:'remove', id:'../../x' }), /Which flight/);
  const { flight } = await flights.handle('m1', { action:'add', ident:'AA1', date:'2026-12-21' });
  assert.equal(flight.problem, null, 'without a key, the flight is saved and waits');
  assert.equal((await flights.handle('m1', { action:'remove', id:'aa1-2026-12-21' })).removed, true);
});

test('leaving from an address: the search, then the drive with traffic for that day and time', async () => {
  const dca = { code:'KDCA', code_icao:'KDCA', code_iata:'DCA', code_lid:'DCA', timezone:'America/New_York', city:'Washington', name:'Reagan National' };
  const maps = fakeMaps({ minutes:60 }), { flights, db, clock } = service({ fetch:fakeFetch({ flight:flightRaw({ origin:dca }) }), maps, now:'2026-12-19T15:00:00Z' });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  // The search: nothing under three letters, a session token, then Google's places.
  assert.deepEqual(await flights.handle('m1', { action:'placeSearch', query:'ke', session:'abcdefgh-1234' }), { suggestions:[] });
  await assert.rejects(flights.handle('m1', { action:'placeSearch', query:'kenmore', session:'no!' }), /Start the search again/);
  const found = await flights.handle('m1', { action:'placeSearch', query:'kenmore st', session:'abcdefgh-1234' });
  assert.equal(found.suggestions[0].placeId, 'ChIJmomdad0001');
  // Picked for this flight: the drive is worked out at once, leaving at the leave-by time it implies.
  const spot = { name:'Mom & Dad’s', placeId:'ChIJmomdad0001', address:'N Kenmore St, Arlington, VA, USA', driveMinutes:null, airportMinutes:120 };
  const saved = await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:spot });
  assert.deepEqual(saved.flight.leaveFrom, spot);
  const drives = maps.asks.filter(a => a.kind === 'drive');
  assert.equal(drives.length, 2, 'a first guess of 40 min was 20 off, so it asks again at the better time');
  assert.deepEqual([drives[0].airport, drives[0].model, new Date(drives[1].departAt).toISOString()], [{ code:'DCA', city:'Washington', name:'Reagan National' }, 'PESSIMISTIC', '2026-12-20T15:40:00.000Z']);
  assert.deepEqual([saved.flight.route.key, saved.flight.route.minutes, saved.flight.route.busy, saved.flight.route.departAt], ['ChIJmomdad0001>DCA', 60, 'the holidays', '2026-12-20T15:40:00.000Z']);
  assert.equal(leaveBy(saved.flight.status, saved.status.settings, saved.flight.leaveFrom, saved.flight.route).at, '2026-12-20T15:40:00.000Z');
  assert.equal(saved.status.maps.calls, 3, 'one search and two drives counted');
  assert.equal(saved.routeMessage, null);
  // The job leaves it alone until the last three hours, then checks today's traffic.
  maps.asks.length = 0;
  clock.t = new Date('2026-12-20T10:00:00Z'); assert.equal((await flights.watch()).routes, 0);
  clock.t = new Date('2026-12-20T13:00:00Z'); await flights.watch();
  assert.equal(maps.asks.filter(a => a.kind === 'drive').length, 1);
  assert.equal(db.store.get('flights/aa1234-2026-12-20').route.live, true);
  // Remembered for every flight from DCA, with its address.
  const remembered = await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:spot, remember:true });
  assert.equal(remembered.flight.leaveFrom, null);
  assert.deepEqual(remembered.status.settings.places, [{ airport:'DCA', ...spot }]);
  assert.equal(remembered.flight.route.key, 'ChIJmomdad0001>DCA', 'the saved place gets the same drive');
});

test('when Google Maps is off, the address is still saved and the reason is kept', async () => {
  const maps = fakeMaps({ fail:new MapsError('failed-precondition', ENABLE_MAPS) }), { flights } = service({ maps, now:'2026-12-20T09:00:00Z' });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  await assert.rejects(flights.handle('m1', { action:'placeSearch', query:'monument ave', session:'abcdefgh-1234' }), /gcloud services enable places.googleapis.com routes.googleapis.com/);
  const saved = await flights.handle('m1', { action:'leaveFrom', id:'aa1234-2026-12-20', leaveFrom:{ name:'the hotel', placeId:'ChIJhotel00001', address:'Downtown', driveMinutes:20 } });
  assert.deepEqual([saved.flight.leaveFrom.placeId, saved.flight.routeProblem, saved.flight.route], ['ChIJhotel00001', 'maps-off', null]);
  assert.match(saved.routeMessage, /gcloud services enable/);
  assert.equal(saved.status.maps.problem, 'maps-off');
  assert.equal(leaveBy(saved.flight.status, saved.status.settings, saved.flight.leaveFrom, saved.flight.route).drive, 20, 'the typed minutes meanwhile');
});

test('a home address gives flights from home their drive with traffic', async () => {
  const maps = fakeMaps({ minutes:28 }), { flights } = service({ maps, now:'2026-12-20T09:00:00Z' });
  await flights.handle('m1', { action:'saveKey', key:APIKEY });
  await flights.handle('m1', { action:'add', ident:'AA1234', date:'2026-12-20', departs:'2026-12-20T18:40:00Z' });
  await assert.rejects(flights.handle('m1', { action:'settings', settings:{ homePlace:{ address:'typed only' } } }), /Pick the address/);
  const status = await flights.handle('m1', { action:'settings', settings:{ homePlace:{ placeId:'ChIJhome000001', address:'Monument Ave, Richmond, VA' } } });
  assert.deepEqual(status.settings.homePlace, { name:'', placeId:'ChIJhome000001', address:'Monument Ave, Richmond, VA' });
  assert.equal(maps.asks.filter(a => a.kind === 'drive')[0].airport.code, 'RIC');
  const flight = (await flights.handle('m1', { action:'refresh', id:'aa1234-2026-12-20' })).flight;
  assert.equal(flight.route.key, 'ChIJhome000001>RIC'); assert.equal(leaveBy(flight.status, status.settings, null, flight.route).drive, 28);
  assert.equal((await flights.handle('m1', { action:'settings', settings:{ homePlace:null } })).settings.homePlace, null);
});

test('addresses are checked', () => {
  assert.throws(() => cleanLeaveFrom({ name:'x', placeId:'bad id!', address:'a' }), /Pick the address/);
  assert.deepEqual(cleanLeaveFrom({ name:'x', placeId:'ChIJhotel00001', address:'Downtown' }), { name:'x', driveMinutes:null, airportMinutes:null, placeId:'ChIJhotel00001', address:'Downtown' });
  assert.throws(() => cleanLeaveFrom({ name:'x' }), /0 to 480/, 'no address: the minutes are needed');
  assert.deepEqual(cleanFlightSettings({ places:[{ airport:'jax', placeId:'ChIJbeach00001', address:'Jax Beach' }] }).places, [{ airport:'JAX', name:'', driveMinutes:null, airportMinutes:null, placeId:'ChIJbeach00001', address:'Jax Beach' }]);
});

test('Google Maps requests: the search, the drive with traffic, and plain reasons when it says no', async () => {
  const sent = [], answers = [];
  const fetch = async (url, options) => { sent.push({ url, headers:options.headers, body:JSON.parse(options.body) }); const [status, body] = answers.shift(); return { ok:status < 400, status, json:async () => body }; };
  const maps = createMaps({ fetch, token:async () => 'tok', project:'huberts-house' });
  answers.push([200, { suggestions:[{ placePrediction:{ placeId:'ChIJabc1234567', text:{ text:'Union Station, Washington, DC, USA' }, structuredFormat:{ mainText:{ text:'Union Station' }, secondaryText:{ text:'Washington, DC, USA' } } } }, { queryPrediction:{ text:{ text:'union' } } }] }]);
  assert.deepEqual(await maps.suggest('union st', 'sess-12345678'), [{ placeId:'ChIJabc1234567', name:'Union Station', detail:'Washington, DC, USA', address:'Union Station, Washington, DC, USA' }]);
  assert.deepEqual([sent[0].url, sent[0].headers.authorization, sent[0].body.input, sent[0].body.sessionToken], ['https://places.googleapis.com/v1/places:autocomplete', 'Bearer tok', 'union st', 'sess-12345678']);
  answers.push([200, { routes:[{ duration:'2875s', staticDuration:'1990s', distanceMeters:15100 }] }]);
  assert.deepEqual(await maps.drive({ placeId:'ChIJabc1234567', airport:{ code:'DCA', city:'Washington' }, departAt:Date.parse('2026-12-20T15:40:00Z'), model:'PESSIMISTIC' }), { minutes:48, typical:34, miles:9.4 });
  const ask = sent[1];
  assert.equal(ask.url, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.equal(ask.headers['x-goog-fieldmask'], 'routes.duration,routes.staticDuration,routes.distanceMeters');
  assert.deepEqual([ask.body.origin, ask.body.destination, ask.body.travelMode, ask.body.routingPreference, ask.body.trafficModel, ask.body.departureTime],
    [{ placeId:'ChIJabc1234567' }, { address:'DCA Airport, Washington' }, 'DRIVE', 'TRAFFIC_AWARE_OPTIMAL', 'PESSIMISTIC', '2026-12-20T15:40:00.000Z']);
  // Switched off → how to switch it on; a project that must be named → asked again with it.
  answers.push([403, { error:{ status:'PERMISSION_DENIED', message:'Routes API has not been used in project 123 before or it is disabled.' } }]);
  await assert.rejects(maps.drive({ placeId:'ChIJabc1234567', airport:{ code:'DCA' }, departAt:Date.now() + 3600000 }), e => e.code === 'failed-precondition' && /gcloud services enable/.test(e.message));
  answers.push([403, { error:{ status:'PERMISSION_DENIED', message:'Your application is authenticating by using local Application Default Credentials. This API requires a quota project.' } }], [200, { suggestions:[] }]);
  assert.deepEqual(await maps.suggest('abc', 'sess-12345678'), []);
  assert.equal(sent.at(-1).headers['x-goog-user-project'], 'huberts-house');
  answers.push([200, { }]);
  await assert.rejects(maps.drive({ placeId:'ChIJabc1234567', airport:{ code:'DCA' }, departAt:Date.now() + 3600000 }), e => e.code === 'not-found');
});
