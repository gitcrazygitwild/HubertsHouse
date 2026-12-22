import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
const { createThermostat, createTccClient, readThermostat, planChange, applySettings, readCookies, cookieHeader, quarterHourClock, lateChange, reason } = await import('../functions/thermostat.js');
const { encryptCredential, decryptCredential } = await import('../functions/crypto.js');

const KEY = randomBytes(32).toString('base64'), NOW = Date.parse('2026-12-07T15:00:00Z');
function fakeDb() {
  const docs = new Map();
  return { docs, doc:path => ({ get:async () => ({ exists:docs.has(path), data:() => structuredClone(docs.get(path)) }),
    set:async (data, opts) => { docs.set(path, opts?.merge ? { ...(docs.get(path) || {}), ...structuredClone(data) } : structuredClone(data)); }, delete:async () => { docs.delete(path); } }) };
}
// One reading as TCC's CheckDataSession sends it: heating to 70, cooling at 78, on the schedule.
const SESSION = ({ ui = {}, fan = {}, live = true } = {}) => ({ success:true, deviceLive:live, communicationLost:false, latestData:{ hasFan:true,
  uiData:{ DispTemperature:72, HeatSetpoint:70, CoolSetpoint:78, DisplayUnits:'F', StatusHeat:0, StatusCool:0, HeatNextPeriod:68, CoolNextPeriod:68,
    HeatLowerSetptLimit:40, HeatUpperSetptLimit:90, CoolLowerSetptLimit:50, CoolUpperSetptLimit:99, Deadband:3, SystemSwitchPosition:1,
    SwitchHeatAllowed:true, SwitchCoolAllowed:true, SwitchOffAllowed:true, SwitchAutoAllowed:true, SwitchEmergencyHeatAllowed:false,
    IndoorHumidity:41, IndoorHumiditySensorAvailable:true, IndoorHumiditySensorNotFault:true, OutdoorTemperature:128, OutdoorTemperatureAvailable:false,
    EquipmentOutputStatus:1, ScheduleCapable:true, ...ui },
  fanData:{ fanMode:0, fanModeAutoAllowed:true, fanModeOnAllowed:true, fanModeCirculateAllowed:true, fanModeFollowScheduleAllowed:false, fanIsRunning:true, ...fan } } });
const LOCATION = { LocationID:9001, Name:'Home', Devices:[{ DeviceID:123456, Name:'Hallway', MacID:'00D02D000000' }] };

// The TCC website: sign-in sets cookies and redirects; data needs the session; it can end a session.
function tcc({ password = 'right', offline = false } = {}) {
  const calls = []; let session = null, logins = 0, reading = SESSION({ live:!offline });
  const reply = (status, { json, html, location, cookies = [] } = {}) => ({ status, ok:status >= 200 && status < 300,
    headers:{ get:name => ({ 'content-type':json !== undefined ? 'application/json; charset=utf-8' : 'text/html', location })[name.toLowerCase()] ?? null, getSetCookie:() => cookies },
    json:async () => json, text:async () => html || '' });
  const fetch = async (url, init = {}) => {
    const { pathname, search } = new URL(url), cookie = init.headers?.cookie || '', method = init.method || 'GET';
    calls.push({ method, path:pathname, search, body:init.body, cookie, redirect:init.redirect });
    const signedIn = session && cookie.includes(`.ASPXAUTH_TRUEHOME=${session}`);
    if (pathname === '/portal' && method === 'POST') {
      logins += 1;
      const form = new URLSearchParams(init.body);
      if (form.get('Password') !== password) return reply(200, { html:'<form>Invalid username or password</form>' });
      session = `S${logins}`;
      return reply(302, { location:'/portal/', cookies:[`.ASPXAUTH_TRUEHOME=${session}; expires=Mon, 07-Dec-2126 15:00:00 GMT; path=/; HttpOnly`, 'ASP.NET_SessionId=abc; path=/'] });
    }
    if (pathname === '/portal' || pathname === '/portal/') return reply(200, { html:'<html>portal</html>' });
    if (!signedIn) return reply(302, { location:'/portal/?ReturnUrl=%2fportal' });
    if (pathname === '/portal/Location/GetLocationListData/') return reply(200, { json:[LOCATION] });
    if (pathname === '/portal/Device/CheckDataSession/123456') return reply(200, { json:reading });
    if (pathname === '/portal/Device/SubmitControlScreenChanges') { reading = applySettings(reading, JSON.parse(init.body)); return reply(200, { json:{ success:1 } }); }
    return reply(404, { html:'nope' });
  };
  return { fetch, calls, logins:() => logins, endSession:() => { session = 'gone'; }, setPassword:p => { password = p; }, setLive:live => { reading = { ...reading, deviceLive:live }; } };
}
const service = (fake, { db = fakeDb(), now = () => NOW, log = () => {} } = {}) => ({ db, home:createThermostat({ db, key:() => KEY, encrypt:encryptCredential, decrypt:decryptCredential, client:createTccClient({ fetch:fake.fetch }), now, log, timeZone:'America/New_York' }) });

