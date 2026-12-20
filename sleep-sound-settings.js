// Sleep sound: "Hush" on the Sonos while Frankie sleeps (functions/sleep-sound.js).
// Settings → Frankie → Sleep sound: play automatically, volume, which speakers, play or
// stop now, and listen on this phone. Today's baby card gets a 🔊 Hush button; while Hush
// plays it opens a small panel there (quieter, louder, stop).
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { showNotice } from './household.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c]);
const at = iso => new Date(iso).toLocaleTimeString([], { hour:'numeric', minute:'2-digit' });
export const streamBase = () => `https://${config.functionsRegion}-${config.firebase.projectId}.cloudfunctions.net/sleepStream`;
const SAMPLE = { settings:{ auto:true, volume:20, players:null }, state:{ playing:false, startedAt:null, speakers:0, lastError:null }, speakers:[{ id:'k', name:'Kitchen' }, { id:'l', name:'Living Room' }, { id:'n', name:'Nursery' }], problem:null };
let call = null, demo = false, status = null, light = null, busy = false, listening = null, miniOpen = false, pendingVolume = null, volumeTimer = null;
const STEP = 2, clampVolume = v => Math.min(60, Math.max(5, Math.round(v)));   // the Sonos app's own buttons move about this much
const message = e => e?.code === 'functions/not-found' ? 'The sleep sound is still deploying. Try again in a few minutes.' : e?.message || 'Sonos couldn’t be reached. Try again shortly.';
const needsSonos = text => /Connect Sonos|app details|Add the Sonos/i.test(text || '');

