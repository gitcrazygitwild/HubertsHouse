// Sleep sound: plays "Hush" (sleep-stream.js) on the household's Sonos speakers while
// Frankie sleeps, and stops it when she wakes.
//
// - Settings (server-only, privateSleepSound/home): play automatically, the volume, and
//   which speakers (none chosen = every speaker).
// - Start: note each speaker's group and volume, put the chosen speakers in one group (unless
//   they already are), wait until Sonos lists that group finished (it can answer before it is,
//   and the group's ID changes when it's done), set the volume, then load the stream on the
//   group as it is now (it fades in over 30 seconds by itself) and set the volume again,
//   since a new session can change it. If Sonos says the group changed as Hush starts, it's
//   found again and Hush starts there. A speaker that never joins is left out (Settings says
//   so). Sonos sometimes answers a moment late, or lists no speakers just then, so a start
//   that hits that waits and tries again (twice, a few seconds apart) before giving up.
// - TV speakers: Hush's session lives on the group's leader, and a soundbar (HT_PLAYBACK)
//   drops it the moment its TV plays. So a regular speaker leads (gather: it's taken out on its
//   own, then the others are added with setGroupMembers, which keeps the leader); a soundbar
//   that's playing something (the TV) is left out; and after Sonos keeps dropping Hush, the
//   retry leaves out every soundbar.
// - What Sonos said: each step of the last start (state.trace) shows in Settings after a
//   start fails, so a new refusal says exactly which step and which Sonos code.
// - Volume: changing it in Settings while Hush plays turns the speakers to it right away.
// - Stop: if Hush is still what's playing, turn it down in two steps, pause, and put the
//   groups and volumes back. If someone has since played something else, leave it alone.
//   One stop at a time (state.stopping), and the speaker check waits meanwhile, so the
//   turned-down volume never becomes the Hush volume.
// - Replaced or stopped: if someone puts music on the speakers (playing or paused), pauses
//   Hush in the Sonos app or on a speaker, or the speakers stop playing it, Hush counts as
//   stopped, so Play and the next sleep start it again. Checked when Play is pressed and,
//   while it plays, every couple of minutes (the watch job, and Today while it's open).
// - A volume changed on the Sonos while Hush plays becomes the Hush volume for next time.
// - Automatic: a sleep timer starting (in Hubert's House, Siri or the Huckleberry app)
//   starts it once per sleep; the timer stopping stops it. Turning it off by hand during a
//   sleep keeps it off for the rest of that sleep.
import { streamPath, streamName, MAX_HOURS } from './sleep-stream.js';

export class SleepSoundError extends Error { constructor(code, message) { super(message); this.code = code; } }
const fail = (code, message) => { throw new SleepSoundError(code, message); };
export const DEFAULT_SETTINGS = { auto:true, volume:20, players:null };
const APP = { appId:'com.hubertshouse.sleep', appContext:'household-home' };
const enc = encodeURIComponent;
const isId = value => typeof value === 'string' && /^[\w.:-]{1,64}$/.test(value);
// A hiccup worth trying again: Sonos busy or late, speakers regrouped or not listed for a moment.
export const RETRY_WAITS = [2000, 5000];
// Sonos said the group we named is gone or changed (404/410, smart-home.js's 'aborted').
const gone = error => error?.code === 'aborted';
// A home theater speaker (a soundbar): it drops whatever plays the moment its TV comes on.
const tvSpeaker = player => !!player?.capabilities?.includes?.('HT_PLAYBACK');
const same = (a = [], b = []) => a.length === b.length && b.every(id => a.includes(id));
// How long to give Sonos to finish putting the speakers in one group (about 6 s in all).
export const SETTLE_WAITS = [500, 1000, 1500, 3000];
export const passing = error => ['unavailable', 'aborted', 'deadline-exceeded', 'resource-exhausted', 'internal'].includes(error?.code) || ['TypeError', 'AbortError', 'TimeoutError'].includes(error?.name);

