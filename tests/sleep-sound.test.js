import test from 'node:test';
import assert from 'node:assert/strict';
const { createSleepSound, plan, cleanSettings, playingHush, sameSleep } = await import('../functions/sleep-sound.js');
const { streamResponse, playlist, timestampTag, pieceIndex, hushInfo, PIECE_SECONDS } = await import('../functions/sleep-stream.js');

function fakeDb() {
  const store = new Map();
  const ref = path => ({ path,
    async get() { return { exists:store.has(path), data:() => structuredClone(store.get(path)) }; },
    // Like Firestore: no options replaces the document; merge / mergeFields keep the other fields.
    async set(value, opts) { store.set(path, opts?.merge || opts?.mergeFields ? { ...(store.get(path) || {}), ...structuredClone(value) } : structuredClone(value)); } });
  return { store, doc:ref, async runTransaction(fn) { return fn({ get:r => r.get(), set:(r, v, o) => r.set(v, o) }); } };
}
// A small Sonos household: Nursery alone, Kitchen + Living Room grouped and playing music.
// Like Sonos, a group's ID changes when its speakers do, and a speaker taken out of a group
// it led leaves the rest led by another speaker.
function fakeSonos() {
  const calls = [], volumes = { nursery:12, kitchen:35, living:30 };
  let groups = [{ id:'g-nursery', coordinatorId:'nursery', playerIds:['nursery'] }, { id:'g-kitchen', coordinatorId:'kitchen', playerIds:['kitchen', 'living'] }], seq = 0;
  let players = [{ id:'nursery', name:'Nursery' }, { id:'kitchen', name:'Kitchen' }, { id:'living', name:'Living Room' }];
  const without = ids => groups.map(g => { const left = g.playerIds.filter(id => !ids.includes(id)); return left.length === g.playerIds.length ? g : { id:`${g.id}~${++seq}`, coordinatorId:left.includes(g.coordinatorId) ? g.coordinatorId : left[0], playerIds:left }; }).filter(g => g.playerIds.length);
  let playing = null; const byGroup = {}, states = {}; // byGroup: what one group shows instead; states: a group's playback state
  const api = async (path, { method = 'GET', body } = {}) => {
    calls.push([method, path, body]);
    if (path === '/households') return { households:[{ id:'hh1' }] };
    if (path === '/households/hh1/groups') return { groups, players };
    let m;
    if ((m = /^\/players\/(\w+)\/playerVolume$/.exec(path))) { if (method === 'POST') { volumes[m[1]] = body.volume; return {}; } return { volume:volumes[m[1]], muted:false, fixed:false }; }
    if (path === '/households/hh1/groups/createGroup') {
      const ids = body.playerIds; groups = [...without(ids), { id:`g-${ids.join('+')}`, coordinatorId:ids[0], playerIds:ids }];
      return { group:groups.at(-1) };
    }
    // setGroupMembers keeps the group's leader and gives the group a new ID.
    if ((m = /^\/groups\/(.+)\/groups\/setGroupMembers$/.exec(path))) {
      const group = groups.find(g => g.id === decodeURIComponent(m[1]));
      if (!group) throw Object.assign(new Error('Your speakers were regrouped. Refresh the page.'), { code:'aborted', status:410, sonosCode:'ERROR_RESOURCE_GONE' });
      const ids = body.playerIds, lead = group.coordinatorId;
      groups = [...without([...ids, ...group.playerIds]), { id:`${lead}:${++seq}`, coordinatorId:lead, playerIds:[lead, ...ids.filter(id => id !== lead)] }];
      return {};
    }
    if ((m = /^\/groups\/(.+)\/playbackSession$/.exec(path))) return { sessionId:`s-${decodeURIComponent(m[1])}`, sessionCreated:true };
    if ((m = /^\/playbackSessions\/(.+)\/playbackSession\/loadStreamUrl$/.exec(path))) { playing = { name:body.stationMetadata.name, url:body.streamUrl }; return {}; }
    if ((m = /^\/groups\/(.+)\/playbackMetadata$/.exec(path)) && byGroup[decodeURIComponent(m[1])]) return byGroup[decodeURIComponent(m[1])];
    if (/\/playbackMetadata$/.test(path)) return playing ? { container:{ name:playing.name, type:'station' }, currentItem:{ track:{ name:playing.name, mediaUrl:playing.url } } } : {};
    if (/\/playback\/pause$/.test(path)) { playing = null; return {}; }
    if ((m = /^\/groups\/(.+)\/playback$/.exec(path)) && method === 'GET') return { playbackState:states[decodeURIComponent(m[1])] || (playing ? 'PLAYBACK_STATE_PLAYING' : 'PLAYBACK_STATE_IDLE') };
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { api, calls, volumes, groups:() => groups, setPlaying:p => { playing = p; }, setGroups:g => { groups = g; }, setPlayers:p => { players = p; }, showOn:(id, meta) => { byGroup[id] = meta; }, setState:(id, state) => { states[id] = state; } };
}
const T0 = Date.parse('2026-12-02T19:30:00-05:00');

test('Hush plays on every speaker as one group, at the chosen volume, and stopping puts things back', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  const status = await sound.status();
  assert.deepEqual(status.speakers.map(s => s.name), ['Kitchen', 'Living Room', 'Nursery']);
  assert.deepEqual(status.settings, { auto:true, volume:20, players:null }, 'automatic, volume 20, every speaker by default');
  const started = await sound.start({ by:'manual' });
  assert.equal(started.started, true); assert.equal(started.state.speakers, 3);
  assert.deepEqual(sonos.groups().map(g => g.playerIds), [['nursery', 'kitchen', 'living']], 'one group of all three');
  assert.deepEqual(sonos.volumes, { nursery:20, kitchen:20, living:20 });
  const load = sonos.calls.find(c => c[1].endsWith('/loadStreamUrl'));
  assert.equal(load[2].streamUrl, `https://fn.example/sleepStream/${Math.floor(T0 / 1000)}/live.m3u8`);
  assert.equal(load[2].playOnCompletion, true);
  const session = sonos.calls.find(c => c[1].endsWith('/playbackSession'));
  assert.match(session[2].appId, /^com\.hubertshouse\./);
  assert.equal((await sound.start()).already, true, 'a second start is ignored');
  t += 3 * 3600000;
  const stopped = await sound.stop({ by:'manual' });
  assert.equal(stopped.stopped, true); assert.equal(stopped.state.playing, false);
  assert.ok(sonos.calls.some(c => c[1].endsWith('/playback/pause')));
  assert.deepEqual(sonos.groups().map(g => g.playerIds).sort(), [['kitchen', 'living'], ['nursery']], 'the groups as they were');
  assert.deepEqual(sonos.volumes, { nursery:12, kitchen:35, living:30 }, 'the volumes as they were');
});

