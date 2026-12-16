const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const site = { domain: 'linkedin.com', minutes: 60 };
const at = (hour, min = 0) => new Date(2026, 8, 28, hour, min).getTime();

test('matches exact domains and subdomains, not lookalikes', () => {
  assert.equal(C.matchingSite('https://www.linkedin.com/feed', [site]), site);
  assert.equal(C.matchingSite('https://evil-linkedin.com', [site]), null);
  assert.equal(C.matchingSite('https://linkedin.com.evil.org', [site]), null);
  assert.equal(C.matchingSite('https://example.com', [site]), null);
  assert.equal(C.matchingSite('https://a.linkedin.com', [site, { domain: 'a.linkedin.com', minutes: 10 }]).minutes, 10);
  assert.equal(C.normalizeDomain('https://LinkedIn.com/feed'), 'linkedin.com');
  assert.equal(C.normalizeDomain('https://user:pass@linkedin.com'), null);
});

test('charges only recent activity, caps missing heartbeat gaps and idle at 60s', () => {
  const start = at(8);
  let u = C.freshUsage(start);
  for (let t = start; t < start + 60_000; t += 5_000) u = C.charge(u, site, t, t + 5_000, start);
  assert.equal(u.usedMs, 60_000);
  u = C.charge(u, site, start + 60_000, start + 90_000, start);
  assert.equal(u.usedMs, 60_000);
  u = C.charge(u, site, start + 90_000, start + 5 * 60_000, start + 90_000);
  assert.equal(u.usedMs, 70_000);
});

test('yellow means quota fraction exceeds elapsed fraction of local day', () => {
  const now = at(8, 30);
  let u = { ...C.freshUsage(now), usedMs: 25 * 60_000 };
  const s = C.status(site, u, now);
  assert.equal(s.yellow, true);
  assert.ok(s.etaMs > 0);
  // At 8:30 AM, 15/60 (25%) is below the elapsed day fraction (~35%), so it stays blue.
  u.usedMs = 15 * 60_000;
  assert.equal(C.status(site, u, now).yellow, false);
  u.usedMs = 5 * 60_000;
  assert.equal(C.status(site, u, now).yellow, false);
  u.usedMs = 54 * 60_000;
  assert.equal(C.status(site, u, now).glimmer, true);
});

test('quota blocks; one claimed grace period charges active use and expires', () => {
  const now = at(12);
  let u = { ...C.freshUsage(now), usedMs: 60 * 60_000 };
  assert.equal(C.status(site, u, now).blocked, true);
  u.graceClaimed = true;
  assert.equal(C.status(site, u, now).blocked, false);
  for (let t = now; t < now + C.GRACE_MS; t += 5_000) u = C.charge(u, site, t, t + 5_000, t);
  assert.equal(u.graceUsedMs, C.GRACE_MS);
  assert.equal(C.status(site, u, now + C.GRACE_MS).blocked, true);
});

test('local midnight resets usage and grace', () => {
  const before = new Date(2026, 8, 28, 23, 59, 59).getTime();
  let u = { ...C.freshUsage(before), usedMs: 30_000, graceClaimed: true };
  u = C.charge(u, site, before, before + 5_000, before);
  assert.equal(u.usedMs, 4_000);
  assert.equal(u.graceClaimed, false);
  assert.equal(C.status(site, u, before + 5_000).blocked, false);
});

test('topFocusDomains ranks by count, caps at 10, and breaks ties alphabetically', () => {
  const counts = {};
  for (let i = 1; i <= 12; i++) counts[`site${String(i).padStart(2, '0')}.com`] = i;
  counts['alpha.com'] = 10;
  counts['zero.com'] = 0;
  const top = C.topFocusDomains(counts);
  assert.equal(top.length, 10);
  assert.deepEqual(top[0], { domain: 'site12.com', count: 12 });
  assert.deepEqual(top[1], { domain: 'site11.com', count: 11 });
  assert.deepEqual(top[2], { domain: 'alpha.com', count: 10 });
  assert.deepEqual(top[3], { domain: 'site10.com', count: 10 });
  assert.deepEqual(top[9], { domain: 'site04.com', count: 4 });
  assert.equal(Object.keys(counts).length, 14);
});

