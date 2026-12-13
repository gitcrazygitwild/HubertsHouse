import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/New_York';
const m = await import('../flight-model.js');
const { parseFlightCommand, describeFlightCommand, eventFlights, spottedFlights } = await import('../flight-spot.js');

const Z = (h, min = 0, day = 6) => new Date(Date.UTC(2026, 11, day, h, min)).toISOString();
const RIC = { code:'RIC', icao:'KRIC', faa:'RIC', tz:'America/New_York', city:'Richmond', name:'Richmond Intl' };
const BOS = { code:'BOS', icao:'KBOS', faa:'BOS', tz:'America/New_York', city:'Boston', name:'Logan Intl' };
const CLT = { code:'CLT', icao:'KCLT', faa:'CLT', tz:'America/New_York', city:'Charlotte', name:'Charlotte/Douglas Intl' };
const leg = (scheduled, extra = {}) => ({ scheduled, estimated:null, actual:null, ...extra });
// AA 1234 RIC → BOS, 2:00 PM to 3:45 PM Eastern on Sunday Dec 6.
const flight = (over = {}) => ({ faId:'AAL1234-1', ident:'AA1234', airline:'American', aircraft:'A321', registration:'N123AA', inboundId:'AAL552-1',
  origin:RIC, destination:BOS, out:leg(Z(19)), off:leg(Z(19, 15)), on:leg(Z(20, 35)), in:leg(Z(20, 45)),
  gate:{ origin:'B4', destination:null }, terminal:{ origin:null, destination:'B' }, baggage:null, cancelled:false, diverted:false, text:'Scheduled', progress:0, ...over });
const inbound = (over = {}) => ({ ident:'AA552', origin:CLT, destination:RIC, aircraft:'A321', out:leg(Z(16, 30)), off:leg(Z(16, 45)), on:leg(Z(18, 5)), in:leg(Z(18, 15), { estimated:Z(18, 45) }), cancelled:false, ...over });

test('flight numbers: codes, ICAO codes and airline names; words and times don’t count', () => {
  assert.equal(m.normalizeIdent('aa 1234').ident, 'AA1234');
  assert.equal(m.normalizeIdent('AAL1234').ident, 'AA1234');
  assert.equal(m.normalizeIdent('American 1234').name, 'American');
  assert.equal(m.normalizeIdent('Delta flight 088').ident, 'DL88');
  assert.equal(m.normalizeIdent('B6-123').ident, 'B6123');
  assert.equal(m.normalizeIdent('hello'), null);
  assert.equal(m.normalizeIdent('AA 0'), null);
  assert.equal(m.flightLabel('UA567'), 'UA 567');
  assert.deepEqual(m.findFlights('Boston trip — AA 1234 RIC→BOS, back on UA567').map(f => f.ident), ['AA1234', 'UA567']);
  assert.deepEqual(m.findFlights('Southwest #456 then Delta flight 88').map(f => f.ident), ['WN456', 'DL88']);
  assert.deepEqual(m.findFlights('flight AS 12').map(f => f.ident), ['AS12'], 'Alaska needs “flight” in front');
  assert.deepEqual(m.findFlights('Standup 9 AM 10, then AS 12 copies'), [], 'AM and AS on their own are words');
  assert.deepEqual(m.findFlights('meet aa 1234 at UA 10:30'), [], 'lower-case codes in a sentence and clock times aren’t flights');
  // A phone capitalizes only the first letter of a note: at the start of a line, any case counts.
  assert.deepEqual(m.findFlights('Aa1234').map(f => f.ident), ['AA1234']);
  assert.deepEqual(m.findFlights('Confirmation ABC123\n  ua 567 at 7am\nDl 88').map(f => f.ident), ['UA567', 'DL88']);
  assert.deepEqual(m.findFlights('As 12 of us are going\nAm 10 ok?\nua 10:30'), [], 'word-like codes and clock times still don’t');
});

