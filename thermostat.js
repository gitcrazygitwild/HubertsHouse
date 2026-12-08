// Honeywell thermostat on the Devices page and its Settings connection (functions/thermostat.js).
// Temperature taps show at once and are sent when the tapping stops; mode, fan and hold go
// straight away. Each card's Schedule window edits our own day/night schedule (the server
// applies it). Tells Ask the house and Now & Next what it last read (hh:thermostat).
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { showNotice, showView } from './household.js';
import { renderHTML } from './dom.js';
import { thermostatHTML, thermostatSettingsHTML, sampleThermostats, sampleSchedule, stepFor, degrees, clock12, MODE_LABEL, planRowsHTML, planRowHTML, readPlanRows, planNextText, planWhen, canCool } from './thermostat-view.js';
import { checkPlan, currentPeriod, nextPeriod, periodChange, MAX_PERIODS } from './thermostat-schedule.js';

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
// "until 5:00 PM" (the thermostat's own hold) or "until 10:00 PM" (the next time on our schedule).
const untilText = (t, plan) => t.hold === 'temporary' && t.holdUntil ? ` until ${clock12(t.holdUntil)}`
  : plan?.on && nextPeriod(plan.periods) ? ` until ${planWhen(nextPeriod(plan.periods)).replace(/^at /, '')}` : '';
const doneText = (t, change, plan) => change.mode ? `${t.name}: ${MODE_LABEL[change.mode].toLowerCase()} mode.`
  : change.fan ? `${t.name}: fan ${change.fan === 'on' ? 'on' : `set to ${change.fan}`}.`
  : change.hold === 'schedule' ? `${t.name} is back on its schedule.`
  : change.hold === 'permanent' ? `${t.name} will keep this temperature until you change it.`
  : `${t.name}: ${change.heat !== undefined ? 'heat' : 'cool'} set to ${degrees(change.heat ?? change.cool, t.unit)}${untilText(t, plan)}.`;
const coolNotice = (t, on) => on ? `${t.name}: cooling is back.` : `${t.name}: heat only. Cool and Auto are hidden.`;
const planNotice = (t, plan, was) => { const next = planNextText(t, plan); return plan.on ? `${t.name}: schedule saved.${next ? ` Next: ${next}.` : ''}` : was?.on ? `${t.name} is back on its own program.` : `${t.name}: schedule saved. It’s off for now.`; };

