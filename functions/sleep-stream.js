// "Hush", the sleep sound, as a live HLS stream that Sonos plays like a radio station
// (Control API loadStreamUrl takes live streams only). Made by scripts/make-hush.py:
// a 30-second fade-in, then a seamless 5-minute cycle, as 15-second AAC pieces.
//
//   /sleepStream/<start>/live.m3u8   a sliding window of pieces, counted from <start>
//   /sleepStream/<start>/<n>.aac     piece n: the fade-in first, then the cycle forever
//
// <start> is when it started (Unix seconds); nothing else is needed, so the stream keeps
// no state and has nothing private in it. Each piece carries the HLS timestamp for its
// place in the stream (an ID3 tag), so the joins are continuous all night.
import { readFileSync } from 'node:fs';

const meta = JSON.parse(readFileSync(new URL('./sounds/hush.json', import.meta.url), 'utf8'));
const audio = readFileSync(new URL('./sounds/hush.aac', import.meta.url));
const SAMPLES = meta.pieceFrames * meta.frameSamples;
export const PIECE_SECONDS = SAMPLES / meta.sampleRate;           // 15.008
const TICKS = SAMPLES * 90000 / meta.sampleRate;                   // 90 kHz clock per piece (a whole number)
const WINDOW = 6, AHEAD = 2;                                       // pieces listed; how far past real time
export const MAX_HOURS = 16;                                       // then the stream ends

export const streamName = 'Hush · Hubert’s House';
export const streamPath = start => `${Math.floor(start / 1000)}/live.m3u8`;

// The piece of audio for stream piece n: the fade-in once, then the cycle.
export function pieceIndex(n) { return n < meta.intro ? n : meta.intro + ((n - meta.intro) % meta.cycle); }
export function pieceBytes(n) { const k = pieceIndex(n); return audio.subarray(meta.offsets[k], meta.offsets[k + 1]); }

// HLS packed audio starts each piece with an ID3 PRIV timestamp (RFC 8216 §3.4).
export function timestampTag(n) {
  const owner = Buffer.from('com.apple.streaming.transportStreamTimestamp\0', 'latin1');
  const pts = Buffer.alloc(8); pts.writeBigUInt64BE((BigInt(n) * BigInt(TICKS)) % (1n << 33n));
  const frame = Buffer.concat([Buffer.from('PRIV'), syncsafe(owner.length + 8), Buffer.from([0, 0]), owner, pts]);
  return Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 4, 0, 0]), syncsafe(frame.length), frame]);
}
function syncsafe(size) { return Buffer.from([(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f]); }

// The live playlist: real time plus two pieces, so a player joining at the start begins
// with the fade-in (players start about three pieces from the newest).
export function playlist(startSeconds, nowMs) {
  const elapsed = nowMs / 1000 - startSeconds;
  const newest = Math.floor(Math.max(0, elapsed) / PIECE_SECONDS) + AHEAD, oldest = Math.max(0, newest - WINDOW + 1);
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.round(PIECE_SECONDS)}`, `#EXT-X-MEDIA-SEQUENCE:${oldest}`];
  for (let n = oldest; n <= newest; n++) lines.push(`#EXTINF:${PIECE_SECONDS.toFixed(3)},`, `${n}.aac`);
  return `${lines.join('\n')}\n`;
}

// One request → { status, type, body, cache }. Pure, for tests and the onRequest wrapper.
export function streamResponse(path, nowMs = Date.now()) {
  const match = /^\/?(?:sleepStream\/)?(\d{9,11})\/(live\.m3u8|(\d{1,6})\.aac)$/.exec(String(path || ''));
  if (!match) return { status:404, type:'text/plain', body:'Not found', cache:'no-store' };
  const start = Number(match[1]), elapsed = nowMs / 1000 - start;
  if (elapsed < -120 || elapsed > MAX_HOURS * 3600) return { status:404, type:'text/plain', body:'This sleep sound has ended.', cache:'no-store' };
  if (match[2] === 'live.m3u8') return { status:200, type:'application/vnd.apple.mpegurl', body:playlist(start, nowMs), cache:'no-cache, max-age=0' };
  const n = Number(match[3]);
  if (n * PIECE_SECONDS > Math.max(0, elapsed) + (AHEAD + 2) * PIECE_SECONDS) return { status:404, type:'text/plain', body:'Not yet', cache:'no-store' };
  return { status:200, type:'audio/aac', body:Buffer.concat([timestampTag(n), pieceBytes(n)]), cache:'public, max-age=86400, immutable' };
}
export const hushInfo = { ...meta, pieceSeconds:PIECE_SECONDS };
