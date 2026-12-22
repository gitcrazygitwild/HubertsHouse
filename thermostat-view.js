// Honeywell thermostat card (Devices page) and its Settings connection, pure parts
// (functions/thermostat.js reads TCC; thermostat.js wires these up).
import { escapeHTML as esc } from './household-model.js';
import { nextPeriod, defaultPeriods, DAY_SETS } from './thermostat-schedule.js';

const ago = (iso, now = Date.now()) => { const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m}m ago` : `${Math.floor(m / 60)}h ago`; };
export const degrees = (value, unit = 'F') => value == null || !Number.isFinite(Number(value)) ? '–' : `${unit === 'C' ? Number(value).toFixed(Number(value) % 1 ? 1 : 0) : Math.round(value)}°`;
// "17:00" → "5:00 PM"
export const clock12 = hhmm => { const [h, m] = String(hhmm || '').split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}` : ''; };
export const stepFor = unit => unit === 'C' ? 0.5 : 1;
export const MODE_LABEL = { heat:'Heat', cool:'Cool', auto:'Auto', off:'Off', emheat:'Emergency heat' };
const FAN_LABEL = { auto:'Auto', on:'On', circulate:'Circulate', schedule:'Schedule' };
const sides = t => t.mode === 'cool' ? ['cool'] : t.mode === 'auto' ? ['heat', 'cool'] : t.mode === 'off' || t.mode == null ? [] : ['heat'];

// What it's doing, in a few words: "Heating to 70°", "Idle · set to 70°", "System off".
export function doingText(t, set = t, sep = ' · ') {
  if (t.online === false) return 'Offline';
  if (t.mode === 'off') return 'System off';
  const target = t.mode === 'cool' ? degrees(set.cool, t.unit) : t.mode === 'auto' ? `${degrees(set.heat, t.unit)} to ${degrees(set.cool, t.unit)}` : degrees(set.heat, t.unit);
  if (t.running === 'heat') return `Heating to ${t.mode === 'auto' ? degrees(set.heat, t.unit) : target}`;
  if (t.running === 'cool') return `Cooling to ${t.mode === 'auto' ? degrees(set.cool, t.unit) : target}`;
  return `${t.running === 'fan' ? 'Fan running' : 'Idle'}${sep}${t.mode === 'auto' ? 'keeping' : 'set to'} ${target}`;
}
export function holdText(t) {
  if (!t.scheduled || t.mode === 'off' || t.mode == null) return '';
  if (t.hold === 'permanent') return 'Holding until you change it';
  if (t.hold === 'temporary') return t.holdUntil ? `Holding until ${clock12(t.holdUntil)}, then back to the schedule` : 'Holding until the schedule’s next change';
  return t.hold === 'schedule' ? 'Following the schedule' : '';
}
// Ask the house: "Hallway: 72° inside, 41% humidity. Heating to 70°, following the schedule."
export function thermostatSentence(t) {
  const name = t.name || 'The thermostat';
  if (t.online === false) return `${name} is offline. Check its Wi-Fi.`;
  const hold = holdText(t);
  return `${name}: ${degrees(t.temperature, t.unit)} inside${t.humidity != null ? `, ${t.humidity}% humidity` : ''}. ${doingText(t, t, ', ')}${!t.next && hold ? `, ${hold[0].toLowerCase()}${hold.slice(1)}` : ''}.${t.next ? ` Next on your schedule: ${t.next}.` : ''}`;
}

