// Honeywell thermostats through Total Connect Comfort (TCC, mytotalconnectcomfort.com), for
// the Devices page. Honeywell has no public API for TCC; this signs in the way the TCC
// website does, following Home Assistant's Honeywell integration (aiosomecomfort):
// - Sign in: POST /portal with the form fields UserName, Password, RememberMe, timeOffset.
//   TCC answers with session cookies (.ASPXAUTH_TRUEHOME), which every later request sends.
// - Thermostats: POST /portal/Location/GetLocationListData/?page=1&filter= (each location's Devices).
// - Readings: GET /portal/Device/CheckDataSession/{DeviceID} (uiData, fanData).
// - Changes: POST /portal/Device/SubmitControlScreenChanges, JSON with every field, null = unchanged.
// TCC sessions expire and there's no token to refresh them, so the email and password are
// kept encrypted (with the session cookies) in the server-only privateThermostat/home to sign
// in again. Sign-ins are kept rare: at most one per request, none within 3 minutes of the
// last, and a rejected one marks the connection for reconnecting instead of trying again (a slow
// or unreachable TCC never does: that is only worth another try later).
// The household's own schedule (thermostat-schedule.js) lives in privateThermostat/schedule;
// watch() applies each time once, as a hold, so the thermostat's own program doesn't undo it.
import { checkPlan, currentPeriod, periodKey, periodChange } from './shared/thermostat-schedule.js';
export class ThermostatError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, message) => { throw new ThermostatError(code, message); };
// fetch's own errors ("The operation was aborted due to timeout", "fetch failed") never reach the
// household: TCC is slow or unreachable, which is worth another try, never a wrong password.
const unreachable = error => {
  if (error instanceof ThermostatError) throw error;
  fail('unavailable', error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'TCC took too long to answer. Try again in a minute.' : 'Couldn’t reach TCC. Try again in a minute.');
};
const BASE = 'https://mytotalconnectcomfort.com', AUTH = '.ASPXAUTH_TRUEHOME';
const CACHE_MS = 2 * 60000, RELOGIN_GAP = 3 * 60000, MAX_THERMOSTATS = 4;
const RETRY_GAP = 10 * 60000, MAX_TRIES = 4; // a scheduled change that fails: a few more tries, spaced out
// Index = the number TCC uses.
export const SYSTEM_MODES = ['emheat', 'heat', 'off', 'cool', 'auto', 'auto'];
export const HOLDS = ['schedule', 'temporary', 'permanent'];
export const FAN_MODES = ['auto', 'on', 'circulate', 'schedule'];
const SWITCH_KEY = { heat:'SwitchHeatAllowed', cool:'SwitchCoolAllowed', auto:'SwitchAutoAllowed', off:'SwitchOffAllowed', emheat:'SwitchEmergencyHeatAllowed' };
const FAN_KEY = { auto:'fanModeAutoAllowed', on:'fanModeOnAllowed', circulate:'fanModeCirculateAllowed', schedule:'fanModeFollowScheduleAllowed' };
const MODE_NAME = { heat:'heat', cool:'cool', auto:'auto', off:'off', emheat:'emergency heat' };
const text = (value, max = 60) => String(value ?? '').trim().slice(0, max);
const num = value => { if (value === null || value === undefined || value === '') return null; const n = Number(value); return Number.isFinite(n) ? n : null; };

// ---------- Cookies (fetch keeps none, and drops them on redirects) ----------
export function readCookies(response, jar = {}) {
  const lines = response.headers?.getSetCookie?.() ?? (response.headers?.get?.('set-cookie') ? [response.headers.get('set-cookie')] : []);
  for (const line of lines) {
    const pair = String(line).split(';')[0], at = pair.indexOf('=');
    if (at < 1) continue;
    const name = pair.slice(0, at).trim(), value = pair.slice(at + 1).trim();
    // An empty value (or one dated 1970) is TCC ending that cookie.
    if (!value || /max-age=0\b|expires=[^;]*1970/i.test(line)) delete jar[name]; else jar[name] = value;
  }
  return jar;
}
export const cookieHeader = jar => Object.entries(jar || {}).map(([name, value]) => `${name}=${value}`).join('; ');

