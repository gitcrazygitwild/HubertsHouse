import test from 'node:test';
import assert from 'node:assert/strict';
process.env.TZ = 'America/New_York';
const { radioScript, checkShow, showChars, speakable, RULES, BUDGET } = await import('../radio-script.js');
const { buildDigest } = await import('../functions/newsletter.js');
const { radioFacts, spoken } = await import('../functions/radio-facts.js');
const { createRadio, createVoice, bareMp3, hashRadioKey, radioDay, ENABLE_TTS } = await import('../functions/radio.js');
const { sampleHistory, samplePredictions } = await import('../baby-sample.js');
const { SAMPLE_FACTS, radioMeta, lineStarts, radioPanelHTML, radioSettingsHTML } = await import('../radio-view.js');

const now = new Date(2026, 10, 16, 5, 52); // Monday, before Frankie's morning
const at = (d, h, m = 0) => new Date(2026, 10, 16 + d, h, m).toISOString();
const household = [
  { title:'Coffee with a friend', start:at(0, 10), end:at(0, 11), owner:'karena' },
  { title:'Walk in the park', start:at(0, 16), end:at(0, 17), owner:'both', withFrankie:true },
  { title:'Dinner at Mom’s 🍝', start:at(3, 18), end:at(3, 20), owner:'both', createdAt:{ toDate:() => new Date(at(0, 5)) } },
  { title:'Old plan', start:at(-3, 18), end:at(-3, 19), owner:'both', createdAt:at(-1, 9) }
];
const icloud = [{ title:'Dentist', start:at(1, 9), end:at(1, 10), owner:'hanry', created:at(-1, 21), uid:'x1', icloud:true }];
const forecast = { days:[{ date:'2026-11-16', high:64.4, low:44, rain:70, label:'Showers' }, { date:'2026-11-17', high:58, low:40, rain:10, label:'Clear' }] };
const briefing = { headlines:[{ title:'Storm heads east', source:'NPR', link:'https://x' }, { title:'Talks resume', source:'BBC World', link:'https://y' }], goodNews:{ title:'Book returned 80 years late', source:'Good News Network', link:'https://z' },
  markets:[{ name:'S&P 500', kind:'index', value:6800, changePct:0.42 }, { name:'30-yr mortgage', kind:'rate', value:6.21, change:-0.02 }] };
function digest(extra = {}) {
  const { sleeps, bottles } = sampleHistory(+now);
  const snapshot = { name:'Frankie', timezone:'America/New_York', sleeps, bottles, timer:{ active:false }, sweetspot:{}, checkedAt:now.toISOString() };
  return buildDigest({ now, household, icloud, items:[{ kind:'grocery', title:'Oat milk', completed:false }], forecast, snapshot, predictions:samplePredictions(sleeps, 'America/New_York', +now), briefing, ...extra });
}

test('the facts are short, plain and safe to hear hours later', () => {
  const f = radioFacts(digest(), { household, icloud });
  assert.equal(f.date, '2026-11-16'); assert.equal(f.day, 'Monday'); assert.equal(f.hour, 5);
  assert.deepEqual(f.weather.today, { high:64, low:44, sky:'showers', rain:70 });
  assert.deepEqual(f.today.map(e => [e.time, e.title, e.who]), [['10 AM', 'Coffee with a friend', 'Karena'], ['4 PM', 'Walk in the park', 'together']]);
  assert.equal(f.today[1].frankie, true);
  assert.deepEqual(f.house.bins, { today:['Trash'], tonight:[] }, 'bin day is a house note, not a plan');
  assert.deepEqual(f.justAdded.map(e => e.title), ['Dinner at Mom’s', 'Dentist'], 'new plans, newest first; emoji gone; past plans left out');
  assert.equal(f.justAdded[0].when, 'Thursday, November 19 at 6 PM');
  assert.deepEqual(f.later.map(e => e.day), ['Thursday']);
  assert.match(f.frankie.status, /^As of 5:52 AM, she (was asleep|had been up)/, 'a clock time, not “for 25 minutes”');
  assert.ok(!/\d+h \d+m|\boz\b|±/.test(JSON.stringify(f)), 'no app shorthand left to stumble over');
  assert.deepEqual(f.news.markets, ['S&P 500 up 0.4 percent', '30-year mortgage at 6.21 percent']);
  assert.equal(f.news.headlines[0].link, undefined, 'no links');
  assert.match(f.house.freeNights[0], /^\w+day the \d+(st|nd|rd|th)$/);
  assert.equal(spoken('±7 min over 1h 05m, 3 oz'), 'about 7 minutes off over 1 hour 05 minutes, 3 ounces');
});