test('a TCC reading becomes a simple thermostat; what TCC doesn’t have stays hidden', () => {
  assert.deepEqual(readThermostat(LOCATION.Devices[0], SESSION(), LOCATION), {
    id:'123456', name:'Hallway', place:'Home', online:true, unit:'F', temperature:72, humidity:41, outdoor:null,
    mode:'heat', modes:['heat', 'cool', 'auto', 'off'], heat:70, cool:78, heatRange:[40, 90], coolRange:[50, 99], deadband:3, scheduled:true,
    hold:'schedule', holdUntil:null, running:'heat', fan:{ mode:'auto', modes:['auto', 'on', 'circulate'], running:true } });
  const held = readThermostat({ DeviceID:1 }, SESSION({ ui:{ StatusHeat:1, HeatNextPeriod:68, EquipmentOutputStatus:0 }, fan:{ fanIsRunning:false } }));
  assert.deepEqual([held.hold, held.holdUntil, held.running, held.name], ['temporary', '17:00', 'idle', 'Thermostat']);
  const auto = readThermostat({ DeviceID:1 }, SESSION({ ui:{ SystemSwitchPosition:5, StatusCool:2 } }));
  assert.deepEqual([auto.mode, auto.hold], ['auto', 'permanent'], 'in auto, the side that is holding counts');
  const bare = readThermostat({ DeviceID:2 }, { deviceLive:true, communicationLost:true, latestData:{ uiData:{ DispTemperature:21.5, DisplayUnits:'C' } } });
  assert.deepEqual([bare.online, bare.unit, bare.temperature, bare.humidity, bare.fan, bare.running, bare.mode], [false, 'C', 21.5, null, null, null, null]);
  assert.equal(quarterHourClock(0), '00:00'); assert.equal(quarterHourClock(95), '23:45'); assert.equal(quarterHourClock(96), null);
});