test('reading AeroAPI: keep what we use and pick the flight on the right day', () => {
  const raw = (id, out, extra = {}) => ({ ident:`AAL${id}`, ident_iata:`AA${id}`, fa_flight_id:`AAL${id}-${out}`, operator_iata:'AA', aircraft_type:'A321',
    origin:{ code_iata:'RIC', code_icao:'KRIC', code_lid:'RIC', timezone:'America/New_York', city:'Richmond' },
    destination:{ code_iata:'BOS', code_icao:'KBOS', timezone:'America/New_York', city:'Boston' },
    scheduled_out:out, estimated_out:out, scheduled_in:new Date(Date.parse(out) + 6300000).toISOString(), gate_origin:'B4', status:'Scheduled', registration:'N1', secret:'dropped', ...extra });
  const f = m.summarizeFlight(raw(1234, Z(19), { inbound_fa_flight_id:'AAL552-x', baggage_claim:'3', progress_percent:0 }));
  assert.equal(f.ident, 'AA1234'); assert.equal(f.airline, 'American'); assert.equal(f.origin.code, 'RIC'); assert.equal(f.origin.tz, 'America/New_York');
  assert.equal(f.out.scheduled, Z(19)); assert.equal(f.inboundId, 'AAL552-x'); assert.equal(f.baggage, '3'); assert.equal(f.secret, undefined);
  assert.equal(m.flightPhase(f), 'scheduled'); assert.equal(m.flightPhase(null), 'waiting');
  // 11:30 PM Eastern on Dec 6 is Dec 7 in UTC; it still counts as Dec 6 at RIC.
  const list = [raw(1234, Z(4, 30, 7)), raw(1234, Z(19)), raw(1234, Z(19, 0, 7))];
  assert.equal(m.airportDate(Z(4, 30, 7), 'America/New_York'), '2026-12-06');
  assert.equal(m.pickFlight(list, { date:'2026-12-06' }).out.scheduled, Z(19), 'the earliest that day');
  assert.equal(m.pickFlight(list, { date:'2026-12-06', departs:Z(3, 0, 7) }).out.scheduled, Z(4, 30, 7), 'the closest to the plan’s time');
  assert.equal(m.pickFlight(list, { date:'2026-12-09' }), null);
  assert.equal(m.turnMinutes('CRJ9'), 30); assert.equal(m.turnMinutes('B789'), 60); assert.equal(m.turnMinutes('A321'), 40);
});

test('FAA airport events and minutes in words', () => {
  assert.equal(m.faaMinutes('1 hour and 15 minutes'), 75); assert.equal(m.faaMinutes('46 minutes'), 46);
  assert.equal(m.faaMinutes('1:15'), 75); assert.equal(m.faaMinutes(45), 45); assert.equal(m.faaMinutes(''), null);
  const events = [{ airportId:'BOS', arrivalDelay:{ arrivalDeparture:{ min:'15 minutes', max:'30 minutes', trend:'Increasing' }, reason:'WX:Snow' },
    groundDelay:{ avgDelay:'46 minutes', maxDelay:'1 hour and 30 minutes', endTime:'2026-12-06T23:59:00Z', impactingCondition:'Weather / Snow' } }];
  const bos = m.airportProblems(events, 'BOS');
  assert.deepEqual([bos.arrivalDelay.min, bos.arrivalDelay.max, bos.arrivalDelay.reason], [15, 30, 'Snow']);
  assert.deepEqual([bos.groundDelay.avg, bos.groundDelay.max, bos.groundDelay.reason], [46, 90, 'Snow']);
  assert.equal(bos.groundStop, null); assert.equal(bos.closure, null);
  assert.deepEqual(m.airportProblems(events, 'RIC'), { code:'RIC', none:true });
  assert.equal(m.airportProblems(null, 'RIC'), null);
});