// ---------- Our schedule (thermostat-schedule.js; the server applies it) ----------
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const showsHeat = t => !t.modes?.length || t.modes.some(m => m === 'heat' || m === 'auto' || m === 'emheat');
const showsCool = t => !t.modes?.length || t.modes.some(m => m === 'cool' || m === 'auto');
// When the next time comes: "at 10:00 PM", "tomorrow at 7:00 AM", "Saturday at 8:30 AM".
export const planWhen = next => !next ? '' : `${next.ahead === 0 ? '' : next.ahead === 1 ? 'tomorrow ' : `${WEEKDAY[next.weekday]} `}at ${clock12(next.period.at)}`;
// "66° at 10:00 PM" (in auto, "66° to 72°"); null when the schedule is off or empty.
export function planNextText(t, plan, now = Date.now()) {
  if (!plan?.on) return null;
  const next = nextPeriod(plan.periods, now);
  if (!next) return null;
  const p = next.period, temp = t.mode === 'cool' ? degrees(p.cool, t.unit) : t.mode === 'auto' ? `${degrees(p.heat, t.unit)} to ${degrees(p.cool, t.unit)}` : degrees(p.heat, t.unit);
  return `${temp} ${planWhen(next)}`;
}
function planLine(t, plan, now) {
  const next = planNextText(t, plan, now), off = t.online === false;
  const text = !plan?.on ? 'Warmer by day, cooler at night: set the times once.'
    : plan.problem ? `${plan.retrying ? '⏳' : '⚠️'} ${plan.problem}`
    : t.mode === 'off' ? 'Your schedule waits while the system is off.'
    : next ? `On your schedule. Next: ${next}.` : 'On your schedule.';
  return `<div class="tstat-plan${plan?.on ? ' is-on' : ''}${plan?.problem && !plan.retrying ? ' has-problem' : ''}"><span>${plan?.problem ? '' : '📅 '}${esc(text)}</span><button type="button" class="btn" data-tstat-plan${off ? ' disabled' : ''}>${plan?.on ? 'Edit schedule' : 'Set a schedule'}</button></div>`;
}
function planRow(period, t) {
  const step = stepFor(t.unit), field = (side, label) => {
    const range = (side === 'heat' ? t.heatRange : t.coolRange) || [], value = period[side] ?? '';
    return (side === 'heat' ? showsHeat(t) : showsCool(t))
      ? `<label class="field tstat-plan-${side}"><span>${label}</span><input type="number" name="${side}" value="${esc(value)}" step="${step}"${range[0] != null ? ` min="${range[0]}"` : ''}${range[1] != null ? ` max="${range[1]}"` : ''} inputmode="decimal" /></label>`
      : `<input type="hidden" name="${side}" value="${esc(value)}" />`;
  };
  return `<fieldset class="tstat-plan-row" data-plan-row><legend class="sr-only">A time on the schedule</legend>
    <label class="field tstat-plan-at"><span>From</span><input type="time" name="at" value="${esc(period.at || '')}" /></label>
    <label class="field tstat-plan-days"><span>Days</span><select name="days">${Object.entries(DAY_SETS).map(([value, label]) => `<option value="${value}"${(period.days || 'all') === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
    ${field('heat', 'Heat to')}${field('cool', 'Cool to')}
    <button type="button" class="tstat-plan-remove" data-tstat-plan-remove aria-label="Remove ${esc(period.at ? clock12(period.at) : 'this time')}">×</button></fieldset>`;
}
// The rows of the Schedule window. A thermostat with no schedule yet starts from 7 AM and 10 PM.
export function planRowsHTML(t, plan) {
  const periods = plan?.periods?.length ? plan.periods : defaultPeriods(t.unit);
  return periods.map(period => planRow(period, t)).join('');
}
export const planRowHTML = (t, period = {}) => planRow(period, t);
// The rows, read back as the schedule's times.
export const readPlanRows = container => [...container.querySelectorAll('[data-plan-row]')].map(row => {
  const value = name => row.querySelector(`[name="${name}"]`)?.value ?? '';
  return { at:value('at'), days:value('days'), heat:value('heat'), cool:value('cool') };
});
// Now & Next: a thermostat worth a look (offline, or the house too cold or too warm). Null if none.
export function thermostatAlert(thermostats = []) {
  for (const t of thermostats) {
    if (t.online === false) return { name:t.name, detail:'thermostat offline' };
    const cold = t.unit === 'C' ? 15.5 : 60, hot = t.unit === 'C' ? 29.5 : 85;
    if (t.temperature != null && (t.temperature < cold || t.temperature > hot)) return { name:t.name, detail:`${degrees(t.temperature, t.unit)} inside` };
  }
  return null;
}

function setRow(t, side, value, off) {
  const range = side === 'heat' ? t.heatRange : t.coolRange, step = stepFor(t.unit), label = side === 'heat' ? 'Heat to' : 'Cool to';
  const low = range?.[0] != null && value <= range[0], high = range?.[1] != null && value >= range[1];
  return `<div class="tstat-set tstat-${side}"><span>${label}</span><button type="button" class="tstat-step" data-tstat-step="${side}" data-dir="-1" aria-label="${label} ${degrees(value - step, t.unit)}"${off || low ? ' disabled' : ''}>−</button><strong aria-live="polite">${degrees(value, t.unit)}</strong><button type="button" class="tstat-step" data-tstat-step="${side}" data-dir="1" aria-label="${label} ${degrees(value + step, t.unit)}"${off || high ? ' disabled' : ''}>＋</button></div>`;
}
function thermostatCard(t, { pending = {}, busy = false, plan = null, now = Date.now() } = {}) {
  const off = busy || t.online === false, set = { heat:pending.heat ?? t.heat, cool:pending.cool ?? t.cool };
  const hold = holdText(t), saving = busy || pending.heat !== undefined || pending.cool !== undefined;
  const about = [t.place, t.humidity != null ? `${t.humidity}% humidity` : '', t.outdoor != null ? `${degrees(t.outdoor, t.unit)} outside` : ''].filter(Boolean).join(' · ');
  const tone = t.online === false ? 'is-offline' : t.running === 'heat' ? 'is-heat' : t.running === 'cool' ? 'is-cool' : t.mode === 'off' ? 'is-off' : 'is-idle';
  const modes = t.modes.filter(m => m !== 'emheat' || t.mode === 'emheat');
  const holdButtons = !t.scheduled || t.mode === 'off' ? '' : t.hold === 'temporary' ? '<button type="button" class="btn" data-tstat-hold="schedule"' + (off ? ' disabled' : '') + '>Resume schedule</button><button type="button" class="btn" data-tstat-hold="permanent"' + (off ? ' disabled' : '') + '>Keep it</button>'
    : t.hold === 'permanent' ? `<button type="button" class="btn" data-tstat-hold="schedule"${off ? ' disabled' : ''}>Resume schedule</button>` : '';
  return `<section class="tstat ${tone}" data-tstat="${esc(t.id)}"><header><div><h3>${esc(t.name)}</h3>${about ? `<small>${esc(about)}</small>` : ''}</div><span class="tstat-doing">${esc(saving ? 'Saving…' : doingText(t, set))}</span></header>
    <div class="tstat-body"><div class="tstat-now"><span class="tstat-temp">${degrees(t.temperature, t.unit)}</span><small>inside</small></div>
      <div class="tstat-sets">${t.online === false ? '<p class="tstat-note">Offline: check its Wi-Fi. It can’t be changed until it’s back.</p>' : sides(t).map(side => setRow(t, side, set[side], off)).join('') || '<p class="tstat-note">The heating and cooling are off.</p>'}</div></div>
    ${hold && t.online !== false && !plan?.on ? `<div class="tstat-hold"><span>${esc(hold)}</span>${holdButtons}</div>` : ''}
    ${modes.length > 1 ? `<div class="tstat-row"><span class="tstat-label">Mode</span><div class="tstat-seg" role="group" aria-label="${esc(t.name)} mode">${modes.map(m => `<button type="button" data-tstat-mode="${m}" aria-pressed="${t.mode === m}"${off ? ' disabled' : ''}>${MODE_LABEL[m]}</button>`).join('')}</div></div>` : ''}
    ${t.fan?.modes?.length > 1 ? `<div class="tstat-row"><span class="tstat-label">Fan</span><div class="tstat-seg" role="group" aria-label="${esc(t.name)} fan">${t.fan.modes.map(m => `<button type="button" data-tstat-fan="${m}" aria-pressed="${t.fan.mode === m}"${off ? ' disabled' : ''}>${FAN_LABEL[m]}</button>`).join('')}</div></div>` : ''}
    ${planLine(t, plan, now)}</section>`;
}
export function thermostatHTML(state, { pending = {}, busy = null, now = Date.now(), schedule = {} } = {}) {
  if (!state || state.loading) return '<p class="tiny muted">Checking the thermostat…</p>';
  if (!state.connected) return '<div class="device-empty"><strong>The thermostat isn’t connected yet.</strong><p>Sign in once with your Honeywell Total Connect Comfort account to see the temperature inside and change the heat, cooling and fan from here.</p><button type="button" class="btn" data-open-setting="thermostatSettings">Set it up in Settings</button></div>';
  if (state.error) return `<div class="device-empty"><strong>Couldn’t reach TCC just now.</strong><p>${esc(state.error)}</p><button type="button" class="btn" data-tstat-refresh>Try again</button></div>`;
  const list = state.thermostats || [];
  if (!list.length) return '<p class="tiny muted">No thermostats on this TCC account. Newer thermostats set up in the Honeywell Home app (T5, T6, T9, Lyric) use a different system and don’t show up here.</p>';
  return list.map(t => thermostatCard(t, { pending:pending[t.id] || {}, busy:busy === t.id, plan:schedule?.[t.id] || null, now })).join('')
    + `<p class="tiny muted">Checked ${esc(ago(state.checkedAt, now))}. Changes reach the thermostat within a minute or two. This goes through Honeywell’s Total Connect Comfort website, unofficially, so a change on their side can interrupt it.</p>`;
}
// Whether TCC says it can cool (before the household's say takes Cool away).
export const canCool = t => t.canCool ?? (t.modes || []).some(m => m === 'cool' || m === 'auto');
// Settings: one switch per thermostat that reports cooling, for heat-only houses.
function coolingHTML(thermostats = []) {
  const list = thermostats.filter(canCool);
  if (!list.length) return '';
  return `<fieldset class="tstat-cooling"><legend>Air conditioning</legend>${list.map(t => `<label class="check"><input type="checkbox" data-tstat-cooling="${esc(t.id)}"${t.coolingOff ? '' : ' checked'} /> ${esc(t.name)} has air conditioning</label>`).join('')}
    <p class="tiny muted">Heat only? Turn this off and Cool and Auto go away, and schedules only ask for a heating temperature.</p></fieldset>`;
}
export function thermostatSettingsHTML(status, { demo = false, thermostats = [] } = {}) {
  if (!status) return '<p class="tiny muted">Loading…</p>';
  if (status.connected && !status.needsReconnect) return `<p class="tiny">Connected${status.connectedAt ? ` ${esc(new Date(status.connectedAt).toLocaleDateString([], { month:'short', day:'numeric', year:'numeric' }))}` : ''}. Both of you can see and change it on the Devices page, and set a day and night schedule there.</p>${coolingHTML(thermostats)}<div class="connection-actions"><button type="button" class="btn" data-go="devices">Open Devices</button><button type="button" class="btn btn-danger" data-tstat-disconnect ${demo ? 'disabled' : ''}>Disconnect</button></div>`;
  return `${status.needsReconnect ? '<p class="form-error">TCC signed this house out (was the password changed?). Sign in again to reconnect.</p>' : ''}
    <form id="thermostatForm" class="connection-form"><label class="field"><span>TCC email</span><input name="email" type="email" autocomplete="username" required /></label><label class="field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required /></label>
    <p class="tiny muted">Use the account for the Total Connect Comfort app (mytotalconnectcomfort.com). TCC has no other way to stay signed in, so Hubert’s House keeps the email and password encrypted on its server, only to sign back in when TCC signs it out. This is an unofficial connection (the one Home Assistant uses). Newer thermostats set up in the Honeywell Home app use a different system and won’t show up.</p>
    <button type="submit" class="btn btn-primary" ${demo ? 'disabled' : ''}>Connect thermostat</button></form>${demo ? '<p class="tiny muted">This preview doesn’t connect accounts.</p>' : ''}`;
}
export function sampleThermostats(now = Date.now()) {
  const base = { place:'Home', online:true, unit:'F', outdoor:null, modes:['heat', 'cool', 'auto', 'off'], cool:76, heatRange:[40, 90], coolRange:[50, 99], deadband:3, scheduled:true };
  return { connected:true, checkedAt:new Date(now - 60000).toISOString(), thermostats:[
    { ...base, id:'1001', name:'Downstairs', temperature:69, humidity:42, mode:'heat', heat:70, hold:'schedule', holdUntil:null, running:'heat', fan:{ mode:'auto', modes:['auto', 'on', 'circulate'], running:true } },
    { ...base, id:'1002', name:'Upstairs', temperature:68, humidity:45, mode:'heat', heat:68, hold:'temporary', holdUntil:'22:00', running:'idle', fan:{ mode:'auto', modes:['auto', 'on', 'circulate'], running:false } }] };
}
// The preview's schedule: Upstairs (the bedrooms) cooler at night; Downstairs not yet.
export const sampleSchedule = () => ({ 1002:{ on:true, periods:[{ at:'07:00', days:'all', heat:68, cool:76 }, { at:'22:00', days:'all', heat:65, cool:72 }], problem:null } });