// Why it's off, from the last time the server looked at Frankie's sleep timer.
const WHY = {
  awake:'Huckleberry shows no sleep timer running.',
  skipped:'It was stopped by hand during this sleep, so it stays off until her next one.',
  once:'It already played during this sleep.',
  manual:'Playing automatically is off.',
  old:'This sleep timer started more than 12 hours ago.',
  unknown:'Huckleberry’s sleep timer had nothing to go on.',
  failed:'Sonos didn’t start it.'
};
export function nowPlayingText(state, seen = null, now = Date.now()) {
  if (state?.playing) return `Playing on ${state.speakers === 1 ? 'one speaker' : `${state.speakers || 'your'} speakers`} since ${at(state.startedAt)}${state.by === 'auto' ? ' (she fell asleep)' : ''}.${state.note ? ` ${state.note}` : ''}`;
  if (state?.lastError && (!seen || ['retry', 'failed', 'asleep'].includes(seen.why))) return `Last try didn’t work: ${state.lastError}${seen?.active && ['retry', 'failed'].includes(seen.why) ? ' It tries again every couple of minutes while she sleeps.' : ''}`;
  const rest = seen?.active ? ', so it stays off for the rest of this sleep' : '';
  if (state?.replaced) return `Off: music took over the Sonos${rest}. Play now brings Hush back.`;
  if (state?.stoppedBy === 'paused') return `Off: Hush was paused on the Sonos (in the Sonos app or on a speaker)${rest}. Play now starts it again.`;
  if (state?.stoppedBy === 'idle') return `Off: the Sonos stopped playing Hush${state.stoppedAt ? ` by ${at(state.stoppedAt)}` : ''}${rest}. Play now starts it again.`;
  const why = WHY[seen?.why] ? ` ${WHY[seen.why]}` : '';
  const stale = seen?.at && now - seen.at > 10 * 60000 ? ` Last heard from Huckleberry at ${at(seen.at)}.` : '';
  return `Off right now.${why}${stale}`;
}
// After a start that didn't work: each step Sonos was asked, and what it said.
export function traceHTML(state) {
  const steps = Array.isArray(state?.trace) ? state.trace : [];
  if (state?.playing || !steps.some(step => !step.ok)) return '';
  return `<details class="hush-trace"><summary>What Sonos said last time</summary><ol>${steps.map(step =>
    `<li class="${step.ok ? 'is-ok' : 'is-no'}"><span>${esc(step.step)}${step.on ? ` · ${esc(step.on)}` : ''}${step.times > 1 ? ` ×${Number(step.times)}` : ''}</span> <strong>${esc(step.said)}</strong></li>`).join('')}</ol>
    <p class="tiny muted">Send this to Claude if Hush keeps failing.</p></details>`;
}
export function sleepSoundHTML(s, { demo:preview = false, canListen = false, listening:on = false, busy:wait = false } = {}) {
  if (!s) return '<p class="tiny muted">Checking the speakers…</p>';
  if (!s.speakers) return needsSonos(s.problem)
    ? '<p class="tiny">Connect Sonos first, under <a href="#settings" data-open-setting="devicesSettings">Philips Hue and Sonos</a>. Then this card lists your speakers.</p>'
    : `<p class="tiny">Sonos didn’t answer: ${esc(s.problem || 'try again shortly.')}</p><button type="button" class="btn" data-hush="reload">Try again</button>`;
  const off = wait ? ' disabled' : '', all = !s.settings.players, chosen = new Set(s.settings.players || []);
  return `<div class="hush-now${s.state.playing ? ' is-playing' : ''}"><span class="hush-dot" aria-hidden="true"></span><span class="hush-status" role="status">${esc(nowPlayingText(s.state, s.seen))}</span>
      <button type="button" class="btn${s.state.playing ? '' : ' btn-primary'}" data-hush="${s.state.playing ? 'stop' : 'start'}"${off}>${s.state.playing ? '■ Stop' : '▶ Play now'}</button></div>
    ${traceHTML(s.state)}
    <label class="push-choice hush-auto"><input type="checkbox" data-hush-set="auto"${s.settings.auto ? ' checked' : ''}${off} /><span><strong>Play when Frankie falls asleep</strong><small>Starts when a sleep starts (here, by Siri or in Huckleberry) and stops when she wakes</small></span></label>
    <label class="hush-volume"><span>Volume <output>${s.settings.volume}</output></span><input type="range" min="5" max="60" step="1" value="${s.settings.volume}" data-hush-set="volume" aria-label="Sleep sound volume"${off} /></label>
    <fieldset class="hush-speakers"><legend>Speakers</legend>
      <label class="push-choice"><input type="checkbox" data-hush-all${all ? ' checked' : ''}${off} /><span><strong>Every speaker</strong><small>Grouped together while it plays, then put back how they were</small></span></label>
      ${s.speakers.map(p => `<label class="hush-speaker"><input type="checkbox" data-hush-speaker="${esc(p.id)}"${all || chosen.has(p.id) ? ' checked' : ''}${all || wait ? ' disabled' : ''} /> ${esc(p.name)}</label>`).join('')}
    </fieldset>
    ${canListen ? `<div class="connection-actions"><button type="button" class="btn" data-hush="listen" aria-pressed="${on}">${on ? '■ Stop listening' : '🎧 Listen on this phone'}</button></div>` : ''}
    ${preview ? '<p class="tiny muted">In the household app this plays on your Sonos. This preview doesn’t play anything.</p>' : ''}`;
}
function render() {
  const root = $('sleepSoundPanel');
  if (root) root.innerHTML = sleepSoundHTML(status, { demo, canListen:canListen(), listening:!!listening, busy });
  const button = $('babyHush'); if (!button) return;
  const playing = !!(light?.state?.playing);
  try { window.dispatchEvent(new CustomEvent('hh:hush', { detail:light })); } catch { /* Ask the house just won't know */ }
  button.hidden = !(demo || light?.connected);
  button.textContent = playing ? '🔊 Hush on' : '🔈 Hush';
  button.setAttribute('aria-pressed', String(playing)); button.classList.toggle('is-on', playing);
  button.title = playing ? 'Hush is playing on the Sonos. Tap for volume and stop.' : 'Play Hush on the Sonos';
  button.setAttribute('aria-expanded', String(playing && miniOpen));
  const mini = $('babyHushPanel'); if (!mini) return;
  mini.hidden = !(playing && miniOpen);
  if (!mini.hidden) mini.innerHTML = hushMiniHTML(currentVolume(), { busy });
}
const currentVolume = () => pendingVolume ?? light?.state?.volume ?? light?.volume ?? status?.settings?.volume ?? 20;
// Today's little Hush panel: the volume, quieter / louder, and stop.
export function hushMiniHTML(volume, { busy:wait = false } = {}) {
  const off = wait ? ' disabled' : '';
  return `<span class="hush-mini-label">🔊 Hush · volume <strong>${Number(volume)}</strong></span>
    <button type="button" class="btn" data-hush-mini="down" aria-label="Quieter"${volume <= 5 ? ' disabled' : ''}>− Quieter</button>
    <button type="button" class="btn" data-hush-mini="up" aria-label="Louder"${volume >= 60 ? ' disabled' : ''}>＋ Louder</button>
    <button type="button" class="btn" data-hush-mini="stop"${off}>■ Stop</button>`;
}
// Quieter/louder: show the new volume at once, send it when the taps stop.
function nudge(delta) {
  pendingVolume = clampVolume(currentVolume() + delta * STEP); render();
  clearTimeout(volumeTimer);
  volumeTimer = setTimeout(async () => {
    const volume = pendingVolume;
    if (demo) { light = { ...light, volume, state:{ ...light?.state, volume } }; if (status) status.settings.volume = volume; pendingVolume = null; return render(); }
    try {
      const result = (await call({ action:'volume', volume })).data;
      light = { ...light, volume:result.settings.volume, state:result.state || light?.state };
      if (status) { status.settings = { ...status.settings, volume:result.settings.volume }; status.state = result.state || status.state; }
      if (result.state?.playing && !result.volumeSet && result.state.volume !== volume) showNotice('Sonos didn’t change the volume. Try again.');
    } catch (e) { showNotice(message(e)); }
    finally { if (pendingVolume === volume) pendingVolume = null; render(); }
  }, 700);
}
// iPhone Safari plays the live stream directly; most desktop browsers can't.
const canListen = () => !demo && !!document.createElement('audio').canPlayType?.('application/vnd.apple.mpegurl');

