import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { escapeHTML as esc } from './household-model.js';
import { showNotice } from './household.js';
const $ = id => document.getElementById(id);
let functions, connection = {connected:false}, onEvents, onCalendars, onChecklists, demo = false, checkedAt, lastError = '', range;
let inFlight = null, generation = 0, lastAttempt = 0, loadedRangeKey = '';
let far = { at:0, key:'', events:[] }; // Apple events past the first chunk, refreshed less often
const POLL_MS = 5 * 60000, DAY = 86400000, CHUNK_DAYS = 120, FAR_MS = 30 * 60000;
// How far ahead Apple events load for Today, search and Recently added (saved on this device).
// The Calendar page loads any other dates when you go to them.
export const AHEAD_CHOICES = [[60, '2 months'], [91, '3 months'], [183, '6 months'], [366, '1 year']];
const AHEAD_KEY = 'hh_icloud_ahead', AHEAD_DEFAULT = 183;
export function lookAhead() {
  let saved = null; try { saved = Number(localStorage.getItem(AHEAD_KEY)); } catch {}
  return AHEAD_CHOICES.some(([days]) => days === saved) ? saved : AHEAD_DEFAULT;
}
// A week back to `ahead` days on, in pieces the server accepts (up to about four months each).
export function cloudRanges(nowMs, ahead = lookAhead()) {
  const ranges = [], end = nowMs + ahead * DAY;
  for (let cursor = nowMs - 7 * DAY; cursor < end; cursor += CHUNK_DAYS * DAY) ranges.push({ start:new Date(cursor).toISOString(), end:new Date(Math.min(cursor + CHUNK_DAYS * DAY, end)).toISOString() });
  return ranges;
}
const rangeKey = () => range ? `${range.start}/${range.end}` : '';
export const cloudState = () => connection;
async function call(name,data = {}) { const result = await httpsCallable(functions,name,{timeout:120000})(data); return result.data; }
function message(error) { return error.code === 'functions/not-found' ? 'The iCloud service has not been deployed yet.' : error.message || 'iCloud is unavailable. Try again shortly.'; }
function status() {
  const badge = $('icloudBadge');
  badge.textContent = demo ? 'Sample preview' : !config.calendarServiceEnabled ? 'Setup needed' : lastError ? 'Needs attention' : connection.connected ? 'Connected' : 'Not connected';
  badge.classList.toggle('connected', connection.connected && !lastError);
  $('homeSyncStatus').textContent = demo ? 'Sample data · explore Settings' : !config.calendarServiceEnabled ? 'iCloud · setup needed' : lastError ? 'iCloud · needs attention' : checkedAt ? `iCloud · checked ${new Date(checkedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}` : connection.connected ? 'iCloud · connected' : 'Connect iCloud →';
  const calendarStatus = $('calendarSyncSummary');
  if (calendarStatus) calendarStatus.textContent = lastError || $('homeSyncStatus').textContent;
}
export async function initCloudCalendar(app, options) {
  onEvents = options.onEvents; onCalendars = options.onCalendars; onChecklists=options.onChecklists; demo = !!options.demo;
  functions = app ? getFunctions(app,config.functionsRegion) : null;
  render();
  const ahead = $('cloudAhead');
  if (ahead) {
    ahead.innerHTML = AHEAD_CHOICES.map(([days, label]) => `<option value="${days}">${label}</option>`).join(''); ahead.value = String(lookAhead());
    ahead.addEventListener('change', () => { try { localStorage.setItem(AHEAD_KEY, ahead.value); } catch {} refreshCloud(); });
  }
  if (demo || !config.calendarServiceEnabled) return;
  try { connection = await call('calendarStatus'); render(); onCalendars(connection); await refreshCloud(); }
  catch (e) { lastError = message(e); render(); }
  setInterval(() => { if (document.visibilityState === 'visible') refreshCloud({force:false}); },POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refreshCloud({force:false}); });
}
export function setCloudRange(start,end) {
  if (range?.start === start && range?.end === end) return;
  range = {start,end}; refreshCloud({force:false});
}
export async function refreshCloud({force = true} = {}) {
  if (!connection.connected || demo || !config.calendarServiceEnabled) return;
  if (!force && inFlight) { await inFlight; return refreshCloud({force:false}); }
  const nowMs = Date.now();
  const withinBaseline = !range || (+new Date(range.start) >= nowMs - 7 * DAY && +new Date(range.end) <= nowMs + lookAhead() * DAY);
  if (!force && nowMs - lastAttempt < POLL_MS && (withinBaseline || rangeKey() === loadedRangeKey)) return;
  const version = ++generation;
  if (inFlight) { await inFlight; if (!connection.connected || version !== generation) return; }
  lastAttempt = Date.now();
  const requestedRange = rangeKey();
  inFlight = (async () => {
    try {
      const nowMs = Date.now(), ahead = lookAhead(), base = cloudRanges(nowMs, ahead);
      const from = new Date(base[0].start), to = new Date(base.at(-1).end);
      // The first piece loads every time; the rest only every 30 minutes, when asked, or when the choice changes.
      const farKey = `${ahead}/${[...connection.selected || []].join(',')}`, farDue = force || far.key !== farKey || nowMs - far.at > FAR_MS;
      const ranges = farDue ? base : base.slice(0, 1), extraFrom = ranges.length;
      if (range && (new Date(range.start) < from || new Date(range.end) > to)) {
        const rangeStart = new Date(range.start), rangeEnd = new Date(range.end);
        if (rangeEnd - rangeStart > 366 * DAY) throw new Error('Choose an iCloud date range of one year or less.');
        for (let cursor = rangeStart.getTime(); cursor < rangeEnd.getTime(); cursor += CHUNK_DAYS * DAY) {
          ranges.push({start:new Date(cursor).toISOString(),end:new Date(Math.min(cursor + CHUNK_DAYS * DAY,rangeEnd.getTime())).toISOString()});
        }
      }
      // A far piece that fails keeps what it had and tries again next time; the near one still shows.
      const results = await Promise.all(ranges.map((r, i) => { const pending = call('calendarEvents',r); return i > 0 && i < extraFrom ? pending.catch(() => null) : pending; }));
      if (version !== generation) return;
      const farResults = results.slice(1, extraFrom);
      if (farDue && farResults.every(Boolean)) far = { at:nowMs, key:farKey, events:farResults.flatMap(result => result.events) };
      const records = new Map(); for (const event of far.events) records.set(event.id, event);
      for (const result of [results[0], ...results.slice(extraFrom)]) for (const event of result.events) records.set(event.id, event);
      loadedRangeKey = requestedRange; onChecklists?.(results[0].checklists || []); onEvents([...records.values()]); checkedAt = results[0].checkedAt; lastError = ''; status();
      if ($('cloudError')) $('cloudError').textContent = '';
      if ($('cloudChecked')) $('cloudChecked').textContent = `Last checked ${new Date(checkedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})}. Checks every five minutes while this page is open.`;
    } catch (e) { if (version !== generation) return; lastError = message(e); status(); if ($('cloudError')) $('cloudError').textContent = lastError; }
  })();
  try { await inFlight; } finally { inFlight = null; }
}
// The Apple sign-in form (used when not connected, or to replace a shared connection).
function connectForm(container) {
    container.innerHTML = `<form id="icloudForm" class="connection-form"><label class="field"><span>Apple Account email</span><input id="appleEmail" type="email" autocomplete="username" required /></label><label class="field"><span>App-specific password</span><input id="applePassword" type="password" autocomplete="new-password" placeholder="xxxx-xxxx-xxxx-xxxx" required /></label><p class="tiny">Create one at <a href="https://account.apple.com/" target="_blank" rel="noopener noreferrer">account.apple.com ↗</a> under Sign-In and Security → App-Specific Passwords. Give it the name “Hubert’s House.”</p><button class="btn btn-primary" type="submit">Connect iCloud</button><p id="cloudError" class="form-error" role="alert">${esc(lastError)}</p></form>`;
    $('icloudForm').addEventListener('submit',async e => {
      e.preventDefault(); const button = e.currentTarget.querySelector('button'); button.disabled = true; $('cloudError').textContent = '';
      const email = $('appleEmail').value; const passwordInput = $('applePassword');
      try { const pending = call('calendarConnect',{email,password:passwordInput.value}); passwordInput.value = ''; connection = await pending; lastError = ''; generation++; render(); onCalendars(connection); showNotice('Connected. Choose the calendars you want to see.'); }
      catch (error) { lastError = message(error); $('cloudError').textContent = lastError; status(); }
      finally { passwordInput.value = ''; button.disabled = false; }
    });
}
function render() {
  status(); const panel = $('icloudPanel');
  const aheadField = $('cloudAheadField'); if (aheadField) aheadField.hidden = !(demo || connection.connected);
  if (demo || !config.calendarServiceEnabled) {
    panel.innerHTML = `<div class="connection-note"><strong>${demo ? 'Explore the house first.' : 'One-time setup needed'}</strong><p>${demo ? 'This preview uses sample events. Your Apple Account is never connected in preview mode.' : 'Your private calendar service needs to be activated before connecting iCloud. After setup, you can choose calendars and use an Apple app-specific password here.'}</p></div><p class="tiny">iCloud updates appear here on refresh and every five minutes while open. Regular events can be created, edited, and deleted. Recurring events and invitations appear here; manage those in Apple Calendar.</p>`;
    return;
  }
  if (connection.shared) {
    panel.innerHTML = `<div class="connection-note"><strong>Shared by your household</strong><p>You’re seeing the Apple calendars another household member chose to share, with view and edit access. Owners, Frankie labels and checklists are shared too. Only they can change which calendars are shared or disconnect Apple.</p></div><ul class="shared-calendars">${connection.calendars.map(c => `<li>${esc(c.name)}${!c.writable ? ' · read-only' : ''}</li>`).join('') || '<li>No calendars are shared right now.</li>'}</ul><div class="connection-actions"><button type="button" class="btn" id="refreshCloud">Refresh now</button></div><details class="own-apple"><summary>Use your own Apple account instead</summary><p class="tiny">Connecting your own account replaces the shared calendars on your login with the ones you choose.</p><div id="ownAppleForm"></div></details>`;
    $('refreshCloud').addEventListener('click',async e => { e.target.disabled = true; try { await refreshCloud(); if (!lastError) showNotice('Calendars are up to date.'); } finally { e.target.disabled = false; } });
    connectForm($('ownAppleForm'));
    return;
  }
  if (!connection.connected) {
    panel.innerHTML = `${connection.note ? `<div class="connection-note"><p>${esc(connection.note)}</p></div>` : ''}<div id="ownAppleForm"></div>`;
    connectForm($('ownAppleForm'));
    return;
  }
  panel.innerHTML = `<p>Choose up to six calendars to show. Only the calendars you select are loaded.</p><label class="inline-field shortcut-setting"><input id="shareCalendars" type="checkbox" ${connection.shareWithHousehold !== false ? 'checked' : ''} /> Share these calendars with the household (view and edit)</label><p class="tiny muted">Household members without their own Apple connection see and edit your selected calendars, including owners, Frankie labels and checklists. Unselected calendars stay private, and only you can change the selection or disconnect.</p><form id="calendarChoices">${connection.calendars.map(c => `<label class="calendar-choice"><input type="checkbox" name="calendar" value="${esc(c.id)}" ${connection.selected.includes(c.id) ? 'checked' : ''} /><span>${esc(c.name)}${!c.writable ? ' · read-only' : ''}</span></label>`).join('')}<div class="connection-actions"><button class="btn btn-primary" type="submit">Save calendar selection</button><button type="button" class="btn" id="refreshCloud">Refresh now</button><button type="button" class="btn" id="disconnectCloud">Disconnect</button></div></form><p id="cloudChecked" class="tiny">${checkedAt ? `Last checked ${esc(new Date(checkedAt).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}))}. ` : ''}Checks every five minutes while this page is open.</p><p class="tiny">Recurring events and invitations are displayed here. Manage them in Apple Calendar. Owners and checklists stay privately in Hubert’s House, including for read-only Apple events. Find all saved event checklists in Chores & Lists.</p><p id="cloudError" class="form-error" role="alert">${esc(lastError)}</p>`;
  $('calendarChoices').addEventListener('submit',async e => {
    e.preventDefault(); const selected = [...e.currentTarget.querySelectorAll('input:checked')].map(x => x.value);
    if (selected.length > 6) { $('cloudError').textContent = 'Choose up to six calendars.'; return; }
    const button = e.currentTarget.querySelector('[type=submit]'); button.disabled = true;
    try { connection = await call('calendarSelect',{selected}); generation++; onChecklists?.([]); onEvents([]); onCalendars(connection); lastError = ''; render(); await refreshCloud(); showNotice('Calendar selection saved.'); }
    catch (error) { $('cloudError').textContent = message(error); } finally { button.disabled = false; }
  });
  $('shareCalendars').addEventListener('change',async e => {
    const input = e.currentTarget, wanted = input.checked; input.disabled = true;
    try { connection = await call('calendarShare',{shareWithHousehold:wanted}); showNotice(wanted ? 'Your selected calendars are shared with the household.' : 'Your calendars are private to your login again.'); }
    catch (error) { input.checked = !wanted; $('cloudError').textContent = message(error); } finally { input.disabled = false; }
  });
  $('refreshCloud').addEventListener('click',async e => { e.target.disabled = true; try { await refreshCloud(); if (!lastError) showNotice('Calendars are up to date.'); } finally { e.target.disabled = false; } });
  $('disconnectCloud').addEventListener('click',async e => {
    if (!confirm('Disconnect iCloud from Hubert’s House? Your Apple Calendar events will stay in iCloud.')) return;
    e.target.disabled = true;
    try { await call('calendarDisconnect'); generation++; connection = {connected:false}; far = { at:0, key:'', events:[] }; checkedAt = null; lastError = ''; onChecklists?.([]); onEvents([]); onCalendars(connection); render(); showNotice('iCloud disconnected.'); }
    catch (error) { $('cloudError').textContent = message(error); e.target.disabled = false; }
  });
}
export async function saveCloudEvent(event,original,calendarId,requestId) {
  if (!connection.connected) throw new Error('Connect iCloud in Settings first.');
  if (original?.readOnlyReason) throw new Error(original.readOnlyReason);
  return call('calendarSave',{calendarId,token:original?.token || null,etag:original?.etag || null,requestId,event,assignmentVersion:original?.assignmentVersion || 0});
}
export async function saveCloudAssignment(assignment,original) {
  if (!connection.connected) throw new Error('Connect iCloud in Settings first.');
  return call('calendarAssign',{calendarId:original.calendarId,token:original.token,uid:original.uid,assignmentVersion:original.assignmentVersion || 0,assignment,context:{title:original.title,start:original.start,end:original.end,allDay:!!original.allDay,recurring:!!original.recurring}});
}
export async function deleteCloudEvent(original) {
  if (original.readOnlyReason) throw new Error(original.readOnlyReason);
  await call('calendarDelete',{calendarId:original.calendarId,token:original.token,etag:original.etag});
}
