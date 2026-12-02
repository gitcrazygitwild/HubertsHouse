import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { JSDOM } from 'jsdom';

test('Settings is grouped, every card sits in one group, and each jump chip names a group', async () => {
  const { document } = new JSDOM(await readFile(new URL('../index.html', import.meta.url), 'utf8')).window;
  const view = document.getElementById('view-settings');
  const groups = [...view.querySelectorAll('.settings-group')].map(g => g.id);
  assert.deepEqual(groups, ['settingsFrankie', 'settingsHome', 'settingsDevices', 'settingsApp', 'settingsHousehold']);
  assert.deepEqual([...view.querySelectorAll('[data-settings-jump]')].map(a => a.dataset.settingsJump), groups);
  for (const [card, group] of Object.entries({
    huckleberrySettings:'settingsFrankie', remindersSettings:'settingsFrankie', sleepSoundSettings:'settingsFrankie', siriSettings:'settingsFrankie', bathSettings:'settingsFrankie',
    birthdaySettings:'settingsHome', trashSettings:'settingsHome', newsletterSettings:'settingsHome',
    litterSettings:'settingsDevices', feederSettings:'settingsDevices', devicesSettings:'settingsDevices',
    installSettings:'settingsApp', healthSettings:'settingsApp'
  })) {
    const el = document.getElementById(card); assert.ok(el, card);
    assert.equal(el.closest('.settings-group')?.id, group, `${card} is in ${group}`);
  }
  for (const group of view.querySelectorAll('.settings-group')) assert.ok(group.querySelector('.settings-group-title') && group.children.length > 1, `${group.id} has a title and cards`);
});