test('appendFocusDomain appends cleanly and avoids duplicates across URL/www variants', () => {
  assert.equal(C.appendFocusDomain('', 'linkedin.com'), 'linkedin.com');
  assert.equal(C.appendFocusDomain('   ', 'linkedin.com'), 'linkedin.com');
  assert.equal(C.appendFocusDomain('linkedin.com', 'x.com'), 'linkedin.com, x.com');
  assert.equal(C.appendFocusDomain('linkedin.com, ', 'x.com'), 'linkedin.com, x.com');
  assert.equal(C.appendFocusDomain('https://www.linkedin.com/feed', 'linkedin.com'), 'https://www.linkedin.com/feed');
  assert.equal(C.appendFocusDomain('linkedin.com, x.com', 'WWW.X.COM'), 'linkedin.com, x.com');
});

test('unfinished grace yesterday is not carried into today on X or LinkedIn', () => {
  const evening = at(23, 30);
  const morning = new Date(2026, 8, 29, 9).getTime();
  for (const domain of ['x.com', 'linkedin.com']) {
    const tracked = { domain, minutes: 60 };
    const yesterday = { ...C.freshUsage(evening), usedMs: 60 * 60_000,
      graceClaimed: true, graceUsedMs: 2 * 60_000 };
    // A fresh request, or an old session settling after an overnight browser pause.
    for (const today of [C.usageForDay(yesterday, morning), C.charge(yesterday, tracked, evening, morning, evening)]) {
      const state = C.status(tracked, today, morning);
      assert.equal(state.date, C.dayKey(morning));
      assert.equal(state.usedMs, 0);
      assert.equal(state.graceClaimed, false);
      assert.equal(state.graceRemainingMs, C.GRACE_MS);
      assert.equal(state.blocked, false);
    }
  }
});

test('normalizeSchedule validates domains, days, and time windows', () => {
  const always = C.normalizeSchedule({
    id: 's1', domains: ['https://www.x.com/home', 'linkedin.com', 'x.com'],
    days: [5, 1, 2, 3, 4, 1], allDay: true
  });
  assert.deepEqual(always, {
    id: 's1', domains: ['x.com', 'linkedin.com'],
    days: [1, 2, 3, 4, 5], allDay: true, startMin: 540, endMin: 1020, enabled: true,
    committed: false, reason: ''
  });
  assert.equal(C.normalizeSchedule({ id: 's2', domains: [], days: [1], allDay: true }), null);
  assert.equal(C.normalizeSchedule({ id: 's3', domains: ['x.com'], days: [], allDay: true }), null);
  assert.equal(C.normalizeSchedule({ id: 's4', domains: ['x.com'], days: [1], allDay: false, startMin: 540, endMin: 540 }), null);
  assert.equal(C.normalizeSchedule({ id: '', domains: ['x.com'], days: [1], allDay: true }), null);
});

