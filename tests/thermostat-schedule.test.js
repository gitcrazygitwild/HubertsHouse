import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPlan, currentPeriod, nextPeriod, periodKey, periodChange, defaultPeriods, houseClock } from '../thermostat-schedule.js';

const TZ = 'America/New_York', at = Date.parse;

test('schedule times: the one in force and the next, by day, across midnight and the week', () => {
  const periods = [{ at:'07:00', days:'weekdays', heat:70, cool:76 }, { at:'08:30', days:'weekends', heat:70, cool:76 }, { at:'22:00', days:'all', heat:66, cool:72 }];
  let now = at('2026-12-07T15:00:00Z'); // Monday 10:00 AM in Richmond
  assert.deepEqual(houseClock(now, TZ), { date:'2026-12-07', weekday:1, minutes:600 });
  assert.deepEqual(currentPeriod(periods, now, TZ), { period:periods[0], date:'2026-12-07', age:180 });
  assert.equal(periodKey(currentPeriod(periods, now, TZ)), '2026-12-07T07:00|70|76');
  assert.deepEqual(nextPeriod(periods, now, TZ), { period:periods[2], date:'2026-12-07', ahead:0, weekday:1 });
  now = at('2026-12-07T11:00:00Z'); // Monday 6:00 AM: still Sunday's 10 PM
  assert.deepEqual(currentPeriod(periods, now, TZ), { period:periods[2], date:'2026-12-06', age:480 });
  now = at('2026-12-12T04:00:00Z'); // Friday 11:00 PM: next is Saturday's 8:30
  assert.deepEqual(nextPeriod(periods, now, TZ), { period:periods[1], date:'2026-12-12', ahead:1, weekday:6 });
  now = at('2026-12-12T12:30:00Z'); // Saturday 7:30 AM: the weekday 7:00 doesn't count
  assert.equal(currentPeriod(periods, now, TZ).period, periods[2]);
  const weekends = [{ at:'09:00', days:'weekends', heat:68, cool:75 }];
  now = at('2026-12-09T15:00:00Z'); // Wednesday
  assert.equal(currentPeriod(weekends, now, TZ).date, '2026-12-06'); assert.equal(nextPeriod(weekends, now, TZ).date, '2026-12-12');
  assert.equal(currentPeriod([], now, TZ), null); assert.equal(nextPeriod([], now, TZ), null); assert.equal(periodKey(null), null);
  assert.equal(houseClock(at('2026-12-08T05:00:00Z'), TZ).minutes, 0, 'midnight is minute 0');
});

