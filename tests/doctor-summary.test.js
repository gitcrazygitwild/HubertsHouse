import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/New_York';
const { doctorSummary, doctorRows, doctorHeading, doctorText, hoursText } = await import('../doctor-summary.js');
const { isDoctorVisit, doctorHTML } = await import('../doctor-view.js');

// Four steady weeks: bed 7:30 PM, up 1:00–1:20 AM, awake 6:45 AM; three one-hour naps;
// six bottles a day, 5 oz each in the last two weeks and 4.5 oz in the two before.
const now = new Date(2026, 11, 12, 10, 0);
const at = (base, days, h, m = 0) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, m).toISOString();
function snapshot({ days = 30, skip = () => false } = {}) {
  const sleeps = [], bottles = [];
  for (let back = days; back >= 1; back--) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    if (skip(back)) continue;
    sleeps.push({ start:at(day, 0, 19, 30), end:at(day, 1, 1, 0) }, { start:at(day, 1, 1, 20), end:at(day, 1, 6, 45) });
    for (const h of [9, 12.5, 16]) sleeps.push({ start:at(day, 0, Math.floor(h), (h % 1) * 60), end:at(day, 0, Math.floor(h) + 1, (h % 1) * 60) });
    for (const h of [7, 10.5, 13.75, 17, 19, 23]) bottles.push({ start:at(day, 0, Math.floor(h), (h % 1) * 60), amount:back <= 14 ? 5 : 4.5, units:'oz', type:'Formula' });
  }
  return { name:'Frankie', birthdate:'2026-08-10', sleeps, bottles, pumps:[] };
}

test('the last two weeks, next to the two before', () => {
  const s = doctorSummary(snapshot(), 'America/New_York', now);
  assert.equal(s.available, true);
  assert.equal(s.from, '2026-11-28'); assert.equal(s.to, '2026-12-11');
  assert.equal(doctorHeading(s), 'Frankie, 4 months old · Nov 28 – Dec 11');
  const rows = Object.fromEntries(doctorRows(s).map(r => [r.label, r]));
  assert.equal(rows['Naps'].value, '3 a day');
  assert.equal(rows['Bedtime'].value, 'around 7:30 PM');
  assert.equal(rows['Bedtime'].detail, 'up around 6:45 AM');
  assert.equal(rows['Longest stretch at night'].value, '5h 30m');
  assert.equal(rows['Milk a day'].value, '30 oz');
  assert.equal(rows['Milk a day'].detail, '6 bottles of about 5 oz');
  assert.deepEqual(rows['Milk a day'].change, { dir:'up', short:'up 3 oz', text:'up 3 oz from the 2 weeks before' });
  assert.equal(rows['Sleep a day'].change.dir, 'same');
  assert.equal(rows['Pumped a day'], undefined, 'no pumping logged, no row');
  const text = doctorText(s).split('\n');
  assert.equal(text[0], 'Frankie, 4 months old · Nov 28 – Dec 11, averages from her Huckleberry logs');
  assert.ok(text.includes('Milk a day: 30 oz (6 bottles of about 5 oz), up 3 oz from the 2 weeks before'), text.join('\n'));
});

test('days with nothing logged are left out of the averages and counted in the heading', () => {
  const gaps = snapshot({ skip:back => back === 3 || back === 9 });
  const s = doctorSummary(gaps, 'America/New_York', now);
  assert.equal(s.feeding.days, 12);
  assert.equal(doctorRows(s).find(r => r.label === 'Milk a day').value, '30 oz');
  const bottlesOnly = doctorSummary({ ...gaps, sleeps:[] }, 'America/New_York', now);
  assert.match(doctorHeading(bottlesOnly), /\(12 of 14 days logged\)$/);
  assert.deepEqual(doctorRows(bottlesOnly).map(r => r.label), ['Milk a day']);
});

test('nothing logged: a plain reason instead of numbers', () => {
  const s = doctorSummary({ name:'Frankie', sleeps:[], bottles:[] }, 'America/New_York', now);
  assert.equal(s.available, false);
  assert.equal(doctorText(s), 'No sleeps or bottles logged for Frankie in the last two weeks.');
  assert.match(doctorHTML(s), /class="doctor-empty"/);
  assert.equal(hoursText(14.27), '14h 16m');
});

test('the window draws the rows with their arrows, escaped', () => {
  const html = doctorHTML(doctorSummary({ ...snapshot(), name:'<b>F</b>' }, 'America/New_York', now));
  assert.match(html, /<h3>Sleep<\/h3>[\s\S]*<h3>Feeding<\/h3>/);
  assert.match(html, /data-dir="up">↑ up 3 oz<\/em>/);
  assert.doesNotMatch(html, /<b>F<\/b>/);
});

test('a doctor’s visit for Frankie is spotted in the calendar', () => {
  assert.equal(isDoctorVisit({ title:'Frankie 4 month checkup' }), true);
  assert.equal(isDoctorVisit({ title:'Pediatrician', withFrankie:true }), true);
  assert.equal(isDoctorVisit({ title:'Dr. Patel', notes:'bring Frankie' }), true);
  assert.equal(isDoctorVisit({ title:'Well visit', type:'appointment', withFrankie:true }), true);
  assert.equal(isDoctorVisit({ title:'Frankie 6 month visit' }), true);
  assert.equal(isDoctorVisit({ title:'Dentist', type:'appointment' }), false, 'not for Frankie');
  assert.equal(isDoctorVisit({ title:'Frankie swim class', withFrankie:true }), false, 'not a doctor');
  assert.equal(isDoctorVisit({ title:'Drive to the doctor for hanry' }), false);
});
