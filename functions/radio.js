// Hubert’s House Radio on the server. A show is a list of lines read by the cats
// (radio-script.js), voiced by Google Text-to-Speech and kept in Firestore for today:
//   privateRadio/{date}            the show: lines, who made it, when, voice status
//   privateRadio/{date}/audio/{i}  its MP3 in pieces (a Firestore document holds 1 MiB)
//   privateRadioFacts/latest       the facts it was written from (reused for 45 minutes)
//   privateRadioKey/writer         the SHA-256 of the writer key (Claude's morning job)
//   privateRadioUsage/{month}      characters voiced this month, kept under the free tier
// All server-only (firestore.rules ends in a deny-everything match).
// Shows come from Claude (the `radioWriter` address, with the writer key), or from the
// free line library when Claude's show is missing or someone asks for a fresh one.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { GoogleAuth } from 'google-auth-library';
import { checkShow, radioScript, showChars, showMinutes, CAST, RULES } from './shared/radio-script.js';

export class RadioError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const HOUSE_TZ = 'America/New_York';
// One Chirp 3 HD voice per cat. Google's free tier for these voices is a million characters a month.
export const VOICES = { hubert:'en-US-Chirp3-HD-Charon', mia:'en-US-Chirp3-HD-Aoede', mack:'en-US-Chirp3-HD-Puck' };
export const MONTHLY_CAP = 900000; // stop voicing short of the free million; the app reads it with the phone's voice instead
export const FACTS_FRESH = 45 * 60000, KEEP_DAYS = 7, CHUNK = 700000;
export const ENABLE_TTS = 'Google’s voice isn’t switched on for this project yet. In Google Cloud Shell, run: gcloud services enable texttospeech.googleapis.com --project huberts-house';

export const newRadioKey = () => `hhr_${randomBytes(32).toString('base64url')}`;
export const hashRadioKey = key => createHash('sha256').update(String(key)).digest('hex');
export const radioDay = (now = new Date()) => new Date(now).toLocaleDateString('en-CA', { timeZone:HOUSE_TZ });

// ---------- Google Text-to-Speech ----------
let auth;
const googleToken = async () => { auth ||= new GoogleAuth({ scopes:['https://www.googleapis.com/auth/cloud-platform'] }); return auth.getAccessToken(); };
// MP3 frame length in bytes (MPEG 1/2/2.5, Layer III), or 0 if `at` isn't a frame header.
function frameLength(buf, at) {
  if (at + 4 > buf.length || buf[at] !== 0xff || (buf[at + 1] & 0xe0) !== 0xe0 || ((buf[at + 1] >> 1) & 3) !== 1) return 0;
  const version = (buf[at + 1] >> 3) & 3, mpeg1 = version === 3, rateIndex = (buf[at + 2] >> 2) & 3, bitIndex = buf[at + 2] >> 4;
  const bitrate = (mpeg1 ? [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320] : [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160])[bitIndex];
  const rate = { 3:[44100, 48000, 32000], 2:[22050, 24000, 16000], 0:[11025, 12000, 8000] }[version]?.[rateIndex];
  if (!bitrate || !rate) return 0;
  return Math.floor((mpeg1 ? 144000 : 72000) * bitrate / rate) + ((buf[at + 2] >> 1) & 1);
}
// One line's MP3 without its tags or its Xing/Info frame (which would tell players the
// whole show is as long as this one line).
export function bareMp3(buf) {
  let start = 0, end = buf.length;
  if (buf.length > 10 && buf.toString('latin1', 0, 3) === 'ID3') start = 10 + ((buf[6] & 0x7f) << 21 | (buf[7] & 0x7f) << 14 | (buf[8] & 0x7f) << 7 | (buf[9] & 0x7f)) + (buf[5] & 0x10 ? 10 : 0);
  if (end - start > 128 && buf.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128;
  const first = frameLength(buf, start);
  if (first && /Xing|Info/.test(buf.toString('latin1', start + 4, Math.min(start + 4 + 40, end)))) start += first;
  return buf.subarray(start, end);
}
export function createVoice({ fetch = globalThis.fetch, token = googleToken, voices = VOICES, together = 4 } = {}) {
  async function say(access, line) {
    const response = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method:'POST', headers:{ authorization:`Bearer ${access}`, 'content-type':'application/json' }, signal:AbortSignal.timeout(30000),
      body:JSON.stringify({ input:{ text:line.text }, voice:{ languageCode:'en-US', name:voices[line.who] }, audioConfig:{ audioEncoding:'MP3', sampleRateHertz:24000 } })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = `${body?.error?.status || ''} ${body?.error?.message || ''}`;
      if (response.status === 403 && /SERVICE_DISABLED|has not been used|is disabled/i.test(reason)) throw new RadioError('failed-precondition', ENABLE_TTS);
      throw new RadioError('unavailable', `Google’s voice didn’t answer (${response.status}). The app will read the show with the phone’s voice.`);
    }
    if (!body.audioContent) throw new RadioError('unavailable', 'Google’s voice sent back no sound.');
    return bareMp3(Buffer.from(body.audioContent, 'base64'));
  }
  return async function speak(lines) {
    const access = await token();
    if (!access) throw new RadioError('unavailable', 'The server couldn’t sign in to Google’s voice.');
    const parts = [];
    for (let i = 0; i < lines.length; i += together) parts.push(...await Promise.all(lines.slice(i, i + together).map(line => say(access, line))));
    return Buffer.concat(parts);
  };
}