test('airport forecasts: groups, times across midnight and what could slow flights', () => {
  const raw = 'TAF KBOS 061130Z 0612/0718 31015G28KT P6SM BKN030 FM061800 32020G38KT 2SM -SN BKN008 TEMPO 0620/0624 1/2SM +SN VV004 PROB30 0702/0706 TSRA BKN020CB';
  const taf = m.parseTaf(raw, Date.parse(Z(12)));
  assert.equal(taf.from, Date.parse(Z(12))); assert.equal(taf.to, Date.parse(Z(18, 0, 7)));
  assert.deepEqual(taf.groups.map(g => g.kind), ['BASE', 'FM', 'TEMPO', 'PROB']);
  assert.equal(taf.groups[0].to, Date.parse(Z(18)), 'the base runs until the first FM');
  assert.equal(taf.groups[2].to, Date.parse(Z(0, 0, 7)), 'hour 24 is midnight');
  assert.deepEqual([taf.groups[1].gustKt, taf.groups[1].visMiles, taf.groups[1].ceilingFt], [38, 2, 800]);
  assert.equal(taf.groups[2].visMiles, 0.5); assert.equal(taf.groups[3].cb, true);
  assert.deepEqual(m.weatherAround(taf, Z(13), { before:0, after:0 }), { level:1, reasons:['gusts to 32 mph'] });
  const evening = m.weatherAround(taf, Z(21));
  assert.equal(evening.level, 2); assert.ok(evening.reasons.includes('snow')); assert.ok(evening.reasons.length <= 3);
  assert.equal(m.weatherAround(taf, Z(4, 0, 7)).level, 2, 'a 30% thunderstorm chance counts a little less');
  assert.equal(m.weatherAround(taf, Z(12, 0, 8)), null, 'past the forecast');
  assert.equal(m.parseTaf('not a taf'), null);
});

test('our call: the plane before yours, the FAA and the forecasts, with reasons', () => {
  const now = new Date(Z(16)); // three hours before 2:00 PM
  const late = m.flightCall({ flight:flight(), inbound:inbound(), now });
  assert.equal(late.risk, 'some'); assert.equal(late.minutes, 25); assert.equal(late.projectedOut, Z(19, 25));
  assert.match(late.reasons[0].text, /^Your plane \(AA 552 from CLT\) gets in about 1:45 PM; with ~40 min to turn it around, the earliest it can leave is 2:25 PM \(25 min late\)\.$/);
  assert.deepEqual(late.sources, ['airline', 'inbound']);
  const held = m.flightCall({ flight:flight(), inbound:inbound(), airports:{ destination:{ code:'BOS', groundDelay:{ avg:50, reason:'Snow' } } }, weather:{ destination:{ level:2, reasons:['snow'] } }, now });
  assert.equal(held.risk, 'high'); assert.equal(held.minutes, 50);
  assert.ok(held.reasons.some(r => /Flights to BOS are being held for about 50 min on average \(snow\)/.test(r.text)));
  assert.ok(held.reasons.some(r => r.text === 'BOS forecast around landing: snow.' && r.icon === '🌨'));
  const here = m.flightCall({ flight:flight(), inbound:inbound({ in:leg(Z(18, 15), { actual:Z(18, 10) }) }), now });
  assert.equal(here.risk, 'low'); assert.match(here.reasons[0].text, /already here/);
  const stop = m.flightCall({ flight:flight(), airports:{ origin:{ code:'RIC', groundStop:{ until:Z(20), reason:'Thunderstorms' } } }, now });
  assert.equal(stop.risk, 'high'); assert.equal(stop.minutes, 60, 'held until the ground stop ends');
  assert.equal(m.flightCall({ flight:flight({ cancelled:true }), now }).risk, 'cancelled');
  const gone = m.flightCall({ flight:flight({ out:leg(Z(19), { actual:Z(19, 22) }) }), now });
  assert.deepEqual([gone.risk, gone.minutes, gone.reasons[0].text], ['final', 22, 'It left 22 min late.']);
  const far = m.flightCall({ flight:flight(), now:new Date(Z(12, 0, 3)) });
  assert.equal(far.risk, 'early'); assert.match(far.reasons.at(-1).text, /^Too early to call/);
  assert.equal(m.flightCall({ flight:flight(), now }).reasons[0].text, 'Nothing we can see points to a delay.');
});

