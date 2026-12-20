import test from 'node:test';
import assert from 'node:assert/strict';
import { nearestClock, placeClock } from '../log-sheet.js';

// Local wall-clock times, so the tests read the same in any time zone.
const at = text => new Date(text).getTime();

test('a time from the wheel lands on the nearest day', () => {
  assert.equal(nearestClock('23:50', at('2026-03-04T00:20')), at('2026-03-03T23:50'), 'just before midnight is last night');
  assert.equal(nearestClock('00:10', at('2026-03-03T23:40')), at('2026-03-04T00:10'));
  assert.equal(nearestClock('14:05', at('2026-03-04T14:00')), at('2026-03-04T14:05'));
});

test('When (bottle, diaper, pump): the nearest such time, never in the future', () => {
  const now = at('2026-03-04T00:20');
  assert.equal(placeClock('when', '23:50', { start:now, now }).start, at('2026-03-03T23:50'));
  assert.equal(placeClock('when', '00:21', { start:now, now }).start, at('2026-03-04T00:21'), 'a minute ahead is fine');
  assert.equal(placeClock('when', '00:40', { start:now, now }).start, at('2026-03-03T00:40'), 'later than now means yesterday');
  // Editing an old log keeps it on its own day.
  assert.equal(placeClock('when', '09:15', { start:at('2026-03-02T09:40'), now }).start, at('2026-03-02T09:15'));
});

test('Fell asleep: the last such time before she woke, across midnight; a time just after waking is flagged', () => {
  const end = at('2026-03-04T06:15'), now = at('2026-03-04T06:20');
  assert.equal(placeClock('asleep', '22:30', { start:end - 3600000, end, now }).start, at('2026-03-03T22:30'));
  assert.equal(placeClock('asleep', '05:00', { start:end - 3600000, end, now }).start, at('2026-03-04T05:00'));
  const slip = placeClock('asleep', '06:30', { start:end - 3600000, end, now }).start;
  assert.equal(slip, at('2026-03-04T06:30'), 'after the wake-up, so the window says so instead of saving a 24-hour sleep');
  assert.equal(placeClock('asleep', '06:15', { start:end - 3600000, end, now }).start, at('2026-03-04T06:15'), 'the same minute is a zero-length sleep, not a day');
  // Woke just before midnight: a time just after it is the next day's, still a slip, not a 23-hour sleep.
  const late = at('2026-03-04T23:52');
  assert.equal(placeClock('asleep', '00:02', { start:late - 3600000, end:late, now:late + 300000 }).start, at('2026-03-05T00:02'), 'ten minutes after waking, across midnight');
  assert.equal(placeClock('asleep', '23:10', { start:late - 3600000, end:late, now:late + 300000 }).start, at('2026-03-04T23:10'));
});

test('Woke up: moves only the wake-up; one before she fell asleep is left for the window to flag', () => {
  const start = at('2026-03-04T01:00'), end = at('2026-03-04T02:00'), now = end;
  assert.deepEqual(placeClock('woke', '01:40', { start, end, now }), { end:at('2026-03-04T01:40') });
  assert.deepEqual(placeClock('woke', '00:30', { start, end, now }), { end:at('2026-03-04T00:30') });
  assert.deepEqual(placeClock('woke', '02:30', { start, end, now }), { end:at('2026-03-03T02:30') }, 'never in the future');
});

test('a wheel spun past now comes back when it is spun back', () => {
  const now = at('2026-03-04T02:00'), anchor = now;
  // 2:03 (the future) went to yesterday; spinning back to 1:59 is today again, not yesterday.
  const overshot = placeClock('woke', '02:03', { start:at('2026-03-04T01:00'), end:now, anchor, now }).end;
  assert.equal(overshot, at('2026-03-03T02:03'));
  assert.deepEqual(placeClock('woke', '01:59', { start:at('2026-03-04T01:00'), end:overshot, anchor, now }), { end:at('2026-03-04T01:59') });
  assert.equal(placeClock('when', '01:59', { start:at('2026-03-03T02:03'), anchor, now }).start, at('2026-03-04T01:59'));
});