test('isScheduleActive handles all-day, same-day, overnight, and disabled schedules', () => {
  // 2026-09-28 is a Monday (day 1).
  const mon = (h, m = 0) => new Date(2026, 8, 28, h, m).getTime();
  const sat = (h, m = 0) => new Date(2026, 9, 3, h, m).getTime();

  const always = { id: 'a', domains: ['x.com'], days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startMin: 540, endMin: 1020, enabled: true };
  assert.equal(C.isScheduleActive(always, mon(3, 0)), true);
  assert.equal(C.isScheduleActive({ ...always, enabled: false }, mon(3, 0)), false);

  const work = { id: 'w', domains: ['reddit.com'], days: [1, 2, 3, 4, 5], allDay: false, startMin: 9 * 60, endMin: 17 * 60, enabled: true };
  assert.equal(C.isScheduleActive(work, mon(8, 59)), false);
  assert.equal(C.isScheduleActive(work, mon(9, 0)), true);
  assert.equal(C.isScheduleActive(work, mon(16, 59)), true);
  assert.equal(C.isScheduleActive(work, mon(17, 0)), false);
  assert.equal(C.isScheduleActive(work, sat(12, 0)), false);

  const night = { id: 'n', domains: ['youtube.com'], days: [1, 2, 3, 4, 5], allDay: false, startMin: 22 * 60, endMin: 7 * 60, enabled: true };
  assert.equal(C.isScheduleActive(night, mon(6, 30)), false); // Sunday not selected
  assert.equal(C.isScheduleActive(night, mon(22, 0)), true);
  assert.equal(C.isScheduleActive(night, new Date(2026, 8, 29, 6, 59).getTime()), true); // Tue morning from Mon night
  assert.equal(C.isScheduleActive(night, new Date(2026, 8, 29, 7, 0).getTime()), false);
  assert.equal(C.isScheduleActive(night, sat(6, 30)), true); // Sat morning from Fri night
  assert.equal(C.isScheduleActive(night, sat(23, 0)), false); // Sat night not selected
});

test('nextScheduleBoundary computes upcoming start and end transitions', () => {
  const mon = (h, m = 0) => new Date(2026, 8, 28, h, m).getTime();
  const always = { id: 'a', domains: ['x.com'], days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startMin: 540, endMin: 1020, enabled: true };
  assert.equal(C.nextScheduleBoundary([always], mon(10)), null);

  const weekdaysAllDay = { id: 'wd', domains: ['x.com'], days: [1, 2, 3, 4, 5], allDay: true, startMin: 540, endMin: 1020, enabled: true };
  assert.equal(C.nextScheduleBoundary([weekdaysAllDay], mon(10)), new Date(2026, 9, 3, 0, 0).getTime()); // Saturday 00:00

  const work = { id: 'w', domains: ['reddit.com'], days: [1, 2, 3, 4, 5], allDay: false, startMin: 9 * 60, endMin: 17 * 60, enabled: true };
  assert.equal(C.nextScheduleBoundary([work], mon(8, 30)), mon(9, 0));
  assert.equal(C.nextScheduleBoundary([work], mon(9, 0)), mon(17, 0));
});

test('effectiveBlockedDomains unions one-off focus block and active schedules', () => {
  const now = new Date(2026, 8, 28, 10, 0).getTime(); // Mon 10:00
  const focus = { domains: ['news.ycombinator.com', 'x.com'], startedAt: now - 1000, until: now + 60_000 };
  const schedules = [
    { id: '1', domains: ['x.com', 'linkedin.com'], days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startMin: 540, endMin: 1020, enabled: true },
    { id: '2', domains: ['reddit.com'], days: [0, 6], allDay: true, startMin: 540, endMin: 1020, enabled: true },
    { id: '3', domains: ['youtube.com'], days: [1], allDay: true, startMin: 540, endMin: 1020, enabled: false }
  ];
  assert.deepEqual(C.effectiveBlockedDomains(focus, schedules, now), ['news.ycombinator.com', 'x.com', 'linkedin.com']);
  assert.deepEqual(C.effectiveBlockedDomains(null, schedules, now), ['x.com', 'linkedin.com']);
});

test('formatScheduleSummary formats concise day and time labels', () => {
  assert.equal(C.formatScheduleSummary({ days: [0, 1, 2, 3, 4, 5, 6], allDay: true, startMin: 540, endMin: 1020 }), 'Every day · All day');
  assert.equal(C.formatScheduleSummary({ days: [1, 2, 3, 4, 5], allDay: false, startMin: 540, endMin: 1020 }), 'Weekdays · 9:00 AM – 5:00 PM');
  assert.equal(C.formatScheduleSummary({ days: [0, 6], allDay: true, startMin: 540, endMin: 1020 }), 'Weekends · All day');
  assert.equal(C.formatScheduleSummary({ days: [0, 1, 3], allDay: false, startMin: 22 * 60, endMin: 7 * 60 }), 'Mon, Wed, Sun · 10:00 PM – 7:00 AM');
});