test('changes: limits, the schedule becomes a hold, the other setpoint keeps its distance, modes and fan only when allowed', () => {
  const s = SESSION();
  assert.deepEqual(planChange(s, { heat:71 }), { HeatSetpoint:71, CoolSetpoint:78, StatusHeat:1, StatusCool:1 }, 'on the schedule: hold until the next change');
  assert.deepEqual(planChange(s, { heat:76 }), { HeatSetpoint:76, CoolSetpoint:79, StatusHeat:1, StatusCool:1 }, 'cool moves up to stay 3° away');
  assert.deepEqual(planChange(s, { cool:72 }), { CoolSetpoint:72, HeatSetpoint:69, StatusHeat:1, StatusCool:1 });
  assert.deepEqual(planChange(SESSION({ ui:{ StatusHeat:2, StatusCool:2 } }), { heat:68 }), { HeatSetpoint:68, CoolSetpoint:78 }, 'already holding: stays held');
  assert.deepEqual(planChange(SESSION({ ui:{ ScheduleCapable:false } }), { heat:68 }), { HeatSetpoint:68, CoolSetpoint:78 }, 'no schedule: no hold');
  assert.deepEqual(planChange(SESSION({ ui:{ DisplayUnits:'C', HeatLowerSetptLimit:4.5, HeatUpperSetptLimit:32, CoolSetpoint:26, Deadband:0 } }), { heat:21.3 }), { HeatSetpoint:21.5, CoolSetpoint:26, StatusHeat:1, StatusCool:1 }, 'Celsius in halves');
  assert.throws(() => planChange(s, { heat:95 }), /Choose 40° to 90°/);
  assert.throws(() => planChange(s, { heat:'warm' }), /Choose 40° to 90°/);
  assert.deepEqual(planChange(s, { mode:'cool' }), { SystemSwitch:3 });
  assert.deepEqual(planChange(s, { mode:'auto' }), { SystemSwitch:4 });
  assert.throws(() => planChange(s, { mode:'emheat' }), /can’t switch to emergency heat/);
  assert.throws(() => planChange(s, { mode:'turbo' }), /can’t switch/);
  assert.deepEqual(planChange(s, { hold:'schedule' }), { StatusHeat:0, StatusCool:0 });
  assert.deepEqual(planChange(s, { hold:'permanent' }), { StatusHeat:2, StatusCool:2 });
  assert.throws(() => planChange(s, { hold:'forever' }), /can’t do that/);
  assert.deepEqual(planChange(s, { fan:'circulate' }), { FanMode:2 });
  assert.throws(() => planChange(s, { fan:'schedule' }), /fan can’t do that/);
  assert.throws(() => planChange(s, {}), /Choose a change/);
  const after = readThermostat({ DeviceID:1 }, applySettings(s, planChange(s, { heat:71 })));
  assert.deepEqual([after.heat, after.hold, after.holdUntil], [71, 'temporary', '17:00'], 'how it reads once the change lands');
});

test('cookies: kept across a redirect, and an empty one ends that cookie', () => {
  const jar = readCookies({ headers:{ getSetCookie:() => ['.ASPXAUTH_TRUEHOME=abc; expires=bad date; path=/', 'ASP.NET_SessionId=s1; path=/'] } });
  assert.equal(cookieHeader(jar), '.ASPXAUTH_TRUEHOME=abc; ASP.NET_SessionId=s1');
  readCookies({ headers:{ getSetCookie:() => ['.ASPXAUTH_TRUEHOME=; expires=Thu, 01-Jan-1970 00:00:00 GMT; path=/'] } }, jar);
  assert.deepEqual(Object.keys(jar), ['ASP.NET_SessionId']);
});

test('connecting signs in like the TCC website, keeps the sign-in encrypted, and reads the thermostats', async () => {
  const fake = tcc(), fields = [], { db, home } = service(fake, { log:(message, data) => fields.push(data.fields) });
  const result = await home.connect('uid-1', { email:' Someone@Example.com ', password:'right' });
  assert.equal(result.thermostats.length, 1); assert.equal(result.thermostats[0].temperature, 72);
  const login = fake.calls.find(c => c.method === 'POST' && c.path === '/portal');
  assert.equal(new URLSearchParams(login.body).get('UserName'), 'Someone@Example.com');
  assert.equal(login.search, '', 'the password goes in the body, never the address');
  assert.equal(login.redirect, 'manual', 'redirects are followed by hand so their cookies are kept');
  assert.match(fake.calls.find(c => c.path === '/portal/Location/GetLocationListData/').cookie, /\.ASPXAUTH_TRUEHOME=S1/);
  const stored = db.docs.get('privateThermostat/home'), raw = JSON.stringify(stored);
  assert.ok(!raw.includes('right') && !raw.toLowerCase().includes('someone@example.com'), 'no plain email or password in the document');
  assert.deepEqual(decryptCredential(stored.credential, KEY, 'tcc:household').jar['.ASPXAUTH_TRUEHOME'], 'S1');
  assert.ok(fields[0].includes('DispTemperature') && !JSON.stringify(fields).includes('72'), 'only field names are logged');
  assert.deepEqual(await home.status(), { connected:true, needsReconnect:false, connectedAt:new Date(NOW).toISOString(), schedule:{} });

  const wrong = service(tcc({ password:'other' }));
  await assert.rejects(wrong.home.connect('uid-1', { email:'a@b.co', password:'right' }), error => error.code === 'permission-denied' && /didn’t accept/.test(error.message));
  assert.equal(wrong.db.docs.size, 0, 'nothing saved');
  await assert.rejects(home.connect('uid-1', { email:'not an email', password:'x' }), /email/);
});

