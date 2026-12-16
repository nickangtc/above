const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const AboveCore = require('../core.js');

const source = readFileSync(join(__dirname, '../background.js'), 'utf8');

function worker(initial = {}, initialNow = Date.now(), initialSession = {}) {
  let now = initialNow;
  let rule;
  const alarms = new Map();
  const storage = { sites: [{ domain: 'linkedin.com', minutes: 60 }], ...initial };
  const sessionStorage = { ...initialSession };
  const tab = { id: 1, windowId: 1, active: true, url: 'https://www.linkedin.com/feed/' };
  const tabsById = new Map([[1, tab]]);
  const focusPage = 'chrome-extension://test/focus.html';
  const navigations = [];
  const tabMessages = [];
  const event = () => ({ addListener(listener) { this.fire = listener; } });
  const chrome = {
    runtime: { getURL: () => focusPage, onMessage: event() },
    storage: {
      local: {
        get: async () => ({ ...storage }),
        set: async data => { Object.assign(storage, data); },
        remove: async key => { delete storage[key]; }
      },
      session: {
        get: async () => ({ ...sessionStorage }),
        set: async data => { Object.assign(sessionStorage, JSON.parse(JSON.stringify(data))); }
      }
    },
    declarativeNetRequest: { updateDynamicRules: async ({ addRules }) => { rule = addRules[0]; } },
    alarms: {
      onAlarm: event(),
      create: async (name, options) => { alarms.set(name, { name, ...options }); },
      clear: async name => { alarms.delete(name); }
    },
    tabs: {
      get: async id => tabsById.get(id) || tab,
      query: async () => Array.from(tabsById.values()),
      update: async (id, { url }) => { navigations.push([id, url]); },
      sendMessage: async (id, payload) => { tabMessages.push([id, payload]); },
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
    navigate: (url, frameId = 0, options = {}) => {
      const targetTabId = options.tabId ?? tab.id;
      let targetTab = tabsById.get(targetTabId);
      if (!targetTab) {
        targetTab = { id: targetTabId, windowId: 1, active: options.active ?? true, url };
        tabsById.set(targetTabId, targetTab);
      } else {
        if (options.active !== undefined) targetTab.active = options.active;
        if (frameId === 0) targetTab.url = url;
      }
      chrome.webNavigation.onCommitted.fire({
        tabId: targetTabId,
        frameId,
        url,
        transitionType: options.transitionType || 'typed',
        transitionQualifiers: options.transitionQualifiers || [],
        documentLifecycle: options.documentLifecycle
      });
    },
    closeTab: tabId => {
      tabsById.delete(tabId);
      chrome.tabs.onRemoved.fire(tabId);
    },
    storage, sessionStorage, tab, tabsById, focusPage, navigations, tabMessages, alarms,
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

test('focus block and committed recurring schedules persist optional reasons', async () => {
  const monday10am = new Date(2026, 8, 28, 10, 0).getTime();
  const w = worker({}, monday10am);

  const start = await w.send('startFocusBlock', {
    domains: ['x.com'],
    minutes: 60,
    reason: '  Stay present for deep work  '
  });
  assert.equal(start.ok, true);
  assert.equal(w.storage.focusBlock.reason, 'Stay present for deep work');

  const saved = await w.send('saveFocusSchedules', {
    schedules: [{
      id: 'committed-x',
      domains: ['x.com'],
      days: [0, 1, 2, 3, 4, 5, 6],
      allDay: true,
      enabled: true,
      committed: true,
      reason: "I'm always comparing myself with others on X, and it makes me unhappy."
    }]
  });
  assert.equal(saved.ok, true);
  assert.equal(saved.value[0].committed, true);
  assert.equal(saved.value[0].reason, "I'm always comparing myself with others on X, and it makes me unhappy.");
});

test('repeat opens in a short interval suggest a 60m focus block and ignore intra-site/reloads/back-forward', async () => {
  const t0 = new Date(2026, 8, 28, 10, 0).getTime();
  const w = worker({}, t0);

  // Open x.com in tab 2, then browse within x.com, reload, and hit back — should only count once.
  w.navigate('https://x.com/home', 0, { tabId: 2 });
  w.navigate('https://www.x.com/explore', 0, { tabId: 2 });
  w.navigate('https://x.com/home', 0, { tabId: 2, transitionType: 'reload' });
  w.navigate('https://example.com', 0, { tabId: 2 });
  w.navigate('https://x.com/home', 0, { tabId: 2, transitionQualifiers: ['forward_back'] });
  // Background tab open does not count.
  w.navigate('https://x.com/notifications', 0, { tabId: 3, active: false });
  await w.send('getSettings');
  assert.equal(w.tabMessages.length, 0);

  // Second intentional open in a new tab 3 minutes later.
  w.advance(3 * 60_000);
  w.navigate('https://x.com/home', 0, { tabId: 4, active: true });
  await w.send('getSettings');
  assert.equal(w.tabMessages.length, 0);

  // Third intentional open 3 minutes later triggers the suggestion.
  w.advance(3 * 60_000);
  w.navigate('https://www.x.com/home', 0, { tabId: 5, active: true });
  await w.send('getSettings');
  assert.equal(w.tabMessages.length, 1);
  assert.equal(w.tabMessages[0][0], 5);
  assert.equal(w.tabMessages[0][1].type, 'showBlockSuggestion');
  assert.equal(w.tabMessages[0][1].suggestion.domain, 'x.com');
  assert.equal(w.tabMessages[0][1].suggestion.count, 3);
  assert.equal(w.tabMessages[0][1].suggestion.blockMinutes, 60);

  // Pull via pulse also delivers the suggestion so late-loading content scripts never miss it.
  const tab5 = w.tabsById.get(5);
  const pulseRes = await w.send('pulse', { visible: true, activity: true }, { tab: tab5, url: tab5.url });
  assert.equal(pulseRes.ok, true);
  assert.equal(pulseRes.suggestion.domain, 'x.com');

  // Accepting creates a 60-minute focus block for x.com, increments counts, and redirects open x.com tabs.
  const accepted = await w.send('acceptBlockSuggestion', { domain: 'x.com' }, { tab: tab5, url: tab5.url });
  assert.equal(accepted.ok, true);
  assert.deepEqual(w.storage.focusBlock.domains, ['x.com']);
  assert.equal(w.storage.focusBlock.until - w.storage.focusBlock.startedAt, 60 * 60_000);
  assert.equal(w.storage.focusDomainCounts['x.com'], 1);
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['x.com']);
  assert.ok(w.navigations.some(([id, url]) => id === 5 && url === w.focusPage));
});

test('accepting a block suggestion appends to an active focus block and preserves existing sites', async () => {
  const t0 = new Date(2026, 8, 28, 10, 0).getTime();
  const w = worker({}, t0);

  // Start a 30-minute focus block for linkedin.com.
  assert.equal((await w.send('startFocusBlock', {
    domains: ['linkedin.com'],
    minutes: 30,
    reason: 'Deep work sprint'
  })).ok, true);

  // Open reddit.com 3 times quickly while linkedin.com is blocked.
  for (let i = 0; i < 3; i++) {
    w.advance(60_000);
    w.navigate('https://www.reddit.com/', 0, { tabId: 10 + i, active: true });
  }
  await w.send('getSettings');
  const lastMsg = w.tabMessages[w.tabMessages.length - 1][1];
  assert.equal(lastMsg.suggestion.domain, 'reddit.com');
  assert.deepEqual(Array.from(lastMsg.suggestion.activeFocusBlock.domains), ['linkedin.com']);

  // Accepting appends reddit.com (compatible with comma-separated options input) and extends to 60m.
  const accepted = await w.send('acceptBlockSuggestion', { domain: 'reddit.com' });
  assert.equal(accepted.ok, true);
  assert.deepEqual(w.storage.focusBlock.domains, ['linkedin.com', 'reddit.com']);
  assert.equal(w.storage.focusBlock.reason, 'Deep work sprint');
  assert.equal(w.storage.focusBlock.until, t0 + 3 * 60_000 + 60 * 60_000);
  assert.equal(w.storage.focusDomainCounts['linkedin.com'], 1);
  assert.equal(w.storage.focusDomainCounts['reddit.com'], 1);
  assert.deepEqual(Array.from(w.rule.condition.requestDomains), ['linkedin.com', 'reddit.com']);
});

test('dismissing snoozes suggestions, ignoring persists opt-out, and session state survives worker restart', async () => {
  const t0 = new Date(2026, 8, 28, 10, 0).getTime();
  const w1 = worker({}, t0);

  // Two opens before service worker restarts.
  w1.navigate('https://news.ycombinator.com/', 0, { tabId: 2, active: true });
  w1.advance(2 * 60_000);
  w1.navigate('https://news.ycombinator.com/', 0, { tabId: 3, active: true });
  await w1.send('getSettings');

  // Simulate MV3 service worker restart preserving local + session storage.
  const w2 = worker(w1.storage, t0 + 4 * 60_000, w1.sessionStorage);
  w2.navigate('https://news.ycombinator.com/', 0, { tabId: 4, active: true });
  await w2.send('getSettings');
  assert.equal(w2.tabMessages.length, 1);
  assert.equal(w2.tabMessages[0][1].suggestion.domain, 'news.ycombinator.com');

  // Dismiss snoozes for 60 minutes.
  await w2.send('dismissBlockSuggestion', { domain: 'news.ycombinator.com' });
  for (let i = 0; i < 3; i++) {
    w2.advance(60_000);
    w2.navigate('https://news.ycombinator.com/', 0, { tabId: 20 + i, active: true });
  }
  await w2.send('getSettings');
  assert.equal(w2.tabMessages.filter(([, m]) => m.type === 'showBlockSuggestion').length, 1);

  // Ignore permanently opts out a domain.
  const ignored = await w2.send('ignoreSuggestionDomain', { domain: 'github.com' });
  assert.equal(ignored.ok, true);
  assert.deepEqual(w2.storage.procrastinationSettings.ignoredDomains, ['github.com']);
  for (let i = 0; i < 3; i++) {
    w2.advance(60_000);
    w2.navigate('https://github.com/', 0, { tabId: 30 + i, active: true });
  }
  await w2.send('getSettings');
  assert.equal(w2.tabMessages.filter(([, m]) => m.type === 'showBlockSuggestion').length, 1);
});