test('only the chosen speakers, and stopping leaves music alone if someone took over the speakers', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  await sound.saveSettings({ players:['nursery', 'nope!'], volume:500, auto:false });
  assert.deepEqual((await sound.read()).settings, { auto:false, volume:60, players:['nursery'] }, 'cleaned: bad ids dropped, volume capped');
  await sound.start();
  assert.deepEqual(sonos.groups().find(g => g.playerIds.includes('nursery')).playerIds, ['nursery']);
  assert.equal(sonos.volumes.kitchen, 35, 'the kitchen is untouched');
  sonos.setPlaying({ name:'Morning Jazz', url:'https://radio.example/jazz' });
  const before = sonos.calls.length; await sound.stop();
  assert.ok(!sonos.calls.slice(before).some(c => c[1].endsWith('/pause')), 'not paused: that is someone’s music now');
  assert.equal((await sound.read()).state.playing, false);
});

test('the volume is set after the stream loads, and moving the slider while Hush plays turns the speakers right away', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  await sound.start();
  const load = sonos.calls.findIndex(c => c[1].endsWith('/loadStreamUrl'));
  assert.deepEqual(sonos.calls.slice(load + 1).filter(c => c[0] === 'POST' && c[1].endsWith('/playerVolume')).map(c => c[2].volume), [20, 20, 20], 'again after loading, on every speaker');
  const saved = await sound.saveSettings({ volume:34 });
  assert.equal(saved.volumeSet, true); assert.equal(saved.settings.volume, 34); assert.equal(saved.state.volume, 34);
  assert.deepEqual(sonos.volumes, { nursery:34, kitchen:34, living:34 });
  const before = sonos.calls.length; await sound.saveSettings({ volume:34, auto:false });
  assert.ok(!sonos.calls.slice(before).some(c => c[0] === 'POST'), 'same volume: nothing sent');
  await sound.stop();
  assert.deepEqual(sonos.volumes, { nursery:12, kitchen:35, living:30 }, 'still put back how they were');
  const quiet = await sound.saveSettings({ volume:15 });
  assert.equal(quiet.volumeSet, false, 'not playing: saved for next time'); assert.deepEqual(sonos.volumes, { nursery:12, kitchen:35, living:30 });
});

test('Today’s quieter/louder change only the volume, keep the other settings, and turn the playing speakers', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  await sound.saveSettings({ players:['nursery'], auto:false, volume:20 });
  const off = await sound.changeVolume(30);
  assert.deepEqual(off.settings, { auto:false, volume:30, players:['nursery'] }, 'nothing else changes'); assert.equal(off.volumeSet, false);
  await sound.start();
  const on = await sound.changeVolume(15);
  assert.equal(on.volumeSet, true); assert.equal(on.state.volume, 15); assert.equal(sonos.volumes.nursery, 15);
  assert.equal((await sound.light()).volume, 15);
});

