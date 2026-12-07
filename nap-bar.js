// The finished-sleep timeline in the log window: the last few hours as a bar, with the nap
// as a block on it. Drag either end, drag the block to move the whole nap, or tap the bar to
// move the nearer end; arrow keys move an end 5 minutes (Shift: 30). It snaps to 5 minutes
// and never goes past now. It edits the window's own time fields through `setRange`, so
// those stay the source of truth (and the exact-time boxes keep working).
const MIN = 60000, SNAP = 5 * MIN, HOUR = 60 * MIN;
const label = hour => `${hour % 12 || 12}${hour < 12 ? 'a' : 'p'}`;
const clock = t => new Date(t).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });

// What the bar shows: at least the last 6 hours up to now, reaching back to just before the nap.
export function napWindow(start, end, now) {
  const to = Math.ceil(now / (15 * MIN)) * 15 * MIN;
  const earliest = Math.floor((Math.min(start, end) - 30 * MIN) / HOUR) * HOUR;
  return { from:Math.max(to - 24 * HOUR, Math.min(to - 6 * HOUR, earliest)), to };
}
// Keeps a dragged range sensible: at least 5 minutes long, inside the bar, not after now.
export function clampRange(start, end, win, now, moving) {
  const limit = Math.min(win.to, now), snap = t => Math.round(t / SNAP) * SNAP;
  let s = snap(start), e = Math.min(snap(end), limit);
  if (moving === 'both') { const length = end - start; if (e - length < win.from) e = win.from + length; s = e - length; if (e > limit) { e = limit; s = e - length; } }
  s = Math.max(win.from, s);
  if (e - s < SNAP) { if (moving === 'start') s = e - SNAP; else e = Math.min(limit, s + SNAP); }
  return { start:s, end:e };
}

export function initNapBar(root, { getRange, setRange, now = () => Date.now() }) {
  if (!root) return { draw() {} };
  root.innerHTML = `<div class="nap-track"><div class="nap-ticks" aria-hidden="true"></div><div class="nap-fill" aria-hidden="true"></div>
    <button type="button" class="nap-handle start" role="slider" aria-label="Fell asleep"></button><button type="button" class="nap-handle end" role="slider" aria-label="Woke up"></button></div>`;
  const track = root.querySelector('.nap-track'), ticks = root.querySelector('.nap-ticks'), fill = root.querySelector('.nap-fill');
  const handles = { start:root.querySelector('.nap-handle.start'), end:root.querySelector('.nap-handle.end') };
  let win = null, drag = null;
  const pct = t => ((t - win.from) / (win.to - win.from)) * 100;
  function draw() {
    const { start, end } = getRange(); if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    if (!drag) {
      win = napWindow(start, end, now());
      let marks = '';
      for (let t = Math.ceil(win.from / HOUR) * HOUR; t <= win.to; t += HOUR) if (pct(t) <= 92) marks += `<span style="left:${pct(t)}%">${label(new Date(t).getHours())}</span>`; // the last hour would sit on “now”
      ticks.innerHTML = `${marks}<span class="nap-now" style="left:100%">now</span>`;
    }
    const a = Math.max(0, pct(start)), b = Math.min(100, pct(end));
    fill.style.left = `${a}%`; fill.style.width = `${Math.max(0, b - a)}%`;
    handles.start.style.left = `${a}%`; handles.end.style.left = `${b}%`;
    handles.start.setAttribute('aria-valuetext', `Fell asleep ${clock(start)}`); handles.end.setAttribute('aria-valuetext', `Woke up ${clock(end)}`);
  }
  const timeAt = clientX => { const box = track.getBoundingClientRect(); return win.from + Math.min(1, Math.max(0, (clientX - box.left) / (box.width || 1))) * (win.to - win.from); };
  function apply(start, end, moving) { const next = clampRange(start, end, win, now(), moving); setRange(new Date(next.start), new Date(next.end)); draw(); }
  track.addEventListener('pointerdown', event => {
    const { start, end } = getRange(), t = timeAt(event.clientX);
    const which = event.target === handles.start ? 'start' : event.target === handles.end ? 'end'
      : event.target === fill ? 'both' : Math.abs(t - start) <= Math.abs(t - end) ? 'start' : 'end';
    drag = { which, offset:t - start, length:end - start };
    track.setPointerCapture?.(event.pointerId); root.classList.add('is-dragging');
    if (which !== 'both') move(event);
    event.preventDefault();
  });
  function move(event) {
    if (!drag) return;
    const t = timeAt(event.clientX), { start, end } = getRange();
    if (drag.which === 'start') apply(t, end, 'start');
    else if (drag.which === 'end') apply(start, t, 'end');
    else apply(t - drag.offset, t - drag.offset + drag.length, 'both');
  }
  track.addEventListener('pointermove', move);
  const stop = () => { if (!drag) return; drag = null; root.classList.remove('is-dragging'); draw(); };
  track.addEventListener('pointerup', stop); track.addEventListener('pointercancel', stop);
  for (const [which, handle] of Object.entries(handles)) handle.addEventListener('keydown', event => {
    const step = { ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1 }[event.key]; if (!step) return;
    event.preventDefault(); const by = step * (event.shiftKey ? 30 : 5) * MIN, { start, end } = getRange();
    if (which === 'start') apply(start + by, end, 'start'); else apply(start, end + by, 'end');
  });
  draw();
  return { draw };
}