test('one line for a flight, and when to leave for the airport', () => {
  assert.equal(m.flightHeadline(flight()), 'On time · 2:00 PM');
  assert.equal(m.flightHeadline(flight({ out:leg(Z(19), { estimated:Z(19, 40) }) })), 'Delayed 40 min · now 2:40 PM');
  assert.equal(m.flightHeadline(flight({ out:leg(Z(19), { actual:Z(19, 5) }), off:leg(Z(19, 15), { actual:Z(19, 20) }), in:leg(Z(20, 45), { estimated:Z(20, 50) }) })), 'In the air · lands 3:50 PM');
  assert.equal(m.flightHeadline(flight({ in:leg(Z(20, 45), { actual:Z(20, 30) }) })), 'Arrived 3:30 PM · 15 min early');
  assert.equal(m.flightHeadline(null), 'Waiting for FlightAware');
  assert.deepEqual(m.leaveBy(flight()), { at:Z(17, 5), base:Z(19), drive:25, airport:90, adjusted:false, from:null, source:'home', traffic:null });
  const moved = m.leaveBy(flight({ out:leg(Z(19), { estimated:Z(19, 40) }) }));
  assert.equal(moved.at, Z(17, 30), 'a 40-minute delay buys 25 minutes'); assert.equal(moved.adjusted, true);
  assert.equal(m.leaveBy(flight(), { homeAirport:'BOS' }), null, 'only from home');
  assert.equal(m.leaveBy(flight({ out:leg(Z(19), { actual:Z(19) }) })), null);
  assert.equal(m.leaveBy(flight(), { driveMinutes:40, airportMinutes:60 }).at, Z(17, 20));
});

test('leaving from somewhere other than home: a saved place for that airport, or one flight’s own', () => {
  const DCA = { code:'DCA', icao:'KDCA', faa:'DCA', tz:'America/New_York', city:'Washington', name:'Reagan National' };
  const fromDC = flight({ origin:DCA }), places = [{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:35, airportMinutes:120 }, { airport:'JAX', name:'', driveMinutes:30, airportMinutes:null }];
  assert.equal(m.leaveBy(fromDC), null, 'another airport with nothing saved: no guess');
  const dc = m.leaveBy(fromDC, { places });
  assert.deepEqual([dc.at, dc.drive, dc.airport, dc.from, dc.source], [Z(16, 25), 35, 120, 'Mom & Dad’s', 'place']);
  assert.equal(m.leaveText(dc), '35 min drive from Mom & Dad’s + 120 min at the airport');
  const jax = m.leaveBy(flight({ origin:{ ...DCA, code:'JAX' } }), { places, airportMinutes:75 });
  assert.deepEqual([jax.drive, jax.airport, jax.from], [30, 75, null], 'no time of its own: the household’s usual');
  assert.equal(m.leaveText(jax), '30 min drive + 75 min at the airport');
  // One flight's own wins everywhere, home included; its time at the airport falls back to the place's.
  const own = m.leaveBy(fromDC, { places }, { name:'the office', driveMinutes:50, airportMinutes:null });
  assert.deepEqual([own.at, own.from, own.airport, own.source], [Z(16, 10), 'the office', 120, 'flight']);
  assert.equal(m.leaveBy(flight(), {}, { name:'work', driveMinutes:10, airportMinutes:60 }).at, Z(17, 50));
  assert.equal(m.leaveBy(flight(), { places:[{ airport:'RIC', name:'x', driveMinutes:99 }] }).drive, 25, 'the home airport keeps the home drive');
  assert.equal(m.leaveBy(fromDC, { places }, { driveMinutes:'soon' }).source, 'place', 'a broken one is ignored');
  // The nudge says where from.
  const record = { id:'aa1234-2026-12-06', status:fromDC, leaveFrom:null };
  assert.equal(m.leaveAlert(record, { places }, new Date(Z(16, 5))).body, 'AA 1234 to Boston leaves DCA at 2:00 PM, on time · gate B4. 35 min drive from Mom & Dad’s + 120 min at the airport.');
  assert.equal(m.leaveAlert({ ...record, leaveFrom:{ name:'the office', driveMinutes:50 } }, { places }, new Date(Z(15, 50))).title, 'Leave for the airport by 11:10 AM 🚗');
});