test('speakers that refuse their own volume get the group volume, and a refusal is shown', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let groupOk = true;
  const api = async (path, options = {}) => {
    if (options.method === 'POST' && path.endsWith('/playerVolume')) throw new Error('nope');
    if (path.endsWith('/groupVolume')) { if (!groupOk) throw new Error('nope'); sonos.calls.push(['POST', path, options.body]); return {}; }
    return sonos.api(path, options);
  };
  const sound = createSleepSound({ db, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  await sound.start();
  assert.ok(sonos.calls.some(c => c[1].endsWith('/groupVolume') && c[2].volume === 20));
  assert.equal((await sound.read()).state.lastError, null);
  groupOk = false;
  await assert.rejects(sound.setVolume(40), /wouldn’t change the volume/);
  assert.equal((await sound.read()).state.volume, 20);
});

test('automatic: starts once per sleep, stops when she wakes, and a hand stop keeps it off for that sleep', () => {
  const on = cleanSettings({}), t = T0, timer = { active:true, uuid:'abc', start:new Date(t - 60000).toISOString() };
  assert.equal(plan(timer, on, { playing:false }, t), 'start');
  assert.equal(plan(timer, { ...on, auto:false }, { playing:false }, t), null, 'off');
  assert.equal(plan(timer, on, { playing:true, startedAt:t - 1000, timerId:'abc' }, t), null, 'already playing');
  assert.equal(plan(timer, on, { playing:false, timerId:'abc' }, t), null, 'already played for this sleep');
  assert.equal(plan(timer, on, { playing:false, skippedTimer:'abc' }, t), null, 'turned off by hand during this sleep');
  assert.equal(plan({ ...timer, uuid:'next' }, on, { playing:false, skippedTimer:'abc' }, t), 'start', 'the next sleep starts it again');
  assert.equal(plan(timer, on, { playing:false, failedAt:t - 60000 }, t), null, 'Sonos failed a minute ago');
  assert.equal(plan({ active:false }, on, { playing:true, startedAt:t - 3600000, timerId:'abc' }, t), 'stop', 'she woke');
  assert.equal(plan({ active:false }, on, { playing:true, startedAt:t - 3600000, timerId:null }, t), null, 'started by hand without a sleep: left on');
  assert.equal(plan({ active:false }, on, { playing:true, startedAt:t - 20 * 3600000, timerId:'abc' }, t), null, 'long over: the stream ended by itself');
  assert.equal(sameSleep({ uuid:'abc', start:new Date(t).toISOString() }, 'abc', t + 30000), true, 'seconds apart: the same sleep');
  assert.equal(sameSleep({ uuid:'abc', start:new Date(t).toISOString() }, 'abc', t - 3600000), false, 'an hour apart: another sleep');
});

test('a new sleep is new even when the Huckleberry app keeps the last timer’s id, or gives none', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  const nap = start => ({ active:true, uuid:'same-old-id', start:new Date(start).toISOString() });
  await sound.reconcile(nap(t - 60000));
  assert.equal((await sound.read()).state.playing, true, 'first nap');
  t += 40 * 60000; await sound.reconcile({ active:false, uuid:'same-old-id' });
  assert.equal((await sound.read()).state.playing, false, 'she woke');
  t += 2 * 3600000; await sound.reconcile(nap(t - 30000));
  assert.equal((await sound.read()).state.playing, true, 'the next nap, same id, later start: plays');
  await sound.stop();                                                                       // stopped by hand
  t += 5 * 60000; await sound.reconcile(nap(t - 5 * 60000 - 30000));
  assert.equal((await sound.read()).state.playing, false, 'same nap after a hand stop: stays off');
  assert.equal((await sound.read()).seen.why, 'skipped', 'and says why');
  t += 3 * 3600000; await sound.reconcile({ active:false, uuid:'same-old-id' });
  assert.equal((await sound.read()).seen.why, 'awake');
  await sound.reconcile({ active:true, uuid:'', start:new Date(t).toISOString() });
  assert.equal((await sound.read()).state.playing, true, 'no id at all: the start time is enough');
});

test('Play now during a sleep belongs to that sleep, so it stops when she wakes', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  await sound.saveSettings({ auto:false });
  await sound.reconcile({ active:true, uuid:'n1', start:new Date(t - 600000).toISOString() });
  assert.equal((await sound.read()).seen.why, 'manual');
  await sound.saveSettings({ auto:true });
  await sound.start({ by:'manual' });
  assert.equal((await sound.read()).state.timerId, 'n1');
  t += 3600000; await sound.reconcile({ active:false, uuid:'n1' });
  assert.equal((await sound.read()).state.playing, false);
  const light = await sound.light();
  assert.deepEqual(Object.keys(light.seen).sort(), ['active', 'at', 'why'], 'only what the card needs');
});

test('reconcile runs the plan against Sonos and never throws', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  await sound.reconcile({ active:true, uuid:'nap1', start:new Date(t).toISOString() });
  assert.equal((await sound.read()).state.playing, true);
  t += 45 * 60000; await sound.reconcile({ active:false });
  assert.equal((await sound.read()).state.playing, false);
  await sound.reconcile({ active:true, uuid:'nap1', start:new Date(T0).toISOString() });
  assert.equal((await sound.read()).state.playing, false, 'the same sleep never restarts it');
  const broken = createSleepSound({ db:fakeDb(), sonos:async () => { throw new Error('Connect Sonos first'); }, streamBase:'x', now:() => t });
  assert.equal(await broken.reconcile({ active:true, uuid:'n2' }), null);
  assert.match((await broken.read()).state.lastError, /Connect Sonos/);
  assert.equal(playingHush({ container:{ name:'Hush · Hubert’s House' } }), true);
  assert.equal(playingHush({ container:{ name:'Morning Jazz' }, currentItem:{ track:{ name:'So What' } } }), false);
});

