// Frankie's last 24 hours as a clock face: midnight at the top, noon at the bottom. Sleeps
// are arcs around the ring (night and naps in their chart colors), bottles are dots just
// outside it, and the hand points at now. The ring holds a rolling day, so the stretch
// just past the hand is from about 24 hours ago and fades the older it is. The cats' next
// call, when there is one, is a small marker inside the ring. dayRing/dayRingHTML are pure
// (SVG + numbers); wireRing/pickRing make it tappable: every sleep, awake stretch, bottle
// and the cats' call has a hit area, and the picked one's details replace the center.
import { clockAt, sleepKind, nightLine, toOunces, localDay } from './baby-history.js';

const MIN = 60000, DAY = 86400000, SIZE = 260, C = SIZE / 2, R = 96;
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const stamp = value => typeof value === 'number' ? value : Date.parse(value);
const angle = minutes => (minutes / 1440) * 2 * Math.PI; // 0 at the top, clockwise
const at = (minutes, radius) => [C + radius * Math.sin(angle(minutes)), C - radius * Math.cos(angle(minutes))].map(n => Math.round(n * 10) / 10);
const hm = minutes => { const m = Math.round(minutes); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
// An arc along the ring from a clock position, `span` minutes long.
function arc(fromMinutes, span, radius = R) {
  const length = Math.min(span, 1439.9), [x1, y1] = at(fromMinutes, radius), [x2, y2] = at(fromMinutes + length, radius);
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${length > 720 ? 1 : 0} 1 ${x2} ${y2}`;
}

// The pieces of the last 24 hours, oldest first.
export function dayRing({ sleeps = [], bottles = [], timer = null, timezone, now = Date.now(), next = null } = {}) {
  const end = +now, start = end - DAY, line = nightLine(sleeps, timezone, end);
  const all = sleeps.map(s => ({ start:stamp(s.start), end:stamp(s.end), source:s })).filter(s => Number.isFinite(s.start) && s.end > s.start);
  if (timer?.active && Number.isFinite(stamp(timer.start))) all.push({ start:stamp(timer.start), end, live:true, source:{ start:timer.start, end:new Date(end).toISOString() } });
  const pieces = all.filter(s => s.end > start && s.start < end).map(s => {
    const from = Math.max(s.start, start), to = Math.min(s.end, end);
    return { from, to, start:s.start, end:s.end, minutes:(to - from) / MIN, kind:sleepKind(s.live ? { start:s.source.start, end:new Date(s.start + 3600000).toISOString() } : s.source, timezone, line), live:!!s.live, age:(end - to) / DAY };
  }).sort((a, b) => a.from - b.from);
  // Awake stretches: the gaps between sleeps (true times; drawn clipped to the ring), and
  // the one running now when she isn't asleep.
  const gaps = []; let edge = null;
  for (const s of [...all].filter(s => s.start < end).sort((a, b) => a.start - b.start)) {
    if (edge != null && s.start > edge) gaps.push({ start:edge, end:s.start });
    edge = Math.max(edge ?? s.end, Math.min(s.end, end));
  }
  if (edge != null && edge < end && !timer?.active) gaps.push({ start:edge, end, current:true });
  const awake = gaps.filter(g => g.end > start).map(g => ({ ...g, current:!!g.current, from:Math.max(g.start, start), to:g.end, minutes:(g.end - Math.max(g.start, start)) / MIN }));
  const every = bottles.map(b => ({ at:stamp(b.start), oz:toOunces(Number(b.amount) || 0, b.units) })).filter(b => Number.isFinite(b.at) && b.oz > 0 && b.at <= end).sort((a, b) => a.at - b.at);
  const feeds = every.map((b, i) => ({ ...b, after:i ? (b.at - every[i - 1].at) / MIN : null })).filter(b => b.at > start);
  const nextAt = next && Number.isFinite(stamp(next.at)) && stamp(next.at) > end && stamp(next.at) < end + 12 * 3600000 ? stamp(next.at) : null;
  return {
    pieces, awake, feeds, next:nextAt ? { at:nextAt, label:next.label || 'next sleep' } : null,
    slept:pieces.reduce((s, p) => s + p.minutes, 0), napMinutes:pieces.filter(p => p.kind === 'nap').reduce((s, p) => s + p.minutes, 0),
    ounces:Math.round(feeds.reduce((s, b) => s + b.oz, 0) * 10) / 10, bottles:feeds.length,
    longest:pieces.reduce((m, p) => Math.max(m, p.minutes), 0), asleep:!!timer?.active
  };
}

// What tapping each part of the ring says, oldest first; the cats' call (still to come) last.
export function ringItems(ring, { timezone, now = Date.now() } = {}) {
  const clock = value => new Date(value).toLocaleTimeString([], { hour:'numeric', minute:'2-digit', timeZone:timezone });
  const span = (a, b) => { const x = clock(a), y = clock(b), tail = /\s?([AP]M)$/i; return x.match(tail)?.[1] && x.match(tail)?.[1] === y.match(tail)?.[1] ? `${x.replace(tail, '')}–${y}` : `${x}–${y}`; };
  const today = localDay(+now, timezone), earlier = at => localDay(at, timezone) !== today;
  const items = [
    ...ring.pieces.map(p => ({ id:`sleep-${p.start}`, at:p.start, from:p.from, minutes:p.minutes, type:'sleep', kind:p.kind,
      title:p.live ? 'Sleeping now' : p.kind === 'night' ? (earlier(p.start) ? 'Last night' : 'Night sleep') : `Nap${earlier(p.start) ? ' · yesterday' : ''}`,
      value:hm((Math.min(p.end, +now) - p.start) / MIN), note:p.live ? `since ${clock(p.start)}` : span(p.start, p.end) })),
    ...ring.awake.map(a => { const long = a.end - a.start > 12 * 3600000; return { id:`awake-${a.start}`, at:a.start, from:a.from, minutes:a.minutes, type:'awake',
      title:long ? 'No sleep logged' : a.current ? 'Awake now' : `Awake${earlier(a.end) ? ' · yesterday' : ''}`,
      value:hm((a.end - a.start) / MIN), note:a.current ? `since ${clock(a.start)}` : span(a.start, a.end) }; }),
    ...ring.feeds.map(b => ({ id:`bottle-${b.at}`, at:b.at, type:'bottle', title:`Bottle${earlier(b.at) ? ' · yesterday' : ''}`, value:`${Math.round(b.oz * 10) / 10} oz`,
      note:`${clock(b.at)}${b.after && b.after <= 12 * 60 ? ` · ${hm(b.after)} after the one before` : ''}` }))
  ].sort((a, b) => a.at - b.at);
  if (ring.next) items.push({ id:'next', at:ring.next.at, type:'next', title:'Cats’ call', value:`~${clock(ring.next.at)}`, note:`${ring.next.label} · in ${hm((ring.next.at - +now) / MIN)}` });
  return items;
}

export function dayRingHTML(ring, { timezone, now = Date.now(), status = '', since = '' } = {}) {
  const clock = value => new Date(value).toLocaleTimeString([], { hour:'numeric', minute:'2-digit', timeZone:timezone });
  const nowAt = clockAt(+now, timezone);
  let face = `<circle cx="${C}" cy="${C}" r="${R + 30}" class="ring-plate"/><circle cx="${C}" cy="${C}" r="${R}" class="ring-track"/>`;
  for (let h = 0; h < 24; h++) {
    const big = h % 6 === 0, [x1, y1] = at(h * 60, R - 13), [x2, y2] = at(h * 60, R - (big ? 21 : 17));
    face += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="ring-tick${big ? ' big' : ''}"/>`;
  }
  for (const [h, text] of [[0, '12a'], [6, '6a'], [12, '12p'], [18, '6p']]) { const [x, y] = at(h * 60, R - 31); face += `<text x="${x}" y="${y}" class="ring-hour" text-anchor="middle" dominant-baseline="central">${text}</text>`; }
  // Tap targets sit under the drawing (which ignores the pointer), so the picked one's
  // highlight shows around it. Short pieces get a wider target and sit on top.
  const items = ringItems(ring, { timezone, now }), home = items.filter(i => i.type !== 'next').at(-1) || items[0];
  const hit = (item, i, shape) => `<${shape} class="ring-hit is-${item.type}" data-ring-id="${safe(item.id)}" data-ring-order="${i}" data-ring-kind="${item.kind || item.type}" data-ring-title="${safe(item.title)}" data-ring-value="${safe(item.value)}" data-ring-note="${safe(item.note)}" role="button" aria-pressed="false" tabindex="${item === home ? 0 : -1}" aria-label="${safe(`${item.title}: ${item.value}, ${item.note}`)}"><title>${safe(`${item.title} · ${item.value} · ${item.note}`)}</title></${shape.split(' ')[0]}>`;
  const band = items.map((item, i) => ({ item, i })).filter(({ item }) => item.from != null).sort((a, b) => b.item.minutes - a.item.minutes).map(({ item, i }) => {
    const width = Math.max(item.minutes, 24), from = clockAt(item.from, timezone) - (width - item.minutes) / 2;
    return hit(item, i, `path d="${arc(from, width)}"`);
  }).join('');
  const dots = items.map((item, i) => {
    if (item.type === 'bottle') { const [x, y] = at(clockAt(item.at, timezone), R + 18); return hit(item, i, `circle cx="${x}" cy="${y}" r="11"`); }
    if (item.type === 'next') { const [x, y] = at(clockAt(item.at, timezone), R - 2); return hit(item, i, `circle cx="${x}" cy="${y}" r="11"`); }
    return '';
  }).join('');
  // Sleeps: older stretches fade (the ring is a rolling day).
  const sleeps = ring.pieces.map(p => {
    const opacity = (1 - Math.min(0.75, p.age * 0.9)).toFixed(2), from = clockAt(p.from, timezone);
    return `<path d="${arc(from, Math.max(p.minutes, 4))}" class="ring-sleep is-${p.kind}${p.live ? ' is-live' : ''}" style="opacity:${opacity}"/>`;
  }).join('');
  const feeds = ring.feeds.map(b => { const [x, y] = at(clockAt(b.at, timezone), R + 18), age = (+now - b.at) / DAY; return `<circle cx="${x}" cy="${y}" r="${(3 + Math.min(4, b.oz * 0.8)).toFixed(1)}" class="ring-bottle" style="opacity:${(1 - Math.min(0.6, age * 0.7)).toFixed(2)}"/>`; }).join('');
  const [hx, hy] = at(nowAt, R + 26), [tx, ty] = at(nowAt, R - 9);
  const hand = `<line x1="${tx}" y1="${ty}" x2="${hx}" y2="${hy}" class="ring-now"/><circle cx="${hx}" cy="${hy}" r="4.5" class="ring-now-dot"/>`;
  let next = '';
  if (ring.next) { const m = clockAt(ring.next.at, timezone), [nx, ny] = at(m, R - 2); next = `<path d="${arc(nowAt, Math.max(2, (ring.next.at - +now) / MIN), R - 2)}" class="ring-next-path"/><circle cx="${nx}" cy="${ny}" r="5" class="ring-next"/>`; }
  const label = `Frankie’s last 24 hours: slept ${hm(ring.slept)}, ${ring.bottles} bottle${ring.bottles === 1 ? '' : 's'}, ${ring.ounces} oz`;
  return `<div class="day-ring"><div class="ring-face"><svg viewBox="0 0 ${SIZE} ${SIZE}" role="group" aria-label="${safe(label)}">${face}<g class="ring-hits">${band}${dots}</g>${sleeps}${next}${feeds}${hand}</svg>
    <div class="ring-center"><div data-ring-main><small>${safe(ring.asleep ? 'Sleeping' : 'Awake')}</small><strong>${safe(status)}</strong><span>${safe(since)}</span></div><div class="ring-detail" data-ring-detail hidden><small></small><strong></strong><span></span></div></div></div>
    <dl class="ring-facts">
      <div><dt>Slept</dt><dd>${hm(ring.slept)}</dd><span>${ring.napMinutes ? `${hm(ring.napMinutes)} of naps` : 'no naps'}</span></div>
      <div><dt>Longest stretch</dt><dd>${ring.longest ? hm(ring.longest) : '—'}</dd><span>in the last 24 hours</span></div>
      <div><dt>Bottles</dt><dd>${ring.ounces} oz</dd><span>${ring.bottles} bottle${ring.bottles === 1 ? '' : 's'}</span></div>
      ${ring.next ? `<div><dt>Cats’ call</dt><dd>${safe(clock(ring.next.at))}</dd><span>${safe(ring.next.label)}</span></div>` : ''}
    </dl>
    <p class="ring-key"><span><i class="is-night"></i>Night</span><span><i class="is-nap"></i>Nap</span><span><i class="is-bottle"></i>Bottle</span><span><i class="is-next"></i>Next call</span><span class="muted">Faded = longer ago · midnight at the top${items.length ? ' · tap the ring for details' : ''}</span></p></div>`;
}

