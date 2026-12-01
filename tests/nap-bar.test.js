import test from 'node:test';
import assert from 'node:assert/strict';
import { napWindow, clampRange } from '../nap-bar.js';

const M = 60000, H = 60 * M, now = Date.parse('2026-12-01T15:07:00Z');
test('the bar shows at least the last 6 hours, and reaches back for an earlier nap', () => {
  const short = napWindow(now - H, now, now);
  assert.equal(short.to, Date.parse('2026-12-01T15:15:00Z')); assert.equal(short.to - short.from, 6 * H);
  const early = napWindow(now - 9 * H, now - 8 * H, now);
  assert.ok(early.from <= now - 9 * H - 30 * M, 'covers the nap with a little room'); assert.equal(early.from % H, 0, 'starts on the hour');
  assert.equal(napWindow(now - 40 * H, now - 39 * H, now).from, short.to - 24 * H, 'never more than a day');
});
test('a dragged nap stays sensible: 5-minute steps, at least 5 minutes, never after now', () => {
  const win = napWindow(now - H, now, now);
  const r = clampRange(now - 63 * M, now - 2 * M, win, now, 'start');
  assert.equal(r.start % (5 * M), 0); assert.ok(r.end <= now);
  const tiny = clampRange(now - 10 * M, now - 9 * M, win, now, 'start'); assert.equal(tiny.end - tiny.start, 5 * M);
  const future = clampRange(now - H, now + 30 * M, win, now, 'end'); assert.ok(future.end <= now);
  const moved = clampRange(now - 30 * M, now + 30 * M, win, now, 'both'); assert.equal(moved.end - moved.start, 60 * M, 'moving keeps the length'); assert.ok(moved.end <= now);
  const left = clampRange(win.from - H, win.from, win, now, 'both'); assert.equal(left.start, win.from, 'not before the bar');
});