test('music put on the Sonos, even paused, replaces Hush: Play and the next sleep start it again, and that sleep doesn’t', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  const loads = () => sonos.calls.filter(c => c[1].endsWith('/loadStreamUrl')).length, looks = () => sonos.calls.filter(c => c[1].endsWith('/playbackMetadata')).length;
  const jazz = { name:'Morning Jazz', url:'https://radio.example/jazz' };
  // Played by hand in the evening, then someone puts music on and pauses it.
  await sound.start({ by:'manual' }); assert.equal(loads(), 1);
  t += 40 * 60000; sonos.setPlaying(jazz);
  const again = await sound.start({ by:'manual' });
  assert.equal(again.started, true, 'Play starts Hush again instead of saying it’s already playing'); assert.equal(loads(), 2);
  assert.equal((await sound.read()).state.stoppedBy, undefined, 'a fresh state for the new start');
  await sound.stop({ by:'manual' });
  // A nap starts Hush; music replaces it during that nap.
  t += 3600000; const nap = { active:true, uuid:'nap1', start:new Date(t).toISOString() };
  await sound.reconcile(nap); assert.equal(loads(), 3); assert.equal((await sound.read()).state.playing, true);
  t += 60000; let before = looks(); await sound.reconcile(nap);
  assert.equal(looks(), before + 1, 'while it plays, the watch looks at the speakers');
  t += 30000; before = looks(); await sound.reconcile(nap);
  assert.equal(looks(), before, 'at most every 100 seconds');
  t += 5 * 60000; sonos.setPlaying(jazz); await sound.reconcile(nap);
  const state = (await sound.read()).state;
  assert.equal(state.playing, false, 'Hush counts as stopped once music replaced it'); assert.equal(state.stoppedBy, 'replaced');
  assert.equal(loads(), 3, 'that nap doesn’t take the speakers back from the music');
  const light = await sound.light();
  assert.equal(light.state.playing, false, 'Today’s button goes back to Play'); assert.equal(light.state.replaced, true);
  before = sonos.calls.length; t += 5 * 60000; await sound.reconcile({ active:false, uuid:'nap1' });
  assert.ok(!sonos.calls.slice(before).some(c => c[1].endsWith('/pause') || c[1].endsWith('/playerVolume')), 'waking leaves the music alone');
  t += 3600000; await sound.reconcile({ active:true, uuid:'nap2', start:new Date(t).toISOString() });
  assert.equal(loads(), 4, 'the next sleep starts Hush again'); assert.equal((await sound.read()).state.playing, true);
});
test('music on only some of the speakers leaves Hush playing on the rest', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  await sound.start({ by:'manual' });
  // The kitchen is taken out of the Hush group for music; the others still play Hush.
  sonos.setGroups([{ id:'g-nursery+kitchen+living', coordinatorId:'nursery', playerIds:['nursery', 'living'] }, { id:'g-k2', coordinatorId:'kitchen', playerIds:['kitchen'] }]);
  sonos.showOn('g-k2', { container:{ name:'Morning Jazz' }, currentItem:{ track:{ name:'So What', mediaUrl:'https://radio.example/jazz' } } });
  t += 5 * 60000;
  assert.equal((await sound.start({ by:'manual' })).already, true, 'Hush still plays in the nursery');
  await sound.reconcile({ active:false, uuid:'x' });
  assert.equal((await sound.read()).state.playing, true);
});

test('Hush paused on the Sonos, or stopped by the speakers, counts as off: Today says so and Play starts it again', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  const loads = () => sonos.calls.filter(c => c[1].endsWith('/loadStreamUrl')).length;
  await sound.start({ by:'manual' });
  const group = sonos.groups().at(-1).id;
  t += 2 * 60000;
  assert.equal((await sound.light()).state.playing, true, 'still playing Hush: still on');
  // Someone pauses it in the Sonos app (the queue still shows Hush).
  sonos.setState(group, 'PLAYBACK_STATE_PAUSED'); t += 30000;
  assert.equal((await sound.light()).state.playing, true, 'Today looks at most every 100 seconds');
  t += 90000;
  let light = await sound.light();
  assert.equal(light.state.playing, false, 'paused: Today shows Hush off'); assert.equal(light.state.stoppedBy, 'paused');
  const before = sonos.calls.length;
  assert.equal((await sound.stop({ by:'manual' })).stopped, false);
  assert.ok(!sonos.calls.slice(before).some(c => c[0] === 'POST'), 'nothing to stop on the speakers');
  sonos.setState(group, undefined);
  assert.equal((await sound.start({ by:'manual' })).started, true); assert.equal(loads(), 2);
  // The speakers give up on the stream (idle). Play notices at once, without waiting for the watch.
  const again = sonos.groups().at(-1).id; t += 5 * 60000; sonos.setState(again, 'PLAYBACK_STATE_IDLE');
  assert.equal((await sound.start({ by:'manual' })).started, true, 'Play starts it again instead of saying it’s already playing'); assert.equal(loads(), 3);
  sonos.setState(again, undefined);
  // Music on some speakers and the Hush group paused: off too.
  t += 5 * 60000; sonos.setState(sonos.groups().at(-1).id, 'PLAYBACK_STATE_IDLE'); await sound.check(t);
  assert.equal((await sound.read()).state.stoppedBy, 'idle');
});

