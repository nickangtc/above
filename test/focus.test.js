const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const AboveCore = require('../core.js');

const source = readFileSync(join(__dirname, '../background.js'), 'utf8');

function worker(initial = {}, initialNow = Date.now()) {
  let now = initialNow;
  let rule;
  const alarms = new Map();
  const storage = { sites: [{ domain: 'linkedin.com', minutes: 60 }], ...initial };
  const tab = { id: 1, windowId: 1, active: true, url: 'https://www.linkedin.com/feed/' };
  const focusPage = 'chrome-extension://test/focus.html';
  const navigations = [];
  const event = () => ({ addListener(listener) { this.fire = listener; } });
  const chrome = {
    runtime: { getURL: () => focusPage, onMessage: event() },
    storage: { local: {
      get: async () => ({ ...storage }),
      set: async data => { Object.assign(storage, data); },
      remove: async key => { delete storage[key]; }
    } },
    declarativeNetRequest: { updateDynamicRules: async ({ addRules }) => { rule = addRules[0]; } },
    alarms: {
      onAlarm: event(),
      create: async (name, options) => { alarms.set(name, { name, ...options }); },
      clear: async name => { alarms.delete(name); }
    },
    tabs: {
      get: async () => tab, query: async () => [tab], update: async (id, { url }) => { navigations.push([id, url]); },
      onActivated: event(), onRemoved: event(), onUpdated: event()
    },
    windows: { get: async () => ({ focused: true }), onFocusChanged: event() },
    webNavigation: { onBeforeNavigate: event(), onCommitted: event() },
    action: { onClicked: event() }
  };
  vm.runInNewContext(source, { AboveCore, importScripts() {}, chrome, console, Date: { now: () => now } });
  return {
    send: (type, fields = {}, sender = {}) => new Promise(resolve => chrome.runtime.onMessage.fire({ type, ...fields }, sender, resolve)),
    advance: ms => { now += ms; },
    setNow: ts => { now = ts; },
    expire: () => chrome.alarms.onAlarm.fire(alarms.get('focus-expiry')),
    fireAlarm: name => chrome.alarms.onAlarm.fire(alarms.get(name)),
    navigate: (url, frameId = 0) => {
      if (frameId === 0) tab.url = url;
      chrome.webNavigation.onCommitted.fire({ tabId: tab.id, frameId, url });
    },
    storage, tab, focusPage, navigations, alarms,
    get rule() { return rule; }
  };
}

test('focus installs a main-frame redirect, does not charge usage, and removes the rule at expiry', async () => {
  const w = worker();
  const start = await w.send('startFocusBlock', { domains: ['https://www.linkedin.com/feed/', 'x.com'], minutes: 60 });
  assert.equal(start.ok, true);
  assert.equal(start.value.until - start.value.startedAt, 60 * 60_000);
  assert.equal(w.storage.focusBlock.startedAt, start.value.startedAt);
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['linkedin.com', 'x.com']);
  assert.deepEqual(Array.from(w.rule.condition.resourceTypes), ['main_frame']);
  assert.equal(w.rule.action.redirect.extensionPath, '/focus.html');
  assert.deepEqual(w.navigations, [[1, w.focusPage]]);
  assert.equal((await w.send('startFocusBlock', { domains: ['example.com'], minutes: 30 })).ok, false);
  const sender = { tab: w.tab, url: w.tab.url };
  for (let i = 0; i < 2; i++) {
    assert.equal((await w.send('pulse', { visible: true, activity: true }, sender)).value, null);
    w.advance(5_000);
  }
  assert.equal((await w.send('getSettings')).value.statuses[0].usedMs, 0);
  w.navigate('https://x.com/home');
  await w.send('getSettings');
  assert.deepEqual(w.navigations, [[1, w.focusPage], [1, w.focusPage]]);
  w.navigate('https://example.com');
  w.navigate('https://x.com/embedded', 1);
  await w.send('getSettings');
  assert.equal(w.navigations.length, 2);
  w.tab.url = 'https://www.linkedin.com/feed/';
  w.advance(60 * 60_000);
  w.expire();
  await w.send('getSettings');
  assert.equal(w.rule, undefined);
  assert.equal(w.storage.focusBlock, undefined);
  assert.equal((await w.send('pulse', { visible: true, activity: true }, sender)).value.domain, 'linkedin.com');
});