// Show one piece's details in the center (or, with no id, her status again). Called after
// every redraw too, so a pick survives the clock moving on.
export function pickRing(el, id, { focus = false } = {}) {
  if (!el) return;
  const hits = [...el.querySelectorAll('[data-ring-id]')], picked = id ? hits.find(h => h.getAttribute('data-ring-id') === id) || null : null;
  el.dataset.ringPick = picked ? id : '';
  const home = picked || hits.find(h => h.getAttribute('tabindex') === '0') || hits.at(-1);
  for (const h of hits) { const on = h === picked; h.classList.toggle('is-picked', on); h.setAttribute('aria-pressed', String(on)); h.setAttribute('tabindex', h === home ? '0' : '-1'); }
  const main = el.querySelector('[data-ring-main]'), detail = el.querySelector('[data-ring-detail]');
  if (main && detail) {
    main.hidden = !!picked; detail.hidden = !picked;
    if (picked) { const [small, strong, span] = detail.children; small.textContent = picked.getAttribute('data-ring-title'); strong.textContent = picked.getAttribute('data-ring-value'); span.textContent = picked.getAttribute('data-ring-note'); detail.setAttribute('data-kind', picked.getAttribute('data-ring-kind')); }
  }
  el.querySelector('.ring-face')?.classList.toggle('has-pick', !!picked);
  if (focus) { quiet = true; try { (picked || home)?.focus?.(); } finally { quiet = false; } }
}
let quiet = false; // focus moved by pickRing itself, not by the person