test('readings are cached for two minutes; an ended session signs in again once, and not again too soon', async () => {
  const fake = tcc(); let t = NOW; const { db, home } = service(fake, { now:() => t });
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  const before = fake.calls.length;
  await home.snapshot();
  assert.equal(fake.calls.length, before, 'cached');
  t += 3 * 60000; fake.endSession();
  const fresh = await home.snapshot();
  assert.equal(fresh.thermostats[0].name, 'Hallway'); assert.equal(fake.logins(), 2, 'signed in again once');
  assert.equal(decryptCredential(db.docs.get('privateThermostat/home').credential, KEY, 'tcc:household').jar['.ASPXAUTH_TRUEHOME'], 'S2', 'the new session is kept');
  t += 30000; fake.endSession();
  await assert.rejects(home.snapshot({ force:true }), error => error.code === 'unavailable' && /few minutes/.test(error.message));
  assert.equal(fake.logins(), 2, 'no sign-in within three minutes of the last');
  t += 5 * 60000; fake.setPassword('changed');
  await assert.rejects(home.snapshot({ force:true }), error => error.code === 'unauthenticated' && /Connect it again/.test(error.message));
  assert.deepEqual(await home.status(), { connected:true, needsReconnect:true, connectedAt:new Date(NOW).toISOString(), schedule:{} }, 'a changed password asks for reconnecting');
  const tries = fake.logins(), asks = fake.calls.length; t += 10 * 60000;
  await assert.rejects(home.snapshot(), /Connect it again/);
  assert.equal(fake.logins(), tries, 'once it needs reconnecting, the old password is never tried again');
  assert.equal(fake.calls.length, asks, 'nor anything else');
  await home.connect('uid-1', { email:'a@b.co', password:'changed' });
  assert.equal((await home.status()).needsReconnect, false, 'reconnecting clears it');
});

test('a change checks the latest reading, sends every field TCC expects, and updates the cache', async () => {
  const fake = tcc(), { db, home } = service(fake);
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  const done = await home.change('123456', { heat:68 });
  assert.equal(done.thermostat.heat, 68); assert.equal(done.thermostat.hold, 'temporary');
  const sent = JSON.parse(fake.calls.find(c => c.path === '/portal/Device/SubmitControlScreenChanges').body);
  assert.deepEqual(sent, { DeviceID:123456, SystemSwitch:null, HeatSetpoint:68, CoolSetpoint:78, HeatNextPeriod:null, CoolNextPeriod:null, StatusHeat:1, StatusCool:1, FanMode:null });
  assert.equal(fake.calls.filter(c => c.path === '/portal/Location/GetLocationListData/').length, 1, 'the cached list saves a request');
  assert.equal(db.docs.get('privateThermostat/home').cache.thermostats[0].heat, 68);
  await home.change('123456', { hold:'schedule' });
  assert.equal((await home.snapshot({ force:true })).thermostats[0].hold, 'schedule');
  await assert.rejects(home.change('999', { heat:68 }), error => error.code === 'not-found');
  await assert.rejects(home.change('../x', { heat:68 }), error => error.code === 'invalid-argument');

  const off = service(tcc({ offline:true }));
  await off.home.connect('uid-1', { email:'a@b.co', password:'right' });
  await assert.rejects(off.home.change('123456', { heat:68 }), /Hallway is offline/);
  await home.disconnect(); assert.equal(db.docs.size, 0);
  await assert.rejects(home.snapshot(), /Connect your Honeywell thermostat/);
});