export function cleanSettings(input = {}) {
  const volume = Math.round(Number(input.volume ?? DEFAULT_SETTINGS.volume));
  const players = Array.isArray(input.players) ? [...new Set(input.players.filter(isId))].slice(0, 32) : null;
  return { auto:input.auto !== false, volume:Math.min(60, Math.max(5, Number.isFinite(volume) ? volume : DEFAULT_SETTINGS.volume)), players:players?.length ? players : null };
}
export const isPlaying = (state, now) => state?.playing === true && now - (state.startedAt || 0) < MAX_HOURS * 3600000;
// Is what's playing on the group still Hush? (Unknown counts as yes.)
export const playingHush = meta => !meta || !JSON.stringify(meta).match(/"(name|mediaUrl|objectId)"/) || /sleepStream|Hush/.test(JSON.stringify(meta));

// Is this timer the sleep we saved? The id alone isn't enough: the Huckleberry app may leave
// the last timer's id in place (or none) when it starts a new one. So the start time counts
// too, and a timer that started after `after` (when Hush started or was stopped) is a new sleep.
export function sameSleep(timer, id, start, after) {
  if (id == null || (timer.uuid || '') !== id) return false;
  const at = Date.parse(timer.start || '');
  if (!Number.isFinite(at)) return true;
  if (after && at > after + 60000) return false;
  return !start || Math.abs(at - start) < 120000;
}
const sleepOf = timer => ({ timerId:timer?.uuid || '', timerStart:Date.parse(timer?.start || '') || null });

// What the automatic mode should do for a sleep timer, given the saved state, and why.
export function decide(timer, settings, state, now) {
  if (!timer) return { action:null, why:null };
  const playing = isPlaying(state, now);
  if (!settings.auto) return { action:null, why:'manual' };
  if (timer.active) {
    if (playing) return { action:null, why:'playing' };
    if (!timer.uuid && !timer.start) return { action:null, why:'unknown' };
    if (sameSleep(timer, state?.skippedTimer, state?.skippedStart, state?.stoppedAt)) return { action:null, why:'skipped' };   // stopped by hand this sleep
    if (sameSleep(timer, state?.timerId, state?.timerStart, state?.startedAt)) return { action:null, why:'once' };              // once per sleep
    if (timer.start && now - Date.parse(timer.start) > 12 * 3600000) return { action:null, why:'old' };
    if (state?.failedAt && now - state.failedAt < 90000) return { action:null, why:'retry' };                 // Sonos failed just now; the 2-minute check tries again
    return { action:'start', why:'asleep' };
  }
  return playing && state.timerId != null ? { action:'stop', why:'awake' } : { action:null, why:'awake' }; // she woke: stop what a sleep started
}
export const plan = (timer, settings, state, now) => decide(timer, settings, state, now).action;