test('the quick version reads the day in the cats’ voices, within the rules', () => {
  const lines = radioScript(radioFacts(digest(), { household, icloud }));
  assert.equal(lines[0].who, 'hubert'); assert.match(lines[0].text, /Monday, November 16/);
  assert.equal(lines.at(-1).who, 'mack');
  const text = lines.map(l => l.text).join(' ');
  for (const bit of ['Miateorology', '64', 'Coffee with a friend', 'Dinner at Mom’s', 'Frankie', 'Bottle Bet', 'NPR', 'Joke time|I have one|joke of the day']) assert.ok(new RegExp(bit).test(text), bit);
  assert.deepEqual(checkShow(lines), lines, 'its own rules accept it');
  assert.ok(showChars(lines) <= BUDGET);
  assert.deepEqual(radioScript(radioFacts(digest(), { household, icloud })), lines, 'the same day reads the same way');
  assert.notDeepEqual(radioScript(radioFacts(digest(), { household, icloud }), { version:3 }), lines, 'a fresh version varies');
});

test('the quick version trims the extras first when the day is full, and copes with nothing', () => {
  const many = Array.from({ length:12 }, (_, i) => ({ time:`${i + 1} PM`, title:`A long plan with a long name number ${i} ${'x'.repeat(150)}` }));
  const lines = radioScript({ ...SAMPLE_FACTS, today:many, tomorrow:many, later:many.map(p => ({ ...p, day:'Friday' })), justAdded:many.map(p => ({ title:p.title, when:'Friday' })),
    fun:{ ...SAMPLE_FACTS.fun, fact:'f'.repeat(230) }, house:{ ...SAMPLE_FACTS.house, chores:many.map(p => p.title) } });
  assert.ok(showChars(lines) <= BUDGET, `${showChars(lines)} characters`);
  assert.ok(lines.some(l => /Plus 7 more things/.test(l.text)), 'today’s plans are kept');
  assert.ok(!lines.some(l => /^A fun fact|^Quick fact/.test(l.text)), 'the fun fact goes first');
  const bare = radioScript({});
  assert.ok(bare.length >= 4 && bare[0].who === 'hubert'); checkShow(bare);
  assert.ok(bare.some(l => /calendar is clear|Nothing (is on|planned)/.test(l.text)));
});

test('a cat on a hot streak brags in the first person', () => {
  const lines = radioScript({ ...SAMPLE_FACTS, cats:{ hot:'Mia is on fire: 4 naps in a row within 15 minutes' } });
  const brag = lines.find(l => /on fire/.test(l.text));
  assert.equal(brag.who, 'mia'); assert.match(brag.text, /I’m on fire/);
});

test('every show is checked: speakers, length and plain words', () => {
  const ok = [{ who:'Hubert', text:'Good morning 🎉 <b>friends</b> https://x.y' }, { who:'mia', text:'Hi.' }, { who:'mack', text:'Hello!' }, { who:'hubert', text:'Bye.' }];
  assert.deepEqual(checkShow(ok)[0], { who:'hubert', text:'Good morning bfriends/b' });
  assert.equal(speakable('a\u0000b  *c*'), 'a b c');
  assert.throws(() => checkShow('nope'), /list/);
  assert.throws(() => checkShow([...ok.slice(0, 3), { who:'garfield', text:'Hi' }]), /one of hubert, mia, mack/);
  assert.throws(() => checkShow(ok.slice(0, 2)), /4 to 60 lines/);
  assert.throws(() => checkShow([...ok, { who:'mia', text:'x'.repeat(RULES.maxLineChars + 1) }]), /keep each line under/);
  assert.throws(() => checkShow([...ok, ...Array.from({ length:13 }, () => ({ who:'mia', text:'y'.repeat(390) }))]), /keep it under 4800/);
  assert.throws(() => checkShow([...ok, { who:'mia', text:'🎉' }]), /no words/);
});