test('our schedule: saved and applied now as a hold, each time sent once, a manual change lasts until the next time', async () => {
  const fake = tcc(); let t = NOW; const { db, home } = service(fake, { now:() => t }); // Monday 10:00 AM in Richmond
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  const submits = () => fake.calls.filter(c => c.path === '/portal/Device/SubmitControlScreenChanges').map(c => JSON.parse(c.body));
  const periods = [{ at:'22:00', days:'all', heat:66, cool:72 }, { at:'07:00', days:'all', heat:70.4, cool:76 }];
  await assert.rejects(home.saveSchedule('uid-1', '123456', { on:true, periods:[{ at:'07:00', days:'all', heat:70, cool:71 }] }), error => error.code === 'invalid-argument' && /at least 3° above/.test(error.message));
  await assert.rejects(home.saveSchedule('uid-1', '999', { on:true, periods }), error => error.code === 'not-found');
  assert.equal(submits().length, 0, 'nothing sent for a bad schedule');
  const saved = await home.saveSchedule('uid-1', '123456', { on:true, periods });
  assert.deepEqual(saved.schedule.periods.map(p => [p.at, p.heat]), [['07:00', 70], ['22:00', 66]], 'in order, whole degrees');
  assert.deepEqual([saved.thermostat.heat, saved.thermostat.hold, saved.note], [70, 'permanent', null], 'the daytime temperature now, held so the thermostat’s own program can’t undo it');
  assert.deepEqual(submits().map(s => [s.HeatSetpoint, s.StatusHeat, s.StatusCool]), [[70, 2, 2]]);
  assert.deepEqual((await home.status()).schedule, { 123456:{ on:true, periods:saved.schedule.periods, problem:null } });

  const asks = fake.calls.length;
  t += 5 * 60000; assert.deepEqual(await home.watch(), { applied:0, failed:0 });
  assert.equal(fake.calls.length, asks, 'nothing goes to TCC until a time comes round');
  await home.change('123456', { heat:72 });
  t = Date.parse('2026-12-07T23:00:00Z'); await home.watch();
  assert.equal(submits().at(-1).HeatSetpoint, 72, 'a change by hand stays until the next time');
  t = Date.parse('2026-12-08T03:05:00Z'); // 10:05 PM
  assert.deepEqual(await home.watch(), { applied:1, failed:0 });
  assert.deepEqual([submits().at(-1).HeatSetpoint, submits().at(-1).StatusHeat], [66, 2]);
  assert.equal(db.docs.get('privateThermostat/home').cache.thermostats[0].heat, 66);
  t += 5 * 60000; const before = submits().length; await home.watch();
  assert.equal(submits().length, before, 'each time is sent once');

  // Off: the schedule waits. Cooling: it sets the cooling temperature.
  await home.change('123456', { mode:'off' });
  const waiting = await home.saveSchedule('uid-1', '123456', { on:true, periods:[{ at:'22:00', days:'all', heat:65, cool:72 }, { at:'07:00', days:'all', heat:70, cool:76 }] });
  assert.match(waiting.note, /system is off, so the schedule waits/); assert.equal(submits().at(-1).SystemSwitch, 2, 'nothing new sent');
  await home.change('123456', { mode:'cool' });
  t = Date.parse('2026-12-08T12:00:00Z'); // Tuesday 7:00 AM
  await home.watch();
  assert.deepEqual([submits().at(-1).CoolSetpoint, submits().at(-1).HeatSetpoint, submits().at(-1).StatusCool], [76, 66, 2]);

  // Turned off: back to the thermostat's own program.
  const stopped = await home.saveSchedule('uid-1', '123456', { on:false, periods:waiting.schedule.periods });
  assert.deepEqual([submits().at(-1).StatusHeat, submits().at(-1).StatusCool, stopped.thermostat.hold], [0, 0, 'schedule']);
  const quiet = fake.calls.length; t = Date.parse('2026-12-09T03:00:00Z'); await home.watch();
  assert.equal(fake.calls.length, quiet, 'a schedule that’s off sends nothing');
  assert.equal((await home.status()).schedule[123456].on, false);
});