test('when to look again: sparing far out, every 15 minutes near takeoff, done after landing', () => {
  const now = new Date(Z(16)), H = 3600000, MIN = 60000;
  assert.equal(m.nextCheck({ status:null, date:'2026-12-10', departs:Z(19, 0, 10) }, now), Date.parse(Z(19, 0, 10)) - 47 * H, 'not until FlightAware lists it');
  assert.equal(m.nextCheck({ status:null, date:'2026-12-06', departs:Z(19) }, now), +now + H);
  assert.equal(m.nextCheck({ status:flight() }, now), +now + 30 * MIN, '3 hours out');
  assert.equal(m.nextCheck({ status:flight() }, new Date(Z(18))), Date.parse(Z(18)) + 15 * MIN, '1 hour out');
  assert.equal(m.nextCheck({ status:flight() }, new Date(Z(9))), Date.parse(Z(9)) + 3 * H, '10 hours out');
  assert.equal(m.nextCheck({ status:flight() }, new Date(Z(13, 0, 5))), Date.parse(Z(13, 0, 5)) + 6 * H, '30 hours out: until a day ahead');
  const flying = flight({ out:leg(Z(19), { actual:Z(19) }), off:leg(Z(19, 15), { actual:Z(19, 15) }), in:leg(Z(20, 45), { estimated:Z(20, 45) }) });
  assert.equal(m.nextCheck({ status:flying }, new Date(Z(19, 20))), Date.parse(Z(19, 20)) + 45 * MIN);
  assert.equal(m.nextCheck({ status:flying }, new Date(Z(20, 10))), Date.parse(Z(20, 10)) + 15 * MIN);
  assert.equal(m.nextCheck({ status:flight({ in:leg(Z(20, 45), { actual:Z(20, 40) }) }) }, now), null);
  assert.equal(m.nextCheck({ status:flight({ cancelled:true }) }, now), null);
});

test('alerts: delays that matter, gate changes, back on time, cancellations, landings, and the leave nudge', () => {
  const id = 'aa1234-2026-12-06', delayed = min => flight({ out:leg(Z(19), { estimated:new Date(Date.parse(Z(19)) + min * 60000).toISOString() }) });
  let step = m.flightAlerts(flight(), { ...delayed(30), gate:{ origin:'B6' } }, { id });
  assert.deepEqual(step.alerts.map(a => a.key), [`flight:${id}:delay:30`, `flight:${id}:gate:B6`]);
  assert.equal(step.alerts[0].title, '✈️ AA 1234 delayed 30 min'); assert.equal(step.alerts[0].body, 'Now leaving RIC around 2:30 PM (was 2:00 PM). Gate B6.');
  assert.equal(step.alerts[1].body, 'Now leaving from gate B6, not B4.'); assert.ok(step.alerts.every(a => a.kind === 'flight'));
  assert.equal(step.notified.delay, 30);
  assert.deepEqual(m.flightAlerts(delayed(30), delayed(38), { id, notified:step.notified }).alerts, [], 'a few minutes more isn’t news');
  step = m.flightAlerts(delayed(38), delayed(50), { id, notified:step.notified });
  assert.deepEqual(step.alerts.map(a => a.key), [`flight:${id}:delay:50`]);
  step = m.flightAlerts(delayed(50), flight(), { id, notified:step.notified });
  assert.match(step.alerts[0].key, new RegExp(`^flight:${id}:ontime:`)); assert.equal(step.alerts[0].title, '✈️ AA 1234 is back on time');
  assert.equal(m.flightAlerts(flight(), flight({ cancelled:true }), { id }).alerts[0].body, 'Your flight to Boston on Sun, Dec 6 was cancelled. Check the American app to rebook.');
  const high = { risk:'high', reasons:[{ tone:'warn', text:'Flights to BOS are being held.' }] };
  step = m.flightAlerts(flight(), flight(), { id, call:high, prevCall:{ risk:'some' } });
  assert.deepEqual(step.alerts.map(a => [a.key, a.body]), [[`flight:${id}:risk-high`, 'Flights to BOS are being held.']]);
  assert.deepEqual(m.flightAlerts(flight(), flight(), { id, call:high, prevCall:{ risk:'low' }, notified:step.notified }).alerts, [], 'once');
  const landed = m.flightAlerts(flight(), flight({ out:leg(Z(19), { actual:Z(19) }), in:leg(Z(20, 45), { actual:Z(21, 5) }), baggage:'3' }), { id }).alerts;
  assert.deepEqual(landed.map(a => [a.title, a.body]), [['✈️ AA 1234 landed in Boston', 'At the gate at 4:05 PM, 20 min late. Bags at carousel 3.']]);
  // Leave by 12:05 PM: the 11:45 run (20 minutes ahead) nudges; 11:30 and 11:55 don't.
  const record = { id, status:flight() };
  const nudge = m.leaveAlert(record, {}, new Date(Z(16, 45)));
  assert.deepEqual([nudge.key, nudge.title], [`flight:${id}:leave`, 'Leave for the airport by 12:05 PM 🚗']);
  assert.equal(nudge.body, 'AA 1234 to Boston leaves RIC at 2:00 PM, on time · gate B4. 25 min drive + 90 min at the airport.');
  assert.equal(m.leaveAlert(record, {}, new Date(Z(16, 30))), null); assert.equal(m.leaveAlert(record, {}, new Date(Z(16, 55))), null);
});

