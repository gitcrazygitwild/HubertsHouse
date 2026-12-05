import test from 'node:test';
import assert from 'node:assert/strict';
const { captureSweetspot } = await import('../functions/sweetspot-capture.js');

function fakeDb(seed = {}) {
  const store = new Map(Object.entries(seed));
  const snap = path => ({ id:path.split('/').at(-1), exists:store.has(path), data:() => structuredClone(store.get(path)) });
  const ref = path => ({ path, get:async () => snap(path) });
  const col = name => ({ doc:id => ref(`${name}/${id}`), orderBy:(field, dir) => ({ limit:n => ({ get:async () => ({ docs:[...store.keys()].filter(k => k.startsWith(`${name}/`)).map(snap).sort((a, b) => dir === 'desc' ? b.data()[field].localeCompare(a.data()[field]) : 0).slice(0, n) }) }) }) });
  return { store, collection:col, async runTransaction(fn) { const writes = []; const out = await fn({ get:r => r.get(), set:(r, v) => writes.push(() => store.set(r.path, v)), update:(r, v) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...v })) }); writes.forEach(w => w()); return out; } };
}
const wake = '2026-12-05T15:10:00.000Z', now = new Date('2026-12-05T15:40:00.000Z'); // 10:10 AM ET woke; 10:40 now
const snapshot = (sweet = '2026-12-05T17:05:00.000Z', extra = {}) => ({ childId:'child-one', timezone:'America/New_York', checkedAt:now.toISOString(), historyComplete:true,
  sleeps:[{ start:'2026-12-05T02:00:00.000Z', end:'2026-12-05T12:00:00.000Z' }, { start:'2026-12-05T14:00:00.000Z', end:wake }], timer:{ active:false }, sweetspot:{ time:sweet }, ...extra });

test('the server saves SweetSpot for the scoreboard while Frankie is awake, the same way the app does', async () => {
  const db = fakeDb();
  const saved = await captureSweetspot({ db, snapshot:snapshot(), now, stamp:() => 'STAMP' });
  assert.equal(saved.id, `w${Date.parse(wake)}`);
  assert.deepEqual(db.store.get(`babyPredictions/${saved.id}`), { lastWake:wake, childId:'child-one', sweetspot:{ target:'2026-12-05T17:05:00.000Z', loggedAt:now.toISOString() }, createdAt:'STAMP' });
  assert.equal(await captureSweetspot({ db, snapshot:snapshot(), now }), null, 'same SweetSpot again: nothing written');
  const later = new Date(+now + 600000);
  await captureSweetspot({ db, snapshot:snapshot('2026-12-05T17:20:00.000Z', { checkedAt:later.toISOString() }), now:later, stamp:() => 'STAMP2' });
  const doc = db.store.get(`babyPredictions/${saved.id}`);
  assert.equal(doc.sweetspot.target, '2026-12-05T17:20:00.000Z', 'the latest SweetSpot wins while she’s awake'); assert.equal(doc.updatedAt, 'STAMP2'); assert.equal(doc.createdAt, 'STAMP');
});

test('nothing is saved while she sleeps, for the previous nap’s SweetSpot, or without full history', async () => {
  const previous = { 'babyPredictions/w1': { lastWake:'2026-12-05T12:00:00.000Z', childId:'child-one', sweetspot:{ target:'2026-12-05T17:05:00.000Z', loggedAt:'x' } } };
  assert.equal(await captureSweetspot({ db:fakeDb(previous), snapshot:snapshot(), now }), null, 'Huckleberry hasn’t recalculated since the last wake-up');
  assert.equal(await captureSweetspot({ db:fakeDb(), snapshot:snapshot(undefined, { timer:{ active:true, start:now.toISOString() } }), now }), null, 'asleep');
  assert.equal(await captureSweetspot({ db:fakeDb(), snapshot:snapshot(undefined, { historyComplete:false }), now }), null);
  assert.equal(await captureSweetspot({ db:fakeDb(), snapshot:snapshot('2026-12-05T15:00:00.000Z'), now }), null, 'a SweetSpot before the wake-up');
});