test('our schedule when TCC can’t take it: an offline thermostat gets a few spaced-out tries; a changed password stops everything until reconnecting', async () => {
  const fake = tcc(); let t = NOW; const { home } = service(fake, { now:() => t });
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  await home.saveSchedule('uid-1', '123456', { on:true, periods:[{ at:'07:00', days:'all', heat:70, cool:76 }, { at:'22:00', days:'all', heat:66, cool:72 }] });
  const readings = () => fake.calls.filter(c => c.path.startsWith('/portal/Device/CheckDataSession')).length;
  fake.setLive(false); t = Date.parse('2026-12-08T03:00:00Z');
  assert.deepEqual(await home.watch(), { applied:0, failed:1 });
  assert.match((await home.status()).schedule[123456].problem, /Hallway is offline/);
  const first = readings(); t += 5 * 60000; await home.watch();
  assert.equal(readings(), first, 'not again within 10 minutes');
  for (let i = 0; i < 6; i++) { t += 11 * 60000; await home.watch(); }
  assert.equal(readings(), first + 3, 'four tries in all, then it waits for the next time');
  fake.setLive(true); t = Date.parse('2026-12-08T12:00:00Z');
  assert.deepEqual(await home.watch(), { applied:1, failed:0 }, 'the next time goes through');
  assert.equal((await home.status()).schedule[123456].problem, null);

  fake.endSession(); fake.setPassword('changed'); t = Date.parse('2026-12-09T03:00:00Z');
  assert.deepEqual(await home.watch(), { applied:0, failed:1 });
  assert.equal((await home.status()).needsReconnect, true);
  const logins = fake.logins(), asks = fake.calls.length; t += 60 * 60000;
  assert.deepEqual(await home.watch(), { applied:0, waiting:true });
  assert.deepEqual([fake.logins(), fake.calls.length], [logins, asks], 'no more sign-ins with the old password');
  await home.connect('uid-1', { email:'a@b.co', password:'changed' });
  assert.deepEqual(await home.watch(), { applied:1, failed:0 }, 'reconnected: the current time is sent again');
});

test('a heat-only house: turning cooling off hides Cool and Auto everywhere, and schedules only need a heating temperature', async () => {
  const fake = tcc(), { db, home } = service(fake);
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  const first = (await home.snapshot()).thermostats[0];
  assert.deepEqual([first.modes, first.canCool, first.coolingOff], [['heat', 'cool', 'auto', 'off'], true, undefined]);
  const off = await home.setCooling('uid-1', '123456', false);
  assert.deepEqual([off.thermostat.modes, off.thermostat.coolingOff, off.thermostat.canCool], [['heat', 'off'], true, true]);
  assert.deepEqual((await home.snapshot()).thermostats[0].modes, ['heat', 'off'], 'the cached reading');
  assert.deepEqual((await home.snapshot({ force:true })).thermostats[0].modes, ['heat', 'off'], 'and a fresh one');
  assert.deepEqual(db.docs.get('privateThermostat/home').cache.thermostats[0].modes, ['heat', 'cool', 'auto', 'off'], 'what TCC said is kept as it was');
  const saved = await home.saveSchedule('uid-1', '123456', { on:true, periods:[{ at:'07:00', days:'all', heat:74, cool:72 }] });
  assert.deepEqual([saved.thermostat.heat, saved.thermostat.modes], [74, ['heat', 'off']], 'no gap check against a cooling temperature nobody sees');
  assert.deepEqual((await home.change('123456', { heat:71 })).thermostat.modes, ['heat', 'off']);
  assert.deepEqual((await home.setCooling('uid-1', '123456', true)).thermostat.modes, ['heat', 'cool', 'auto', 'off'], 'back on');
  await assert.rejects(home.setCooling('uid-1', '999', false), error => error.code === 'not-found');
});