// db: Firestore; sonos(): resolves to call(path, { method, body }) for the Sonos Control API
// (smart-home.js); streamBase: the sleepStream function's URL.
export function createSleepSound({ db, sonos, streamBase, connected = async () => true, now = Date.now, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const ref = db.doc('privateSleepSound/home');
  async function read() { const data = (await ref.get()).data() || {}; return { settings:cleanSettings(data.settings || {}), state:data.state || { playing:false }, seen:data.seen || null }; }
  const save = state => ref.set({ state }, { merge:true });
  // The speakers right now. An account can have more than one Sonos household (the first
  // listed may be an old, empty one), so use the one with the chosen speakers.
  async function speakers(api, wanted = null) {
    const { households = [] } = await api('/households');
    const homes = households.map(h => h?.id).filter(Boolean);
    if (!homes.length) fail('failed-precondition', 'Sonos didn’t list any speakers for this account.');
    let first = null;
    for (const home of homes) {
      const { groups = [], players = [] } = await api(`/households/${enc(home)}/groups`);
      const chosen = wanted ? players.filter(p => wanted.includes(p.id)) : players;
      const found = { home, groups, players, chosen };
      if (chosen.length) return found;
      if (!first || (!first.players.length && players.length)) first = found;
    }
    return first;
  }
  // The group our speakers are in now, as Sonos lists it. createGroup can answer with a group
  // that isn't finished: an existing group it goes on adding the other speakers to, whose ID
  // changes when that's done, and a session started on the old ID is dropped or refused. So
  // look until one group holds every speaker (or give up and use the one holding the most,
  // the lead speaker's on a tie). first: wait before the first look too; ready: what counts
  // as done (default: one group holds them all).
  async function settle(api, home, ids, lead, { first = 0, ready = null } = {}) {
    const mine = g => g.playerIds?.filter(id => ids.includes(id)).length || 0;
    const done = ready || (g => mine(g) === ids.length);
    let best = null;
    for (const ms of [first, ...SETTLE_WAITS]) {
      if (ms) await wait(ms);
      const { groups = [] } = await api(`/households/${enc(home)}/groups`).catch(() => ({}));
      const top = groups.filter(mine).sort((a, b) => mine(b) - mine(a) || b.playerIds.includes(lead) - a.playerIds.includes(lead))[0];
      if (top && (!best || mine(top) >= mine(best))) best = top;
      if (best && done(best)) return best;
    }
    return best;
  }
  // Put the speakers in one group led by ids[0]. Hush's session lives on the group's leader,
  // and Sonos now builds createGroup on the biggest group already there and keeps its leader,
  // which can be a TV soundbar that drops Hush the moment the TV plays. So: take the lead
  // speaker out on its own if another speaker leads its group, then set its group's members
  // (the leader stays). createGroup as before if Sonos won't.
  async function gather(api, home, groups, ids) {
    const lead = ids[0], make = playerIds => api(`/households/${enc(home)}/groups/createGroup`, { method:'POST', body:{ playerIds } }).catch(error => { if (gone(error)) return {}; throw error; });
    let own = groups.find(g => g.playerIds?.includes(lead)) || null;
    if (own?.coordinatorId !== lead) { await make([lead]); own = await settle(api, home, [lead], lead, { ready:g => g.coordinatorId === lead }); }
    if (own?.coordinatorId === lead) {
      if (same(own.playerIds, ids)) return own;
      const set = await api(`/groups/${enc(own.id)}/groups/setGroupMembers`, { method:'POST', body:{ playerIds:ids } }).then(() => true, error => { if (error?.code === 'unauthenticated') throw error; return false; });
      if (set) { const group = await settle(api, home, ids, lead); if (group) return group; }
    }
    const made = await make(ids);
    return await settle(api, home, ids, lead) || made.group || null;
  }
  // What our speakers are at, when they agree (players with a fixed volume don't count).
  async function agreedVolume(api, ids) {
    const found = await Promise.all(ids.map(id => api(`/players/${enc(id)}/playerVolume`).catch(() => null)));
    const volumes = [...new Set(found.filter(v => v && !v.fixed && Number.isFinite(v.volume)).map(v => Math.round(v.volume)))];
    return volumes.length === 1 ? volumes[0] : null;
  }
  // What the speakers are doing with Hush right now. Music from the Sonos app, AirPlay or
  // Spotify takes the speakers without telling us, and so does a pause in the Sonos app or on
  // a speaker, or a stream the speakers gave up on. The saved "playing" would then keep Today
  // on "Hush on", answer Play with "already playing" and stop the next sleep from starting it.
  // gone: 'replaced' when every group with our speakers shows something else (playing or
  // paused), 'paused' or 'idle' when none of them is playing Hush, else null. Anything Sonos
  // doesn't answer counts as Hush playing. volume: what the speakers playing Hush are at.
  async function look(state, t, api = null) {
    const none = { gone:null, volume:null };
    if (!isPlaying(state, t) || t - (state.startedAt || 0) < 60000 || !state.household) return none;
    api = api || await sonos();
    const listing = await api(`/households/${enc(state.household)}/groups`).catch(() => null);
    const ids = state.playerIds || [], ours = (listing?.groups || []).filter(g => g.playerIds?.some(id => ids.includes(id)));
    if (!ours.length) return none;
    const groups = await Promise.all(ours.map(async g => {
      const [meta, playback] = await Promise.all([api(`/groups/${enc(g.id)}/playbackMetadata`).catch(() => null), api(`/groups/${enc(g.id)}/playback`).catch(() => null)]);
      const how = String(playback?.playbackState || '');
      return { g, other:!!meta && !playingHush(meta), paused:/PAUSED/.test(how), idle:/IDLE/.test(how) };
    }));
    if (groups.every(x => x.other)) return { gone:'replaced', volume:null };
    const hush = groups.filter(x => !x.other && !x.paused && !x.idle);
    if (!hush.length) return { gone:groups.some(x => !x.other && x.paused) ? 'paused' : 'idle', volume:null };
    return { gone:null, volume:await agreedVolume(api, hush.flatMap(x => x.g.playerIds.filter(id => ids.includes(id)))) };
  }
  const CHECK_GAP = 100000;                                  // look at the speakers at most every 100 s
  // A stop is turning the speakers down (to 60%, then 30%): what they're at isn't the Hush volume.
  const stopping = (state, t) => !!state.stopping && t - state.stopping < 60000;
  // While Hush plays: look at the speakers (at most every CHECK_GAP unless forced). Notes
  // when Hush was replaced or stopped, leaving the speakers alone, and keeps a volume changed
  // on the Sonos (for next time too). Only if Hush wasn't stopped or started again meanwhile.
  async function check(t = now(), { force = false } = {}) {
    const claimed = await db.runTransaction(async tx => {
      const state = (await tx.get(ref)).data()?.state || {};
      if (!isPlaying(state, t) || stopping(state, t) || (!force && t - (state.checkedAt || 0) < CHECK_GAP)) return null;
      tx.set(ref, { state:{ ...state, checkedAt:t } }, { merge:true }); return state;
    });
    if (!claimed) return;
    const seen = await look(claimed, t).catch(() => ({ gone:null, volume:null }));
    if (!seen.gone && seen.volume == null) return;
    await db.runTransaction(async tx => {
      const data = (await tx.get(ref)).data() || {}, state = data.state || {};
      if (!isPlaying(state, t) || stopping(state, t) || state.startedAt !== claimed.startedAt) return;
      if (seen.gone) tx.set(ref, { state:{ ...state, playing:false, starting:null, stoppedAt:t, stoppedBy:seen.gone, checkedAt:t } }, { merge:true });
      else if (seen.volume !== state.volume) tx.set(ref, { state:{ ...state, volume:seen.volume }, settings:cleanSettings({ ...(data.settings || {}), volume:seen.volume }) }, { merge:true });
    });
  }
  const publicSeen = seen => seen ? { at:seen.at, active:!!seen.active, why:seen.why || null } : null;
  const publicState = (state, t) => ({ playing:isPlaying(state, t), startedAt:state.startedAt || null, by:state.by || null, speakers:state.playerIds?.length || 0, volume:state.volume ?? null, lastError:state.lastError || null, note:state.note || null, trace:Array.isArray(state.trace) ? state.trace : [], stoppedAt:state.stoppedAt || null, stoppedBy:state.stoppedBy || null, replaced:state.stoppedBy === 'replaced' });
  // Every speaker in the group to this volume; if Sonos refuses them one by one, the group
  // volume instead. Returns how many speakers took it (players with a fixed volume never do).
  async function applyVolume(api, groupId, ids, volume) {
    const results = await Promise.all(ids.map(id => api(`/players/${enc(id)}/playerVolume`, { method:'POST', body:{ volume, muted:false } }).then(() => true, () => false)));
    const set = results.filter(Boolean).length;
    if (set || !groupId) return set;
    return api(`/groups/${enc(groupId)}/groupVolume`, { method:'POST', body:{ volume } }).then(() => ids.length, () => 0);
  }

  // timer: the sleep it plays for (stops when that sleep ends), or none for a plain manual start.
  async function start({ by = 'manual', timer = null } = {}) {
    const t = now();
    await check(t, { force:true }).catch(() => {});        // still playing, or did music or a pause replace it?
    // One start at a time, even if two phones ask at once.
    const claimed = await db.runTransaction(async tx => {
      const data = (await tx.get(ref)).data() || {}, state = data.state || {};
      if (isPlaying(state, t) || (state.starting && t - state.starting < 60000)) return false;
      tx.set(ref, { state:{ ...state, starting:t } }, { merge:true }); return true;
    });
    if (!claimed) return { started:false, already:true };
    const { settings, state, seen } = await read();
    // Started by hand while Frankie sleeps: treat it as that sleep's, so it stops when she wakes.
    if (!timer && seen?.active && t - seen.at < 10 * 60000) timer = seen;
    const sleep = timer ? sleepOf(timer) : { timerId:null, timerStart:null };
    let before = null, skipTV = false;                       // how the speakers were, from the first try that saw them
    // What Sonos was asked and said during this start (Settings → Hush, "What Sonos said").
    const trace = [], names = new Map(), leaders = new Map(), t0 = now();
    const nameOf = id => names.get(id) || 'a speaker';
    const whose = (path, body) => {
      const group = /^\/groups\/([^/]+)\//.exec(path)?.[1];
      if (group) { const id = decodeURIComponent(group); return `${nameOf(leaders.get(id) || id.split(':')[0])}’s group`; }
      const ids = body?.playerIds || [];
      return ids.length ? `${nameOf(ids[0])}${ids.length > 1 ? ` + ${ids.length - 1}` : ''}` : '';
    };
    const STEPS = [[/\/createGroup$/, 'Group speakers'], [/\/setGroupMembers$/, 'Add speakers to the group'], [/\/playbackSession$/, 'Start a session'], [/\/loadStreamUrl$/, 'Load Hush'], [/Volume$/, 'Set the volume'], [/\/groups$/, 'List speakers'], [/\/households$/, 'List homes']];
    const record = (path, options, error) => {
      if (!error && options.method !== 'POST') return;
      if (!error && /Volume$/.test(path)) return;                                   // a volume that took: nothing to say
      const step = STEPS.find(([pattern]) => pattern.test(path))?.[1] || 'Ask Sonos', on = whose(path, options.body);
      const said = error ? (error.sonosCode ? `${error.status || ''} ${error.sonosCode}`.trim() : String(error.message || 'no answer').slice(0, 90)) : 'OK';
      const last = trace.at(-1);
      if (last && last.step === step && last.on === on && last.said === said) { last.times = (last.times || 1) + 1; return; }
      if (trace.length < 40) trace.push({ step, on, said, ok:!error, at:Math.max(0, Math.round((now() - t0) / 100) / 10) });
    };
    const traced = api => async (path, options = {}) => {
      try {
        const answer = await api(path, options);
        for (const g of answer?.groups || []) leaders.set(g.id, g.coordinatorId);
        for (const p of answer?.players || []) names.set(p.id, String(p.name || 'Speaker').slice(0, 40));
        if (answer?.group?.id) leaders.set(answer.group.id, answer.group.coordinatorId);
        record(path, options);
        return answer;
      } catch (error) { record(path, options, error); throw error; }
    };
    const attempt = async () => {
      const api = traced(await sonos()), found = await speakers(api, settings.players), { home, groups } = found;
      if (!found.chosen.length) fail('unavailable', settings.players ? 'Sonos didn’t list the chosen speakers. Are they on? You can pick others in Settings.' : 'Sonos didn’t list any speakers. Are they on?');
      // A TV speaker that's playing something (the TV, most likely) is left out: grouping it
      // would cut off the TV, and Sonos drops Hush on it when the TV plays. After Sonos kept
      // dropping Hush, every TV speaker is left out.
      const playing = new Set(groups.filter(g => /PLAYING/.test(g.playbackState || '')).flatMap(g => g.playerIds || []));
      let leftOut = found.chosen.filter(p => tvSpeaker(p) && (skipTV || playing.has(p.id)));
      let chosen = found.chosen.filter(p => !leftOut.includes(p));
      if (!chosen.length) { chosen = found.chosen; leftOut = []; }
      // The lead speaker holds Hush's session: a regular speaker when there is one.
      const lead = chosen.find(p => !tvSpeaker(p)) || chosen[0];
      const ids = [lead.id, ...chosen.filter(p => p !== lead).map(p => p.id)];
      if (!before) {
        before = { groups:groups.filter(g => g.playerIds?.some(id => ids.includes(id))).map(g => ({ coordinatorId:g.coordinatorId, playerIds:g.playerIds.filter(id => ids.includes(id)) })), volumes:{} };
        await Promise.all(ids.map(async id => { const v = await api(`/players/${enc(id)}/playerVolume`).catch(() => null); if (Number.isFinite(v?.volume) && !v.fixed) before.volumes[id] = v.volume; }));
      }
      // Already one group of just these speakers, led by a regular speaker? Then don't regroup.
      const tvIds = new Set(found.chosen.filter(tvSpeaker).map(p => p.id));
      let group = groups.find(g => same(g.playerIds, ids) && (!tvIds.has(g.coordinatorId) || tvIds.has(lead.id))) || await gather(api, home, groups, ids);
      if (!group?.id) fail('unavailable', 'Sonos didn’t group the speakers. Try again.');
      await applyVolume(api, group.id, ids, settings.volume);
      const startedAt = now(), streamUrl = `${streamBase}/${streamPath(startedAt)}`;
      // Sonos answers for a group that changed meanwhile with "gone" (404/410): find the
      // group our speakers are in now and start it there instead.
      for (let n = 0; ; n++) {
        try {
          const { sessionId } = await api(`/groups/${enc(group.id)}/playbackSession`, { method:'POST', body:APP });
          if (!sessionId) fail('unavailable', 'Sonos didn’t start a session. Try again.');
          await api(`/playbackSessions/${enc(sessionId)}/playbackSession/loadStreamUrl`, { method:'POST', body:{ streamUrl, playOnCompletion:true, stationMetadata:{ name:streamName } } });
          break;
        } catch (error) {
          const fresh = n < 2 && gone(error) ? await settle(api, home, ids, lead.id, { first:SETTLE_WAITS[0] }) : null;
          if (!fresh?.id) throw error;
          group = fresh;
        }
      }
      const took = await applyVolume(api, group.id, ids, settings.volume);
      const joined = ids.filter(id => group.playerIds?.includes(id)).length;
      // How things were, for the speakers Hush has (a retry may have left a TV speaker out).
      const kept = { groups:before.groups.map(g => ({ ...g, playerIds:g.playerIds.filter(id => ids.includes(id)) })).filter(g => g.playerIds.length).map(g => ({ ...g, coordinatorId:g.playerIds.includes(g.coordinatorId) ? g.coordinatorId : g.playerIds[0] })),
        volumes:Object.fromEntries(Object.entries(before.volumes).filter(([id]) => ids.includes(id))) };
      const list = items => items.length < 3 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
      const notes = [
        leftOut.length ? `${list(leftOut.map(p => names.get(p.id) || p.name || 'A TV speaker'))} ${leftOut.length === 1 ? 'was' : 'were'} left out: ${skipTV ? 'Sonos kept dropping Hush on TV speakers' : `${leftOut.length === 1 ? 'it was' : 'they were'} playing something (the TV?)`}.` : '',
        joined < ids.length ? `Sonos put ${joined} of ${ids.length} speakers in the group.` : '',
        took ? '' : 'Sonos wouldn’t change the volume: use the Sonos app to set it.'].filter(Boolean);
      const next = { playing:true, startedAt, by, volume:settings.volume, ...sleep, skippedTimer:state.skippedTimer ?? null, skippedStart:state.skippedStart ?? null, household:home, groupId:group.id, playerIds:ids, before:kept, starting:null, failedAt:null,
        lastError:null, note:notes.join(' ') || null, trace };
      await ref.set({ state:next }, { mergeFields:['state'] });   // a fresh state; the settings and what the watch saw stay
      return { started:true, state:publicState(next, startedAt) };
    };
    try {
      for (let n = 0; ; n++) {
        try { return await attempt(); }
        catch (error) {
          if (n >= RETRY_WAITS.length || !passing(error)) throw error;
          if (gone(error)) skipTV = true;                        // Sonos dropped it: try without the TV speakers
          await wait(RETRY_WAITS[n]);
        }
      }
    } catch (failed) {
      // "Refresh the page" (the Devices page's advice for a group that's gone) doesn't help here.
      const code = failed?.sonosCode || '', other = code && !/GROUP|GONE/.test(code);
      const error = !gone(failed) ? failed : new SleepSoundError('unavailable', other ? `Sonos wouldn’t start Hush (${failed.status || 404}, ${code}). Try Play now again in a minute.`
        : `Sonos kept changing the speaker group${code ? ` (${code})` : ''}, so Hush didn’t start. Try Play now again in a minute.`);
      await save({ ...state, starting:null, failedAt:now(), lastError:String(error?.message || 'Sonos didn’t answer.').slice(0, 200), note:null, trace }).catch(() => {});
      throw error;
    }
  }

  async function stop({ by = 'manual' } = {}) {
    const t = now();
    // One stop at a time: a second one (she woke, and Today asked too) would read the speakers
    // halfway down and keep that as the Hush volume. The speaker check waits meanwhile too.
    const state = await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data()?.state || { playing:false };
      if (isPlaying(current, t) && stopping(current, t)) return null;
      if (isPlaying(current, t)) tx.set(ref, { state:{ ...current, stopping:t } }, { merge:true });
      return current;
    });
    if (!state) { const { state:current } = await read(); return { stopped:true, state:publicState({ ...current, playing:false }, t) }; }
    const skip = by === 'manual' && state.timerId != null && isPlaying(state, t);
    const done = { ...state, playing:false, starting:null, stopping:null, stoppedAt:t, stoppedBy:by, skippedTimer:skip ? state.timerId : state.skippedTimer ?? null, skippedStart:skip ? state.timerStart ?? null : state.skippedStart ?? null };
    if (!isPlaying(state, t)) { await save(done); return { stopped:false, state:publicState(done, t) }; }
    const api = await sonos().catch(async error => { await save({ ...state, stopping:null }).catch(() => {}); throw error; });
    const { groups = [] } = await api(`/households/${enc(state.household)}/groups`).catch(() => ({ groups:[] }));
    const group = groups.find(g => g.id === state.groupId) || groups.find(g => g.playerIds?.some(id => state.playerIds.includes(id)));
    const meta = group ? await api(`/groups/${enc(group.id)}/playbackMetadata`).catch(() => null) : null;
    if (group && playingHush(meta)) {
      const volumes = state.playerIds || [];
      // Turned up or down on the Sonos? Keep that volume for next time.
      const kept = await agreedVolume(api, volumes).catch(() => null), from = kept ?? state.volume ?? 20;
      if (kept != null && kept !== state.volume) { const { settings } = await read(); await ref.set({ settings:cleanSettings({ ...settings, volume:kept }) }, { merge:true }); }
      for (const share of [0.6, 0.3]) {                                                       // a gentle step down, then pause
        await Promise.all(volumes.map(id => api(`/players/${enc(id)}/playerVolume`, { method:'POST', body:{ volume:Math.round(from * share) || 1 } }).catch(() => {})));
        await wait(1500);
      }
      await api(`/groups/${enc(group.id)}/playback/pause`, { method:'POST', body:{} }).catch(() => {});
      for (const old of state.before?.groups || []) {                                          // the groups as they were
        const ids = [old.coordinatorId, ...old.playerIds.filter(id => id !== old.coordinatorId)].filter(id => old.playerIds.includes(id));
        if (ids.length) await api(`/households/${enc(state.household)}/groups/createGroup`, { method:'POST', body:{ playerIds:ids } }).catch(() => {});
      }
      await Promise.all(Object.entries(state.before?.volumes || {}).map(([id, volume]) => api(`/players/${enc(id)}/playerVolume`, { method:'POST', body:{ volume } }).catch(() => {})));
    }
    await save(done);
    return { stopped:true, state:publicState(done, t) };
  }

  // Turn the playing speakers to a new volume (Settings' slider while Hush plays).
  async function setVolume(volume) {
    const t = now(), { state } = await read();
    if (!isPlaying(state, t)) return { set:false, state:publicState(state, t) };
    const api = await sonos();
    const took = await applyVolume(api, state.groupId, state.playerIds || [], volume);
    if (!took) fail('unavailable', 'Sonos wouldn’t change the volume. Try again, or use the Sonos app.');
    const next = { ...state, volume, lastError:null };
    await save(next);
    return { set:true, state:publicState(next, t) };
  }

  return {
    read, setVolume,
    // For Today's button: what's saved, after a look at the speakers while Hush plays (at most
    // every CHECK_GAP, so Today asking every minute costs little).
    async light() { await check().catch(() => {}); const t = now(), { settings, state, seen } = await read(); return { connected:await connected().catch(() => false), auto:settings.auto, volume:settings.volume, state:publicState(state, t), seen:publicSeen(seen) }; },
    async status() {
      await check().catch(() => {});
      const t = now(), { settings, state, seen } = await read();
      let list = null, problem = null;
      try {
        const { players } = await speakers(await sonos());
        list = players.map(p => ({ id:String(p.id), name:String(p.name || 'Speaker').slice(0, 60) })).sort((a, b) => a.name.localeCompare(b.name));
      } catch (error) { problem = error?.message || 'Sonos didn’t answer.'; }
      return { settings, state:publicState(state, t), seen:publicSeen(seen), speakers:list, problem };
    },
    async saveSettings(input) {
      const settings = cleanSettings(input), { state } = await read();
      await ref.set({ settings }, { merge:true });
      let volumeSet = false;
      if (isPlaying(state, now()) && state.volume !== settings.volume) volumeSet = (await setVolume(settings.volume)).set;
      return { ...await this.status(), volumeSet };
    },
    // Today's quieter/louder buttons: change only the volume (kept for next time too) and,
    // while Hush plays, turn the speakers to it.
    async changeVolume(volume) {
      const { settings, state } = await read(), next = cleanSettings({ ...settings, volume });
      await ref.set({ settings:next }, { merge:true });
      const set = isPlaying(state, now()) && state.volume !== next.volume ? (await setVolume(next.volume)).set : false;
      const t = now(), fresh = await read();
      return { settings:next, state:publicState(fresh.state, t), volumeSet:set };
    },
    start, stop, check,
    // Called with Huckleberry's sleep timer whenever Hubert's House sees it. Never throws.
    // Notes what it saw and why (Settings shows it), so "why is it off?" has an answer.
    async reconcile(timer) {
      if (!timer) return null;
      let why = null;
      try {
        const t = now(); await check(t).catch(() => {});
        const { settings, state } = await read();
        const choice = decide(timer, settings, state, t);
        why = choice.why;
        if (choice.action === 'start') return await start({ by:'auto', timer });
        if (choice.action === 'stop') return await stop({ by:'auto' });
        return null;
      } catch { why = 'failed'; return null; }
      finally { await ref.set({ seen:{ at:now(), active:timer.active === true, uuid:timer.uuid || '', start:timer.start || null, why } }, { merge:true }).catch(() => {}); }
    },
    // Should the 2-minute job (sleepSoundWatch) look at Frankie's timer?
    async watching() { const { settings, state } = await read(); return (settings.auto || isPlaying(state, now())) && await connected().catch(() => false); }
  };
}