test('starting Hush keeps the saved settings (volume, speakers, automatic)', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  await sound.saveSettings({ players:['nursery'], auto:false, volume:22 });
  await sound.start({ by:'manual' });
  assert.equal(sonos.volumes.nursery, 22);
  assert.deepEqual((await sound.read()).settings, { auto:false, volume:22, players:['nursery'] }, 'still 22 after it starts');
  t += 3600000; await sound.stop(); t += 3600000; await sound.start();
  assert.equal(sonos.volumes.nursery, 22, 'and the next start is at 22 too');
});

test('a volume changed on the Sonos while Hush plays is kept for next time, and Today shows it', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t, wait:async () => {} });
  await sound.saveSettings({ players:['nursery', 'kitchen'], auto:true, volume:20 });
  await sound.start({ by:'manual' });
  assert.deepEqual([sonos.volumes.nursery, sonos.volumes.kitchen], [20, 20]);
  // Turned up to 22 in the Sonos app (both speakers), then the watch looks.
  sonos.volumes.nursery = 22; sonos.volumes.kitchen = 22; t += 2 * 60000; await sound.check(t);
  let light = await sound.light();
  assert.equal(light.state.volume, 22, 'Today’s Hush panel shows 22'); assert.equal(light.volume, 22, 'and 22 is the Hush volume now');
  assert.deepEqual((await sound.read()).settings, { auto:true, volume:22, players:['nursery', 'kitchen'] }, 'nothing else changes');
  // Speakers that disagree (one turned on its own) don't change it.
  sonos.volumes.kitchen = 30; t += 2 * 60000; await sound.check(t);
  assert.equal((await sound.read()).settings.volume, 22);
  // Turned to 24 just before stopping: the stop keeps it too, and fades from there.
  sonos.volumes.kitchen = 24; sonos.volumes.nursery = 24; t += 30000;
  const from = sonos.calls.length; await sound.stop({ by:'manual' });
  assert.equal((await sound.read()).settings.volume, 24);
  const fade = sonos.calls.slice(from).filter(c => c[0] === 'POST' && c[1].endsWith('/playerVolume')).map(c => c[2].volume);
  assert.deepEqual(fade.slice(0, 4), [14, 14, 7, 7], 'the step down starts from 24');
  t += 3600000; await sound.start({ by:'manual' });
  assert.deepEqual([sonos.volumes.nursery, sonos.volumes.kitchen], [24, 24], 'the next start is at 24');
});