// ---------- Shows ----------
export function createRadio({ db, gather, speak, now = () => new Date(), cap = MONTHLY_CAP }) {
  const showRef = date => db.doc(`privateRadio/${date}`);
  const chunkRef = (date, i) => db.doc(`privateRadio/${date}/audio/${i}`);
  const factsRef = () => db.doc('privateRadioFacts/latest');
  const keyRef = () => db.doc('privateRadioKey/writer');
  const usageRef = month => db.doc(`privateRadioUsage/${month}`);

  async function facts({ fresh = false } = {}) {
    const today = radioDay(now()), saved = (await factsRef().get()).data();
    if (!fresh && saved?.date === today && +now() - Date.parse(saved.gatheredAt) < FACTS_FRESH) return saved.facts;
    const gathered = JSON.parse(JSON.stringify(await gather())); // Firestore refuses undefined fields
    await factsRef().set({ date:today, facts:gathered, gatheredAt:now().toISOString() });
    return gathered;
  }
  // Voice the show (unless this month's free characters would run out) and save it as today's.
  async function save(date, lines, source, extra = {}) {
    const chars = showChars(lines), month = date.slice(0, 7), used = (await usageRef(month).get()).data()?.chars || 0;
    let audio = null, voiceError = null;
    if (used + chars > cap) voiceError = 'This month’s free Google voice is used up, so the phone reads the show.';
    else {
      try { audio = await speak(lines); }
      catch (error) { voiceError = error instanceof RadioError ? error.message : 'Google’s voice didn’t answer. The phone reads the show instead.'; }
    }
    if (audio) await usageRef(month).set({ month, chars:used + chars, updatedAt:now().toISOString() });
    const before = (await showRef(date).get()).data() || {}, pieces = [];
    for (let at = 0; audio && at < audio.length; at += CHUNK) pieces.push(audio.subarray(at, at + CHUNK));
    const batch = db.batch();
    pieces.forEach((bytes, i) => batch.set(chunkRef(date, i), { bytes }));
    for (let i = pieces.length; i < (before.chunks || 0); i++) batch.delete(chunkRef(date, i));
    const madeAt = now().toISOString();
    const show = { date, source, lines, madeAt, chars, minutes:showMinutes(lines), chunks:pieces.length, bytes:audio?.length || 0, voiced:!!audio, voiceError,
      version:(before.version || 0) + 1, claudeMadeAt:source === 'claude' ? madeAt : before.claudeMadeAt || null, ...extra };
    batch.set(showRef(date), show);
    await batch.commit();
    return show;
  }
  async function quick(date, { fresh = false } = {}) {
    const day = await facts({ fresh }), before = (await showRef(date).get()).data();
    return save(date, radioScript(day, { version:(before?.version || 0) + 1 }), 'template');
  }
  async function audioFor(show) {
    if (!show?.chunks) return null;
    const docs = await Promise.all(Array.from({ length:show.chunks }, (_, i) => chunkRef(show.date, i).get()));
    const parts = docs.map(doc => doc.data()?.bytes).filter(Boolean).map(bytes => Buffer.from(bytes));
    return parts.length === show.chunks ? Buffer.concat(parts).toString('base64') : null;
  }
  const summary = show => show ? { date:show.date, source:show.source, madeAt:show.madeAt, minutes:show.minutes, voiced:show.voiced, voiceError:show.voiceError || null, claudeMadeAt:show.claudeMadeAt || null } : null;
  const playable = async show => ({ show:{ ...summary(show), lines:show.lines }, audio:await audioFor(show) });

  // For members, through the `radio` callable.
  async function handle(uid, input = {}) {
    const date = radioDay(now());
    if (input.action === 'status') {
      const [show, key, usage] = await Promise.all([showRef(date).get(), keyRef().get(), usageRef(date.slice(0, 7)).get()]);
      const k = key.data();
      return { today:summary(show.data()), key:{ exists:!!k, createdAt:k?.createdAt || null, lastUsedAt:k?.lastUsedAt || null }, usage:{ month:date.slice(0, 7), chars:usage.data()?.chars || 0, cap } };
    }
    if (input.action === 'play') {
      const show = (await showRef(date).get()).data();
      return playable(show || await quick(date));
    }
    if (input.action === 'fresh') return playable(await quick(date, { fresh:true }));
    if (input.action === 'makeKey') {
      const key = newRadioKey();
      await keyRef().set({ hash:hashRadioKey(key), createdAt:now().toISOString(), createdBy:uid, lastUsedAt:null });
      return { key };
    }
    if (input.action === 'deleteKey') { await keyRef().delete(); return { key:null }; }
    throw new RadioError('invalid-argument', 'Choose a radio action.');
  }

  // The writer's address. GET: today's facts and the rules (or made:true when Claude's show is
  // already in). POST { date, lines }: check, voice and save Claude's show.
  async function writer(request, response) {
    const reply = (status, body) => response.status(status).set('cache-control', 'no-store').json(body);
    try {
      const sent = String(request.get?.('x-radio-key') || request.headers?.['x-radio-key'] || '').trim();
      const saved = (await keyRef().get()).data();
      const ok = sent && saved?.hash && timingSafeEqual(Buffer.from(hashRadioKey(sent)), Buffer.from(saved.hash));
      if (!ok) return reply(401, { error:'Send the radio writer key in the x-radio-key header. Make one in Hubert’s House: Settings, Hubert’s House Radio.' });
      await keyRef().set({ lastUsedAt:now().toISOString() }, { merge:true });
      const date = radioDay(now()), show = (await showRef(date).get()).data();
      const made = !!show?.claudeMadeAt;
      if (request.method === 'GET') {
        if (made && request.query?.facts !== '1') return reply(200, { date, made, madeAt:show.claudeMadeAt });
        return reply(200, { date, made, cast:CAST, rules:{ ...RULES, voices:'Each line is read by that cat’s own voice; write for the ear (no emoji, lists or links).' }, facts:await facts() });
      }
      if (request.method !== 'POST') return reply(405, { error:'Use GET or POST.' });
      const body = typeof request.body === 'string' ? JSON.parse(request.body || '{}') : request.body || {};
      if (body.date !== date) return reply(400, { error:`Today is ${date} in Richmond; send that as "date".` });
      if (made && body.replace !== true) return reply(200, { ok:true, already:true, date, madeAt:show.claudeMadeAt });
      const lines = checkShow(body.lines);
      const saved2 = await save(date, lines, 'claude');
      return reply(200, { ok:true, date, chars:saved2.chars, minutes:saved2.minutes, voiced:saved2.voiced, voiceError:saved2.voiceError });
    } catch (error) {
      if (error instanceof SyntaxError) return reply(400, { error:'The body isn’t valid JSON.' });
      if (error?.code === 'invalid-argument') return reply(400, { error:error.message });
      return reply(500, { error:'The radio couldn’t save that show. Try again in a minute.' });
    }
  }

  // 6:40 every morning: if neither Claude run made a show, make the quick one so it's ready.
  // Also clears shows older than a week.
  async function morning() {
    const date = radioDay(now()), show = (await showRef(date).get()).data();
    const made = show ? null : await quick(date);
    const cutoff = radioDay(new Date(+now() - KEEP_DAYS * 86400000));
    const old = await db.collection('privateRadio').where('date', '<', cutoff).get();
    for (const doc of old.docs) {
      const batch = db.batch();
      for (let i = 0; i < (doc.data().chunks || 0); i++) batch.delete(chunkRef(doc.id, i));
      batch.delete(doc.ref);
      await batch.commit();
    }
    return { made:made ? made.source : null, cleared:old.docs.length };
  }
  return { facts, save, handle, writer, morning };
}
