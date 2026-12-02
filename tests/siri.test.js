import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/New_York';
const { planSiriLog, createSiriHandler, hashSiriKey, newSiriKey, readKey, missingKeyHint, readRequest, EMPTY_TEXT_HINT, SLOW_SNAPSHOT, SLOW_WRITE } = await import('../functions/siri.js');

const now = new Date(2026, 10, 16, 17, 30); // 5:30pm Richmond
const snapshot = { childId:'child', name:'Frankie', timer:{ active:false }, bottles:[{ start:new Date(2026, 10, 16, 14).toISOString(), amount:4, units:'oz', type:'Formula' }] };

test('what you say becomes the right Huckleberry entry and read-back', () => {
  const bottle = planSiriLog({ text:'5 ounces at 5:15', snapshot, now });
  assert.equal(bottle.entry.kind, 'bottle'); assert.equal(bottle.entry.amount, 5); assert.equal(bottle.entry.units, 'oz'); assert.equal(bottle.entry.bottleType, 'Formula');
  assert.equal(new Date(bottle.entry.start).getHours(), 17); assert.equal(new Date(bottle.entry.start).getMinutes(), 15);
  assert.equal(bottle.speak, 'Log a 5-ounce formula bottle for Frankie at 5:15 PM?'); assert.match(bottle.entry.requestId, /^[0-9a-f-]{36}$/);
  assert.equal(planSiriLog({ text:'log a bottle', snapshot, now }).entry.amount, 4); // same as last bottle
  assert.equal(planSiriLog({ text:'120 ml breast milk', snapshot, now }).entry.bottleType, 'Breast Milk');
  assert.equal(planSiriLog({ text:'dirty diaper', snapshot, now }).entry.mode, 'poo');
  assert.match(planSiriLog({ text:'nap from 1 to 2:30', snapshot, now }).speak, /Log a 1 hour 30 minutes sleep for Frankie, 1:00 PM to 2:30 PM\?/);
  assert.match(planSiriLog({ text:'fell asleep at 5:20', snapshot, now }).speak, /Start Frankie’s sleep timer from 5:20 PM/);
  const awake = planSiriLog({ text:'woke up', snapshot:{ ...snapshot, timer:{ active:true, uuid:'t1', start:new Date(2026, 10, 16, 16).toISOString() } }, now });
  assert.equal(awake.entry.kind, 'sleep-stop'); assert.equal(awake.entry.timerId, 't1');
});

test('unclear or impossible requests get a helpful spoken answer instead of a save', () => {
  assert.throws(() => planSiriLog({ text:'', snapshot, now }), /didn’t hear/);
  assert.throws(() => planSiriLog({ text:'what is the weather', snapshot, now }), /couldn’t tell what to log/);
  assert.throws(() => planSiriLog({ text:'diaper change', snapshot, now }), /wet, dirty, both or dry/);
  assert.throws(() => planSiriLog({ text:'woke up', snapshot, now }), /isn’t on a sleep timer/);
  assert.throws(() => planSiriLog({ text:'bottle', snapshot:{ ...snapshot, bottles:[] }, now }), /How much/);
});

test('the same words within ten minutes reuse one request ID, so a double-run cannot save twice', () => {
  const a = planSiriLog({ text:'5 ounces at 5:15', snapshot, now, keyHash:'k' }), b = planSiriLog({ text:'5 Ounces at 5:15 ', snapshot, now:new Date(+now + 60000), keyHash:'k' });
  assert.equal(a.entry.requestId, b.entry.requestId);
  assert.notEqual(a.entry.requestId, planSiriLog({ text:'5 ounces at 5:15', snapshot, now, keyHash:'other' }).entry.requestId);
});

test('keys: random, only hashes stored, Bearer or body', () => {
  const key = newSiriKey(); assert.match(key, /^hh_[A-Za-z0-9_-]{43}$/); assert.notEqual(key, newSiriKey());
  assert.equal(hashSiriKey(key).length, 64); assert.equal(readKey({ authorization:`Bearer ${key}` }), key);
  assert.equal(readKey({}, { key }), key); assert.equal(readKey({ authorization:'Bearer nope' }), null);
});

function harness({ connected = ['owner','partner'], timer, owner = 'owner', active = ['owner','partner'] } = {}) {
  const key = newSiriKey(), docs = new Map([[`siriKeys/${hashSiriKey(key)}`, { uid:owner }]]), writes = [];
  const db = { doc:path => ({ get:async () => ({ exists:docs.has(path), data:() => docs.get(path) }), update:async patch => docs.set(path, { ...docs.get(path), ...patch }) }) };
  const huckleberry = async (uid, input) => {
    if (!connected.includes(uid)) throw Object.assign(new Error('not connected'), { code:'failed-precondition' });
    if (input.action === 'snapshot') return { ...snapshot, timer:timer || snapshot.timer, connection:{connectionVersion:'shared-version'} };
    writes.push({ uid, ...input }); return { saved:true };
  };
  const handler = createSiriHandler({ db, huckleberry, members:async () => active, now:() => now });
  const call = async (body, headers = { authorization:`Bearer ${key}` }, method = 'POST') => {
    let status, json; await handler({ method, headers, body }, { status(code) { status = code; return this; }, json(value) { json = value; } });
    return { status, json };
  };
  return { call, writes, docs, key };
}