test('the stream: a live window that starts with the fade-in, then the cycle forever, with continuous timestamps', () => {
  const start = Math.floor(T0 / 1000);
  const first = playlist(start, T0);
  assert.match(first, /^#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:15\n#EXT-X-MEDIA-SEQUENCE:0\n/);
  assert.deepEqual(first.match(/^\d+\.aac$/gm), ['0.aac', '1.aac', '2.aac'], 'three pieces at the start, so players begin at the fade-in');
  assert.doesNotMatch(first, /ENDLIST/, 'live: it never ends by itself');
  const later = playlist(start, T0 + 3600000);
  const n = Math.floor(3600 / PIECE_SECONDS) + 2;
  assert.deepEqual(later.match(/^\d+\.aac$/gm), [n - 5, n - 4, n - 3, n - 2, n - 1, n].map(k => `${k}.aac`));
  assert.equal(pieceIndex(0), 0); assert.equal(pieceIndex(1), 1); assert.equal(pieceIndex(2), 2);
  assert.equal(pieceIndex(2 + hushInfo.cycle), 2, 'after the cycle it wraps to its start, not the fade-in');
  const tag = timestampTag(3), pts = tag.readBigUInt64BE(tag.length - 8);
  assert.equal(tag.subarray(0, 3).toString(), 'ID3'); assert.equal(tag.length, 73);
  assert.equal(pts, 3n * BigInt(hushInfo.pieceFrames * hushInfo.frameSamples * 90000 / hushInfo.sampleRate));
  const piece = streamResponse(`/${start}/2.aac`, T0);
  assert.equal(piece.status, 200); assert.equal(piece.type, 'audio/aac');
  assert.equal(piece.body[73], 0xff, 'AAC (ADTS) follows the tag');
  assert.equal(streamResponse(`/sleepStream/${start}/live.m3u8`, T0).status, 200, 'with or without the function name');
  assert.equal(streamResponse(`/${start}/40.aac`, T0).status, 404, 'not ahead of time');
  assert.equal(streamResponse(`/${start}/live.m3u8`, T0 + 17 * 3600000).status, 404, 'ends after 16 hours');
  assert.equal(streamResponse('/../secrets', T0).status, 404);
});

test('a Sonos hiccup at the start (late answer, no speakers listed for a moment) is tried again before it gives up', async () => {
  const db = fakeDb(), sonos = fakeSonos(), waits = []; let hiccups = 1, empty = 1;
  const late = Object.assign(new Error('Sonos didn’t answer (503). Are the speakers online?'), { code:'unavailable' });
  const api = async (path, options = {}) => {
    if (path === '/households/hh1/groups' && empty > 0) { empty--; return { groups:[], players:[] }; }
    if (path.endsWith('/playbackSession') && hiccups > 0) { hiccups--; throw late; }
    return sonos.api(path, options);
  };
  const sound = createSleepSound({ db, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async ms => { waits.push(ms); } });
  const started = await sound.start({ by:'auto' });
  assert.equal(started.started, true, 'no speakers listed, then a 503, then it plays');
  assert.deepEqual(waits, [2000, 5000]);
  assert.deepEqual((await sound.read()).state.before.volumes, { nursery:12, kitchen:35, living:30 }, 'how things were comes from before Hush touched them');
  await sound.stop();
  assert.deepEqual(sonos.volumes, { nursery:12, kitchen:35, living:30 });

  const down = createSleepSound({ db:fakeDb(), sonos:async () => async () => { throw late; }, streamBase:'x', now:() => T0, wait:async ms => { waits.push(ms); } });
  waits.length = 0;
  await assert.rejects(down.start(), /Are the speakers online/);
  assert.deepEqual(waits, [2000, 5000], 'three tries, then it gives up');
  assert.match((await down.read()).state.lastError, /503/);
  const signedOut = createSleepSound({ db:fakeDb(), sonos:async () => async () => { throw Object.assign(new Error('Sonos signed this house out.'), { code:'unauthenticated' }); }, streamBase:'x', now:() => T0, wait:async ms => { waits.push(ms); } });
  waits.length = 0;
  await assert.rejects(signedOut.start(), /signed this house out/);
  assert.deepEqual(waits, [], 'signed out: no point trying again');
  assert.equal(plan({ active:true, uuid:'n', start:new Date(T0).toISOString() }, cleanSettings({}), { playing:false, failedAt:T0 - 2 * 60000 }, T0), 'start', 'the 2-minute check tries again on its next run');
});

// Sonos answering for a group that changed or is gone (smart-home.js turns 404/410 into this).
const goneError = (sonosCode = null, status = 410) => Object.assign(new Error(`Your speakers were regrouped${sonosCode ? ` (${sonosCode})` : ''}. Refresh the page.`), { code:'aborted', status, sonosCode });
const ALL = ['nursery', 'kitchen', 'living'];

test('Sonos finishing the group late: Hush waits for the finished group and starts on it', async () => {
  const db = fakeDb(), sonos = fakeSonos(), waits = []; let pending = 0;
  const api = async (path, options = {}) => {
    // Sonos answers OK to adding the speakers while it's still doing it…
    if (path.endsWith('/setGroupMembers')) { pending = 2; return {}; }
    // …and the finished group, with a new ID, is listed a moment later.
    if (path === '/households/hh1/groups' && pending > 0 && --pending === 0) sonos.setGroups([{ id:'g-all:2', coordinatorId:'nursery', playerIds:ALL }]);
    const m = /^\/groups\/(.+)\/playbackSession$/.exec(path);
    if (m && !sonos.groups().some(g => g.id === decodeURIComponent(m[1]))) throw goneError();
    return sonos.api(path, options);
  };
  const sound = createSleepSound({ db, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async ms => { waits.push(ms); } });
  const started = await sound.start();
  assert.equal(started.started, true);
  assert.deepEqual(waits, [500], 'looked again after half a second, when the group was finished');
  assert.deepEqual(sonos.calls.filter(c => c[1].endsWith('/playbackSession')).map(c => c[1]), ['/groups/g-all%3A2/playbackSession'], 'started on the finished group, never the half-made one');
  const { state } = await sound.read();
  assert.equal(state.groupId, 'g-all:2'); assert.equal(state.lastError, null);
});

test('a group that changes as Hush starts (404 ERROR_GROUP_CHANGED) is found again and Hush starts there', async () => {
  const db = fakeDb(), sonos = fakeSonos(), waits = []; let changes = 1;
  const api = async (path, options = {}) => {
    if (path.endsWith('/playbackSession') && changes > 0) { changes--; sonos.setGroups([{ id:'g-all:3', coordinatorId:'nursery', playerIds:ALL }]); throw goneError('ERROR_GROUP_CHANGED', 404); }
    return sonos.api(path, options);
  };
  const sound = createSleepSound({ db, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async ms => { waits.push(ms); } });
  assert.equal((await sound.start()).started, true);
  assert.deepEqual(waits, [500], 'no full retry: just a look at the group again');
  assert.equal((await sound.read()).state.groupId, 'g-all:3');
  assert.equal(sonos.calls.filter(c => /\/(createGroup|setGroupMembers)$/.test(c[1])).length, 1, 'grouped once');
  assert.ok(sonos.calls.some(c => c[1] === '/playbackSessions/s-g-all%3A3/playbackSession/loadStreamUrl'));
});

test('speakers already grouped as chosen are not regrouped, and a speaker that won’t join still gets Hush on the rest', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  sonos.setGroups([{ id:'g-all', coordinatorId:'kitchen', playerIds:['kitchen', 'living', 'nursery'] }]);
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  assert.equal((await sound.start()).started, true);
  assert.ok(!sonos.calls.some(c => c[1].endsWith('/createGroup')), 'already one group of these speakers');
  assert.equal((await sound.read()).state.groupId, 'g-all');

  const db2 = fakeDb(), stubborn = fakeSonos(), waits = [];
  const api = async (path, options = {}) => {
    if (path.endsWith('/setGroupMembers')) {   // the Living Room never joins
      stubborn.setGroups([{ id:'g-two', coordinatorId:'nursery', playerIds:['nursery', 'kitchen'] }, { id:'g-living', coordinatorId:'living', playerIds:['living'] }]);
      return {};
    }
    return stubborn.api(path, options);
  };
  const partial = createSleepSound({ db:db2, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async ms => { waits.push(ms); } });
  assert.equal((await partial.start()).started, true);
  assert.deepEqual(waits, [500, 1000, 1500, 3000], 'gave Sonos about six seconds');
  const { state } = await partial.read();
  assert.equal(state.groupId, 'g-two'); assert.equal(state.playing, true);
  assert.equal(state.lastError, null); assert.equal(state.note, 'Sonos put 2 of 3 speakers in the group.', 'Settings says so while it plays');
});