// ---------- The TCC website, as Home Assistant's client talks to it ----------
export function createTccClient({ fetch = globalThis.fetch } = {}) {
  const HEADERS = { 'x-requested-with':'XMLHttpRequest', accept:'*/*', 'user-agent':'Mozilla/5.0 (compatible; household thermostat)' };
  // One request, sending and keeping cookies. Redirects are followed only when signing in
  // (and only on TCC); for data, a redirect means the session ended.
  async function send(path, { method = 'GET', form, json, jar, follow = false }) {
    let url = `${BASE}${path}`, body = form ? new URLSearchParams(form).toString() : json !== undefined ? JSON.stringify(json) : undefined;
    let type = form ? 'application/x-www-form-urlencoded' : 'application/json';
    for (let hops = 0; ; hops++) {
      const response = await fetch(url, { method, redirect:'manual', body, signal:AbortSignal.timeout(20000), headers:{ ...HEADERS, 'content-type':type, ...(Object.keys(jar).length ? { cookie:cookieHeader(jar) } : {}) } }).catch(unreachable);
      readCookies(response, jar);
      const next = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
      if (!next || !follow || hops >= 5) return response;
      const target = new URL(next, url);
      if (!/(^|\.)mytotalconnectcomfort\.com$/.test(target.hostname) || target.protocol !== 'https:') return response;
      url = target.href; method = 'GET'; body = undefined; type = 'application/json';
    }
  }
  async function json(path, jar, options = {}) {
    const response = await send(path, { ...options, jar });
    if (response.status === 401 || response.status === 403 || (response.status >= 300 && response.status < 400)) fail('unauthenticated', 'TCC signed this house out.');
    if (response.status === 429) fail('resource-exhausted', 'TCC asked us to slow down. Try again in a few minutes.');
    if (!response.ok) fail('unavailable', `TCC didn’t answer (${response.status}). Try again in a minute.`);
    if (!/json/i.test(response.headers.get('content-type') || '')) fail('unauthenticated', 'TCC signed this house out.'); // its sign-in page, in HTML
    return response.json().catch(unreachable); // the 20-second limit covers the body too
  }
  return {
    // Returns the session cookies. Whether TCC accepted the password shows on the first data
    // request (a rejected sign-in leaves no working session).
    async login(email, password) {
      const jar = {};
      const response = await send('/portal', { method:'POST', form:{ timeOffset:'480', UserName:email, Password:password, RememberMe:'false' }, jar, follow:true });
      if (response.status >= 500 || response.status === 429) fail('unavailable', 'TCC sign-in isn’t answering right now. Try again in a few minutes.');
      const check = await send('/portal', { jar, follow:true }); // what the TCC site does next; sets the rest of the session
      if (check.status >= 500) fail('unavailable', 'TCC sign-in isn’t answering right now. Try again in a few minutes.');
      if (!jar[AUTH] && check.status === 401) fail('permission-denied', 'TCC didn’t accept that email and password.');
      return jar;
    },
    async locations(jar) { const data = await json('/portal/Location/GetLocationListData/?page=1&filter=', jar, { method:'POST' }); return Array.isArray(data) ? data : []; },
    reading:(jar, deviceId) => json(`/portal/Device/CheckDataSession/${encodeURIComponent(deviceId)}?_=${Date.now()}`, jar),
    async submit(jar, settings) {
      const result = await json('/portal/Device/SubmitControlScreenChanges', jar, { method:'POST', json:{ DeviceID:null, SystemSwitch:null, HeatSetpoint:null, CoolSetpoint:null, HeatNextPeriod:null, CoolNextPeriod:null, StatusHeat:null, StatusCool:null, FanMode:null, ...settings } });
      if (result?.success !== 1 && result?.success !== true) fail('unavailable', 'TCC didn’t take that change. Try again in a minute.');
      return result;
    }
  };
}