test('keeping score: the last call an hour or more ahead against what happened', () => {
  const left = flight({ out:leg(Z(19), { actual:Z(19, 30) }) });
  const calls = [{ at:Z(13), risk:'early', minutes:0 }, { at:Z(16), risk:'some', minutes:25 }, { at:Z(18, 30), risk:'high', minutes:60 }];
  assert.deepEqual(m.flightOutcome({ status:left, calls }), { actual:30, called:25, risk:'some', at:Z(16), hit:true });
  assert.deepEqual(m.flightOutcome({ status:left, calls:[{ at:Z(18, 30), risk:'high', minutes:60 }] }), { actual:30, called:null, hit:null }, 'a call 30 minutes ahead doesn’t count');
  assert.equal(m.flightOutcome({ status:flight() }), null, 'not gone yet');
  assert.deepEqual(m.flightRecord([{ outcome:{ hit:true } }, { outcome:{ hit:false } }, { outcome:{ hit:null } }, {}]), { flights:2, hits:1 });
});

test('quick add: “track AA 1234 Fri” and friends, and plain plans left alone', () => {
  const now = new Date('2026-12-06T10:00:00-05:00'); // a Sunday
  assert.deepEqual(parseFlightCommand('track AA 1234 Fri', now), { ident:'AA1234', label:'AA 1234', name:'American', date:'2026-12-11', departs:null, note:'' });
  assert.deepEqual(parseFlightCommand('flight dl123 tomorrow 7am', now), { ident:'DL123', label:'DL 123', name:'Delta', date:'2026-12-07', departs:'2026-12-07T12:00:00.000Z', note:'' });
  assert.equal(parseFlightCommand('AA 1234 Dec 20', now).date, '2026-12-20');
  assert.equal(parseFlightCommand('track my flight American 88 Friday', now).ident, 'AA88');
  assert.equal(parseFlightCommand('✈️ B6 123 Sat 6:15am', now).departs, '2026-12-12T11:15:00.000Z');
  assert.equal(parseFlightCommand('track AA1234', now).date, '2026-12-06', 'today when no day is given');
  for (const plan of ['Dinner with AA folks Friday', 'UA 567 dinner Fri', 'Pediatrician Tue 3pm', '']) assert.equal(parseFlightCommand(plan, now), null, plan);
  assert.equal(describeFlightCommand(parseFlightCommand('track AA 1234 Fri', now)), 'Track ✈️ AA 1234 (American) on Fri, Dec 11');
  assert.equal(describeFlightCommand(parseFlightCommand('flight dl123 tomorrow 7am', now)), 'Track ✈️ DL 123 (Delta) on Mon, Dec 7 around 7:00 AM');
});