test('a group Sonos keeps changing ends with a clear message, not “refresh the page”', async () => {
  const sonos = fakeSonos(), waits = [];
  const api = async (path, options = {}) => { if (path.endsWith('/playbackSession')) throw goneError('ERROR_GROUP_CHANGED', 404); return sonos.api(path, options); };
  const sound = createSleepSound({ db:fakeDb(), sonos:async () => api, streamBase:'x', now:() => T0, wait:async ms => { waits.push(ms); } });
  await assert.rejects(sound.start(), error => error.code === 'unavailable' && error.message === 'Sonos kept changing the speaker group (ERROR_GROUP_CHANGED), so Hush didn’t start. Try Play now again in a minute.');
  assert.ok(waits.includes(2000) && waits.includes(5000), 'still three tries in all');
  assert.match((await sound.read()).state.lastError, /kept changing the speaker group/);
  const refused = async (path, options = {}) => { if (path.endsWith('/loadStreamUrl')) throw goneError('ERROR_UNSUPPORTED_NAMESPACE', 404); return fakeSonos().api(path, options); };
  const other = createSleepSound({ db:fakeDb(), sonos:async () => refused, streamBase:'x', now:() => T0, wait:async () => {} });
  await assert.rejects(other.start(), /Sonos wouldn’t start Hush \(404, ERROR_UNSUPPORTED_NAMESPACE\)/);
});

// The Living Room is a TV soundbar (Sonos lists HT_PLAYBACK among its capabilities).
const WITH_TV = [{ id:'living', name:'Living Room', capabilities:['PLAYBACK', 'HT_PLAYBACK'] }, { id:'kitchen', name:'Kitchen', capabilities:['PLAYBACK'] }, { id:'nursery', name:'Nursery', capabilities:['PLAYBACK'] }];

test('a regular speaker leads the Hush group, never the TV soundbar, even when the soundbar leads the speakers’ group now', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  sonos.setPlayers(WITH_TV);
  sonos.setGroups([{ id:'g-tv', coordinatorId:'living', playerIds:['living', 'kitchen'] }, { id:'g-nursery', coordinatorId:'nursery', playerIds:['nursery'] }]);
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  assert.equal((await sound.start()).started, true);
  const hush = sonos.groups().find(g => g.playerIds.length === 3);
  assert.equal(hush.coordinatorId, 'kitchen', 'the Kitchen leads: Hush’s session isn’t on the soundbar');
  assert.deepEqual(sonos.calls.filter(c => c[0] === 'POST' && /createGroup|setGroupMembers/.test(c[1])).map(c => [c[1].split('/').pop(), c[2].playerIds]),
    [['createGroup', ['kitchen']], ['setGroupMembers', ['kitchen', 'living', 'nursery']]], 'the Kitchen out on its own, then the others added to its group');
  assert.ok(sonos.calls.some(c => c[1] === `/groups/${encodeURIComponent(hush.id)}/playbackSession`));
  const { state } = await sound.read();
  assert.equal(state.note, null); assert.deepEqual(state.playerIds, ['kitchen', 'living', 'nursery']);
});

