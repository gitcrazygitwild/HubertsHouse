// Honeywell thermostat on the Devices page and its Settings connection (functions/thermostat.js).
// Temperature taps show at once and are sent when the tapping stops; mode, fan and hold go
// straight away. Tells Ask the house and Now & Next what it last read (hh:thermostat).
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { showNotice, showView } from './household.js';
import { renderHTML } from './dom.js';
import { thermostatHTML, thermostatSettingsHTML, sampleThermostats, stepFor, degrees, clock12, MODE_LABEL } from './thermostat-view.js';

const $ = id => document.getElementById(id);
const failure = e => e?.code === 'functions/not-found' ? 'The thermostat service is still deploying. Try again in a few minutes.' : e?.message || 'TCC could not be reached.';
const SETTLE_MS = 1200;

// The preview's stand-in for TCC: the same change, applied here.
function demoChange(t, change) {
  const next = structuredClone(t);
  if (change.mode) next.mode = change.mode;
  for (const side of ['heat', 'cool']) if (change[side] !== undefined) { next[side] = change[side]; if (next.hold === 'schedule') { next.hold = 'temporary'; next.holdUntil = '17:00'; } }
  if (change.hold) { next.hold = change.hold; next.holdUntil = null; }
  if (change.fan && next.fan) next.fan = { ...next.fan, mode:change.fan };
  return next;
}
const doneText = (t, change) => change.mode ? `${t.name}: ${MODE_LABEL[change.mode].toLowerCase()} mode.`
  : change.fan ? `${t.name}: fan ${change.fan === 'on' ? 'on' : `set to ${change.fan}`}.`
  : change.hold === 'schedule' ? `${t.name} is back on its schedule.`
  : change.hold === 'permanent' ? `${t.name} will keep this temperature until you change it.`
  : `${t.name}: ${change.heat !== undefined ? 'heat' : 'cool'} set to ${degrees(change.heat ?? change.cool, t.unit)}${t.hold === 'temporary' && t.holdUntil ? ` until ${clock12(t.holdUntil)}` : ''}.`;