test('the endpoint previews first and saves through the shared connection as the key’s owner', async () => {
  const { call, writes, docs, key } = harness();
  const preview = await call({ text:'5 ounces at 5:15' });
  assert.equal(preview.status, 200); assert.equal(preview.json.needsConfirm, true); assert.match(preview.json.speak, /5-ounce formula bottle/); assert.equal(writes.length, 0);
  const saved = await call({ text:'5 ounces at 5:15', confirm:true });
  assert.equal(saved.json.saved, true); assert.match(saved.json.speak, /^Logged 5 ounces of formula at 5:15 PM/);
  assert.equal(writes.length, 1); assert.equal(writes[0].action, 'write'); assert.equal(writes[0].childId, 'child'); assert.equal(writes[0].entry.amount, 5);
  assert.ok(docs.get(`siriKeys/${hashSiriKey(key)}`).lastUsedAt);
  // Karena's key works even if only hanry connected Huckleberry.
  const other = harness({ owner:'partner' }); await other.call({ text:'wet diaper', confirm:true });
  assert.equal(other.writes[0].uid, 'partner');
  assert.equal(other.writes[0].connectionVersion,'shared-version');
});

test('the endpoint refuses missing or revoked keys and non-POST requests, and never saves an unclear request', async () => {
  const { call, writes } = harness();
  assert.equal((await call({ text:'5 oz' }, {})).status, 401);
  assert.equal((await call({ text:'5 oz' }, { authorization:`Bearer ${newSiriKey()}` })).status, 401);
  assert.equal((await call({}, undefined, 'GET')).status, 405);
  const unclear = await call({ text:'hello there', confirm:true });
  assert.equal(unclear.json.ok, false); assert.match(unclear.json.speak, /couldn’t tell what to log/); assert.equal(writes.length, 0);
  const nobody = harness({ connected:[] }); assert.equal((await nobody.call({ text:'5 oz' })).status, 409);
});


test('a removed member’s Siri key cannot borrow another adult’s access',async()=>{
  const removed=harness({owner:'removed',active:['owner','partner']});
  const response=await removed.call({text:'wet diaper',confirm:true});
  assert.equal(response.status,403);assert.equal(removed.writes.length,0);
});

test('keys typed on a phone are found however the header was written', () => {
  const key = newSiriKey();
  for (const value of [`Bearer ${key}`, `bearer ${key}`, `BEARER  ${key} `, key, `Bearer${key}`, `Bearer \u200B${key}\u200B`, `"Bearer ${key}"`, `Bearer “${key}”`])
    assert.equal(readKey({ authorization:value }), key, JSON.stringify(value));
  assert.equal(readKey({ 'x-siri-key':key }), key); assert.equal(readKey({}, { key:` ${key}\n` }), key);
  assert.equal(readKey({ authorization:`Bearer ${key}junk` }), null); assert.equal(readKey({ authorization:`Bearer ${key.slice(0, -3)}` }), null);
  const tricky = `hh_A${'hh_'}${'B'.repeat(39)}`; // a random part that contains "hh_" itself
  assert.equal(readKey({ authorization:`Bearer ${tricky}` }), tricky); assert.equal(readKey({ authorization:`Bearer${tricky}` }), tricky);
  assert.equal(readKey({ authorization:`Bearer ${tricky}junk` }), null, 'never read from the hh_ inside the key');
  assert.match(missingKeyHint({}), /add a header named Authorization/);
  assert.match(missingKeyHint({ authorization:'Bearer' }), /no Siri key in it/);
  assert.match(missingKeyHint({ authorization:`Bearer ${key.slice(0, -3)}` }), /cut off/);
});

test('the words are found however the Shortcut sent them, and an empty request says what to fix', async () => {
  assert.deepEqual([readRequest({ text:'5 oz' }).text, readRequest({ Text:'5 oz' }).text, readRequest({ ' TEXT ':'5 oz' }).text], ['5 oz', '5 oz', '5 oz']);
  assert.equal(readRequest('{"text":"5 oz","confirm":true}').confirm, true); assert.equal(readRequest(Buffer.from('{"text":"5 oz"}')).text, '5 oz');
  assert.equal(readRequest('5 ounces at 5:15').text, '5 ounces at 5:15'); // plain-text body
  assert.equal(readRequest({ Words:'dirty diaper', confirm:false }).text, 'dirty diaper'); // one misnamed field
  assert.equal(readRequest({ text:'x', confirm:'True' }).confirm, true); assert.equal(readRequest({ text:'x', confirm:'False' }).confirm, false);
  assert.equal(readRequest({ text:'', confirm:true }).text, ''); assert.equal(readRequest(null).text, '');
  const { call, writes } = harness();
  const empty = await call({ text:'', confirm:true });
  assert.equal(empty.json.ok, false); assert.equal(empty.json.speak, EMPTY_TEXT_HINT); assert.equal(writes.length, 0);
  const capital = await call({ Text:'5 ounces at 5:15', Confirm:'True' });
  assert.equal(capital.json.saved, true); assert.equal(writes[0].entry.amount, 5);
});