test('flights spotted in the calendar: title and place first, notes only when they’re silent', () => {
  const now = new Date('2026-12-06T10:00:00-05:00');
  const ev = (id, title, start, props = {}, allDay = false) => ({ id, title, start, allDay, extendedProps:{ sourceId:id, ...props } });
  const trip = ev('t1', 'Fly to Boston AA 1234', '2026-12-11T07:00:00-05:00', { notes:'Back on AA 2231 Thursday' });
  assert.deepEqual(eventFlights(trip).map(f => [f.ident, f.date, f.departs, f.eventId]), [['AA1234', '2026-12-11', '2026-12-11T12:00:00.000Z', 't1']]);
  assert.deepEqual(eventFlights(ev('t2', 'Boston trip', '2026-12-11', { notes:'Flights: B6 123 out, B6 456 back' }, true)).map(f => [f.ident, f.departs]), [['B6123', null]]);
  assert.deepEqual(eventFlights({ title:'AA 1' }), [], 'no start, no flight');
  const events = [trip, ev('t3', 'Home on AA 2231', '2026-12-17T15:00:00-05:00'), ev('t4', 'DL 88 to Atlanta', '2027-03-01T08:00:00-05:00'),
    ev('t5', 'Old trip UA 9', '2026-12-01T08:00:00-05:00'), ev('t6', 'Lunch', '2026-12-08T12:00:00-05:00'), ev('t7', 'UA 567', '2026-12-09T09:00:00-05:00')];
  const found = spottedFlights(events, { now, tracked:[{ ident:'AA2231', date:'2026-12-17' }], dismissed:['UA567-2026-12-09'] });
  assert.deepEqual(found.map(f => f.key), ['AA1234-2026-12-11'], 'not tracked ones, waved-off ones, past ones, or ones more than 60 days out');
});

test('the busiest travel weeks of the year, in the airport’s own time zone', () => {
  const at = (iso, tz = 'America/New_York') => m.busyTravel(Date.parse(iso), tz);
  assert.equal(at('2026-11-24T15:00:00Z'), 'Thanksgiving week', 'the Tuesday before (Thanksgiving is Nov 26)');
  assert.equal(at('2026-11-30T15:00:00Z'), 'Thanksgiving week', 'the Monday after');
  assert.equal(at('2026-12-01T15:00:00Z'), null);
  assert.equal(at('2026-11-24T03:00:00Z'), null, 'still Monday night in New York');
  assert.equal(at('2026-12-19T15:00:00Z'), 'the holidays'); assert.equal(at('2027-01-03T15:00:00Z'), 'the holidays'); assert.equal(at('2027-01-04T15:00:00Z'), null);
  assert.equal(at('2027-05-28T15:00:00Z'), 'Memorial Day weekend', 'Friday before May 31'); assert.equal(at('2027-05-27T15:00:00Z'), null);
  assert.equal(at('2026-09-05T15:00:00Z'), 'Labor Day weekend'); assert.equal(at('2026-07-03T15:00:00Z'), 'the Fourth of July');
  assert.equal(at('2026-03-10T15:00:00Z'), null);
});

