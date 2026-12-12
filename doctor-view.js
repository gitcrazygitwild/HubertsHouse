// The "For the doctor" window: Frankie's last two weeks (doctor-summary.js), opened from the
// Frankie page, from ⌘K, and from a Frankie doctor's visit in the calendar (a line in the
// event's details). Share and Copy send the same numbers as plain text.
import { doctorSummary, doctorRows, doctorHeading, doctorText } from './doctor-summary.js';
import { escapeHTML as esc } from './household-model.js';
import { renderHTML } from './dom.js';

const $ = id => document.getElementById(id);
let latest = null, details = null; // latest: { snapshot, timezone } from frankie.js; details: the event open in its details window

// A visit for Frankie that reads like a checkup: she's on it (or named), and it's an
// appointment or says doctor, pediatrician, checkup, well visit, shots…
export function isDoctorVisit({ title = '', notes = '', type = '', withFrankie = false } = {}) {
  const text = `${title} ${notes}`.toLowerCase();
  const visit = type === 'appointment' || /pediatric|paediatric|doctor|\bdr\b|check-?up|well[- ]?(baby|child|visit)|vaccin|immuni[sz]|\bshots?\b|\b\d+[- ]?(month|mo|week|wk)s?\b.*\b(visit|appt|appointment|check)/.test(text);
  return visit && (withFrankie || /\bfrankie\b/.test(text));
}

export function doctorHTML(summary) {
  if (!summary.available) return `<p class="doctor-empty">${esc(summary.reason)}</p>`;
  const rows = doctorRows(summary), arrow = { up:'↑', down:'↓', same:'＝' };
  return ['Sleep', 'Feeding'].map(group => {
    const mine = rows.filter(r => r.group === group); if (!mine.length) return '';
    return `<section class="doctor-group"><h3>${group}</h3><dl>${mine.map(r => `<div class="doctor-row"><dt>${esc(r.label)}</dt><dd><strong>${esc(r.value)}</strong>${r.detail ? `<span>${esc(r.detail)}</span>` : ''}${r.change ? `<em class="doctor-change" data-dir="${r.change.dir}">${arrow[r.change.dir]} ${esc(r.change.short)}</em>` : ''}</dd></div>`).join('')}</dl></section>`;
  }).join('');
}

function summary() { return latest ? doctorSummary(latest.snapshot, latest.timezone) : null; }
export function openDoctor() {
  const s = summary(), dialog = $('doctorDialog'); if (!s || !dialog) return false;
  $('doctorTitle').textContent = `${s.name}’s last two weeks`;
  $('doctorHeading').textContent = s.available ? doctorHeading(s) : '';
  renderHTML($('doctorRows'), doctorHTML(s));
  $('doctorNote').textContent = ''; $('doctorNote').classList.remove('is-fallback');
  $('doctorShare').disabled = $('doctorCopy').disabled = !s.available;
  if (!dialog.open) dialog.showModal();
  return true;
}
async function send(how) {
  const s = summary(), note = $('doctorNote'); if (!s?.available) return;
  const text = doctorText(s);
  try {
    if (how === 'share' && navigator.share) { await navigator.share({ title:`${s.name} for the doctor`, text }); return; }
    await navigator.clipboard.writeText(text); note.textContent = 'Copied. Paste it into a message or the doctor’s portal.';
  } catch (error) {
    if (error?.name === 'AbortError') return; // closed the share sheet
    note.textContent = text; note.classList.add('is-fallback'); // no clipboard: show it to copy by hand
  }
}
// The line in an event's details window, for a Frankie doctor's visit.
function drawDetails() {
  const box = $('detailsDoctor'); if (!box) return;
  const show = !!(latest && details && isDoctorVisit(details));
  box.hidden = !show;
  renderHTML(box, show ? `<div class="details-flight-row"><span>🩺 <strong>For the doctor</strong> · ${esc(latest.snapshot?.name || 'Frankie')}’s last two weeks, ready to show or send</span><button type="button" class="btn" data-doctor-open>Open</button></div>` : '');
}

export function initDoctor() {
  window.addEventListener('hh:frankie', event => {
    latest = event.detail?.snapshot ? { snapshot:event.detail.snapshot, timezone:event.detail.timezone } : null;
    document.querySelectorAll('[data-doctor-open]').forEach(button => { button.disabled = !latest; });
    drawDetails();
    if ($('doctorDialog')?.open) openDoctor(); // new logs while it's open
  });
  window.addEventListener('hh:details', event => { details = event.detail ? { title:event.detail.title, notes:event.detail.extendedProps?.notes || '', type:event.detail.type, withFrankie:event.detail.withFrankie } : null; drawDetails(); });
  document.addEventListener('click', event => { if (event.target.closest('[data-doctor-open]')) openDoctor(); });
  $('doctorShare')?.addEventListener('click', () => send('share'));
  $('doctorCopy')?.addEventListener('click', () => send('copy'));
  $('doctorClose')?.addEventListener('click', () => $('doctorDialog').close());
  $('doctorDialog')?.addEventListener('click', event => { if (event.target === event.currentTarget) event.currentTarget.close(); }); // tap outside
}
