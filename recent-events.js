// “Recently added” on Today (and the Calendar page's panel): plans added in the last week, newest
// first, whether added here (createdAt) or in Apple Calendar (CREATED, read by functions/ical.js).
// A repeating Apple event shows once, at its next time.
import { escapeHTML as esc, OWNERS } from './household-model.js';
import { localDate } from './calendar-model.js';
import { renderHTML } from './dom.js';

export const RECENT_DAYS = 7;
// When it was added: a Firestore time, a Date or an ISO string. Null if nobody recorded it.
export function addedAt(doc) {
  const value = doc?.createdAt ?? doc?.created;
  const date = value?.toDate ? value.toDate() : value instanceof Date ? value : value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
}
export function recentlyAdded(docs = [], { now = Date.now(), days = RECENT_DAYS, limit = 6 } = {}) {
  const cutoff = now - days * 86400000, today = new Date(now); today.setHours(0, 0, 0, 0);
  const best = new Map();
  for (const doc of docs) {
    const added = addedAt(doc), start = doc?.start ? localDate(doc.start).getTime() : NaN;
    if (!added || added.getTime() < cutoff || added.getTime() > now + 5 * 60000 || !Number.isFinite(start)) continue;
    const key = doc.icloud ? `icloud:${doc.calendarId}:${doc.uid || doc.token || doc.id}` : `home:${doc.id}`;
    const seen = best.get(key), upcoming = start >= today.getTime();
    // Each occurrence of a repeating event comes separately: keep its next one (or its latest).
    if (!seen || (upcoming && (!seen.upcoming || start < seen.start)) || (!upcoming && !seen.upcoming && start > seen.start)) best.set(key, { doc, added, start, upcoming });
  }
  return [...best.values()].sort((a, b) => b.added - a.added).slice(0, limit).map(({ doc, added }) => ({ doc, added }));
}
// "just now", "25m ago", "3h ago", "yesterday", "Saturday".
export function addedAgo(added, now = Date.now()) {
  const minutes = Math.max(0, Math.floor((now - added.getTime()) / 60000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const day = new Date(added); day.setHours(0, 0, 0, 0);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const days = Math.round((today - day) / 86400000);
  if (days <= 0) return `${Math.floor(minutes / 60)}h ago`;
  if (days === 1) return 'yesterday';
  return added.toLocaleDateString([], { weekday:'long' });
}
export function recentHTML(list, now = Date.now()) {
  if (!list.length) return '<div class="empty-state"><strong>Nothing new this week.</strong>Plans either of you add, here or in Apple Calendar, show up here for a week.</div>';
  return `<div class="recent-list">${list.map(({ doc, added }) => {
    const d = localDate(doc.start), owner = OWNERS[doc.owner] ? doc.owner : 'both';
    const time = doc.allDay ? 'All day' : d.toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
    const where = doc.icloud ? doc.calendarName || 'iCloud' : '';
    return `<button type="button" class="agenda-row recent-row" data-open-event="${esc(doc.id)}" data-occ="${esc(d.toISOString())}"><span class="agenda-date">${esc(d.toLocaleDateString([], { weekday:'short' }).toUpperCase())}<strong>${d.getDate()}</strong>${esc(d.toLocaleDateString([], { month:'short' }))}</span><span class="agenda-copy ${esc(owner)}"><strong>${esc(doc.title || '(Untitled)')}</strong><small>${esc(time)}${where ? ` · ${esc(where)}` : ''}</small></span><span class="recent-ago">Added ${esc(addedAgo(added, now))}</span></button>`;
  }).join('')}</div>`;
}
// Today's card: redrawn when the calendar changes, and each minute for "added 5m ago".
export function initRecentEvents({ getDocs = () => [], openEvent = () => {} } = {}) {
  const panel = document.getElementById('recentAdded');
  if (!panel) return;
  const draw = () => renderHTML(panel, recentHTML(recentlyAdded(getDocs())));
  panel.addEventListener('click', event => {
    const row = event.target.closest('[data-open-event]');
    if (row) openEvent(row.dataset.openEvent, row.dataset.occ);
  });
  window.addEventListener('hh:events', draw);
  setInterval(() => { if (document.visibilityState === 'visible') draw(); }, 60000);
  draw();
}