// ---------- Readings ----------
// Quarter hours since midnight (TCC's "next period") → "17:00".
export const quarterHourClock = value => { const q = num(value); if (q === null || q < 0 || q >= 96) return null; const m = q * 15; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
// One thermostat in a simple shape. Readings TCC doesn't send stay null and are hidden.
export function readThermostat(device = {}, session = {}, location = {}) {
  const data = session?.latestData || {}, ui = data.uiData || {}, fan = data.fanData || {}, hasFan = data.hasFan === true;
  const mode = SYSTEM_MODES[ui.SystemSwitchPosition] ?? null;
  const which = mode === 'cool' ? 'Cool' : 'Heat', other = which === 'Heat' ? 'Cool' : 'Heat';
  // In auto either side can be holding; the one that is wins.
  const side = mode === 'auto' && !ui[`Status${which}`] && ui[`Status${other}`] ? other : which;
  const hold = HOLDS[ui[`Status${side}`]] ?? null, out = ui.EquipmentOutputStatus;
  return {
    id:text(device.DeviceID, 24), name:text(device.Name || 'Thermostat'), place:text(location.Name || ''),
    online:session?.deviceLive === undefined ? null : session.deviceLive === true && session.communicationLost !== true,
    unit:ui.DisplayUnits === 'C' ? 'C' : 'F',
    temperature:num(ui.DispTemperature),
    humidity:ui.IndoorHumiditySensorAvailable === true && ui.IndoorHumiditySensorNotFault !== false ? num(ui.IndoorHumidity) : null,
    outdoor:ui.OutdoorTemperatureAvailable === true ? num(ui.OutdoorTemperature) : null,
    mode, modes:Object.keys(SWITCH_KEY).filter(m => ui[SWITCH_KEY[m]] === true),
    heat:num(ui.HeatSetpoint), cool:num(ui.CoolSetpoint),
    heatRange:[num(ui.HeatLowerSetptLimit), num(ui.HeatUpperSetptLimit)], coolRange:[num(ui.CoolLowerSetptLimit), num(ui.CoolUpperSetptLimit)],
    deadband:num(ui.Deadband) || 0, scheduled:ui.ScheduleCapable !== false,
    hold, holdUntil:hold === 'temporary' ? quarterHourClock(ui[`${side}NextPeriod`]) : null,
    running:out === 1 ? 'heat' : out === 2 ? 'cool' : hasFan && fan.fanIsRunning === true ? 'fan' : out === 0 ? 'idle' : null,
    fan:hasFan ? { mode:FAN_MODES[fan.fanMode] ?? null, modes:FAN_MODES.filter(m => fan[FAN_KEY[m]] === true), running:fan.fanIsRunning === true } : null
  };
}

// ---------- Changes ----------
// What to send TCC for one change: { mode }, { heat }, { cool }, { hold:'schedule'|'permanent' }
// or { fan }. Checked against the thermostat's own limits. Like Home Assistant: a new
// temperature while it follows the schedule becomes a hold until the next schedule change,
// and the other setpoint moves too if they'd come closer than the thermostat allows.
export function planChange(session = {}, change = {}) {
  const data = session?.latestData || {}, ui = data.uiData || {}, fan = data.fanData || {}, settings = {};
  if (!change || typeof change !== 'object') fail('invalid-argument', 'Choose a change.');
  if (change.mode !== undefined) {
    const mode = String(change.mode), key = SWITCH_KEY[mode];
    if (!key || ui[key] !== true) fail('invalid-argument', `This thermostat can’t switch to ${MODE_NAME[mode] || 'that'}.`);
    settings.SystemSwitch = SYSTEM_MODES.indexOf(mode);
  }
  for (const [field, which, other] of [['heat', 'Heat', 'Cool'], ['cool', 'Cool', 'Heat']]) {
    if (change[field] === undefined) continue;
    const raw = Number(change[field]), temp = ui.DisplayUnits === 'C' ? Math.round(raw * 2) / 2 : Math.round(raw);
    const low = num(ui[`${which}LowerSetptLimit`]), high = num(ui[`${which}UpperSetptLimit`]);
    if (!Number.isFinite(raw) || low === null || high === null || temp < low || temp > high) fail('invalid-argument', low === null ? 'Refresh the thermostat and try again.' : `Choose ${low}° to ${high}°.`);
    const band = num(ui.Deadband) || 0, otherNow = num(settings[`${other}Setpoint`] ?? ui[`${other}Setpoint`]);
    settings[`${which}Setpoint`] = temp;
    if (otherNow !== null) settings[`${other}Setpoint`] = band > 0 && (which === 'Heat' ? otherNow - band <= temp : otherNow + band >= temp) ? (which === 'Heat' ? temp + band : temp - band) : otherNow;
    if (ui.ScheduleCapable !== false && !ui.StatusHeat && !ui.StatusCool && settings.StatusHeat === undefined) { settings.StatusHeat = 1; settings.StatusCool = 1; }
  }
  if (change.hold !== undefined) {
    if (!['schedule', 'permanent'].includes(change.hold) || ui.ScheduleCapable === false) fail('invalid-argument', 'This thermostat can’t do that.');
    settings.StatusHeat = settings.StatusCool = HOLDS.indexOf(change.hold);
  }
  if (change.fan !== undefined) {
    const mode = String(change.fan);
    if (data.hasFan !== true || !FAN_KEY[mode] || fan[FAN_KEY[mode]] !== true) fail('invalid-argument', 'This thermostat’s fan can’t do that.');
    settings.FanMode = FAN_MODES.indexOf(mode);
  }
  if (!Object.keys(settings).length) fail('invalid-argument', 'Choose a change.');
  return settings;
}
// The reading as it will be once TCC passes the change on (it reaches the thermostat within a minute or so).
export function applySettings(session = {}, settings = {}) {
  const next = structuredClone(session || {}), data = next.latestData ||= {}, ui = data.uiData ||= {}, fan = data.fanData ||= {};
  if (settings.SystemSwitch != null) ui.SystemSwitchPosition = settings.SystemSwitch;
  for (const key of ['HeatSetpoint', 'CoolSetpoint', 'StatusHeat', 'StatusCool', 'HeatNextPeriod', 'CoolNextPeriod']) if (settings[key] != null) ui[key] = settings[key];
  if (settings.FanMode != null) fan.fanMode = settings.FanMode;
  return next;
}

// ---------- A scheduled change that didn't go through ----------
// Why, without the "Try again…" advice (the schedule tries again by itself). Records saved before
// fetch's errors were translated still hold its wording.
export function reason(message) {
  const said = String(message || '').trim();
  if (!said || /aborted due to timeout|operation was aborted|fetch failed/i.test(said)) return said ? 'TCC took too long to answer.' : 'TCC didn’t take it.';
  const why = said.replace(/\s*Try again[^.]*\.\s*$/, '');
  return /[.!?]$/.test(why) ? why : `${why}.`;
}
const twelveHour = at => { const [h, m] = String(at || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : null; };
// The card's line for a scheduled change that failed: which one, why, and whether it's still trying.
export function lateChange(last, signedOut = false) {
  if (signedOut || last.code === 'unauthenticated') return { text:'TCC signed this house out, so your schedule is paused. Connect it again in Settings.' };
  const at = twelveHour(String(last.key || '').split('|')[0].split('T')[1]), change = at ? `The ${at} change` : 'The last scheduled change';
  return last.gaveUp
    ? { text:`${change} didn’t reach the thermostat: ${reason(last.problem)} Your schedule tries again at its next time, or change it here.` }
    : { text:`${change} hasn’t reached the thermostat yet: ${reason(last.problem)} Trying again in a few minutes.`, retrying:true };
}

// ---------- The household's connection ----------
export function createThermostat({ db, key, encrypt, decrypt, client = createTccClient(), now = Date.now, log = () => {}, timeZone = 'America/New_York' }) {
  const ref = db.doc('privateThermostat/home'), plansRef = db.doc('privateThermostat/schedule'), owner = 'tcc:household';
  const iso = t => new Date(t).toISOString();
  async function load() {
    const snap = await ref.get(), record = snap.exists ? snap.data() : null;
    if (!record?.credential) fail('failed-precondition', 'Connect your Honeywell thermostat in Settings first.');
    return { record, secret:decrypt(record.credential, key(), owner) };
  }
  const save = (secret, extra = {}) => ref.set({ credential:encrypt(secret, key(), owner), ...extra }, { merge:true });
  // Run with the saved session; if TCC ended it, sign in again (once) and run again.
  async function withSession(work) {
    const { record, secret } = await load(), jar = { ...(secret.jar || {}) }, before = JSON.stringify(jar);
    // Signed out for good (a changed password): no more tries until someone reconnects, so a
    // wrong password is never sent again and again (TCC can lock the account).
    if (record.needsReconnect) fail('unauthenticated', 'TCC signed this house out. Connect it again in Settings.');
    try {
      const result = await work(jar);
      if (JSON.stringify(jar) !== before) await save({ ...secret, jar });          // TCC refreshes its cookies as you go
      return result;
    } catch (error) {
      if (error.code !== 'unauthenticated') throw error;
      if (record.lastLoginAt && now() - Date.parse(record.lastLoginAt) < RELOGIN_GAP) fail('unavailable', 'TCC isn’t letting us in right now. Try again in a few minutes.');
      const reconnect = async () => { await ref.set({ needsReconnect:true }, { merge:true }); fail('unauthenticated', 'TCC signed this house out. Connect it again in Settings.'); };
      let fresh;
      try { fresh = await client.login(secret.email, secret.password); }
      catch (again) { if (again.code !== 'permission-denied') throw again; return reconnect(); } // slow or down is not a wrong password
      await save({ ...secret, jar:fresh }, { lastLoginAt:iso(now()), needsReconnect:false });
      try {
        const result = await work(fresh);
        await save({ ...secret, jar:fresh });
        return result;
      } catch (again) { if (again.code === 'unauthenticated') return reconnect(); throw again; } // the password changed
    }
  }
  async function devices(jar) {
    const list = [];
    for (const location of await client.locations(jar)) for (const device of Array.isArray(location?.Devices) ? location.Devices : []) if (device?.DeviceID != null) list.push({ device, location });
    return list.slice(0, MAX_THERMOSTATS);
  }
  async function readAll(jar) {
    const found = await devices(jar);
    const read = await Promise.all(found.map(async ({ device, location }) => {
      const session = await client.reading(jar, device.DeviceID);
      return { thermostat:readThermostat(device, session, location), fields:Object.keys(session?.latestData?.uiData || {}) };
    }));
    // Field names only (never values), to adjust the parser if TCC changes them.
    if (read.length) log('TCC fields', { fields:[...new Set(read.flatMap(item => item.fields))].sort().slice(0, 120) });
    return { thermostats:read.map(item => item.thermostat), checkedAt:iso(now()) };
  }
  const deviceIdOf = deviceId => { const id = text(deviceId, 24); if (!/^[\w-]{1,24}$/.test(id)) fail('invalid-argument', 'Choose a thermostat.'); return id; };
  // One change to one thermostat, decided from its latest reading (decide returns null to leave it).
  async function changeWith(id, decide) {
    const snap = await ref.get(), known = snap.exists ? snap.data()?.cache?.thermostats?.find(t => t.id === id) : null;
    return withSession(async jar => {
      // The list from the last reading saves a request; otherwise ask TCC.
      const match = known ? { device:{ DeviceID:/^\d+$/.test(id) ? Number(id) : id, Name:known.name }, location:{ Name:known.place } }
        : (await devices(jar)).find(item => String(item.device.DeviceID) === id);
      if (!match) fail('not-found', 'That thermostat is no longer on the TCC account. Refresh the page.');
      const session = await client.reading(jar, match.device.DeviceID);
      if (session?.deviceLive === false || session?.communicationLost === true) fail('failed-precondition', `${text(match.device.Name || 'The thermostat')} is offline. Check its Wi-Fi.`);
      const change = decide(readThermostat(match.device, session, match.location));
      if (!change) return { ok:true, skipped:true, thermostat:present(readThermostat(match.device, session, match.location), await loadPlans()) };
      const settings = planChange(session, change);
      await client.submit(jar, { ...settings, DeviceID:match.device.DeviceID });
      const thermostat = readThermostat(match.device, applySettings(session, settings), match.location);
      const saved = (await ref.get()).data()?.cache;
      const cache = saved?.thermostats ? { ...saved, thermostats:saved.thermostats.map(t => t.id === thermostat.id ? thermostat : t) } : null;
      await ref.set({ cache }, { merge:true });
      return { ok:true, thermostat:present(thermostat, await loadPlans()) };
    });
  }
  const loadPlans = async () => { const snap = await plansRef.get(); return snap.exists ? snap.data() || {} : {}; };
  // A thermostat as the app shows it: TCC's reading, minus Cool and Auto when the household says
  // there's no air conditioning (many heat-only installs still report cooling).
  const present = (t, plans) => {
    if (!t?.modes) return t;
    const canCool = t.modes.includes('cool') || t.modes.includes('auto'), off = canCool && plans?.cooling?.[t.id] === false;
    return { ...t, canCool, ...(off ? { modes:t.modes.filter(m => m !== 'cool' && m !== 'auto'), coolingOff:true } : {}) };
  };
  const presentAll = (reading, plans) => reading?.thermostats ? { ...reading, thermostats:reading.thermostats.map(t => present(t, plans)) } : reading;
  // A schedule time, as a hold until the next one (watch() sends that), so the thermostat's
  // own program can't undo it. Off: it waits. Records how it went, by occurrence (periodKey).
  async function applyPlan(id, plan, last) {
    const current = currentPeriod(plan.periods, now(), timeZone), key = periodKey(current);
    if (!current) return null;
    try {
      const result = await changeWith(id, t => { const change = periodChange(current.period, t.mode); if (change && t.scheduled) change.hold = 'permanent'; return change; });
      return { record:{ key, at:iso(now()), ok:true, ...(result.skipped ? { skipped:'off' } : {}) }, thermostat:result.thermostat };
    } catch (error) {
      const tries = (last?.key === key ? last.tries || 1 : 0) + 1, final = error.code === 'invalid-argument' || error.code === 'not-found' || tries >= MAX_TRIES;
      return { record:{ key, at:iso(now()), ok:false, tries, ...(final ? { gaveUp:true } : {}), code:error.code || null, problem:text(error.message, 140) }, error };
    }
  }
  return {
    async status() {
      const snap = await ref.get(), record = snap.exists ? snap.data() : null;
      const plans = await loadPlans(), schedule = {};
      for (const [id, plan] of Object.entries(plans.thermostats || {})) if (plan?.periods) {
        const last = plans.applied?.[id];
        const late = plan.on && last && !last.ok ? lateChange(last, record?.needsReconnect === true) : null;
        schedule[id] = { on:plan.on === true, periods:plan.periods, problem:late?.text || null, ...(late?.retrying ? { retrying:true } : {}) };
      }
      return { connected:!!record?.credential, needsReconnect:record?.needsReconnect === true, connectedAt:record?.connectedAt || null, schedule };
    },
    async connect(uid, { email, password }) {
      const address = String(email || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) fail('invalid-argument', 'Enter your TCC account email.');
      if (!password || String(password).length > 200) fail('invalid-argument', 'Enter your TCC account password.');
      const jar = await client.login(address, String(password));
      let first;
      try { first = await readAll(jar); }
      catch (error) { if (error.code === 'unauthenticated') fail('permission-denied', 'TCC didn’t accept that email and password. Use the ones for the Total Connect Comfort app or mytotalconnectcomfort.com.'); throw error; }
      await ref.set({ credential:encrypt({ email:address, password:String(password), jar }, key(), owner), connectedAt:iso(now()), connectedBy:uid, lastLoginAt:iso(now()), needsReconnect:false, cache:first });
      const plans = await loadPlans(); // the schedule's current times apply again on the next check
      if (Object.keys(plans.applied || {}).length) await plansRef.set({ applied:Object.fromEntries(Object.keys(plans.applied).map(id => [id, null])) }, { merge:true });
      return { connected:true, ...presentAll(first, plans) };
    },
    async disconnect() { await ref.delete(); return { connected:false }; },
    async snapshot({ force = false } = {}) {
      const snap = await ref.get(), record = snap.exists ? snap.data() : null;
      if (!force && record?.credential && !record.needsReconnect && record.cache?.checkedAt && now() - Date.parse(record.cache.checkedAt) < CACHE_MS) return { connected:true, ...presentAll(record.cache, await loadPlans()) };
      const fresh = await withSession(readAll);
      await ref.set({ cache:fresh }, { merge:true });
      return { connected:true, ...presentAll(fresh, await loadPlans()) };
    },
    // One change to one thermostat, checked against its latest reading first.
    async change(deviceId, change) { return changeWith(deviceIdOf(deviceId), () => change); },
    // Saves one thermostat's schedule. Turned on: its current time applies now. Turned off:
    // the thermostat goes back to its own program.
    async saveSchedule(uid, deviceId, input = {}) {
      const id = deviceIdOf(deviceId), home = (await ref.get()).data();
      if (!home?.credential) fail('failed-precondition', 'Connect your Honeywell thermostat in Settings first.');
      const plans = await loadPlans(), known = present(home.cache?.thermostats?.find(t => t.id === id), plans);
      if (!known) fail('not-found', 'That thermostat is no longer on the TCC account. Refresh the page.');
      const { plan, error } = checkPlan(input, known);
      if (error) fail('invalid-argument', error);
      const was = plans.thermostats?.[id];
      await plansRef.set({ thermostats:{ ...(plans.thermostats || {}), [id]:plan }, applied:{ ...(plans.applied || {}), [id]:null }, updatedAt:iso(now()), updatedBy:uid }, { merge:true });
      let thermostat = known, note = null;
      if (plan.on) {
        const result = await applyPlan(id, plan, null);
        if (result) await plansRef.set({ applied:{ ...(plans.applied || {}), [id]:result.record } }, { merge:true });
        if (result?.thermostat) thermostat = result.thermostat;
        if (result?.error) note = `Saved. ${reason(result.error.message)} It tries again in a few minutes.`;
        if (result?.record.skipped) note = 'Saved. The system is off, so the schedule waits until it’s back on.';
      } else if (was?.on && known.scheduled) {
        try { thermostat = (await changeWith(id, t => t.mode === 'off' ? null : { hold:'schedule' })).thermostat; }
        catch (error) { note = `Saved. ${reason(error.message)}`; }
      }
      return { ok:true, schedule:{ on:plan.on, periods:plan.periods, problem:null }, thermostat, note };
    },
    // Whether a thermostat has air conditioning (the household's say; TCC can't always tell).
    async setCooling(uid, deviceId, on) {
      const id = deviceIdOf(deviceId), home = (await ref.get()).data();
      if (!home?.credential) fail('failed-precondition', 'Connect your Honeywell thermostat in Settings first.');
      const known = home.cache?.thermostats?.find(t => t.id === id);
      if (!known) fail('not-found', 'That thermostat is no longer on the TCC account. Refresh the page.');
      const plans = await loadPlans(), cooling = { ...(plans.cooling || {}), [id]:on === true };
      await plansRef.set({ cooling, updatedAt:iso(now()), updatedBy:uid }, { merge:true });
      return { ok:true, thermostat:present(known, { cooling }) };
    },
    // Every few minutes: each thermostat on a schedule gets its current time once. Nothing is
    // sent to TCC unless a time has changed; failures get a few spaced-out tries.
    async watch() {
      const plans = await loadPlans(), active = Object.entries(plans.thermostats || {}).filter(([, plan]) => plan?.on && plan.periods?.length);
      if (!active.length) return { applied:0 };
      const home = (await ref.get()).data();
      if (!home?.credential || home.needsReconnect) return { applied:0, waiting:true };
      const applied = { ...(plans.applied || {}) }; let count = 0, failed = 0;
      for (const [id, plan] of active) {
        const key = periodKey(currentPeriod(plan.periods, now(), timeZone)), last = applied[id];
        if (!key || (last?.key === key && (last.ok || last.gaveUp || now() - Date.parse(last.at) < RETRY_GAP))) continue;
        const result = await applyPlan(id, plan, last);
        if (!result) continue;
        applied[id] = result.record; if (result.record.ok) count += 1; else failed += 1;
        if (result.error?.code === 'unauthenticated') break; // signed out: the rest would fail the same way
      }
      if (count || failed) await plansRef.set({ applied }, { merge:true });
      return { applied:count, failed };
    }
  };
}
