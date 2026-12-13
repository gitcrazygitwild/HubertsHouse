// Hubert’s House Radio, what the player shows (radio.js wires it up): the source line,
// the controls, the read-along transcript, the Settings card, and preview mode's sample morning.
import { CAST } from './radio-script.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const at = iso => new Date(iso).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
const clock = s => !Number.isFinite(s) ? '0:00' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// A morning in preview mode.
export const SAMPLE_FACTS = {
  date:'2026-12-14', day:'Monday', dateText:'Monday, December 14', hour:6,
  weather:{ today:{ high:51, low:34, sky:'sunny and crisp', rain:5 }, tomorrow:{ high:47, low:38, sky:'showers', rain:70 } },
  today:[{ time:'9:30 AM', title:'Frankie’s checkup', who:'Karena', frankie:true }, { time:'6 PM', title:'Dinner with the Parkers', who:'together' }],
  tomorrow:[{ time:'8 AM', title:'Dentist', who:'hanry' }],
  later:[{ day:'Thursday', time:'7 PM', title:'Holiday lights walk', who:'together', frankie:true }],
  justAdded:[{ title:'Holiday lights walk', when:'Thursday, December 17 at 7 PM' }],
  house:{ bins:{ today:[], tonight:['Recycling'] }, bath:'Bath night for Frankie tonight', chores:['Water the plants'], overdue:0, groceries:4, freeNights:['Friday the 18th'], birthdaysToday:[], birthdaysSoon:[{ name:'Grandma', day:'Wednesday' }] },
  frankie:{ status:'As of 6 AM, she had been up since 5:48 AM.', lastNight:{ slept:'10 hours 25 minutes', bedtime:'7:20 PM', morning:'5:48 AM', wakeups:1, feeds:1, longest:'6 hours 40 minutes', vsUsual:'about her usual' },
    yesterday:{ sleep:'14 hours 5 minutes', ounces:28 }, next:{ hubert:'her next nap starts between 7:35 AM and 7:50 AM', mia:'her next nap starts between 7:40 AM and 7:55 AM', mack:'her next nap starts around 7:45 AM' } },
  cats:{ hot:'Mia is on fire: 4 naps in a row within 15 minutes', bottleBet:{ hubert:28, mia:29.5, mack:31 } },
  fun:{ joke:{ setup:'Why did the cat sit on the computer?', punchline:'To keep an eye on the mouse.' }, word:{ word:'apricity', part:'noun', meaning:'the warmth of the sun in winter' }, fact:'A group of kittens is called a kindle.' },
  news:{ headlines:[{ title:'A sample headline for preview mode', source:'NPR' }], goodNews:{ title:'A library book comes home 80 years late', source:'Good News Network' }, markets:['S&P 500 up 0.4 percent'] }
};

// "Written by Claude at 5:52 AM · about 4 minutes"
export function radioMeta(show) {
  if (!show) return 'Today’s show isn’t made yet. Press play and Hubert will make a quick one (about a minute).';
  const who = show.source === 'claude' ? `Written by Claude at ${at(show.madeAt)}` : show.source === 'sample' ? 'A sample show (preview)' : `Quick version, made at ${at(show.madeAt)}`;
  return `${who} · about ${show.minutes || 1} minute${show.minutes === 1 ? '' : 's'}${show.voiced === false && show.source !== 'sample' ? ' · read by your phone’s voice' : ''}`;
}
// Where each line starts, as a share of the show (by length, close enough to follow along).
export function lineStarts(lines = []) {
  const total = lines.reduce((sum, l) => sum + l.text.length, 0) || 1; let run = 0;
  return lines.map(l => { const start = run / total; run += l.text.length; return start; });
}
export function radioPanelHTML({ show = null, playing = false, time = 0, duration = 0, speed = 1, current = -1, phoneVoice = false, busy = '' } = {}) {
  if (busy) return `<p class="radio-busy" role="status"><span class="radio-dots" aria-hidden="true"></span>${esc(busy)}</p>`;
  if (!show) return '';
  const lines = show.lines || [];
  return `${phoneVoice ? `<p class="radio-note">${esc(show.voiceError || 'Read by your phone’s voice.')} Keep the screen on while it plays.</p>` : `<div class="radio-progress"><input type="range" min="0" max="${Math.max(1, Math.round(duration))}" step="1" value="${Math.round(time)}" aria-label="Position in the show" data-radio-seek><span class="radio-time">${clock(time)} / ${clock(duration)}</span></div>`}
    <div class="radio-controls">${phoneVoice ? '' : '<button type="button" class="btn" data-radio-skip="-15" aria-label="Back 15 seconds">↺ 15</button>'}<button type="button" class="btn" data-radio-toggle>${playing ? '❚❚ Pause' : '▶ Play'}</button>${phoneVoice ? '' : `<button type="button" class="btn" data-radio-skip="15" aria-label="Forward 15 seconds">15 ↻</button><button type="button" class="btn radio-speed" data-radio-speed aria-label="Playback speed">${speed}×</button>`}</div>
    <details class="radio-transcript"><summary>Read along</summary><ol>${lines.map((l, i) => `<li class="${i === current ? 'is-now' : ''}" data-radio-line="${i}"><b class="radio-who radio-${esc(l.who)}">${esc(CAST[l.who]?.name || l.who)}</b> ${esc(l.text)}</li>`).join('')}</ol></details>
    <p class="radio-foot"><button type="button" class="text-link" data-radio-fresh>↻ Make an up-to-the-minute version</button></p>`;
}
export function radioSettingsHTML(status, { demo:preview = false, key = null, busy = false } = {}) {
  const today = status?.today, k = status?.key, usage = status?.usage;
  const made = today ? radioMeta(today) : 'Not made yet today.';
  const keyPart = key ? `<div class="radio-key"><p><strong>Claude’s writer key</strong> (shown once):</p><code data-radio-key-text>${esc(key)}</code><div class="settings-actions"><button type="button" class="btn" data-radio-copy>Copy</button></div><p class="field-help">Paste it only into the secure form Claude shows you for <em>us-central1-huberts-house.cloudfunctions.net</em> (header <code>x-radio-key</code>), never into a chat.</p></div>`
    : k?.exists ? `<p>Claude’s writer key: made ${esc(new Date(k.createdAt).toLocaleDateString([], { month:'short', day:'numeric' }))}${k.lastUsedAt ? ` · last used ${esc(new Date(k.lastUsedAt).toLocaleString([], { month:'short', day:'numeric', hour:'numeric', minute:'2-digit' }))}` : ' · not used yet'}.</p><div class="settings-actions"><button type="button" class="btn" data-radio-make-key ${busy ? 'disabled' : ''}>Make a new key</button><button type="button" class="btn" data-radio-delete-key ${busy ? 'disabled' : ''}>Remove</button></div>`
    : `<p>No writer key yet, so only the quick version is made.</p><div class="settings-actions"><button type="button" class="btn btn-primary" data-radio-make-key ${busy || preview ? 'disabled' : ''}>Make Claude’s writer key</button></div>`;
  return `<p class="radio-status"><strong>Today:</strong> ${esc(made)}</p>${keyPart}${usage ? `<p class="field-help">Google voice this month: ${usage.chars.toLocaleString()} of ${usage.cap.toLocaleString()} free characters. Past that, your phone reads the show.</p>` : ''}${preview ? '<p class="field-help">Preview mode: nothing here is saved.</p>' : ''}`;
}
