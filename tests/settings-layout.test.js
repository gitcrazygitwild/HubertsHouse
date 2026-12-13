import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';
import { settingsIndex, matchesSetting, findSettings, searchWords, currentSection } from '../settings-search.js';

const page = async () => new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8')).window.document;

test('Settings is grouped, every card sits in one group, and each jump chip names a group', async () => {
  const document = await page(), view = document.getElementById('view-settings');
  const groups = [...view.querySelectorAll('.settings-group')].map(g => g.id);
  assert.deepEqual(groups, ['settingsFrankie', 'settingsCalendar', 'settingsAlerts', 'settingsDevices', 'settingsApp', 'settingsHousehold']);
  assert.deepEqual([...view.querySelectorAll('[data-settings-jump]')].map(a => a.dataset.settingsJump), groups);
  const layout = {
    settingsFrankie:['huckleberrySettings', 'sleepSoundSettings', 'siriSettings', 'bathSettings'],
    settingsCalendar:['calendarSettings', 'flightSettings', 'birthdaySettings', 'trashSettings'],
    settingsAlerts:['remindersSettings', 'newsletterSettings', 'radioSettings'],
    settingsDevices:['litterSettings', 'feederSettings', 'devicesSettings', 'thermostatSettings'],
    settingsApp:['appearanceSettings', 'installSettings', 'monitorSettings', 'healthSettings'],
    settingsHousehold:['householdSettings']
  };
  for (const [group, cards] of Object.entries(layout)) assert.deepEqual([...document.getElementById(group).querySelectorAll('.settings-card')].map(c => c.id), cards, group);
  for (const group of view.querySelectorAll('.settings-group')) assert.ok(group.querySelector('.settings-group-title') && group.children.length > 1, `${group.id} has a title and cards`);
  for (const card of view.querySelectorAll('.settings-card')) assert.ok(card.id && card.dataset.keywords, `every card has an id and keywords (${card.id || card.textContent.slice(0, 30)})`);
});

test('searching Settings: titles, eyebrows, other names people use, and every word must match', async () => {
  const document = await page(), index = settingsIndex(document), ids = q => findSettings(q, index).map(s => s.id);
  assert.equal(index.length, 20);
  const flights = index.find(s => s.id === 'flightSettings');
  assert.deepEqual([flights.title, flights.groupName, flights.icon], ['Flights', 'Calendar & travel', '📅']);
  assert.equal(index.find(s => s.id === 'appearanceSettings').title, 'Look & theme', 'a card can be renamed for search with data-title');
  assert.deepEqual(searchWords('Flights, “Dark” mode!'), ['flight', 'dark', 'mode']);
  assert.deepEqual(ids('flights'), ['flightSettings', 'remindersSettings'], 'the card, and reminders (flight alerts)');
  assert.deepEqual(ids('dark mode'), ['appearanceSettings']);
  assert.deepEqual(ids('white noise'), ['sleepSoundSettings']);
  assert.deepEqual(ids('WHEELS UP'), ['flightSettings'], 'the eyebrow counts');
  assert.deepEqual(ids('icloud'), ['calendarSettings']);
  assert.deepEqual(ids('garbage'), ['trashSettings']);
  assert.ok(ids('sonos').includes('devicesSettings') && ids('sonos').includes('sleepSoundSettings'));
  assert.ok(ids('pets').includes('litterSettings'), 'the group name counts');
  assert.deepEqual(ids('kayak'), []);
  assert.equal(ids('').length, 20, 'an empty search shows everything');
  assert.deepEqual(ids('podcast'), ['radioSettings']);
  assert.deepEqual(ids('thermostat'), ['thermostatSettings']);
  assert.deepEqual(ids('air conditioning'), ['thermostatSettings']);
  assert.equal(matchesSetting(flights, 'flight zebra'), false, 'every word has to match');
  assert.equal(matchesSetting(flights, 'Ãirport'.replace('Ã', 'a')), true);
});

test('the section bar follows the page: the section whose top has passed the bar, the last at the very end', () => {
  const at = (...tops) => tops.map((top, i) => ({ id:`s${i}`, top, height:top === null ? 0 : 400 })).map(s => s.top === null ? { ...s, top:0 } : s);
  assert.equal(currentSection(at(120, 600, 1200), 100), 's0', 'before any has passed: the first');
  assert.equal(currentSection(at(-900, 80, 700), 100), 's1');
  assert.equal(currentSection(at(-2000, -900, -10), 100), 's2');
  assert.equal(currentSection(at(-900, 60, 300), 100, true), 's2', 'scrolled to the bottom: the last, even if short');
  assert.equal(currentSection(at(-900, null, 50), 100), 's2', 'a section hidden by search is skipped');
  assert.equal(currentSection([], 100), null);
});