test('leaving from an address: the drive with traffic wins, the typed minutes are the fallback', () => {
  const home = { placeId:'ChIJhome000001', address:'Monument Ave, Richmond, VA' }, settings = { homePlace:{ name:'', ...home } };
  const route = { key:'ChIJhome000001>RIC', minutes:38, typical:24, departAt:Z(16, 52), busy:null, live:false, checkedAt:Z(9) };
  assert.equal(m.routeKey(home.placeId, 'RIC'), route.key);
  const withTraffic = m.leaveBy(flight(), settings, null, route);
  assert.deepEqual([withTraffic.at, withTraffic.drive, withTraffic.traffic], [Z(16, 52), 38, { at:Z(16, 52), busy:null, live:false, typical:24 }]);
  assert.equal(m.leaveText(withTraffic, 'America/New_York'), '38 min drive with Sun 11:52 AM traffic + 90 min at the airport');
  assert.equal(m.leaveText({ ...withTraffic, traffic:{ ...withTraffic.traffic, busy:'the holidays' } }, 'America/New_York'), '38 min drive with Sun 11:52 AM traffic (cautious for the holidays) + 90 min at the airport');
  assert.equal(m.leaveText({ ...withTraffic, from:'Mom & Dad’s', traffic:{ live:true } }), '38 min drive from Mom & Dad’s with today’s traffic + 90 min at the airport');
  assert.equal(m.leaveBy(flight(), settings, null, { ...route, key:'ChIJother0001>RIC' }).drive, 25, 'a drive from somewhere else doesn’t count');
  assert.equal(m.leaveBy(flight(), settings).traffic, null);
  // A saved airport with only an address: no leave-by until the drive is worked out.
  const DCA = { code:'DCA', icao:'KDCA', faa:'DCA', tz:'America/New_York', city:'Washington', name:'Reagan National' };
  const places = [{ airport:'DCA', name:'Mom & Dad’s', driveMinutes:null, airportMinutes:120, placeId:'ChIJmomdad0001', address:'Arlington, VA' }];
  assert.equal(m.leaveBy(flight({ origin:DCA }), { places }), null);
  assert.equal(m.departurePlace('DCA', { places }).placeId, 'ChIJmomdad0001');
  assert.equal(m.leaveBy(flight({ origin:DCA }), { places }, null, { ...route, key:'ChIJmomdad0001>DCA', minutes:41 }).at, Z(16, 19));
  // One flight's own address.
  const own = { name:'the hotel', placeId:'ChIJhotel00001', address:'Downtown', driveMinutes:20, airportMinutes:null };
  assert.equal(m.leaveBy(flight(), settings, own).drive, 20, 'typed minutes until the drive is worked out');
  assert.equal(m.leaveBy(flight(), settings, own, { ...route, key:'ChIJhotel00001>RIC', minutes:33 }).drive, 33);
});

test('when to ask Google Maps for a flight’s drive again', () => {
  const settings = { homePlace:{ name:'', placeId:'ChIJhome000001', address:'Richmond' } }, at = (h, min = 0) => new Date(Z(h, min));
  assert.equal(m.routePlan({ status:flight() }, {}, at(9)), null, 'no address, nothing to ask');
  const first = m.routePlan({ status:flight() }, settings, at(9));
  assert.deepEqual([first.key, new Date(first.departAt).toISOString(), first.live, first.model, first.busy, first.count, first.airport.code], ['ChIJhome000001>RIC', Z(17, 5), false, 'BEST_GUESS', null, 1, 'RIC']);
  const route = { key:first.key, minutes:38, departAt:Z(16, 52), live:false, checkedAt:Z(9), count:1 };
  assert.equal(m.routePlan({ status:flight(), route }, settings, at(10)), null, 'already worked out for this leave time');
  const late = flight({ out:leg(Z(19), { estimated:Z(20, 10) }) });
  assert.ok(m.routePlan({ status:late, route }, settings, at(10)), 'the leave-by moved an hour: ask again');
  const live = m.routePlan({ status:flight(), route }, settings, at(14));
  assert.equal(live.live, true, 'in the last three hours: today’s traffic');
  assert.equal(m.routePlan({ status:flight(), route:{ ...route, live:true, checkedAt:Z(13, 40) } }, settings, at(14)), null, 'checked 20 minutes ago');
  assert.ok(m.routePlan({ status:flight(), route:{ ...route, live:true, checkedAt:Z(13, 10) } }, settings, at(14)));
  assert.equal(m.routePlan({ status:flight(), route }, settings, at(16, 50)), null, 'time to go already');
  assert.equal(m.routePlan({ status:flight(), routeProblemAt:Z(8, 30) }, settings, at(9)), null, 'a problem waits two hours');
  assert.ok(m.routePlan({ status:flight(), routeProblemAt:Z(8, 30) }, settings, at(9), { force:true }), '…unless asked');
  assert.equal(m.routePlan({ status:flight(), route:{ ...route, departAt:Z(12), count:12 } }, settings, at(9)), null, 'at most a dozen asks a flight');
  const holiday = flight({ out:leg(Z(19, 0, 22)) });
  assert.equal(m.routePlan({ status:holiday }, settings, at(9)).model, 'PESSIMISTIC');
  assert.equal(m.routePlan({ status:{ ...flight(), cancelled:true } }, settings, at(9)), null);
});