test('a slow Huckleberry still gets a spoken JSON answer, never an error page', async () => {
  const key = newSiriKey(), docs = new Map([[`siriKeys/${hashSiriKey(key)}`, { uid:'owner' }]]), seen = [];
  const db = { doc:path => ({ get:async () => ({ exists:docs.has(path), data:() => docs.get(path) }), update:async () => {} }) };
  const run = async (slow, body) => {
    const huckleberry = async (_uid, input) => { seen.push(input); if (input.action === slow) return new Promise(() => {}); return input.action === 'snapshot' ? { ...snapshot, connection:{connectionVersion:'v'} } : { saved:true }; };
    const handler = createSiriHandler({ db, huckleberry, members:async () => ['owner'], now:() => now, budgetMs:50 });
    let status, json; await handler({ method:'POST', headers:{ authorization:`Bearer ${key}` }, body }, { status(code) { status = code; return this; }, json(value) { json = value; } });
    return { status, json };
  };
  const preview = await run('snapshot', { text:'wet diaper' });
  assert.equal(preview.status, 200); assert.equal(preview.json.speak, SLOW_SNAPSHOT);
  const saving = await run('write', { text:'wet diaper', confirm:true });
  assert.equal(saving.status, 200); assert.equal(saving.json.speak, SLOW_WRITE);
  // Siri asks for a light snapshot, so it does not reload 60 days of history.
  assert.ok(seen.filter(input => input.action === 'snapshot').every(input => input.light === true));
});

test('spoken numbers and colon-less times are understood, and a miss says what was heard', async () => {
  const { normalizeSpeech, notUnderstood } = await import('../functions/siri.js');
  assert.equal(normalizeSpeech('Five ounces at five fifteen'), '5 ounces at 5:15');
  assert.equal(normalizeSpeech('5 ounces at 515'), '5 ounces at 5:15');
  assert.equal(normalizeSpeech('four and a half ounces'), '4.5 ounces');
  assert.equal(normalizeSpeech('nap from one to two thirty'), 'nap from 1 to 2:30');
  assert.equal(normalizeSpeech('one twenty milliliters at five oh five'), '120 ml at 5:05');
  assert.equal(normalizeSpeech('woke up an hour ago'), 'woke up an hour ago');
  const five = planSiriLog({ text:'Five ounces at 5:15 PM.', snapshot, now });
  assert.equal(five.entry.amount, 5); assert.equal(new Date(five.entry.start).getMinutes(), 15);
  assert.equal(new Date(planSiriLog({ text:'4 ounces at 515', snapshot, now }).entry.start).getMinutes(), 15);
  assert.throws(() => planSiriLog({ text:'what is the weather', snapshot, now }), /I heard “what is the weather”/);
  assert.match(notUnderstood('What should I log?'), /question .* instead of your answer/);
  assert.match(notUnderstood('Frankie log'), /shortcut’s name/);
});

test('Karena’s pumps: both sides by voice, and a total alone asks for the sides', async () => {
  const { parseBabyLog, describeBabyLog } = await import('../quick-add.js');
  const pump = planSiriLog({ text:'pumped left two ounces right two and a half at 5', snapshot, now });
  assert.deepEqual([pump.entry.kind, pump.entry.left, pump.entry.right, pump.entry.units], ['pump', 2, 2.5, 'oz']);
  assert.equal(new Date(pump.entry.start).getHours(), 17);
  assert.equal(pump.speak, 'Log a pump at 5:00 PM: left 2 ounces, right 2.5 ounces, 4.5 in all?');
  assert.equal(pump.done, 'Logged 4.5 ounces pumped at 5:00 PM: left 2, right 2.5.');
  assert.equal(planSiriLog({ text:'pump 90 ml left 60 ml right for 20 minutes', snapshot, now }).entry.minutes, 20);
  assert.equal(planSiriLog({ text:'pumped right 3 ounces', snapshot, now }).entry.left, 0, 'one side only is fine');
  assert.throws(() => planSiriLog({ text:'pumped 5 ounces', snapshot, now }), /each side/);
  assert.throws(() => planSiriLog({ text:'pumped', snapshot, now }), /each side/);
  // A bottle of pumped milk is still a bottle.
  const bottle = planSiriLog({ text:'4 ounce bottle of pumped milk', snapshot, now });
  assert.equal(bottle.entry.kind, 'bottle'); assert.equal(bottle.entry.bottleType, 'Breast Milk');
  // Typed in quick add, with Karena's name.
  const typed = parseBabyLog('karena pumped L 2 R 3 at 4pm', now);
  assert.deepEqual([typed.kind, typed.left, typed.right], ['pump', 2, 3]);
  assert.match(describeBabyLog(typed, 'en-US'), /Pump for Karena · 4:00 PM · L 2 oz · R 3 oz/);
  assert.equal(parseBabyLog('Karena dentist Tuesday 3pm', now), null, 'Karena’s calendar plans aren’t logs');
});
