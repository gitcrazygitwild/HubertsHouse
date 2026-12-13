// Hubert’s House Radio in the app: Today's player card, its Settings card and ⌘K.
// The show is made on the server (functions/radio.js): written by Claude early each morning,
// or the free quick version from radio-script.js. It plays here as one MP3 (Google's voices,
// keeps playing with the screen locked). If the server couldn't voice it, the phone reads the
// lines itself (screen on). Preview mode reads a sample show with the phone's voice.
import { getFunctions, httpsCallable } from 'https://www.gstatic.com/firebasejs/12.9.0/firebase-functions.js';
import { config } from './config.js';
import { showNotice, showView } from './household.js';
import { renderHTML } from './dom.js';
import { radioScript, showMinutes } from './radio-script.js';
import { SAMPLE_FACTS, radioMeta, lineStarts, radioPanelHTML, radioSettingsHTML } from './radio-view.js';

const $ = id => document.getElementById(id);
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQIAAACAgA==';
const SPEEDS = [1, 1.25, 1.5];
// The phone's own voice, when Google's isn't available: a different pitch for each cat.
const STYLE = { hubert:{ pitch:0.8, rate:0.96 }, mia:{ pitch:1.15, rate:1.02 }, mack:{ pitch:1.45, rate:1.08 } };
const message = e => e?.code === 'functions/not-found' ? 'The radio is still being set up. Try again in a few minutes.' : e?.code === 'functions/deadline-exceeded' ? 'The show took too long to make. Try again in a minute.' : e?.message || 'The radio couldn’t be reached. Try again shortly.';

let call = null, demo = false, status = null, show = null, audio = null, url = null, playing = false, speed = 1, current = -1, busy = '', phoneVoice = false, newKey = null, keyBusy = false, starts = [];
const synth = () => typeof window !== 'undefined' ? window.speechSynthesis : null;
function render() {
  const meta = $('radioMeta'), panel = $('radioPanel'), play = $('radioPlay');
  if (meta) meta.textContent = busy && !show ? 'Tuning in…' : radioMeta(show || status?.today);
  if (play) { play.textContent = playing ? '❚❚' : '▶'; play.setAttribute('aria-label', playing ? 'Pause Hubert’s House Radio' : 'Play Hubert’s House Radio'); play.disabled = !!busy; }
  $('radioCard')?.classList.toggle('is-playing', playing);
  if (panel) { panel.hidden = !busy && !show; renderHTML(panel, radioPanelHTML({ show, playing, time:audio?.currentTime || 0, duration:audio?.duration || 0, speed, current, phoneVoice, busy })); }
  const settings = $('radioSettingsPanel');
  if (settings && !settings.contains(document.activeElement)) renderHTML(settings, radioSettingsHTML(status, { demo, key:newKey, busy:keyBusy }));
}
function follow() {
  if (!audio?.duration) return;
  const share = audio.currentTime / audio.duration; let i = starts.length - 1; while (i > 0 && starts[i] > share) i--;
  current = i; render();
}
function mediaSession() {
  const ms = typeof navigator !== 'undefined' ? navigator.mediaSession : null; if (!ms || !show) return;
  try {
    if (typeof MediaMetadata === 'function') ms.metadata = new MediaMetadata({ title:'Hubert’s House Radio', artist:'Hubert, Mia & Mack', album:show.date || '', artwork:[{ src:'./apple-touch-icon.png', sizes:'180x180', type:'image/png' }] });
    ms.setActionHandler('play', () => toggle());
    ms.setActionHandler('pause', () => toggle());
    ms.setActionHandler('seekbackward', () => skip(-15));
    ms.setActionHandler('seekforward', () => skip(15));
  } catch { /* older browsers */ }
}
function useShow(data) {
  show = data.show; starts = lineStarts(show.lines); current = -1;
  if (url) URL.revokeObjectURL?.(url); url = null;
  phoneVoice = !data.audio;
  if (data.audio) {
    const bytes = Uint8Array.from(atob(data.audio), c => c.charCodeAt(0));
    url = URL.createObjectURL(new Blob([bytes], { type:'audio/mpeg' }));
    audio.src = url; audio.playbackRate = speed;
  }
  if (status) status.today = { ...show };
  mediaSession();
}
// The phone reads the show, line by line, from `from`.
function speakFrom(from = 0) {
  const s = synth(); if (!s || !show) { showNotice('This browser can’t read the show aloud.'); return; }
  s.cancel(); playing = true;
  show.lines.slice(from).forEach((line, n) => {
    const u = new SpeechSynthesisUtterance(line.text); Object.assign(u, STYLE[line.who] || {});
    u.onstart = () => { current = from + n; render(); };
    if (from + n === show.lines.length - 1) u.onend = () => { playing = false; current = -1; render(); };
    s.speak(u);
  });
  render();
}
function start() {
  if (phoneVoice) { speakFrom(Math.max(0, current)); return; }
  Promise.resolve(audio.play()).then(() => { playing = true; render(); }).catch(() => { playing = false; render(); showNotice('Tap ▶ to start the show.'); });
}
function toggle() {
  if (!show) { load('play'); return; }
  if (phoneVoice) {
    const s = synth();
    if (playing) { s?.pause(); playing = false; } else if (s?.paused) { s.resume(); playing = true; } else { speakFrom(Math.max(0, current)); return; }
    render(); return;
  }
  if (playing) { audio.pause(); playing = false; render(); } else start();
}
function skip(seconds) { if (!audio?.duration) return; audio.currentTime = Math.max(0, Math.min(audio.duration - 0.1, audio.currentTime + seconds)); follow(); }
// Fetch today's show (making one if needed) and start it. The tap that started this has
// already unlocked the audio, so it can play when the show arrives.
async function load(action) {
  if (busy) return;
  if (demo) {
    const lines = radioScript(SAMPLE_FACTS, { version:action === 'fresh' ? Date.now() % 97 : 0 });
    useShow({ show:{ date:SAMPLE_FACTS.date, source:'sample', madeAt:new Date().toISOString(), minutes:showMinutes(lines), voiced:false, voiceError:'Preview mode: your phone reads a sample show.', lines }, audio:null });
    speakFrom(0); return;
  }
  if (!call) return;
  if (audio) { audio.src = SILENCE; Promise.resolve(audio.play()).catch(() => {}); }
  if (typeof SpeechSynthesisUtterance === 'function') synth()?.speak?.(Object.assign(new SpeechSynthesisUtterance(''), { volume:0 }));
  busy = action === 'fresh' ? 'Hubert is gathering the latest and warming up the mic (about a minute)…' : status?.today ? 'Tuning in…' : 'Hubert is warming up the mic (about a minute)…';
  playing = false; render();
  try { useShow((await call({ action })).data); busy = ''; render(); start(); }
  catch (error) { busy = ''; render(); showNotice(message(error)); }
}
export function playRadio() { showView('today'); if (show && playing) return; toggle(); $('radioCard')?.scrollIntoView?.({ block:'nearest', behavior:'smooth' }); }

