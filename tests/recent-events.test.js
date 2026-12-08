import test from 'node:test';
import assert from 'node:assert/strict';
import { recentlyAdded, addedAgo, addedAt, recentHTML } from '../recent-events.js';

const NOW = new Date(2026, 11, 8, 15, 0).getTime(), local = (...args) => new Date(...args), minutes = n => new Date(NOW - n * 60000);

test('recently added: the last week, newest first, from here and from Apple Calendar, a repeating event once', () => {
  const docs = [
    { id:'home1', title:'Dentist', start:local(2026, 11, 11, 9).toISOString(), owner:'hanry', createdAt:{ toDate:() => minutes(120) } },
    { id:'home2', title:'Old plan', start:local(2026, 11, 12, 9).toISOString(), createdAt:minutes(8 * 24 * 60) },
    { id:'home3', title:'No date added', start:local(2026, 11, 12, 9).toISOString() },
    { id:'icloud:fam:a:1', icloud:true, calendarId:'fam', uid:'swim', calendarName:'Family', title:'Swim class', start:local(2026, 11, 1, 10).toISOString(), created:minutes(30).toISOString() },
    { id:'icloud:fam:a:2', icloud:true, calendarId:'fam', uid:'swim', calendarName:'Family', title:'Swim class', start:local(2026, 11, 15, 10).toISOString(), created:minutes(30).toISOString() },
    { id:'icloud:fam:a:3', icloud:true, calendarId:'fam', uid:'swim', calendarName:'Family', title:'Swim class', start:local(2026, 11, 22, 10).toISOString(), created:minutes(30).toISOString() },
    { id:'icloud:fam:b', icloud:true, calendarId:'fam', uid:'trip', title:'Trip', start:'2026-12-19', allDay:true, created:minutes(3 * 24 * 60).toISOString() },
    { id:'home4', title:'Clock skew', start:local(2026, 11, 12, 9).toISOString(), createdAt:minutes(-60) }
  ];
  const list = recentlyAdded(docs, { now:NOW });
  assert.deepEqual(list.map(x => x.doc.id), ['icloud:fam:a:2', 'home1', 'icloud:fam:b'], 'newest first; a repeating event at its next time; old, undated and future ones left out');
  assert.equal(recentlyAdded(docs, { now:NOW, limit:1 }).length, 1);
  const past = recentlyAdded([{ id:'p1', icloud:true, calendarId:'c', uid:'u', start:local(2026, 11, 1).toISOString(), created:minutes(60).toISOString() }, { id:'p2', icloud:true, calendarId:'c', uid:'u', start:local(2026, 11, 5).toISOString(), created:minutes(60).toISOString() }], { now:NOW });
  assert.deepEqual(past.map(x => x.doc.id), ['p2'], 'all in the past: the latest');
  assert.equal(addedAt({ createdAt:'not a date' }), null); assert.equal(addedAt({}), null);
});

test('when it was added, in words', () => {
  assert.equal(addedAgo(minutes(0.5), NOW), 'just now');
  assert.equal(addedAgo(minutes(25), NOW), '25m ago');
  assert.equal(addedAgo(minutes(3 * 60), NOW), '3h ago');
  assert.equal(addedAgo(local(2026, 11, 7, 22), NOW), 'yesterday');
  assert.equal(addedAgo(local(2026, 11, 5, 9), NOW), 'Saturday');
});

test('the rows open the event and say when it is, where it came from and when it was added', () => {
  const html = recentHTML([{ doc:{ id:'icloud:fam:b', icloud:true, calendarName:'Family', title:'Trip <3', start:'2026-12-19', allDay:true, owner:'karena' }, added:minutes(25) }], NOW);
  assert.match(html, /data-open-event="icloud:fam:b"/); assert.match(html, /Trip &lt;3/); assert.match(html, /All day · Family/); assert.match(html, /Added 25m ago/); assert.match(html, /agenda-copy karena/);
  assert.match(recentHTML([], NOW), /Nothing new this week/);
});
