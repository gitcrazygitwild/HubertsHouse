// Trips: spot one in the event window and offer a packing list that knows the house.
// Frankie's milk and diapers come from her logs and the trip's length; the cats, the bins
// that go out while you're away, Hush and the thermostat come in when the whole household
// goes. Pure parts first (looksLikeTrip, tripDays, packingList); initTripPack wires the
// button under "Who's coming?". Nothing is saved until the event is saved.
import { dailyBottles, dailyPumps, localDay } from './baby-history.js';
import { ageInDays } from './baby-model.js';
import { findFlights } from './flight-model.js';
import { pickupsInRange } from './trash-days.js';
import { addChecklistItemUI, readChecklistUI } from './checklist-ui.js';

const DAY = 86400000;
const TRIP_WORDS = /\b(trip|vacation|vacay|getaway|travel(?:ing|ling)?|flight|fly(?:ing)?|holiday|beach|cabin|hotel|airbnb|resort|camping|lake house|road ?trip|weekend away|honeymoon|cruise|visit(?:ing)?)\b/i;

// An event worth a packing list: the Trip type, travel words in the title, or a flight number.
export function looksLikeTrip({ title = '', type = 'general' } = {}) {
  if (type === 'trip') return true;
  const text = String(title || '');
  return TRIP_WORDS.test(text) || findFlights(text).length > 0;
}

const dayNumber = date => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY);
// Calendar days the trip covers (an all-day end is the last day) and the nights away.
export function tripDays({ start, end, allDay = false } = {}) {
  const from = new Date(start), to = end ? new Date(end) : from;
  if (Number.isNaN(+from)) return { days:1, nights:0 };
  const last = Number.isNaN(+to) || to < from ? from : allDay ? to : new Date(+to - 1);
  const days = Math.max(1, dayNumber(last) - dayNumber(from) + 1);
  return { days, nights:days - 1 };
}

const round5 = n => Math.max(5, Math.ceil(n / 5) * 5);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ageDiapers = days => days == null ? 7 : days < 30 ? 10 : days < 120 ? 8 : days < 365 ? 6 : 5;
const shortDay = key => new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { weekday:'short', month:'short', day:'numeric' }); // Mon, Dec 21