test('normalizeReason trims, collapses whitespace, and caps length', () => {
  assert.equal(C.normalizeReason('  Comparing myself\n  on X makes me unhappy.  '), 'Comparing myself on X makes me unhappy.');
  assert.equal(C.normalizeReason('   '), '');
  assert.equal(C.normalizeReason(null), '');
  assert.equal(C.normalizeReason('a'.repeat(400)).length, C.MAX_REASON_LENGTH);
});

test('normalizeSchedule preserves committed flag and optional reason with safe defaults', () => {
  const base = C.normalizeSchedule({
    id: 's1', domains: ['x.com'], days: [1, 2, 3, 4, 5], allDay: true
  });
  assert.equal(base.committed, false);
  assert.equal(base.reason, '');

  const committed = C.normalizeSchedule({
    id: 's2', domains: ['x.com'], days: [0, 1, 2, 3, 4, 5, 6], allDay: true,
    committed: true, reason: '  I compare myself on X and feel worse. '
  });
  assert.equal(committed.committed, true);
  assert.equal(committed.reason, 'I compare myself on X and feel worse.');
});

test('activeBlockReasons returns deduplicated reasons from active focus block and schedules only', () => {
  const now = new Date(2026, 8, 28, 10, 0).getTime(); // Mon 10:00
  const focus = { domains: ['x.com'], startedAt: now - 1000, until: now + 60_000, reason: 'Finish draft first' };
  const schedules = [
    { id: '1', domains: ['x.com'], days: [1], allDay: true, startMin: 540, endMin: 1020, enabled: true, reason: 'No comparison spiral' },
    { id: '2', domains: ['reddit.com'], days: [1], allDay: true, startMin: 540, endMin: 1020, enabled: false, reason: 'Paused reason' },
    { id: '3', domains: ['youtube.com'], days: [0], allDay: true, startMin: 540, endMin: 1020, enabled: true, reason: 'Weekend only' },
    { id: '4', domains: ['linkedin.com'], days: [1], allDay: true, startMin: 540, endMin: 1020, enabled: true, reason: 'No comparison spiral' }
  ];
  assert.deepEqual(C.activeBlockReasons(focus, schedules, now), [
    { domains: ['x.com'], reason: 'Finish draft first' },
    { domains: ['x.com'], reason: 'No comparison spiral' }
  ]);
  const expired = { ...focus, until: now - 1 };
  assert.deepEqual(C.activeBlockReasons(expired, schedules, now), [
    { domains: ['x.com'], reason: 'No comparison spiral' }
  ]);
});

test('isTrackableProcrastinationDomain allows public domains and skips local or IP hosts', () => {
  assert.equal(C.isTrackableProcrastinationDomain('https://www.x.com/home'), true);
  assert.equal(C.isTrackableProcrastinationDomain('news.ycombinator.com'), true);
  assert.equal(C.isTrackableProcrastinationDomain('http://localhost/app'), false);
  assert.equal(C.isTrackableProcrastinationDomain('http://app.localhost/'), false);
  assert.equal(C.isTrackableProcrastinationDomain('http://printer.local/'), false);
  assert.equal(C.isTrackableProcrastinationDomain('http://127.0.0.1/'), false);
  assert.equal(C.isTrackableProcrastinationDomain('intranet'), false);
});