test('a TV soundbar that’s playing (the TV) is left out, and after Sonos keeps dropping Hush every TV speaker is', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  sonos.setPlayers(WITH_TV);
  sonos.setGroups([{ id:'g-tv', coordinatorId:'living', playerIds:['living'], playbackState:'PLAYBACK_STATE_PLAYING' }, { id:'g-kitchen', coordinatorId:'kitchen', playerIds:['kitchen'] }, { id:'g-nursery', coordinatorId:'nursery', playerIds:['nursery'] }]);
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  assert.equal((await sound.start()).started, true);
  const { state } = await sound.read();
  assert.deepEqual(state.playerIds, ['kitchen', 'nursery'], 'the TV keeps playing in the Living Room');
  assert.equal(sonos.volumes.living, 30, 'its volume untouched');
  assert.equal(state.note, 'Living Room was left out: it was playing something (the TV?).');
  assert.deepEqual(state.before.groups.flatMap(g => g.playerIds).sort(), ['kitchen', 'nursery'], 'stopping won’t regroup the TV');

  // Sonos drops Hush whenever the soundbar is in the group (its TV turning on, say).
  const db2 = fakeDb(), evicting = fakeSonos(), waits = [];
  evicting.setPlayers(WITH_TV);
  const api = async (path, options = {}) => {
    const m = /^\/groups\/(.+)\/playbackSession$/.exec(path);
    if (m && evicting.groups().find(g => g.id === decodeURIComponent(m[1]))?.playerIds.includes('living')) throw goneError('ERROR_RESOURCE_GONE');
    return evicting.api(path, options);
  };
  const retried = createSleepSound({ db:db2, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async ms => { waits.push(ms); } });
  assert.equal((await retried.start()).started, true, 'it plays on the other speakers');
  assert.ok(waits.includes(2000), 'one full retry');
  const after = (await retried.read()).state;
  assert.deepEqual(after.playerIds, ['kitchen', 'nursery']);
  assert.equal(after.note, 'Living Room was left out: Sonos kept dropping Hush on TV speakers.');
});

test('a start that fails keeps what Sonos said at each step, for Settings', async () => {
  const sonos = fakeSonos();
  const api = async (path, options = {}) => { if (path.endsWith('/playbackSession')) throw goneError('ERROR_RESOURCE_GONE'); return sonos.api(path, options); };
  const sound = createSleepSound({ db:fakeDb(), sonos:async () => api, streamBase:'x', now:() => T0, wait:async () => {} });
  await assert.rejects(sound.start(), /ERROR_RESOURCE_GONE/);
  const { state } = await sound.status();
  const failed = state.trace.filter(step => !step.ok);
  assert.ok(failed.length >= 1);
  assert.deepEqual({ step:failed[0].step, on:failed[0].on, said:failed[0].said }, { step:'Start a session', on:'Nursery’s group', said:'410 ERROR_RESOURCE_GONE' });
  assert.ok(failed[0].times >= 3, 'the same answer each time, counted once');
  assert.ok(state.trace.some(step => step.ok && step.step === 'Add speakers to the group' && step.on === 'Nursery’s group'));
  assert.ok(state.trace.length <= 40);
  // A start that works afterwards keeps its own (all OK) steps, and Settings shows nothing.
  const fine = createSleepSound({ db:fakeDb(), sonos:async () => fakeSonos().api, streamBase:'x', now:() => T0, wait:async () => {} });
  await fine.start();
  assert.ok((await fine.read()).state.trace.every(step => step.ok));
});

test('stopping turns the speakers down without that becoming the Hush volume, even if Today asks at the same moment', async () => {
  const db = fakeDb(), sonos = fakeSonos(); let t = T0, inner = null;
  const sound = createSleepSound({ db, sonos:async () => sonos.api, streamBase:'https://fn.example/sleepStream', now:() => t,
    // Halfway down (60%), she wakes again in another tab and Today looks at the speakers.
    wait:async ms => { if (ms === 1500 && !inner) inner = (async () => { const second = await sound.stop({ by:'auto' }); await sound.check(t, { force:true }); return second; })(); } });
  await sound.start();
  t += 3600000;
  const first = await sound.stop({ by:'auto' }), second = await inner;
  assert.equal(first.stopped, true); assert.equal(second.stopped, true); assert.equal(second.state.playing, false);
  const { settings, state } = await sound.read();
  assert.equal(settings.volume, 20, 'not 12 (60% of 20) or 6 (30%)');
  assert.equal(state.playing, false); assert.equal(state.stopping, null);
  assert.equal(sonos.calls.filter(c => c[1].endsWith('/playback/pause')).length, 1, 'paused once');
  assert.deepEqual(sonos.volumes, { nursery:12, kitchen:35, living:30 }, 'put back how they were');
});

test('an account with an empty Sonos household listed first still finds the speakers', async () => {
  const db = fakeDb(), sonos = fakeSonos();
  const api = async (path, options = {}) => {
    if (path === '/households') return { households:[{ id:'old' }, { id:'hh1' }] };
    if (path === '/households/old/groups') return { groups:[], players:[] };
    return sonos.api(path, options);
  };
  const sound = createSleepSound({ db, sonos:async () => api, streamBase:'https://fn.example/sleepStream', now:() => T0, wait:async () => {} });
  assert.deepEqual((await sound.status()).speakers.map(s => s.name), ['Kitchen', 'Living Room', 'Nursery']);
  const started = await sound.start();
  assert.equal(started.state.speakers, 3);
  assert.equal((await sound.read()).state.household, 'hh1');
});