// Her usual week, from the snapshot: milk a day, the milk she mostly drinks, bottles a day,
// and Karena's pumping. Days with nothing logged don't pull the averages down.
export function frankieUsual(snapshot, timezone = 'America/New_York', now = Date.now()) {
  if (!snapshot) return null;
  const bottles = Array.isArray(snapshot.bottles) ? snapshot.bottles : [];
  const week = dailyBottles(bottles, timezone, 8, now).slice(0, -1).filter(day => day.count > 0);
  const pumped = dailyPumps(snapshot.pumps || [], timezone, 8, now).slice(0, -1).filter(day => day.count > 0);
  const since = localDay(+now - 7 * DAY, timezone), kinds = new Map();
  for (const bottle of bottles) {
    const stamp = Date.parse(bottle.start);
    if (!Number.isFinite(stamp) || localDay(stamp, timezone) < since || !bottle.type) continue;
    kinds.set(bottle.type, (kinds.get(bottle.type) || 0) + 1);
  }
  const average = (rows, key) => rows.length ? rows.reduce((sum, row) => sum + row[key], 0) / rows.length : null;
  return {
    name:snapshot.name || 'Frankie',
    ageDays:ageInDays(snapshot.birthdate, new Date(now)),
    ounces:average(week, 'ounces'),
    bottles:week.length ? Math.round(average(week, 'count')) : null,
    milk:[...kinds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null,
    pumped:average(pumped, 'ounces'),
  };
}

// The list, as checklist lines short enough to read in the edit window's one-line rows on a
// phone; packingTips() says why for the two that need it. `trip`: {start, end, allDay, owner,
// withFrankie}; `house`: {frankie (frankieUsual), hush (hh:hush), thermostat (hh:thermostat), pickups}.
export function packingList(trip = {}, house = {}) {
  const { days, nights } = tripDays(trip), everyone = trip.owner === 'both';
  const baby = !!trip.withFrankie || everyone, f = house.frankie || null, name = f?.name || 'Frankie';
  const items = [];
  if (baby) {
    if (f?.ounces) {
      const oz = round5(f.ounces * days + f.ounces / Math.max(f.bottles || 6, 1));
      items.push(f.milk === 'Breast Milk' ? `🍼 ${oz} oz breast milk + ice` : f.milk === 'Formula' ? `🍼 Formula for ${oz} oz` : `🍼 ${oz} oz ${String(f.milk || 'milk').toLowerCase()}`);
    } else items.push(`🍼 Milk for ${plural(days, 'day')}`);
    items.push(`🍼 ${f?.bottles ? `${f.bottles} bottles` : 'Bottles'}, brush, soap`);
    const perDay = ageDiapers(f?.ageDays);
    items.push(`🧷 ${perDay * days + 4} diapers, wipes, cream`);
    items.push(nights ? `👕 ${2 * days} outfits, ${plural(nights + 1, 'sleeper')}` : '👕 A spare outfit');
    if (nights) items.push('😴 Sleep sack, travel crib');
    items.push(nights ? '🔊 White noise machine' : '🔊 White noise for naps');
    items.push('🚗 Car seat, stroller');
    items.push('🩹 Infant Tylenol', '🤒 Thermometer');
    items.push(`🪪 ${name}’s insurance card`);
    items.push('🧺 Bibs, burp cloths, pacis');
    if (f?.pumped && (everyone || trip.owner === 'karena')) items.push('🥛 Pump, parts, milk bags');
  }
  // Hush plays at home whenever a sleep is logged, wherever she is; the rest of home only
  // matters when the house is empty (both of you away overnight).
  if (baby && house.hush?.connected && house.hush?.auto) items.push('🔇 Turn off Hush auto-start');
  if (everyone && nights) {
    items.push(`🐈 Cat sitter, ${plural(nights, 'night')}`);
    items.push('🥣 Cat food, litter, water');
    items.push('📝 Note for the cat sitter');
    const pickups = Array.isArray(house.pickups) ? house.pickups : [];
    for (const pickup of pickups.slice(0, 4)) {
      const kinds = pickup.kinds || [], both = kinds.includes('trash') && kinds.includes('recycling');
      items.push(`${both ? '🗑️ Bins' : kinds.includes('recycling') ? '♻️ Recycling' : '🗑️ Trash'} out ${shortDay(pickup.date)}`);
    }
    if (house.thermostat?.connected) items.push('🌡️ Heat down, schedule off');
    if (nights >= 3) items.push('📬 Hold the mail');
  }
  if (nights) items.push('🪪 IDs, wallets, meds');
  items.push('🔌 Phone chargers');
  return items;
}

// Why, for the lines that need it, shown under the button once the list is added.
export function packingTips(items, name = 'Frankie') {
  const tips = [];
  if (items.some(text => text.startsWith('🔇'))) tips.push(`Hush starts at home whenever a sleep is logged, so turn off “Play when ${name} falls asleep” in Settings → Sleep sound.`);
  if (items.some(text => text.startsWith('🌡️'))) tips.push('Turn the thermostat’s schedule off in Devices → Thermostat, or it puts the heat back.');
  if (items.some(text => / out \w{3}, /.test(text))) tips.push('Bins go out while you’re away: ask a neighbor, or put them out before you leave.');
  return tips;
}

// The checklist lines that aren't on the list yet (ignoring case and spacing).
export function newItems(list, existing = []) {
  const seen = new Set(existing.map(item => String(item?.text ?? item).trim().toLowerCase().replace(/\s+/g, ' ')));
  return list.filter(text => !seen.has(text.trim().toLowerCase().replace(/\s+/g, ' ')));
}

let frankie = null, hush = null, thermostat = null;
const $ = id => document.getElementById(id);
const valueOf = id => $(id)?.value || '';

function tripFromForm() {
  const allDay = !!$('evtAllDay')?.checked, read = value => value ? new Date(allDay ? `${value.slice(0, 10)}T12:00:00` : value) : null;
  return { title:valueOf('evtTitle'), type:valueOf('evtType') || 'general', start:read(valueOf('evtStart')), end:read(valueOf('evtEnd')), allDay,
    owner:valueOf('evtOwner') || 'both', withFrankie:!!$('evtWithFrankie')?.checked };
}
function listFor(trip) {
  const everyone = trip.owner === 'both', range = trip.start ? tripDays(trip) : { nights:0 };
  let pickups = [];
  if (everyone && range.nights && trip.start) {
    const first = new Date(trip.start), after = new Date(first.getFullYear(), first.getMonth(), first.getDate() + range.nights + 1);
    try { pickups = pickupsInRange(first, after); } catch { pickups = []; }
  }
  return packingList(trip, { frankie:frankie ? frankieUsual(frankie.snapshot, frankie.timezone) : null, hush, thermostat, pickups });
}

function draw() {
  const box = $('eventPack'), button = $('eventPackBtn'); if (!box || !button) return;
  const trip = tripFromForm(), show = looksLikeTrip(trip);
  box.hidden = !show; if (!show) return;
  const missing = newItems(listFor(trip), readChecklistUI($('checklist')));
  button.disabled = !missing.length;
  button.textContent = missing.length ? `🧳 Add a packing list (${missing.length})` : '🧳 Packing list added';
}

function addList() {
  const list = $('checklist'); if (!list) return;
  const missing = newItems(listFor(tripFromForm()), readChecklistUI(list));
  for (const text of missing) addChecklistItemUI(list, { text, done:false }, false);
  const more = $('eventMore'); if (more) more.open = true;
  const note = $('eventPackNote');
  if (note) note.textContent = missing.length ? [`Added ${plural(missing.length, 'thing')} to the checklist below. Change or remove any, then save.`, ...packingTips(missing, frankie?.snapshot?.name)].join(' ') : '';
  draw();
  list.lastElementChild?.scrollIntoView?.({ block:'nearest', behavior:'smooth' });
}

export function initTripPack() {
  window.addEventListener('hh:frankie', event => { frankie = event.detail?.snapshot ? event.detail : frankie; draw(); });
  window.addEventListener('hh:hush', event => { hush = event.detail || null; draw(); });
  window.addEventListener('hh:thermostat', event => { thermostat = event.detail || null; draw(); });
  // The event window says when it opens or its dates change (hh:event-form); typing and
  // the chips bubble up as input/change.
  window.addEventListener('hh:event-form', event => { const note = $('eventPackNote'); if (note && event.detail?.opened) note.textContent = ''; draw(); });
  for (const type of ['input', 'change']) $('eventForm')?.addEventListener(type, draw);
  $('checklist')?.addEventListener('click', () => setTimeout(draw, 0));
  $('eventPackBtn')?.addEventListener('click', addList);
  draw();
}