// ---------- Server ----------
function fakeDb() {
  const store = new Map();
  const snap = path => ({ id:path.split('/').pop(), exists:store.has(path), data:() => store.has(path) ? structuredClone(store.get(path)) : undefined, ref:ref(path) });
  const ref = path => ({ path, id:path.split('/').pop(), async get() { return snap(path); },
    async set(value, opts) { store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...structuredClone(value) } : structuredClone(value)); }, async delete() { store.delete(path); } });
  const docsOf = name => [...store.keys()].filter(k => k.startsWith(`${name}/`) && k.split('/').length === 2).map(snap);
  return { store, doc:ref,
    collection:name => ({ where:(field, op, value) => ({ async get() { const docs = docsOf(name).filter(d => op === '<' ? d.data()[field] < value : d.data()[field] === value); return { docs }; } }) }),
    batch() { const ops = []; return { set:(r, v, o) => ops.push(() => r.set(v, o)), delete:r => ops.push(() => r.delete()), async commit() { for (const op of ops) await op(); } }; } };
}
const facts = { ...SAMPLE_FACTS, date:'2026-11-16' };
function setup({ speak = async lines => Buffer.from(`mp3:${lines.length}`), cap } = {}) {
  const db = fakeDb(); let gathered = 0, clock = new Date(2026, 10, 16, 5, 52);
  const radio = createRadio({ db, gather:async () => { gathered++; return facts; }, speak, now:() => clock, ...(cap ? { cap } : {}) });
  return { db, radio, gathered:() => gathered, tick:minutes => { clock = new Date(+clock + minutes * 60000); } };
}
function http(method, { key, body, query = {} } = {}) {
  const res = { statusCode:0, body:null, headers:{}, status(code) { this.statusCode = code; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  const req = { method, query, body, get:name => name === 'x-radio-key' ? key : undefined };
  return { req, res };
}
const claudeShow = [{ who:'hubert', text:'Good morning from Claude.' }, { who:'mia', text:'Weather is fine.' }, { who:'mack', text:'Joke!' }, { who:'hubert', text:'Bye.' }];

test('the writer address needs the key, hands over the facts, and takes one show a day', async () => {
  const { db, radio, gathered } = setup();
  let call = http('GET'); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 401);
  const { key } = await radio.handle('u1', { action:'makeKey' });
  assert.match(key, /^hhr_/); assert.equal(db.store.get('privateRadioKey/writer').hash, hashRadioKey(key)); assert.ok(!JSON.stringify([...db.store.values()]).includes(key), 'only the hash is kept');
  call = http('GET', { key:'hhr_wrong' }); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 401);
  call = http('GET', { key }); await radio.writer(call.req, call.res);
  assert.equal(call.res.statusCode, 200); assert.equal(call.res.body.made, false); assert.equal(call.res.body.date, '2026-11-16'); assert.equal(call.res.body.facts.day, 'Monday');
  assert.deepEqual(call.res.body.rules.speakers, ['hubert', 'mia', 'mack']); assert.equal(call.res.headers['cache-control'], 'no-store');
  call = http('POST', { key, body:{ date:'2026-11-15', lines:claudeShow } }); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 400); assert.match(call.res.body.error, /2026-11-16/);
  call = http('POST', { key, body:{ date:'2026-11-16', lines:[{ who:'garfield', text:'hi' }] } }); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 400);
  call = http('POST', { key, body:'{not json' }); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 400);
  call = http('POST', { key, body:{ date:'2026-11-16', lines:claudeShow } }); await radio.writer(call.req, call.res);
  assert.equal(call.res.body.ok, true); assert.equal(call.res.body.voiced, true);
  const show = db.store.get('privateRadio/2026-11-16'); assert.equal(show.source, 'claude'); assert.ok(show.claudeMadeAt); assert.equal(show.chunks, 1);
  // The backup run: Claude's show is in, so it stops without gathering anything.
  const before = gathered();
  call = http('GET', { key }); await radio.writer(call.req, call.res); assert.equal(call.res.body.made, true); assert.equal(call.res.body.facts, undefined); assert.equal(gathered(), before);
  call = http('POST', { key, body:{ date:'2026-11-16', lines:claudeShow } }); await radio.writer(call.req, call.res); assert.equal(call.res.body.already, true);
  assert.ok(db.store.get('privateRadioKey/writer').lastUsedAt);
  await radio.handle('u1', { action:'deleteKey' });
  call = http('GET', { key }); await radio.writer(call.req, call.res); assert.equal(call.res.statusCode, 401);
});