async function loadStatus() {
  if (demo) { status = structuredClone(SAMPLE); return render(); }
  try { status = (await call({ action:'status' })).data; } catch (e) { status = { speakers:null, problem:message(e) }; }
  render();
}
async function loadLight() {
  if (demo) { light = light || { connected:true, auto:true, state:{ playing:false } }; return render(); }
  try { light = (await call({ action:'state' })).data; if (status?.state && light?.state) { status.state = light.state; status.seen = light.seen; if (Number.isFinite(light.volume)) status.settings = { ...status.settings, volume:light.volume }; } render(); } catch { /* keep the last known */ }
}
async function act(kind) {
  if (busy) return;
  if (demo) { light = { ...light, state:{ ...light?.state, playing:kind === 'start', speakers:3, startedAt:new Date().toISOString(), by:'manual' } }; if (status) status.state = light.state; showNotice(kind === 'start' ? 'Preview: in the household app, Hush would start on the Sonos.' : 'Preview: Hush would stop.'); return render(); }
  busy = true; render();
  try {
    const result = (await call({ action:kind })).data;
    if (result.already) showNotice('Hush is already playing.');
    else showNotice(kind === 'start' ? 'Hush is starting on the Sonos. It fades in over 30 seconds.' : 'Hush stopped. Speakers are back how they were.');
    light = { ...light, connected:true, state:result.state || light?.state };
    if (status) status.state = result.state || status.state;
  } catch (e) { showNotice(message(e)); }
  finally { busy = false; render(); loadLight(); }
}
async function saveSettings(change) {
  if (!status) return;
  const settings = { ...status.settings, ...change };
  if (demo) { status.settings = settings; if ('volume' in change && status.state.playing) showNotice(`Preview: the speakers would turn to ${settings.volume}.`); return render(); }
  try {
    status = (await call({ action:'settings', settings })).data; light = light && { ...light, auto:status.settings.auto, volume:status.settings.volume, state:status.state || light.state };
    if ('volume' in change) showNotice(!status.state?.playing ? `Saved. Hush starts at volume ${status.settings.volume} next time.`
      : status.volumeSet || status.state.volume === status.settings.volume ? `Volume ${status.settings.volume} on the speakers now.` : 'Saved, but Sonos didn’t change the volume. Try again.');
  }
  catch (e) { showNotice(message(e)); }
  render();
}
function listen() {
  if (listening) { listening.pause(); listening.removeAttribute('src'); listening = null; return render(); }
  const audio = new Audio(`${streamBase()}/${Math.floor(Date.now() / 1000)}/live.m3u8`);
  audio.addEventListener('error', () => { showNotice('This phone couldn’t play the sleep sound.'); listening = null; render(); });
  audio.play().catch(() => {}); listening = audio; render();
}

export function initSleepSound(app, { demo:preview = false } = {}) {
  demo = preview; call = !demo && app ? httpsCallable(getFunctions(app, config.functionsRegion), 'sleepSoundControl', { timeout:60000 }) : null;
  const root = $('sleepSoundPanel');
  root?.addEventListener('click', event => {
    if (event.target.closest('[data-open-setting]')) return; // settings-search.js jumps to the card
    const button = event.target.closest('[data-hush]'); if (!button) return;
    if (button.dataset.hush === 'reload') loadStatus();
    else if (button.dataset.hush === 'listen') listen();
    else act(button.dataset.hush);
  });
  root?.addEventListener('input', event => { const range = event.target.closest('[data-hush-set="volume"]'); if (range) range.closest('label').querySelector('output').textContent = range.value; });
  root?.addEventListener('change', event => {
    const target = event.target;
    if (target.matches('[data-hush-set="auto"]')) saveSettings({ auto:target.checked });
    else if (target.matches('[data-hush-set="volume"]')) saveSettings({ volume:Number(target.value) });
    else if (target.matches('[data-hush-all]')) saveSettings({ players:target.checked ? null : status.speakers.map(p => p.id) });
    else if (target.matches('[data-hush-speaker]')) {
      const ids = [...root.querySelectorAll('[data-hush-speaker]:checked')].map(box => box.dataset.hushSpeaker);
      if (!ids.length) { target.checked = true; showNotice('Choose at least one speaker.'); return; }
      saveSettings({ players:ids });
    }
  });
  // Off: tap to play (and show the panel). Playing: tap to open or close the panel.
  $('babyHush')?.addEventListener('click', () => { if (light?.state?.playing) { miniOpen = !miniOpen; render(); } else { miniOpen = true; act('start'); } });
  $('babyHushPanel')?.addEventListener('click', event => {
    const button = event.target.closest('[data-hush-mini]'); if (!button) return;
    if (button.dataset.hushMini === 'stop') { miniOpen = false; act('stop'); } else nudge(button.dataset.hushMini === 'up' ? 1 : -1);
  });
  render(); loadLight();
  // The settings card asks Sonos for the speaker list, so only when it's on screen.
  if (root && 'IntersectionObserver' in globalThis) {
    const seen = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { seen.disconnect(); loadStatus(); } });
    seen.observe(root);
  } else loadStatus();
  setInterval(() => { if (document.visibilityState === 'visible') loadLight(); }, 60000);
}