export function initThermostat(app, { demo = false } = {}) {
  const panel = $('thermostatPanel'), settings = $('thermostatSettingsPanel'), view = $('view-devices');
  if (!panel && !settings) return;
  const call = demo || !app ? null : httpsCallable(getFunctions(app, config.functionsRegion), 'thermostat', { timeout:90000 });
  let state = demo ? sampleThermostats() : { loading:true }, status = demo ? { connected:true, connectedAt:'2026-11-01T12:00:00Z' } : null;
  let last = 0, timer = null, busy = null, connecting = false;
  const pending = {}, waits = {};
  const find = id => state.thermostats?.find(t => t.id === id);
  const draw = () => {
    if (panel) renderHTML(panel, thermostatHTML(state, { pending, busy }));
    if (settings) renderHTML(settings, thermostatSettingsHTML(status, { demo }));
    window.dispatchEvent(new CustomEvent('hh:thermostat', { detail:state?.loading ? null : { connected:!!state?.connected, thermostats:state?.thermostats || [], checkedAt:state?.checkedAt || null } }));
  };
  async function refresh(force = false) {
    if (!call || (!force && Date.now() - last < 60000)) return; last = Date.now();
    try {
      status = (await call({ action:'status' })).data;
      state = status.connected && !status.needsReconnect ? (await call({ action:'snapshot', force })).data : { connected:false };
    } catch (e) { state = { connected:true, error:failure(e) }; if (e?.code === 'functions/unauthenticated') status = { connected:true, needsReconnect:true }; }
    draw();
  }
  async function send(id, change) {
    const t = find(id); if (!t || busy) return false;
    if (demo) { const next = demoChange(t, change); state = { ...state, thermostats:state.thermostats.map(x => x.id === id ? next : x) }; showNotice(`${doneText(next, change)} (preview)`); draw(); return true; }
    busy = id; draw();
    try {
      const { thermostat } = (await call({ action:'change', deviceId:id, change })).data;
      state = { ...state, thermostats:state.thermostats.map(x => x.id === id ? thermostat : x) };
      showNotice(doneText(thermostat, change)); return true;
    } catch (e) { showNotice(failure(e)); return false; }
    finally { busy = null; draw(); }
  }
  // −/＋: show the new temperature now, send it once the taps stop.
  function step(id, side, dir) {
    const t = find(id); if (!t || busy === id) return;
    const range = side === 'heat' ? t.heatRange : t.coolRange, from = pending[id]?.[side] ?? t[side];
    if (from == null) return;
    const value = Math.min(range?.[1] ?? Infinity, Math.max(range?.[0] ?? -Infinity, Math.round((from + dir * stepFor(t.unit)) * 2) / 2));
    pending[id] = { ...pending[id], [side]:value }; draw();
    clearTimeout(waits[`${id}:${side}`]);
    waits[`${id}:${side}`] = setTimeout(async () => {
      const want = pending[id]?.[side];
      if (want !== undefined && want !== find(id)?.[side]) await send(id, { [side]:want });
      if (pending[id]?.[side] === want) delete pending[id][side]; // a newer tap keeps its own
      draw();
    }, SETTLE_MS);
  }
  (panel?.closest('section') || panel)?.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button || button.disabled) return;
    if (button.hasAttribute('data-tstat-refresh')) { if (!call) return draw(); state = { loading:true }; draw(); refresh(true); return; }
    const id = button.closest('[data-tstat]')?.dataset.tstat, t = id && find(id); if (!t) return;
    if (button.dataset.tstatStep) step(id, button.dataset.tstatStep, Number(button.dataset.dir) || 0);
    else if (button.dataset.tstatMode && button.dataset.tstatMode !== t.mode) send(id, { mode:button.dataset.tstatMode });
    else if (button.dataset.tstatFan && button.dataset.tstatFan !== t.fan?.mode) send(id, { fan:button.dataset.tstatFan });
    else if (button.dataset.tstatHold) send(id, { hold:button.dataset.tstatHold });
  });
  settings?.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.go) { showView(button.dataset.go); return; }
    if (!button.hasAttribute('data-tstat-disconnect') || !call || connecting || !confirm('Disconnect the thermostat from Hubert’s House?')) return;
    connecting = true;
    try { await call({ action:'disconnect' }); status = { connected:false }; state = { connected:false }; draw(); showNotice('Thermostat disconnected.'); }
    catch (e) { showNotice(failure(e)); } finally { connecting = false; }
  });
  settings?.addEventListener('submit', async event => {
    if (event.target.id !== 'thermostatForm') return; event.preventDefault();
    if (!call || connecting) return; connecting = true;
    const form = event.target, button = form.querySelector('button[type=submit]'), data = new FormData(form); button.disabled = true; button.textContent = 'Connecting…';
    try {
      const result = (await call({ action:'connect', email:data.get('email'), password:data.get('password') })).data;
      form.reset(); status = { connected:true, connectedAt:new Date().toISOString() }; state = result; last = Date.now(); draw();
      const n = result.thermostats.length;
      showNotice(n ? `Thermostat connected: ${n === 1 ? result.thermostats[0].name : `${n} thermostats`}. 🌡️` : 'Connected, but this TCC account has no thermostats.');
    } catch (e) { showNotice(failure(e)); if (button.isConnected) { button.disabled = false; button.textContent = 'Connect thermostat'; } }
    finally { connecting = false; }
  });
  draw();
  if (!call) return;
  const visible = () => view && !view.classList.contains('hidden') && document.visibilityState === 'visible';
  const watch = () => { clearInterval(timer); if (visible()) { refresh(); timer = setInterval(() => { if (visible()) refresh(); }, 3 * 60000); } }; // the server's 2-minute cache serves both phones
  if (view) new MutationObserver(watch).observe(view, { attributes:true, attributeFilter:['class'] });
  document.addEventListener('visibilitychange', watch);
  refresh();
}