test('play makes the quick version when there is no show, and returns its sound', async () => {
  const { db, radio, gathered } = setup();
  const first = await radio.handle('u1', { action:'play' });
  assert.equal(first.show.source, 'template'); assert.equal(Buffer.from(first.audio, 'base64').toString(), `mp3:${first.show.lines.length}`);
  assert.equal(gathered(), 1);
  const again = await radio.handle('u1', { action:'play' }); assert.equal(again.show.madeAt, first.show.madeAt); assert.equal(gathered(), 1, 'kept, not remade');
  const fresh = await radio.handle('u1', { action:'fresh' }); assert.equal(gathered(), 2, 'a fresh one gathers again');
  assert.equal(db.store.get('privateRadio/2026-11-16').version, 2);
  assert.equal(fresh.show.claudeMadeAt, null);
  const status = await radio.handle('u1', { action:'status' });
  assert.equal(status.today.source, 'template'); assert.equal(status.key.exists, false); assert.ok(status.usage.chars > 0);
  await assert.rejects(radio.handle('u1', { action:'dance' }), /radio action/);
});

test('a fresh quick version keeps the note that Claude already wrote today', async () => {
  const { radio } = setup();
  const { key } = await radio.handle('u1', { action:'makeKey' });
  const call = http('POST', { key, body:{ date:'2026-11-16', lines:claudeShow } }); await radio.writer(call.req, call.res);
  const fresh = await radio.handle('u1', { action:'fresh' });
  assert.equal(fresh.show.source, 'template'); assert.ok(fresh.show.claudeMadeAt, 'so the backup run doesn’t overwrite it');
});

test('long sound is stored in pieces and read back whole', async () => {
  let size = 1_600_000;
  const { db, radio } = setup({ speak:async () => Buffer.alloc(size, 7) });
  const played = await radio.handle('u1', { action:'play' });
  assert.equal(db.store.get('privateRadio/2026-11-16').chunks, 3);
  assert.ok(Buffer.from(played.audio, 'base64').equals(Buffer.alloc(size, 7)));
  size = 10; await radio.handle('u1', { action:'fresh' });
  assert.equal(db.store.get('privateRadio/2026-11-16').chunks, 1);
  assert.ok(!db.store.has('privateRadio/2026-11-16/audio/1') && !db.store.has('privateRadio/2026-11-16/audio/2'), 'a shorter remake removes the extra pieces');
});

test('no sound when the free characters would run out or Google says no, and the show still plays', async () => {
  const capped = setup({ cap:10 });
  const a = await capped.radio.handle('u1', { action:'play' });
  assert.equal(a.audio, null); assert.equal(a.show.voiced, false); assert.match(a.show.voiceError, /free Google voice is used up/);
  assert.equal(capped.db.store.has('privateRadioUsage/2026-11'), false, 'nothing counted');
  const off = setup({ speak:async () => { const { RadioError } = await import('../functions/radio.js'); throw new RadioError('failed-precondition', ENABLE_TTS); } });
  const b = await off.radio.handle('u1', { action:'play' });
  assert.equal(b.audio, null); assert.match(b.show.voiceError, /gcloud services enable texttospeech/);
});

test('the morning job fills in only when neither Claude run made a show, and clears old ones', async () => {
  const { db, radio } = setup();
  db.store.set('privateRadio/2026-11-01', { date:'2026-11-01', chunks:1 }); db.store.set('privateRadio/2026-11-01/audio/0', { bytes:Buffer.from('old') });
  db.store.set('privateRadio/2026-11-12', { date:'2026-11-12', chunks:0 });
  assert.deepEqual(await radio.morning(), { made:'template', cleared:1 });
  assert.ok(!db.store.has('privateRadio/2026-11-01') && !db.store.has('privateRadio/2026-11-01/audio/0')); assert.ok(db.store.has('privateRadio/2026-11-12'));
  assert.deepEqual(await radio.morning(), { made:null, cleared:0 });
});