test('focus tracks domain counts across sessions, keeps all domains, and ignores failed starts', async () => {
  const w = worker({ focusDomainCounts: { 'linkedin.com': 2, 'news.ycombinator.com': 1 } });
  assert.equal((await w.send('startFocusBlock', {
    domains: ['https://www.linkedin.com/feed/', 'linkedin.com', 'x.com'],
    minutes: 30
  })).ok, true);
  assert.deepEqual({ ...w.storage.focusDomainCounts }, {
    'linkedin.com': 3,
    'news.ycombinator.com': 1,
    'x.com': 1
  });
  // Active focus block rejects another start without incrementing counts.
  assert.equal((await w.send('startFocusBlock', { domains: ['x.com', 'reddit.com'], minutes: 30 })).ok, false);
  assert.equal(w.storage.focusDomainCounts['x.com'], 1);
  assert.equal(w.storage.focusDomainCounts['reddit.com'], undefined);

  // Ending the block preserves all tracked counts.
  await w.send('endFocusBlock');
  assert.equal(w.storage.focusBlock, undefined);
  assert.equal(w.storage.focusDomainCounts['linkedin.com'], 3);

  // Adding more than 10 distinct domains retains every domain in storage.
  const batch = Array.from({ length: 11 }, (_, i) => `d${i}.example`);
  assert.equal((await w.send('startFocusBlock', { domains: batch, minutes: 30 })).ok, true);
  assert.equal(Object.keys(w.storage.focusDomainCounts).length, 14);
  assert.equal(AboveCore.topFocusDomains(w.storage.focusDomainCounts).length, 10);
  assert.equal(AboveCore.topFocusDomains(w.storage.focusDomainCounts)[0].domain, 'linkedin.com');
});

test('recurring always-on blocks coexist independently with one-off focus sessions', async () => {
  const monday10am = new Date(2026, 8, 28, 10, 0).getTime();
  const w = worker({}, monday10am);

  // Save a permanent block on x.com and linkedin.com.
  const saved = await w.send('saveFocusSchedules', {
    schedules: [{
      id: 'always-social',
      domains: ['x.com', 'linkedin.com'],
      days: [0, 1, 2, 3, 4, 5, 6],
      allDay: true,
      enabled: true
    }]
  });
  assert.equal(saved.ok, true);
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['x.com', 'linkedin.com']);
  // Open linkedin.com tab was redirected immediately.
  assert.deepEqual(w.navigations, [[1, w.focusPage]]);
  // Daily budget does not accumulate while blocked by a recurring schedule.
  const sender = { tab: w.tab, url: w.tab.url };
  assert.equal((await w.send('pulse', { visible: true, activity: true }, sender)).value, null);

  // Start a one-off focus block for other sites: union of both sets is enforced.
  assert.equal((await w.send('startFocusBlock', {
    domains: ['reddit.com', 'news.ycombinator.com'],
    minutes: 30
  })).ok, true);
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['reddit.com', 'news.ycombinator.com', 'x.com', 'linkedin.com']);

  // Ending the one-off focus block leaves the permanent block intact.
  await w.send('endFocusBlock');
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['x.com', 'linkedin.com']);

  // Disabling the recurring schedule immediately lifts the block.
  await w.send('saveFocusSchedules', {
    schedules: [{ ...saved.value[0], enabled: false }]
  });
  assert.equal(w.rule, undefined);
  assert.equal((await w.send('pulse', { visible: true, activity: true }, sender)).value.domain, 'linkedin.com');
});

test('scheduled time window activates and lifts via schedule alarm without disturbing focus session', async () => {
  const mon855 = new Date(2026, 8, 28, 8, 55).getTime();
  const mon900 = new Date(2026, 8, 28, 9, 0).getTime();
  const mon1700 = new Date(2026, 8, 28, 17, 0).getTime();
  const w = worker({}, mon855);

  const saved = await w.send('saveFocusSchedules', {
    schedules: [{
      id: 'work-hours',
      domains: ['linkedin.com'],
      days: [1, 2, 3, 4, 5],
      allDay: false,
      startMin: 9 * 60,
      endMin: 17 * 60,
      enabled: true
    }]
  });
  assert.equal(saved.ok, true);
  assert.equal(w.rule, undefined);
  assert.equal(w.alarms.get('focus-schedule').when, mon900);

  // At 9:00 AM, the schedule alarm activates the block and redirects the open tab.
  w.setNow(mon900);
  w.fireAlarm('focus-schedule');
  await w.send('getSettings');
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['linkedin.com']);
  assert.deepEqual(w.navigations, [[1, w.focusPage]]);
  assert.equal(w.alarms.get('focus-schedule').when, mon1700);

  // At 5:00 PM, the schedule alarm lifts the block.
  w.setNow(mon1700);
  w.fireAlarm('focus-schedule');
  await w.send('getSettings');
  assert.equal(w.rule, undefined);
});
