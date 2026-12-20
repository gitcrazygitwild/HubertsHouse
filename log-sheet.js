// The log window (bottle, diaper, finished sleep, pump): a time row you can tap for the exact
// time (the phone's own time wheel), drag bars, "same as last", and a Save button that says
// what it will do. Edits from Recent logs open it too. `ctx` is baby.js's shared state and actions.
import { initNapBar } from './nap-bar.js';
const $ = id => document.getElementById(id);
let ctx, formChild, formVersion, formId, formEdit = null, formTimer = null, napBar = null, otherMilk = 'Formula', formAnchor = {};
const LOG_LOOK = { bottle:['🍼','Bottle','Save bottle'], diaper:['♡','Diaper change','Save diaper'], 'sleep-log':['☾','Finished sleep','Save sleep'], 'sleep-stop':['☀','Finish sleep','Finish sleep'], pump:['🤱','Pump','Save pump'] };
// Finishing the running timer uses the finished-sleep timeline, starting from when the timer began.
const sleepy = kind => kind === 'sleep-log' || kind === 'sleep-stop';
const lengthText = minutes => minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`;
const fmtAmount = (amount, units) => `${Number(amount)} ${units}`;
// The most recent bottle, from history or Huckleberry's own "last bottle".
function lastBottle() {
  const fromHistory = ctx.snapshot?.bottles?.at(-1), fromPrefs = ctx.snapshot?.lastBottle;
  const pick = !fromPrefs?.time || (fromHistory && Date.parse(fromHistory.start) >= Date.parse(fromPrefs.time)) ? fromHistory && { amount:fromHistory.amount, units:fromHistory.units, type:fromHistory.type } : { amount:fromPrefs.amount, units:fromPrefs.units, type:fromPrefs.type };
  return pick?.amount ? pick : null;
}
// The words beside a time: "Now", "25 min ago", "Yesterday", or the day for older times.
// Sleep times leave out "ago" (the length says enough) and say nothing for earlier today.
function timeNote(value, ago = true) {
  const date = new Date(value); if (isNaN(date)) return '';
  const minutes = Math.round((Date.now() - date) / 60000), day = new Date(); day.setHours(0, 0, 0, 0);
  if (Math.abs(minutes) <= 1) return 'Now';
  if (ago && minutes > 1 && minutes < 600) return minutes < 60 ? `${minutes} min ago` : `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`;
  return date >= day ? (ago ? 'Today' : '') : date >= new Date(+day - DAY) ? 'Yesterday' : date.toLocaleDateString([], { weekday:'short', month:'short', day:'numeric' });
}
// A time wheel picks only a time of day ("23:40"); these put it on the day that makes sense.
const DAY = 86400000;
const onDay = (clock, near) => { const [h, m] = clock.split(':').map(Number), date = new Date(near); date.setHours(h, m, 0, 0); return +date; };
export const nearestClock = (clock, near) => [onDay(clock, near - DAY), onDay(clock, near), onDay(clock, near + DAY)].reduce((best, t) => Math.abs(t - near) < Math.abs(best - near) ? t : best);
// When (bottle, diaper, pump) and Woke up: the such time nearest the one the window opened
// with (now, or the log being edited), never in the future, so a wheel spun past now comes
// back when it's spun back. Fell asleep: the last such time before she woke, unless that makes
// a sleep of 20+ hours (a time just after waking is a slip; the window says so instead of
// saving a day-long sleep). Neither moves the other time: the window flags a wake-up first.
export function placeClock(which, clock, { start, end, anchor, now = Date.now() }) {
  const past = t => t > now + 60000 ? onDay(clock, t - DAY) : t;
  if (which === 'when') return { start:past(nearestClock(clock, anchor ?? start)) };
  if (which === 'woke') return { end:past(nearestClock(clock, anchor ?? end)) };
  let asleep = onDay(clock, end); if (asleep >= end) asleep = onDay(clock, end - DAY);
  return { start:end - asleep > 20 * 3600000 ? nearestClock(clock, end) : asleep };   // a slip: just after waking, the next day's near midnight
}
const clockSource = input => $(input.dataset.clock === 'woke' ? 'babyLogEnd' : 'babyLogStart');
function applyClock(input) {
  if (!/^\d{2}:\d{2}/.test(input.value)) return false; // still being typed
  const which = input.dataset.clock, next = placeClock(which, input.value.slice(0, 5), { start:new Date($('babyLogStart').value).getTime(), end:new Date($('babyLogEnd').value).getTime(), anchor:which === 'woke' ? formAnchor.end : formAnchor.start });
  if (next.start != null) $('babyLogStart').value = ctx.inputTime(next.start);
  if (next.end != null) $('babyLogEnd').value = ctx.inputTime(next.end);
  return true;
}
// Readouts, chip and pill states follow the form's real inputs.
// Drag bars: each one sets its real field, then the window refreshes from the fields.
const SLIDER_FIELD = { babyLogAmountSlider:'babyLogAmount', babyLogLeftSlider:'babyLogLeft', babyLogRightSlider:'babyLogRight' };
function applyLogSlider(target) {
  if (!target?.classList?.contains('log-slider')) return;
  const value = Number(target.value), agoTime = () => ctx.inputTime(Math.round((Date.now() + value * 60000) / 60000) * 60000); // nearest minute, so "45m" reads "45 min ago"
  if (target.id === 'babyLogStartAgo') $('babyLogStart').value = agoTime();
  else if (SLIDER_FIELD[target.id]) $(SLIDER_FIELD[target.id]).value = String(value);
}
function syncLogSliders() {
  const clamp = (input, value) => { input.value = String(Math.min(Number(input.max), Math.max(Number(input.min), value))); };
  const ago = id => -Math.round((Date.now() - new Date($(id).value)) / 300000) * 5; // minutes, to the nearest 5
  clamp($('babyLogStartAgo'), ago('babyLogStart'));
  // Bottle and pump ranges follow the units.
  const ranges = { oz:{ bottle:[0.5, 10, 0.25], side:[0, 8, 0.25] }, ml:{ bottle:[15, 300, 5], side:[0, 240, 5] } };
  const set = (input, [min, max, step], value, label) => { input.min = min; input.max = max; input.step = step; clamp(input, value); const ends = input.nextElementSibling?.children; if (ends) { ends[0].textContent = label(min); ends[1].textContent = label(max); } };
  const bottleUnits = $('babyLogUnits').value === 'ml' ? 'ml' : 'oz', pumpUnits = $('babyLogPumpUnits').value === 'ml' ? 'ml' : 'oz';
  set($('babyLogAmountSlider'), ranges[bottleUnits].bottle, Number($('babyLogAmount').value) || 0, v => v === 0.5 ? '½' : `${v} ${bottleUnits}`);
  for (const side of ['Left', 'Right']) set($(`babyLog${side}Slider`), ranges[pumpUnits].side, Number($(`babyLog${side}`).value) || 0, v => `${v}`);
}
function syncLogForm() {
  syncLogSliders();
  const kind = $('babyLogKind').value, start = $('babyLogStart').value, end = $('babyLogEnd').value;
  $('babyLogStartText').textContent = timeNote(start);
  if (sleepy(kind)) {
    // How long she slept on top, the timeline under it, then the two exact times.
    const minutes = Math.round((new Date(end) - new Date(start)) / 60000), fits = Number.isFinite(minutes) && minutes > 0;
    $('babyLogDuration').textContent = fits ? `${minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60}m of sleep` : 'Woke up needs to be after fell asleep';
    $('babyLogDuration').classList.toggle('is-off', !fits);
    $('babyNapStartNote').textContent = timeNote(start, false); $('babyLogEndNote').textContent = timeNote(end, false);
    napBar?.draw();
  }
  // The time rows show the real times (left alone while one is being changed).
  for (const clock of document.querySelectorAll('#babyLogForm .log-clock')) {
    const value = clockSource(clock).value.slice(11, 16);
    if (clock !== document.activeElement && clock.value !== value) clock.value = value;
  }
  // Milk: Breast milk, or Other with its own choices underneath.
  const milk = $('babyLogMilk').value, other = milk !== 'Breast Milk', otherPill = document.querySelector('#babyLogForm [data-milk-other]');
  if (other && milk) otherMilk = milk;
  otherPill.setAttribute('aria-pressed', String(other)); otherPill.setAttribute('aria-expanded', String(other)); $('babyLogMilkOther').hidden = !other;
  for (const group of document.querySelectorAll('[data-pills]')) {
    const value = $(group.dataset.pills).value;
    group.querySelectorAll('[data-value]').forEach(pill => pill.setAttribute('aria-pressed', String(pill.dataset.value === value)));
  }
  const units = $('babyLogUnits').value, amount = Number($('babyLogAmount').value), slept = Math.round((new Date(end) - new Date(start)) / 60000);
  const left = Number($('babyLogLeft').value) || 0, right = Number($('babyLogRight').value) || 0, pumpUnits = $('babyLogPumpUnits').value;
  $('babyLogPumpTotal').textContent = `${Math.round((left + right) * 100) / 100} ${pumpUnits} in all`;
  // Say exactly what Save will do.
  if (!formEdit) {
    const diaper = { pee:'wet', poo:'dirty', both:'wet + dirty', dry:'dry' }[$('babyLogDiaper').value] || '';
    $('babyLogSave').textContent = kind === 'bottle' ? `Save ${fmtAmount(amount || 0, units)} bottle` : kind === 'diaper' ? `Save ${diaper} diaper` : kind === 'sleep-log' ? (slept > 0 ? `Save ${lengthText(slept)} sleep` : 'Save sleep') : kind === 'sleep-stop' ? (slept > 0 ? `Finish ${lengthText(slept)} sleep` : 'Finish sleep') : kind === 'pump' ? `Save ${Math.round((left + right) * 100) / 100} ${pumpUnits} pump` : 'Save';
  }
}
// prefill: {start, end, amount, units, bottleType, mode} from quick add.
function openLog(kind, prefill = {}, editing = null) {
  if (ctx.busy || !ctx.snapshot) return false;
  const timer = ctx.snapshot.timer;
  if (kind === 'sleep-stop' && !timer?.active) { ctx.showNotice('Frankie isn’t on a sleep timer right now.'); return false; }
  formChild = ctx.connection.selected; formVersion = ctx.connection.connectionVersion; formId = crypto.randomUUID(); formEdit = editing;
  formTimer = kind === 'sleep-stop' ? { timerId:timer.uuid || null, expectedStart:timer.start || null } : null;
  if (kind === 'sleep-stop') prefill = { ...prefill, start:prefill.start || timer.start, end:prefill.end || (timer.paused && timer.end) || Date.now() };
  $('babyLogForm').reset(); $('babyLogKind').value = kind; $('babyLogError').textContent = ''; $('babyLogNotesWrap').open = false;
  const [icon, title, save] = LOG_LOOK[kind]; $('babyLogIcon').textContent = icon; $('babyLogFor').textContent = kind === 'pump' ? 'FOR KARENA' : 'FOR FRANKIE';
  $('babyLogTitle').textContent = editing ? `Edit ${title.toLowerCase()}` : title; $('babyLogSave').textContent = editing ? 'Save changes' : save;
  $('babyLogNotesWrap').hidden = !!editing || kind === 'sleep-stop'; // notes stay as they are in Huckleberry (a timer keeps its own)
  $('babyLogStartLabel').textContent = kind === 'diaper' ? 'Changed' : 'When';
  document.querySelector('#babyLogForm .log-when').hidden = sleepy(kind); // a finished sleep has its own timeline
  $('babyLogStart').value = ctx.inputTime(prefill.start || Date.now() - (kind === 'sleep-log' ? 3600000 : 0)); $('babyLogEnd').value = ctx.inputTime(prefill.end || Date.now());
  formAnchor = { start:new Date($('babyLogStart').value).getTime(), end:new Date($('babyLogEnd').value).getTime() }; // what picked times are placed near
  // New bottles start from the last bottle logged (amount, units, milk).
  const last = lastBottle(), same = $('babyLogSame');
  $('babyLogAmount').value = String(prefill.amount ?? last?.amount ?? 4); $('babyLogUnits').value = prefill.units || last?.units || 'oz';
  $('babyLogMilk').value = prefill.bottleType || last?.type || 'Formula';
  same.hidden = !last || !!editing; if (last) { same.textContent = `Same as last · ${fmtAmount(last.amount, last.units)} ${last.type || ''}`.trim(); same.dataset.amount = last.amount; same.dataset.units = last.units; same.dataset.type = last.type || 'Formula'; }
  if (prefill.mode) $('babyLogDiaper').value = prefill.mode;
  // Pumps start from Karena's last session (or what was typed), in the same units.
  const lastPump = ctx.snapshot.pumps?.at(-1);
  const half = kind === 'pump' && prefill.left == null && prefill.amount ? Math.round(prefill.amount / 2 * 100) / 100 : null; // "pumped 5 oz" → 2.5 a side to start
  $('babyLogLeft').value = String(prefill.left ?? half ?? lastPump?.left ?? 2); $('babyLogRight').value = String(prefill.right ?? half ?? lastPump?.right ?? 2);
  $('babyLogPumpUnits').value = prefill.units && kind === 'pump' ? prefill.units : lastPump?.units || 'oz';
  // Only mention the time zone when this device isn't on the household's.
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  $('babyLogZone').textContent = deviceZone === ctx.zone() ? '' : `Times are in this device’s time zone (${deviceZone.replaceAll('_', ' ')}).`;
  document.querySelectorAll('[data-log-fields]').forEach(group => { const active = group.dataset.logFields === (kind === 'sleep-stop' ? 'sleep-log' : kind); group.hidden = !active; group.querySelectorAll('input,select').forEach(input => { input.disabled = !active; }); });
  syncLogForm(); $('babyLogDialog').showModal();
  return true;
}

export function initLogSheet(context) {
  ctx = context;
  return { open:openLog, init() {
  $('babyLogCancel').addEventListener('click', () => { if (!ctx.busy) $('babyLogDialog').close(); });
  $('babyLogDialog').addEventListener('cancel', e => { if (ctx.busy) e.preventDefault(); });
  $('babyLogForm').addEventListener('input', e => { if (e.target.classList?.contains('log-clock') && !applyClock(e.target)) return; applyLogSlider(e.target); formId = crypto.randomUUID(); syncLogForm(); });
  // Some phones only report the time wheel when it closes; a half-typed time goes back to the real one.
  $('babyLogForm').addEventListener('change', e => { if (e.target.classList?.contains('log-clock') && applyClock(e.target)) { formId = crypto.randomUUID(); syncLogForm(); } });
  $('babyLogForm').addEventListener('focusout', e => { if (e.target.classList?.contains('log-clock')) e.target.value = clockSource(e.target).value.slice(11, 16); });
  // Finished sleep: the nap timeline edits both times at once.
  napBar = initNapBar($('napBar'), { getRange:() => ({ start:new Date($('babyLogStart').value).getTime(), end:new Date($('babyLogEnd').value).getTime() }),
    setRange:(start, end) => { $('babyLogStart').value = ctx.inputTime(start); $('babyLogEnd').value = ctx.inputTime(end); formId = crypto.randomUUID(); syncLogForm(); } });
  $('babyLogClose').addEventListener('click', () => { if (!ctx.busy) $('babyLogDialog').close(); });
  // Stepper and pills set the real inputs, then count as an edit.
  const changed = () => { formId = crypto.randomUUID(); syncLogForm(); };
  $('babyLogForm').addEventListener('click', e => {
    const step = e.target.closest('[data-step]'), pill = e.target.closest('[data-pills] [data-value]'), same = e.target.closest('#babyLogSame');
    const milkOther = e.target.closest('[data-milk-other]'), pumpStep = e.target.closest('[data-pump-step]');
    if (milkOther) { if ($('babyLogMilk').value === 'Breast Milk') { $('babyLogMilk').value = otherMilk; changed(); } return; } // opens Other on the last kind used
    if (pumpStep) { const [id, dir] = pumpStep.dataset.pumpStep.split(':'), ml = $('babyLogPumpUnits').value === 'ml', input = $(id); input.value = String(Math.max(0, Math.round((Number(input.value || 0) + Number(dir) * (ml ? 10 : 0.25)) * 100) / 100)); changed(); return; }
    if (step) { const ml = $('babyLogUnits').value === 'ml', input = $('babyLogAmount'), next = Math.max(ml ? 5 : 0.5, Number(input.value || 0) + Number(step.dataset.step) * (ml ? 10 : 0.5)); input.value = String(Math.round(next * 100) / 100); changed(); } // keeps quarters: 4.25 + ½ = 4.75
    else if (pill) { $(pill.closest('[data-pills]').dataset.pills).value = pill.dataset.value; changed(); }
    else if (same) { $('babyLogAmount').value = same.dataset.amount; $('babyLogUnits').value = same.dataset.units; $('babyLogMilk').value = same.dataset.type; changed(); }
  });
  $('babyLogForm').addEventListener('submit', async e => {
    e.preventDefault(); if (ctx.busy) return;
    const kind = $('babyLogKind').value, start = new Date($('babyLogStart').value), end = new Date($('babyLogEnd').value);
    if (isNaN(start) || +start > Date.now() + 60000 || +start < Date.now() - 30 * 86400000 || (sleepy(kind) && (isNaN(end) || end <= start || +end > Date.now() + 60000 || end - start > 48 * 3600000))) { $('babyLogError').textContent = 'Choose valid times within the past 30 days. A finished sleep needs an end after its start, within 48 hours.'; return; }
    const entry = formEdit ? {change:'edit',kind:formEdit.kind,id:formEdit.id,version:formEdit.version,start:start.toISOString()} : {kind,start:start.toISOString(),requestId:formId,notes:$('babyLogNotes').value};
    if (kind === 'sleep-log') entry.end = end.toISOString();
    if (kind === 'sleep-stop') {
      if (!ctx.snapshot?.timer?.active || (ctx.snapshot.timer.uuid || null) !== formTimer?.timerId) { $('babyLogError').textContent = 'This sleep timer changed. Close the window and try again.'; return; }
      Object.assign(entry, { start:end.toISOString(), sleepStart:start.toISOString(), timerId:formTimer.timerId, expectedStart:formTimer.expectedStart }); delete entry.notes;
    }
    if (kind === 'bottle') Object.assign(entry,{amount:Number($('babyLogAmount').value),units:$('babyLogUnits').value,bottleType:$('babyLogMilk').value});
    if (kind === 'diaper') entry.mode = $('babyLogDiaper').value;
    if (kind === 'pump') { Object.assign(entry, { left:Number($('babyLogLeft').value) || 0, right:Number($('babyLogRight').value) || 0, units:$('babyLogPumpUnits').value }); if (!(entry.left + entry.right > 0)) { $('babyLogError').textContent = 'Add how much came from at least one side.'; return; } }
    const controls = [...e.currentTarget.querySelectorAll('input,textarea,select,button')].filter(control => !control.disabled);
    ctx.busy = true; controls.forEach(control => { control.disabled = true; }); $('babyLogError').textContent = ''; ctx.home();
    try {
      if (formEdit) { await ctx.changeLog(entry,formChild,formVersion); $('babyLogDialog').close(); ctx.showNotice(ctx.demo ? 'Sample log updated.' : 'Updated in Huckleberry.'); }
      else { await ctx.write(entry,formChild,formVersion); $('babyLogDialog').close(); ctx.showNotice(ctx.demo ? (kind === 'sleep-stop' ? 'Sample sleep finished.' : 'Sample log saved.') : kind === 'sleep-stop' ? 'Sleep saved in Huckleberry.' : 'Saved in Huckleberry.'); }
      await ctx.refresh(true); if ($('frankieLogsDetails')?.open) ctx.loadLogs();
    }
    catch (e) { $('babyLogError').textContent = ctx.message(e); }
    finally { ctx.busy = false; controls.forEach(control => { control.disabled = false; }); ctx.home(); }
  });
  } };
}