test('facts are reused for 45 minutes, then gathered again', async () => {
  const { radio, gathered, tick } = setup();
  await radio.facts(); await radio.facts(); assert.equal(gathered(), 1);
  tick(46); await radio.facts(); assert.equal(gathered(), 2);
  assert.equal(radioDay(new Date('2026-11-17T03:30:00Z')), '2026-11-16', 'Richmond’s day, not UTC’s');
});

test('Google’s voice: one request per line in that cat’s voice, joined without tags', async () => {
  const id3 = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 2]), Buffer.from('ab')]);
  // A Layer III frame header (MPEG-2, 32 kbps, 24 kHz): 72000*32/24000 = 96 bytes per frame.
  const frame = fill => { const f = Buffer.alloc(96, fill); f[0] = 0xff; f[1] = 0xf3; f[2] = 0x44; f[3] = 0xc4; return f; };
  const xing = frame(0); xing.write('Xing', 4 + 9);
  const audio = Buffer.concat([id3, xing, frame(1), frame(2)]);
  assert.ok(bareMp3(audio).equals(Buffer.concat([frame(1), frame(2)])));
  const asked = [];
  const fetch = async (url, init) => { asked.push(JSON.parse(init.body)); assert.match(init.headers.authorization, /^Bearer t0k/); return { ok:true, status:200, json:async () => ({ audioContent:audio.toString('base64') }) }; };
  const speak = createVoice({ fetch, token:async () => 't0k' });
  const out = await speak([{ who:'hubert', text:'Hi' }, { who:'mack', text:'Yo' }]);
  assert.deepEqual(asked.map(a => a.voice.name), ['en-US-Chirp3-HD-Charon', 'en-US-Chirp3-HD-Puck']);
  assert.equal(asked[0].audioConfig.audioEncoding, 'MP3'); assert.equal(out.length, 192 * 2);
  const off = createVoice({ token:async () => 't', fetch:async () => ({ ok:false, status:403, json:async () => ({ error:{ status:'PERMISSION_DENIED', message:'Cloud Text-to-Speech API has not been used in project 1 before or it is disabled.' } }) }) });
  await assert.rejects(off([{ who:'mia', text:'x' }]), error => error.message === ENABLE_TTS);
  const down = createVoice({ token:async () => 't', fetch:async () => ({ ok:false, status:500, json:async () => ({}) }) });
  await assert.rejects(down([{ who:'mia', text:'x' }]), /didn’t answer \(500\)/);
});

test('the player’s words: who made it, how long, and following along', () => {
  assert.match(radioMeta(null), /isn’t made yet/);
  assert.equal(radioMeta({ source:'claude', madeAt:new Date(2026, 10, 16, 5, 52).toISOString(), minutes:4, voiced:true }), 'Written by Claude at 5:52 AM · about 4 minutes');
  assert.match(radioMeta({ source:'template', madeAt:new Date(2026, 10, 16, 6, 40).toISOString(), minutes:1, voiced:false }), /^Quick version, made at 6:40 AM · about 1 minute · read by your phone’s voice$/);
  assert.deepEqual(lineStarts([{ text:'aaaa' }, { text:'bbbb' }]), [0, 0.5]);
  const show = { lines:[{ who:'hubert', text:'Hello <there>' }, { who:'mack', text:'Hi' }] };
  const html = radioPanelHTML({ show, current:1, duration:125, time:5 });
  assert.match(html, /Hello &lt;there&gt;/); assert.match(html, /class="is-now" data-radio-line="1"/); assert.match(html, /0:05 \/ 2:05/);
  assert.match(radioPanelHTML({ show, phoneVoice:true }), /Keep the screen on/);
  assert.match(radioSettingsHTML({ key:{ exists:false } }), /Make Claude’s writer key/);
  const shown = radioSettingsHTML({ key:{ exists:true, createdAt:new Date().toISOString() } }, { key:'hhr_abc' });
  assert.match(shown, /hhr_abc/); assert.match(shown, /never into a chat/);
});
