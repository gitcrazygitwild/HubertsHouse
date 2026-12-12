import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/New_York';
const { looksLikeTrip, tripDays, frankieUsual, packingList, packingTips, newItems } = await import('../trip-pack.js');
const { pickupsInRange, DEFAULT_TRASH } = await import('../trash-days.js');

const now = new Date(2026, 11, 12, 10, 0);
function frankieWeek() {
  const bottles = [], pumps = [];
  for (let back = 1; back <= 7; back++) {
    for (const h of [7, 10, 13, 16, 19, 22]) bottles.push({ start:new Date(2026, 11, 12 - back, h).toISOString(), amount:5, units:'oz', type:back === 2 ? 'Breast Milk' : 'Formula' });
    pumps.push({ start:new Date(2026, 11, 12 - back, 8).toISOString(), total:20, units:'oz' });
  }
  return { name:'Frankie', birthdate:'2026-08-10', sleeps:[], bottles, pumps };
}

test('trips are spotted by type, travel words or a flight number', () => {
  assert.equal(looksLikeTrip({ title:'Lunch', type:'trip' }), true);
  assert.equal(looksLikeTrip({ title:'Beach weekend' }), true);
  assert.equal(looksLikeTrip({ title:'Visiting Grandma' }), true);
  assert.equal(looksLikeTrip({ title:'AA 1234 to Denver' }), true);
  assert.equal(looksLikeTrip({ title:'Dentist' }), false);
  assert.equal(looksLikeTrip({ title:'Trivia night' }), false);
});

test('trip length: an all-day end is the last day; a timed trip counts the days it touches', () => {
  assert.deepEqual(tripDays({ start:new Date(2026, 11, 18), end:new Date(2026, 11, 20), allDay:true }), { days:3, nights:2 });
  assert.deepEqual(tripDays({ start:new Date(2026, 11, 18, 9), end:new Date(2026, 11, 18, 17) }), { days:1, nights:0 });
  assert.deepEqual(tripDays({ start:new Date(2026, 11, 18, 17), end:new Date(2026, 11, 21, 0) }), { days:3, nights:2 }, 'home at midnight is the day before');
  assert.deepEqual(tripDays({ start:new Date(2026, 11, 18) }), { days:1, nights:0 });
});

test('her usual week: milk a day, the milk she mostly drinks, bottles and pumping', () => {
  const usual = frankieUsual(frankieWeek(), 'America/New_York', now);
  assert.equal(usual.ounces, 30); assert.equal(usual.bottles, 6); assert.equal(usual.milk, 'Formula'); assert.equal(usual.pumped, 20);
  assert.ok(usual.ageDays > 120 && usual.ageDays < 130);
});

test('everyone away for the weekend: Frankie, the cats, the bins, Hush and the heat', () => {
  const trip = { start:new Date(2026, 11, 18), end:new Date(2026, 11, 21), allDay:true, owner:'both', withFrankie:false };
  const pickups = pickupsInRange(new Date(2026, 11, 18), new Date(2026, 11, 22), DEFAULT_TRASH);
  const list = packingList(trip, { frankie:frankieUsual(frankieWeek(), 'America/New_York', now), hush:{ connected:true, auto:true }, thermostat:{ connected:true }, pickups });
  // 4 days of 30 oz and a spare bottle (5 oz), rounded up to 5 oz.
  assert.deepEqual(list, [
    '🍼 Formula for 125 oz', '🍼 6 bottles, brush, soap', '🧷 28 diapers, wipes, cream', '👕 8 outfits, 4 sleepers',
    '😴 Sleep sack, travel crib', '🔊 White noise machine', '🚗 Car seat, stroller', '🩹 Infant Tylenol', '🤒 Thermometer',
    '🪪 Frankie’s insurance card', '🧺 Bibs, burp cloths, pacis', '🥛 Pump, parts, milk bags', '🔇 Turn off Hush auto-start',
    '🐈 Cat sitter, 3 nights', '🥣 Cat food, litter, water', '📝 Note for the cat sitter', '🗑️ Bins out Mon, Dec 21',
    '🌡️ Heat down, schedule off', '📬 Hold the mail', '🪪 IDs, wallets, meds', '🔌 Phone chargers']);
  // Short enough for a one-line row on a phone.
  const width = text => [...text.replace(/\uFE0F/g, '')].length;
  assert.ok(list.every(text => width(text) <= 26), list.filter(text => width(text) > 26).join(' | '));
  const tips = packingTips(list);
  assert.equal(tips.length, 3);
  assert.match(tips[0], /turn off “Play when Frankie falls asleep” in Settings → Sleep sound/);
  assert.match(tips[1], /schedule off in Devices → Thermostat/);
  assert.match(tips[2], /ask a neighbor/);
});

test('one of you away without Frankie: just your own things', () => {
  const list = packingList({ start:new Date(2026, 11, 18), end:new Date(2026, 11, 19), allDay:true, owner:'hanry', withFrankie:false },
    { frankie:frankieUsual(frankieWeek(), 'America/New_York', now), hush:{ connected:true, auto:true }, thermostat:{ connected:true }, pickups:[{ date:'2026-12-19', kinds:['trash'] }] });
  assert.deepEqual(list, ['🪪 IDs, wallets, meds', '🔌 Phone chargers']);
  assert.deepEqual(packingTips(list), []);
});

test('a day out with Frankie: no crib or sleepers; Hush still gets a reminder; breast milk goes on ice', () => {
  const week = frankieWeek(); week.bottles.forEach(b => { b.type = 'Breast Milk'; });
  const list = packingList({ start:new Date(2026, 11, 18, 9), end:new Date(2026, 11, 18, 17), owner:'karena', withFrankie:true },
    { frankie:frankieUsual(week, 'America/New_York', now), hush:{ connected:true, auto:true }, thermostat:{ connected:true } });
  assert.ok(list.includes('🍼 35 oz breast milk + ice'), list.join('\n'));
  assert.ok(list.includes('👕 A spare outfit'));
  assert.ok(!list.some(item => item.includes('travel crib') || item.includes('Cat sitter') || item.includes('Heat')));
  assert.ok(list.includes('🔇 Turn off Hush auto-start'));
  assert.ok(list.includes('🥛 Pump, parts, milk bags'), 'Karena is going');
});

test('no Huckleberry yet: plain Frankie lines, no numbers made up', () => {
  const list = packingList({ start:new Date(2026, 11, 18), end:new Date(2026, 11, 19), allDay:true, owner:'karena', withFrankie:true }, {});
  assert.ok(list.includes('🍼 Milk for 2 days'));
  assert.ok(list.includes('🍼 Bottles, brush, soap'));
  assert.ok(list.includes('🧷 18 diapers, wipes, cream'), '7 a day when her age is unknown');
  assert.ok(!list.some(item => item.startsWith('🔇') || item.startsWith('🥛')), 'Hush and pumping unknown');
});

test('only what isn’t on the checklist yet is added', () => {
  assert.deepEqual(newItems(['🔌 Phone chargers', 'Snacks'], [{ text:'🔌  phone chargers' }, { text:'Book travel' }]), ['Snacks']);
});