export function initThermostat(app, { demo = false } = {}) {
  const panel = $('thermostatPanel'), settings = $('thermostatSettingsPanel'), view = $('view-devices');
  if (!panel && !settings) return;
  const call = demo || !app ? null : httpsCallable(getFunctions(app, config.functionsRegion), 'thermostat', { timeout:90000 });
  let state = demo ? sampleThermostats() : { loading:true }, status = demo ? { connected:true, connectedAt:'2026-11-01T12:00:00Z' } : null;
  let last = 0, timer = null, busy = null, connecting = false, schedule = demo ? sampleSchedule() : {}, editing = null, saving = false;
  const pending = {}, waits = {};
  const find = id => state.thermostats?.find(t => t.id === id);
  const draw = () => {
    if (panel) renderHTML(panel, thermostatHTML(state, { pending, busy, schedule }));
    if (settings) renderHTML(settings, thermostatSettingsHTML(status, { demo, thermostats:state?.thermostats || [] }));
    const thermostats = (state?.thermostats || []).map(t => { const next = planNextText(t, schedule[t.id]); return next ? { ...t, next } : t; });
    window.dispatchEvent(new CustomEvent('hh:thermostat', { detail:state?.loading ? null : { connected:!!state?.connected, thermostats, checkedAt:state?.checkedAt || null } }));
  };
  async function refresh(force = false) {
    if (!call || (!force && Date.now() - last < 60000)) return; last = Date.now();
    try {
      status = (await call({ action:'status' })).data; schedule = status.schedule || {};
      state = status.connected && !status.needsReconnect ? (await call({ action:'snapshot', force })).data : { connected:false };
    } catch (e) { state = { connected:true, error:failure(e) }; if (e?.code === 'functions/unauthenticated') status = { connected:true, needsReconnect:true }; }
    draw();
  }
  async function send(id, change) {
    const t = find(id); if (!t || busy) return false;
    if (demo) { const next = demoChange(t, change); state = { ...state, thermostats:state.thermostats.map(x => x.id === id ? next : x) }; showNotice(`${doneText(next, change, schedule[id])} (preview)`); draw(); return true; }
    busy = id; draw();
    try {
      const { thermostat } = (await call({ action:'change', deviceId:id, change })).data;
      state = { ...state, thermostats:state.thermostats.map(x => x.id === id ? thermostat : x) };
      showNotice(doneText(thermostat, change, schedule[id])); return true;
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
    if (button.hasAttribute('data-tstat-plan')) openPlan(id);
    else if (button.dataset.tstatStep) step(id, button.dataset.tstatStep, Number(button.dataset.dir) || 0);
    else if (button.dataset.tstatMode && button.dataset.tstatMode !== t.mode) send(id, { mode:button.dataset.tstatMode });
    else if (button.dataset.tstatFan && button.dataset.tstatFan !== t.fan?.mode) send(id, { fan:button.dataset.tstatFan });
    else if (button.dataset.tstatHold) send(id, { hold:button.dataset.tstatHold });
  });
  // ---------- The Schedule window ----------
  const dialog = $('tstatPlanDialog'), rows = $('tstatPlanRows'), planOn = $('tstatPlanOn'), planError = $('tstatPlanError'), planSave = $('tstatPlanSave');
  const closePlan = () => { editing = null; dialog?.close(); };
  function openPlan(id) {
    const t = find(id); if (!t || !dialog) return;
    editing = id; const plan = schedule[id];
    $('tstatPlanTitle').textContent = t.name;
    planOn.checked = plan ? plan.on : true; // "Set a schedule" means they want one
    rows.innerHTML = planRowsHTML(t, plan); planError.textContent = '';
    if ($('tstatPlanCoolHint')) $('tstatPlanCoolHint').hidden = !canCool(t) || !!t.coolingOff;
    if (!dialog.open) dialog.showModal();
  }
  dialog?.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    const t = find(editing);
    if (button.hasAttribute('data-tstat-plan-close')) closePlan();
    else if (button.hasAttribute('data-tstat-plan-remove')) { button.closest('[data-plan-row]')?.remove(); planError.textContent = ''; }
    else if (button.hasAttribute('data-tstat-plan-add') && t) {
      const list = readPlanRows(rows);
      if (list.length >= MAX_PERIODS) { planError.textContent = `Up to ${MAX_PERIODS} times a day.`; return; }
      const from = list.at(-1) || {};
      rows.insertAdjacentHTML('beforeend', planRowHTML(t, { days:from.days || 'all', heat:from.heat, cool:from.cool }));
      rows.querySelector('[data-plan-row]:last-child [name="at"]')?.focus();
    }
  });
  $('tstatPlanForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const t = find(editing); if (!t || saving) return;
    const { plan, error } = checkPlan({ on:planOn.checked, periods:readPlanRows(rows) }, t);
    if (error) { planError.textContent = error; return; }
    const was = schedule[t.id];
    if (demo) { // the preview does what the server would: the time in force now, held
      let next = t;
      if (plan.on) { const change = periodChange(currentPeriod(plan.periods)?.period, t.mode); if (change) next = { ...demoChange(t, change), hold:'permanent', holdUntil:null }; }
      else if (was?.on && t.scheduled && t.mode !== 'off') next = demoChange(t, { hold:'schedule' });
      schedule = { ...schedule, [t.id]:{ ...plan, problem:null } }; state = { ...state, thermostats:state.thermostats.map(x => x.id === t.id ? next : x) };
      closePlan(); draw(); showNotice(`${planNotice(next, plan, was)} (preview)`); return;
    }
    saving = true; planSave.disabled = true; planSave.textContent = 'Saving…';
    try {
      const result = (await call({ action:'saveSchedule', deviceId:t.id, schedule:plan })).data, now = result.thermostat || t;
      schedule = { ...schedule, [t.id]:result.schedule };
      state = { ...state, thermostats:state.thermostats.map(x => x.id === t.id ? now : x) };
      closePlan(); draw(); showNotice(result.note || planNotice(now, plan, was));
    } catch (e) { planError.textContent = failure(e); }
    finally { saving = false; planSave.disabled = false; planSave.textContent = 'Save'; }
  });
  settings?.addEventListener('click', async event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.dataset.go) { showView(button.dataset.go); return; }
    if (!button.hasAttribute('data-tstat-disconnect') || !call || connecting || !confirm('Disconnect the thermostat from Hubert’s House?')) return;
    connecting = true;
    try { await call({ action:'disconnect' }); status = { connected:false }; state = { connected:false }; draw(); showNotice('Thermostat disconnected.'); }
    catch (e) { showNotice(failure(e)); } finally { connecting = false; }
  });
  // Air conditioning on or off for one thermostat (heat-only houses turn it off).
  settings?.addEventListener('change', async event => {
    const box = event.target.closest?.('[data-tstat-cooling]'), t = box && find(box.dataset.tstatCooling); if (!t) return;
    const on = box.checked;
    if (demo) {
      const next = on ? { ...t, modes:[...new Set([...t.modes.filter(m => m !== 'off'), 'cool', 'auto', 'off'])], coolingOff:undefined, canCool:true } : { ...t, modes:t.modes.filter(m => m !== 'cool' && m !== 'auto'), coolingOff:true, canCool:true };
      state = { ...state, thermostats:state.thermostats.map(x => x.id === t.id ? next : x) }; draw(); showNotice(`${coolNotice(t, on)} (preview)`); return;
    }
    box.disabled = true;
    try {
      const { thermostat } = (await call({ action:'setCooling', deviceId:t.id, on })).data;
      state = { ...state, thermostats:state.thermostats.map(x => x.id === t.id ? thermostat : x) }; draw(); showNotice(coolNotice(t, on));
    } catch (e) { box.checked = !on; showNotice(failure(e)); }
    finally { if (box.isConnected) box.disabled = false; }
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