// Household, Dec 21 (10:38 PM): the schedule line said "The operation was aborted due to timeout", fetch's own
// words for TCC taking longer than 20 seconds.
test('when TCC is too slow: a plain message, never "connect it again", and the schedule says it is still trying', async () => {
  const fake = tcc(); let t = NOW, slow = null;
  const timeout = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
  const net = { ...fake, fetch:async (url, init = {}) => slow?.(new URL(url).pathname, init.method || 'GET') ? timeout() : fake.fetch(url, init) };
  const { db, home } = service(net, { now:() => t });
  await home.connect('uid-1', { email:'a@b.co', password:'right' });
  slow = path => path.startsWith('/portal/Device/CheckDataSession');
  await assert.rejects(home.snapshot({ force:true }), error => error.code === 'unavailable' && error.message === 'TCC took too long to answer. Try again in a minute.');
  // A sign-in that times out is TCC being slow, not a wrong password: no "connect it again", and it can sign in later.
  t += 5 * 60000; fake.endSession(); slow = (path, method) => path === '/portal' && method === 'POST';
  await assert.rejects(home.snapshot({ force:true }), error => error.code === 'unavailable' && /took too long/.test(error.message));
  assert.equal((await home.status()).needsReconnect, false, 'a slow sign-in doesn’t ask for reconnecting');
  slow = null; t += 5 * 60000;
  assert.equal((await home.snapshot({ force:true })).thermostats[0].name, 'Hallway', 'signs in fine once TCC answers');
  // A dropped connection reads the same way.
  const offline = { ...fake, fetch:async () => { throw new TypeError('fetch failed'); } };
  await assert.rejects(createTccClient({ fetch:offline.fetch }).locations({}), error => error.code === 'unavailable' && error.message === 'Couldn’t reach TCC. Try again in a minute.');

  // The schedule: the 10:30 PM change times out, says so plainly, tries again, and gives up after four tries.
  await home.saveSchedule('uid-1', '123456', { on:true, periods:[{ at:'07:00', days:'all', heat:70, cool:76 }, { at:'22:30', days:'all', heat:66, cool:72 }] });
  slow = path => path === '/portal/Device/SubmitControlScreenChanges'; t = Date.parse('2026-12-08T03:31:00Z');
  assert.deepEqual(await home.watch(), { applied:0, failed:1 });
  let line = (await home.status()).schedule[123456];
  assert.equal(line.problem, 'The 10:30 PM change hasn’t reached the thermostat yet: TCC took too long to answer. Trying again in a few minutes.');
  assert.equal(line.retrying, true);
  for (let i = 0; i < 4; i++) { t += 11 * 60000; await home.watch(); }
  line = (await home.status()).schedule[123456];
  assert.equal(line.problem, 'The 10:30 PM change didn’t reach the thermostat: TCC took too long to answer. Your schedule tries again at its next time, or change it here.');
  assert.equal(line.retrying, undefined);
  assert.equal((await home.status()).needsReconnect, false);
  slow = null; t = Date.parse('2026-12-08T12:01:00Z');
  assert.deepEqual(await home.watch(), { applied:1, failed:0 });
  assert.equal((await home.status()).schedule[123456].problem, null, 'the next time clears it');
  assert.ok(!JSON.stringify(db.docs.get('privateThermostat/schedule')).includes('aborted'), 'fetch’s wording is never saved');
});
test('schedule lines: records saved before this fix, a signed-out house, and the reason without “Try again”', () => {
  assert.deepEqual(lateChange({ key:'2026-12-22T22:30|65|72', ok:false, tries:2, problem:'The operation was aborted due to timeout' }),
    { text:'The 10:30 PM change hasn’t reached the thermostat yet: TCC took too long to answer. Trying again in a few minutes.', retrying:true });
  assert.match(lateChange({ key:'2026-12-22T07:00|70|76', ok:false, tries:4, gaveUp:true, problem:'Hallway is offline. Check its Wi-Fi.' }).text, /^The 7:00 AM change didn’t reach the thermostat: Hallway is offline\. Check its Wi-Fi\. Your schedule/);
  assert.equal(lateChange({ key:'2026-12-22T12:15|70|76', ok:false, code:'unauthenticated', problem:'TCC signed this house out.' }).text, 'TCC signed this house out, so your schedule is paused. Connect it again in Settings.');
  assert.match(lateChange({ ok:false, problem:'x' }, true).text, /signed this house out/);
  assert.match(lateChange({ ok:false, tries:1, problem:'' }).text, /^The last scheduled change hasn’t reached the thermostat yet: TCC didn’t take it\./);
  assert.equal(reason('TCC didn’t answer (503). Try again in a minute.'), 'TCC didn’t answer (503).');
  assert.equal(reason('TCC asked us to slow down. Try again in a few minutes.'), 'TCC asked us to slow down.');
  assert.equal(reason('fetch failed'), 'TCC took too long to answer.');
});