export function initRadio(app, { demo:preview = false } = {}) {
  demo = preview;
  call = !demo && app ? httpsCallable(getFunctions(app, config.functionsRegion), 'radio', { timeout:300000 }) : null;
  if (typeof Audio === 'function') {
    audio = new Audio(); audio.preload = 'auto';
    audio.addEventListener('timeupdate', follow);
    audio.addEventListener('loadedmetadata', render);
    audio.addEventListener('ended', () => { playing = false; current = -1; render(); });
    audio.addEventListener('pause', () => { if (playing && !audio.ended) { playing = false; render(); } });
    audio.addEventListener('play', () => { if (!playing && audio.src !== SILENCE) { playing = true; render(); } });
  }
  if (demo) status = { today:null, key:{ exists:false }, usage:{ month:'2026-12', chars:41200, cap:900000 } };
  $('radioPlay')?.addEventListener('click', () => toggle());
  $('radioPanel')?.addEventListener('click', event => {
    const el = event.target.closest('[data-radio-toggle],[data-radio-skip],[data-radio-speed],[data-radio-fresh],[data-radio-line]'); if (!el) return;
    if (el.hasAttribute('data-radio-toggle')) toggle();
    else if (el.dataset.radioSkip) skip(Number(el.dataset.radioSkip));
    else if (el.hasAttribute('data-radio-speed')) { speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; if (audio) audio.playbackRate = speed; render(); }
    else if (el.hasAttribute('data-radio-fresh')) { synth()?.cancel(); audio?.pause(); load('fresh'); }
    else if (el.dataset.radioLine) {
      const i = Number(el.dataset.radioLine);
      if (phoneVoice) speakFrom(i); else if (audio?.duration) { audio.currentTime = starts[i] * audio.duration; current = i; if (!playing) start(); render(); }
    }
  });
  $('radioPanel')?.addEventListener('input', event => { if (event.target.matches('[data-radio-seek]') && audio?.duration) { audio.currentTime = Number(event.target.value); follow(); } });
  const settings = $('radioSettingsPanel');
  settings?.addEventListener('click', async event => {
    const el = event.target.closest('[data-radio-make-key],[data-radio-delete-key],[data-radio-copy]'); if (!el) return;
    if (el.hasAttribute('data-radio-copy')) { navigator.clipboard?.writeText(newKey || '').then(() => showNotice('Copied.'), () => showNotice('Select the key and copy it.')); return; }
    if (demo || !call) { showNotice('Preview mode: nothing is saved.'); return; }
    keyBusy = true; render();
    try {
      if (el.hasAttribute('data-radio-make-key')) { newKey = (await call({ action:'makeKey' })).data.key; showNotice('Writer key made. Copy it now: it isn’t shown again.'); }
      else { await call({ action:'deleteKey' }); newKey = null; showNotice('Writer key removed. Claude can’t write the show until there’s a new one.'); }
      status = (await call({ action:'status' })).data;
    } catch (error) { showNotice(message(error)); }
    keyBusy = false; render();
  });
  render();
  if (call) call({ action:'status' }).then(result => { status = result.data; render(); }).catch(() => {});
}