// Tap a piece to see it (tap it again, or the middle, to go back); with the keyboard, Tab
// into the ring and use the arrow keys to go round it, Esc to go back.
export function wireRing(el) {
  if (!el || el.dataset.ringWired) return; el.dataset.ringWired = '1';
  let before = null; // what was picked when this tap began (focusing the piece picks it on the way)
  const order = () => [...el.querySelectorAll('[data-ring-id]')].sort((a, b) => a.getAttribute('data-ring-order') - b.getAttribute('data-ring-order'));
  el.addEventListener('pointerdown', () => { before = el.dataset.ringPick || ''; });
  el.addEventListener('pointercancel', () => { before = null; });
  el.addEventListener('focusin', event => { const hit = event.target.closest?.('[data-ring-id]'); if (hit && !quiet) pickRing(el, hit.getAttribute('data-ring-id')); });
  el.addEventListener('click', event => {
    const hit = event.target.closest?.('[data-ring-id]'), was = before ?? (el.dataset.ringPick || ''); before = null;
    if (hit) pickRing(el, hit.getAttribute('data-ring-id') === was ? null : hit.getAttribute('data-ring-id'));
    else if (event.target.closest?.('.ring-face')) pickRing(el, null);
  });
  el.addEventListener('keydown', event => {
    const hit = event.target.closest?.('[data-ring-id]'); if (!hit) return;
    const list = order(), i = list.indexOf(hit), id = h => h.getAttribute('data-ring-id');
    const to = { ArrowRight:i + 1, ArrowDown:i + 1, ArrowLeft:i - 1, ArrowUp:i - 1, Home:0, End:list.length - 1 }[event.key];
    if (to != null) { event.preventDefault(); pickRing(el, id(list[(to + list.length) % list.length]), { focus:true }); }
    else if (event.key === 'Escape' && el.dataset.ringPick) { event.preventDefault(); pickRing(el, null); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pickRing(el, el.dataset.ringPick === id(hit) ? null : id(hit)); }
  });
}