test('recordDomainOpen and evaluateVisitSuggestion enforce rolling window, threshold, and cooldown', () => {
  const t0 = at(10, 0);
  const windowMs = 15 * 60_000;
  let visits = C.recordDomainOpen([], t0, windowMs);
  visits = C.recordDomainOpen(visits, t0 + 4 * 60_000, windowMs);
  assert.equal(C.evaluateVisitSuggestion(visits, null, t0 + 4 * 60_000), null);

  visits = C.recordDomainOpen(visits, t0 + 8 * 60_000, windowMs);
  assert.deepEqual(C.evaluateVisitSuggestion(visits, null, t0 + 8 * 60_000), {
    count: 3,
    windowMinutes: 15,
    blockMinutes: 60
  });

  // Cooldown suppresses suggestion until it expires.
  assert.equal(C.evaluateVisitSuggestion(visits, t0 + 68 * 60_000, t0 + 8 * 60_000), null);
  assert.equal(C.evaluateVisitSuggestion(visits, null, t0 + 8 * 60_000, { enabled: false }), null);

  // Visits older than the rolling window drop out.
  visits = C.recordDomainOpen(visits, t0 + 16 * 60_000, windowMs);
  assert.equal(visits.length, 3); // t0 expired, 4m/8m/16m remain
});

test('mergeFocusBlockDomain creates a single-site block or appends to an active block safely', () => {
  const now = at(11, 0);
  const fresh = C.mergeFocusBlockDomain(null, 'https://www.x.com/home', 60, now);
  assert.equal(fresh.added, true);
  assert.equal(fresh.appended, false);
  assert.deepEqual(fresh.focusBlock, {
    domains: ['x.com'],
    startedAt: now,
    until: now + 60 * 60_000
  });

  // Appending to an active block with >60m remaining keeps the longer end time and reason.
  const longBlock = {
    domains: ['linkedin.com'],
    startedAt: now - 10 * 60_000,
    until: now + 110 * 60_000,
    reason: 'Finish quarterly memo'
  };
  const appendedLong = C.mergeFocusBlockDomain(longBlock, 'reddit.com', 60, now);
  assert.equal(appendedLong.added, true);
  assert.equal(appendedLong.appended, true);
  assert.deepEqual(appendedLong.focusBlock.domains, ['linkedin.com', 'reddit.com']);
  assert.equal(appendedLong.focusBlock.until, longBlock.until);
  assert.equal(appendedLong.focusBlock.reason, 'Finish quarterly memo');

  // Appending to an active block with <60m remaining extends until to cover 60m.
  const shortBlock = { domains: ['linkedin.com'], startedAt: now - 50 * 60_000, until: now + 10 * 60_000 };
  const appendedShort = C.mergeFocusBlockDomain(shortBlock, 'x.com', 60, now);
  assert.deepEqual(appendedShort.focusBlock.domains, ['linkedin.com', 'x.com']);
  assert.equal(appendedShort.focusBlock.until, now + 60 * 60_000);

  // Duplicate domain does not duplicate or mark added.
  const dup = C.mergeFocusBlockDomain(longBlock, 'www.linkedin.com', 60, now);
  assert.equal(dup.added, false);
  assert.deepEqual(dup.focusBlock.domains, ['linkedin.com']);

  // Enforces 50-site cap when appending a new site.
  const fullBlock = {
    domains: Array.from({ length: 50 }, (_, i) => `s${i}.example`),
    startedAt: now,
    until: now + 60 * 60_000
  };
  assert.ok(C.mergeFocusBlockDomain(fullBlock, 'extra.example', 60, now).error);
});

test('normalizeProcrastinationSettings applies defaults and deduplicates ignored domains', () => {
  assert.deepEqual(C.normalizeProcrastinationSettings(undefined), {
    enabled: true,
    threshold: 3,
    windowMinutes: 15,
    blockMinutes: 60,
    ignoredDomains: []
  });
  assert.deepEqual(C.normalizeProcrastinationSettings({
    enabled: false,
    threshold: 5,
    windowMinutes: 30,
    blockMinutes: 99,
    ignoredDomains: ['https://www.google.com/search', 'google.com', 'github.com', 'not valid']
  }), {
    enabled: false,
    threshold: 5,
    windowMinutes: 30,
    blockMinutes: 60,
    ignoredDomains: ['google.com', 'github.com']
  });
});