test('checking a schedule: in order, whole degrees, the thermostat’s limits and gap, no two changes at once', () => {
  const t = { unit:'F', heatRange:[40, 90], coolRange:[50, 99], deadband:3, modes:['heat', 'cool', 'auto', 'off'] };
  const row = (at, days, heat, cool) => ({ at, days, heat, cool });
  assert.deepEqual(checkPlan({ on:true, periods:[row('22:00', 'all', '66', 72), row('07:00', 'weekdays', 69.6, 76)] }, t),
    { plan:{ on:true, periods:[row('07:00', 'weekdays', 70, 76), row('22:00', 'all', 66, 72)] } });
  assert.match(checkPlan({ on:true, periods:[] }, t).error, /at least one time/);
  assert.deepEqual(checkPlan({ on:false, periods:[] }, t), { plan:{ on:false, periods:[] } });
  assert.match(checkPlan({ on:true }, t).error, /Add a time/);
  assert.match(checkPlan({ on:true, periods:[row('25:00', 'all', 66, 72)] }, t).error, /Choose a time/);
  assert.match(checkPlan({ on:true, periods:[row('07:00', 'someday', 66, 72)] }, t).error, /days for 7:00 AM/);
  assert.match(checkPlan({ on:true, periods:[row('07:00', 'all', 95, 99)] }, t).error, /heat to 40° to 90°/);
  assert.match(checkPlan({ on:true, periods:[row('07:00', 'all', '', 76)] }, t).error, /heating temperature for 7:00 AM/);
  assert.match(checkPlan({ on:true, periods:[row('19:30', 'all', 70, 72)] }, t).error, /At 7:30 PM, keep cooling at least 3° above/);
  assert.equal(checkPlan({ on:true, periods:[row('07:00', 'all', 70, 72)] }, { ...t, modes:['heat', 'off'] }).error, undefined, 'without auto they never run together');
  assert.match(checkPlan({ on:true, periods:[row('07:00', 'all', 70, 76), row('07:00', 'weekdays', 68, 76)] }, t).error, /two changes at 7:00 AM/);
  assert.equal(checkPlan({ on:true, periods:[row('07:00', 'weekdays', 70, 76), row('07:00', 'weekends', 68, 76)] }, t).error, undefined, 'different days are fine');
  assert.match(checkPlan({ on:true, periods:Array(7).fill(row('07:00', 'all', 70, 76)) }, t).error, /Up to 6/);
  assert.equal(checkPlan({ on:true, periods:[row('07:00', 'all', 20.7, 24)] }, { unit:'C' }).plan.periods[0].heat, 20.5, 'Celsius in halves');
  assert.deepEqual(defaultPeriods().map(p => [p.at, p.heat, p.cool]), [['07:00', 70, 76], ['22:00', 66, 72]]);
  assert.equal(checkPlan({ on:true, periods:defaultPeriods('C') }, { unit:'C', deadband:1.5 }).error, undefined);
});

test('what a time sends depends on the mode; off waits', () => {
  const p = { heat:66, cool:72 };
  assert.deepEqual([periodChange(p, 'heat'), periodChange(p, 'emheat'), periodChange(p, 'cool'), periodChange(p, 'auto'), periodChange(p, 'off'), periodChange(null, 'heat')],
    [{ heat:66 }, { heat:66 }, { cool:72 }, { heat:66, cool:72 }, null, null]);
});

test('the card and Ask the house say what’s next on the schedule', async () => {
  const { planNextText, thermostatSentence, sampleThermostats } = await import('../thermostat-view.js');
  const plan = { on:true, periods:[{ at:'07:00', days:'weekdays', heat:70, cool:76 }, { at:'08:30', days:'weekends', heat:69, cool:76 }, { at:'22:00', days:'all', heat:66, cool:72 }] };
  const t = { mode:'heat', unit:'F' }, local = (...args) => new Date(...args).getTime();
  assert.equal(planNextText(t, plan, local(2026, 11, 7, 10, 0)), '66° at 10:00 PM');
  assert.equal(planNextText(t, plan, local(2026, 11, 7, 23, 0)), '70° tomorrow at 7:00 AM');
  assert.equal(planNextText(t, plan, local(2026, 11, 11, 23, 0)), '69° tomorrow at 8:30 AM', 'Friday night: Saturday’s later start');
  assert.equal(planNextText(t, { on:true, periods:[{ at:'09:00', days:'weekends', heat:68, cool:75 }] }, local(2026, 11, 9, 10, 0)), '68° Saturday at 9:00 AM', 'more than a day away: the day’s name');
  assert.equal(planNextText({ mode:'cool', unit:'F' }, plan, local(2026, 11, 7, 10, 0)), '72° at 10:00 PM');
  assert.equal(planNextText({ mode:'auto', unit:'F' }, plan, local(2026, 11, 7, 10, 0)), '66° to 72° at 10:00 PM');
  assert.equal(planNextText(t, { ...plan, on:false }, local(2026, 11, 7, 10, 0)), null);
  const upstairs = sampleThermostats().thermostats[1];
  assert.equal(thermostatSentence({ ...upstairs, next:'65° at 10:00 PM' }), 'Upstairs: 68° inside, 45% humidity. Idle, set to 68°. Next on your schedule: 65° at 10:00 PM.');
});
