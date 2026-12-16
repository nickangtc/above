importScripts("core.js");
const C = globalThis.AboveCore;
let sites = [];
let usage = {};
let session = null; // { tabId, domain, lastTick, lastActivity }
let queue = Promise.resolve();
const FOCUS_RULE_ID = 1;
const FOCUS_ALARM = "focus-expiry";
const SCHEDULE_ALARM = "focus-schedule";
const FOCUS_PAGE = chrome.runtime.getURL("focus.html");
let focusBlock = null;
let focusSchedules = [];
let focusDomainCounts = {};
let hasScheduleAlarm = false;
let procrastinationSettings = C.normalizeProcrastinationSettings();
let visitHistory = {}; // { [domain]: number[] }
let suggestionCooldowns = {}; // { [domain]: number }
let tabDomains = {}; // { [tabId]: domain }

function sendTabMessage(tabId, payload) {
  if (typeof chrome.tabs?.sendMessage !== "function") return Promise.resolve();
  return chrome.tabs.sendMessage(tabId, payload).catch(() => {});
}

async function notifyDomainTabs(domain, payload) {
  if (typeof chrome.tabs?.sendMessage !== "function") return;
  const tabs = await chrome.tabs.query({}).catch(() => []);
  await Promise.allSettled(
    tabs
      .filter(tab => tab.id != null && C.focusDomain(tab.url) === domain)
      .map(tab => sendTabMessage(tab.id, payload))
  );
}

function pruneSessionState(now) {
  const cutoff = now - procrastinationSettings.windowMinutes * 60_000;
  for (const domain of Object.keys(visitHistory)) {
    const pruned = Array.isArray(visitHistory[domain])
      ? visitHistory[domain].filter(ts => Number.isFinite(ts) && ts > cutoff && ts <= now)
      : [];
    if (pruned.length) visitHistory[domain] = pruned;
    else delete visitHistory[domain];
  }
  for (const domain of Object.keys(suggestionCooldowns)) {
    if (!Number.isFinite(suggestionCooldowns[domain]) || suggestionCooldowns[domain] <= now) {
      delete suggestionCooldowns[domain];
    }
  }
}

async function persistSessionState(now = Date.now()) {
  pruneSessionState(now);
  if (!chrome.storage?.session?.set) return;
  await chrome.storage.session.set({ visitHistory, suggestionCooldowns, tabDomains }).catch(() => {});
}

function suggestionForDomain(domain, now) {
  if (!domain || !procrastinationSettings.enabled) return null;
  if (!C.isTrackableProcrastinationDomain(domain)) return null;
  if (procrastinationSettings.ignoredDomains.includes(domain)) return null;
  const evaluated = C.evaluateVisitSuggestion(
    visitHistory[domain],
    suggestionCooldowns[domain],
    now,
    procrastinationSettings
  );
  if (!evaluated) return null;
  const activeFocusBlock = focusBlock && focusBlock.until > now
    ? { domains: focusBlock.domains, until: focusBlock.until }
    : null;
  return { domain, ...evaluated, activeFocusBlock };
}

const ready = Promise.all([
  chrome.storage.local.get([
    "sites", "usage", "focusBlock", "focusDomainCounts", "focusSchedules", "procrastinationSettings"
  ]),
  chrome.storage?.session?.get
    ? chrome.storage.session.get(["visitHistory", "suggestionCooldowns", "tabDomains"]).catch(() => ({}))
    : Promise.resolve({})
]).then(async ([data, sessionData]) => {
  sites = Array.isArray(data.sites) ? data.sites : [];
  usage = data.usage && typeof data.usage === "object" ? data.usage : {};
  focusBlock = data.focusBlock || null;
  focusDomainCounts = data.focusDomainCounts && typeof data.focusDomainCounts === "object" ? data.focusDomainCounts : {};
  focusSchedules = Array.isArray(data.focusSchedules) ? data.focusSchedules.map(C.normalizeSchedule).filter(Boolean) : [];
  procrastinationSettings = C.normalizeProcrastinationSettings(data.procrastinationSettings);
  visitHistory = sessionData?.visitHistory && typeof sessionData.visitHistory === "object" ? sessionData.visitHistory : {};
  suggestionCooldowns = sessionData?.suggestionCooldowns && typeof sessionData.suggestionCooldowns === "object" ? sessionData.suggestionCooldowns : {};
  tabDomains = sessionData?.tabDomains && typeof sessionData.tabDomains === "object" ? sessionData.tabDomains : {};
  pruneSessionState(Date.now());
  await syncFocusState(Date.now());
}).catch(error => console.error("Above startup:", error));

function updateFocusRule(domains) {
  return chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [FOCUS_RULE_ID],
    addRules: domains && domains.length ? [{
      id: FOCUS_RULE_ID,
      priority: 1,
      action: { type: "redirect", redirect: { extensionPath: "/focus.html" } },
      condition: { requestDomains: domains, urlFilter: "|http", resourceTypes: ["main_frame"] }
    }] : []
  });
}

async function enforceOpenFocusTabs(now) {
  if (session) {
    const tab = await chrome.tabs.get(session.tabId).catch(() => null);
    if (matchesFocus(tab?.url, now)) {
      settle(now);
      session = null;
      await persist();
    }
  }
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(tabs.filter(tab => matchesFocus(tab.pendingUrl || tab.url, now))
    .map(tab => chrome.tabs.update(tab.id, { url: FOCUS_PAGE })));
}

async function syncFocusState(now = Date.now(), { enforceOpenTabs = false } = {}) {
  if (focusBlock && focusBlock.until <= now) {
    await chrome.storage.local.remove("focusBlock");
    focusBlock = null;
    await chrome.alarms.clear(FOCUS_ALARM);
  }
  const domains = C.effectiveBlockedDomains(focusBlock, focusSchedules, now);
  await updateFocusRule(domains);
  const nextBoundary = C.nextScheduleBoundary(focusSchedules, now);
  if (nextBoundary != null) {
    await chrome.alarms.create(SCHEDULE_ALARM, { when: nextBoundary });
    hasScheduleAlarm = true;
  } else if (hasScheduleAlarm) {
    await chrome.alarms.clear(SCHEDULE_ALARM);
    hasScheduleAlarm = false;
  }
  if (focusBlock) {
    await chrome.alarms.create(FOCUS_ALARM, { when: focusBlock.until });
  }
  if (enforceOpenTabs && domains.length) {
    await enforceOpenFocusTabs(now);
  }
}

async function endFocusBlock(now = Date.now()) {
  focusBlock = null;
  await syncFocusState(now);
  await chrome.alarms.clear(FOCUS_ALARM);
  await chrome.storage.local.remove("focusBlock");
}

function matchesFocus(url, now = Date.now()) {
  const domains = C.effectiveBlockedDomains(focusBlock, focusSchedules, now);
  return domains.length > 0 && !!C.matchingSite(url, domains.map(domain => ({ domain })));
}

chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === FOCUS_ALARM) enqueue(() => syncFocusState(Date.now()));
  else if (name === SCHEDULE_ALARM) enqueue(() => syncFocusState(Date.now(), { enforceOpenTabs: true }));
});

// DNR is the first line of defense, but a site service worker can serve a
// navigation without a network request. Catch those navigations as well.
function enforceFocusNavigation({ tabId, frameId, url }) {
  if (frameId !== 0 || !/^https?:\/\//i.test(url)) return;
  enqueue(async () => {
    if (!matchesFocus(url)) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !matchesFocus(tab.pendingUrl || tab.url)) return;
    await chrome.tabs.update(tabId, { url: FOCUS_PAGE }).catch(() => {});
  });
}

function handleCommittedNavigation({ tabId, frameId, url, transitionType, transitionQualifiers, documentLifecycle }) {
  if (frameId !== 0 || documentLifecycle === "prerender") return;
  enqueue(async () => {
    const now = Date.now();
    if (!/^https?:\/\//i.test(url)) {
      if (tabId in tabDomains) {
        delete tabDomains[tabId];
        await persistSessionState(now);
      }
      return;
    }
    if (matchesFocus(url, now)) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab && matchesFocus(tab.pendingUrl || tab.url, now)) {
        delete tabDomains[tabId];
        await persistSessionState(now);
        await chrome.tabs.update(tabId, { url: FOCUS_PAGE }).catch(() => {});
      }
      return;
    }
    const domain = C.focusDomain(url);
    const previousDomain = tabDomains[tabId];
    if (domain) tabDomains[tabId] = domain;
    else delete tabDomains[tabId];

    const isBackForward = Array.isArray(transitionQualifiers) && transitionQualifiers.includes("forward_back");
    if (!domain || !C.isTrackableProcrastinationDomain(domain) ||
        previousDomain === domain ||
        transitionType === "reload" ||
        isBackForward ||
        !procrastinationSettings.enabled ||
        procrastinationSettings.ignoredDomains.includes(domain)) {
      await persistSessionState(now);
      return;
    }

    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !tab.active) {
      await persistSessionState(now);
      return;
    }

    visitHistory[domain] = C.recordDomainOpen(
      visitHistory[domain],
      now,
      procrastinationSettings.windowMinutes * 60_000
    );
    await persistSessionState(now);

    const suggestion = suggestionForDomain(domain, now);
    if (suggestion) {
      await sendTabMessage(tabId, { type: "showBlockSuggestion", suggestion });
    }
  });
}

chrome.webNavigation.onBeforeNavigate.addListener(enforceFocusNavigation);
chrome.webNavigation.onCommitted.addListener(handleCommittedNavigation);

// Serialize every transition, including storage writes. Events may arrive while another
// event is awaiting Chrome APIs; charging the same interval twice is not acceptable.
function enqueue(task) {
  const result = queue.then(async () => { await ready; return task(); });
  queue = result.catch(error => console.error("Above:", error));
  return result;
}

async function persist() {
  await chrome.storage.local.set({ usage });
}

function settle(now) {
  if (!session) return;
  const previous = usage[session.domain];
  const site = sites.find(s => s.domain === session.domain);
  if (site) {
    usage[site.domain] = C.charge(C.usageForDay(previous, session.lastTick), site,
      session.lastTick, now, session.lastActivity);
  }
  session.lastTick = now;
}

async function isForeground(tabId, windowId) {
  try {
    const [tab, win] = await Promise.all([chrome.tabs.get(tabId), chrome.windows.get(windowId)]);
    return tab.active && win.focused;
  } catch {
    return false;
  }
}

function stateFor(url, now) {
  const site = C.matchingSite(url, sites);
  if (!site) return null;
  usage[site.domain] = C.usageForDay(usage[site.domain], now);
  return C.status(site, usage[site.domain], now);
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  enqueue(async () => {
    const now = Date.now();
    if (message.type === "startFocusBlock") {
      if (focusBlock?.until > now) throw new Error("End the current focus block first.");
      const domains = Array.isArray(message.domains) ? message.domains.map(C.focusDomain) : [];
      if (!domains.length || domains.length > 50 || domains.some(domain => !domain)) {
        throw new Error("Enter up to 50 valid comma-separated site URLs or domains.");
      }
      if (![30, 60, 120, 240, 480].includes(message.minutes)) throw new Error("Choose a focus duration.");
      const reason = C.normalizeReason(message.reason);
      const next = {
        domains: [...new Set(domains)],
        startedAt: now,
        until: now + message.minutes * 60_000,
        ...(reason ? { reason } : {})
      };
      const nextCounts = { ...focusDomainCounts };
      for (const domain of next.domains) {
        nextCounts[domain] = (Number(nextCounts[domain]) || 0) + 1;
      }
      const mergedDomains = C.effectiveBlockedDomains(next, focusSchedules, now);
      await updateFocusRule(mergedDomains);
      try {
        await chrome.alarms.create(FOCUS_ALARM, { when: next.until });
        await chrome.storage.local.set({ focusBlock: next, focusDomainCounts: nextCounts });
      } catch (error) {
        await syncFocusState(now);
        throw error;
      }
      focusBlock = next;
      focusDomainCounts = nextCounts;
      for (const domain of next.domains) delete visitHistory[domain];
      await persistSessionState(now);
      // Already-open documents won't navigate through the new rule on their own.
      await enforceOpenFocusTabs(now);
      return focusBlock;
    }
    if (message.type === "endFocusBlock") {
      await endFocusBlock(now);
      return null;
    }
    if (message.type === "saveFocusSchedules") {
      if (!Array.isArray(message.schedules) || message.schedules.length > 50) {
        throw new Error("You can configure up to 50 recurring blocks.");
      }
      const cleaned = message.schedules.map(C.normalizeSchedule);
      if (cleaned.some(s => !s) || new Set(cleaned.map(s => s.id)).size !== cleaned.length) {
        throw new Error("Enter valid domains, days, and time range for each recurring block.");
      }
      await chrome.storage.local.set({ focusSchedules: cleaned });
      focusSchedules = cleaned;
      await syncFocusState(now, { enforceOpenTabs: true });
      return focusSchedules;
    }
    if (message.type === "getBlockSuggestion") {
      const url = sender.tab?.url || sender.url;
      if (!url || matchesFocus(url, now)) return null;
      const domain = C.focusDomain(url);
      return suggestionForDomain(domain, now);
    }
    if (message.type === "acceptBlockSuggestion") {
      const domain = C.focusDomain(message.domain || sender.tab?.url || sender.url);
      const merged = C.mergeFocusBlockDomain(focusBlock, domain, procrastinationSettings.blockMinutes, now);
      if (merged.error) throw new Error(merged.error);
      const next = merged.focusBlock;
      const nextCounts = { ...focusDomainCounts };
      if (merged.added) {
        nextCounts[domain] = (Number(nextCounts[domain]) || 0) + 1;
      }
      const mergedDomains = C.effectiveBlockedDomains(next, focusSchedules, now);
      await updateFocusRule(mergedDomains);
      try {
        await chrome.alarms.create(FOCUS_ALARM, { when: next.until });
        await chrome.storage.local.set({ focusBlock: next, focusDomainCounts: nextCounts });
      } catch (error) {
        await syncFocusState(now);
        throw error;
      }
      focusBlock = next;
      focusDomainCounts = nextCounts;
      delete visitHistory[domain];
      delete suggestionCooldowns[domain];
      await persistSessionState(now);
      await enforceOpenFocusTabs(now);
      return focusBlock;
    }
    if (message.type === "dismissBlockSuggestion") {
      const domain = C.focusDomain(message.domain || sender.tab?.url || sender.url);
      if (!domain) return null;
      suggestionCooldowns[domain] = now + C.SUGGESTION_COOLDOWN_MS;
      delete visitHistory[domain];
      await persistSessionState(now);
      await notifyDomainTabs(domain, { type: "hideBlockSuggestion", domain });
      return { dismissed: true };
    }
    if (message.type === "ignoreSuggestionDomain") {
      const domain = C.focusDomain(message.domain || sender.tab?.url || sender.url);
      if (!domain) throw new Error("Enter a valid site URL or domain.");
      const next = C.normalizeProcrastinationSettings({
        ...procrastinationSettings,
        ignoredDomains: [...procrastinationSettings.ignoredDomains, domain]
      });
      await chrome.storage.local.set({ procrastinationSettings: next });
      procrastinationSettings = next;
      delete visitHistory[domain];
      delete suggestionCooldowns[domain];
      await persistSessionState(now);
      await notifyDomainTabs(domain, { type: "hideBlockSuggestion", domain });
      return procrastinationSettings;
    }
    if (message.type === "saveProcrastinationSettings") {
      const next = C.normalizeProcrastinationSettings(message.settings);
      await chrome.storage.local.set({ procrastinationSettings: next });
      procrastinationSettings = next;
      await persistSessionState(now);
      return procrastinationSettings;
    }
    if ((message.type === "pulse" || message.type === "claimGrace") &&
        (matchesFocus(sender.url, now) || matchesFocus(sender.tab?.url, now))) return null;
    if (message.type === "pulse" && sender.tab?.id != null) {
      const tab = sender.tab;
      const site = C.matchingSite(tab.url || sender.url, sites);
      const foreground = await isForeground(tab.id, tab.windowId);
      // An unfocused tab or hidden document must never accumulate time.
      const eligible = site && foreground && message.visible === true;
      if (session && (!eligible || session.tabId !== tab.id || session.domain !== site.domain)) {
        settle(now);
        session = null;
      }
      if (eligible) {
        if (!session) session = { tabId: tab.id, domain: site.domain, lastTick: now, lastActivity: now };
        else settle(now); // Settle against OLD last activity before accepting a new input.
        if (message.activity === true) session.lastActivity = now;
      }
      await persist();
      const url = tab.url || sender.url;
      return {
        __pulseReply: true,
        value: stateFor(url, now),
        suggestion: suggestionForDomain(C.focusDomain(url), now)
      };
    }
    if (message.type === "getSettings") {
      return { sites, statuses: sites.map(site => C.status(site, C.usageForDay(usage[site.domain], now), now)) };
    }
    if (message.type === "saveSites") {
      if (!Array.isArray(message.sites) || message.sites.length > 100) throw new Error("Invalid site list");
      const cleaned = message.sites.map(item => ({ domain: C.normalizeDomain(item.domain), minutes: Number(item.minutes) }));
      if (cleaned.some(s => !s.domain || !Number.isInteger(s.minutes) || s.minutes < 1 || s.minutes > 1440) ||
        new Set(cleaned.map(s => s.domain)).size !== cleaned.length) throw new Error("Enter unique domains and limits of 1–1440 minutes.");
      settle(now);
      session = null;
      sites = cleaned;
      await chrome.storage.local.set({ sites, usage });
      return { sites };
    }
    if (message.type === "claimGrace" && sender.tab?.id != null) {
      const site = C.matchingSite(sender.tab.url || sender.url, sites);
      if (!site || !(await isForeground(sender.tab.id, sender.tab.windowId))) return null;
      settle(now);
      const today = C.usageForDay(usage[site.domain], now);
      if (today.usedMs >= site.minutes * 60_000 && !today.graceClaimed) {
        today.graceClaimed = true;
        usage[site.domain] = today;
        await persist();
      }
      return C.status(site, today, now);
    }
    return null;
  }).then(result => {
    if (result && result.__pulseReply) {
      reply({ ok: true, value: result.value, suggestion: result.suggestion });
    } else {
      reply({ ok: true, value: result });
    }
  }, error => reply({ ok: false, error: error.message }));
  return true;
});

// Transition immediately on tab/window changes rather than waiting for the next pulse.
function stopIf(predicate) {
  enqueue(async () => {
    if (session && predicate(session)) {
      settle(Date.now());
      session = null;
      await persist();
    }
  });
}
chrome.tabs.onActivated.addListener(({ tabId }) => stopIf(s => s.tabId !== tabId));
chrome.tabs.onRemoved.addListener(tabId => {
  enqueue(async () => {
    if (session && session.tabId === tabId) {
      settle(Date.now());
      session = null;
      await persist();
    }
    if (tabId in tabDomains) {
      delete tabDomains[tabId];
      await persistSessionState(Date.now());
    }
  });
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" || info.url) stopIf(s => s.tabId === tabId);
  if (info.url && !/^https?:\/\//i.test(info.url)) {
    enqueue(async () => {
      if (tabId in tabDomains) {
        delete tabDomains[tabId];
        await persistSessionState(Date.now());
      }
    });
  }
});
chrome.windows.onFocusChanged.addListener(() => {
  enqueue(async () => {
    if (!session) return;
    const tab = await chrome.tabs.get(session.tabId).catch(() => null);
    if (!tab || !(await isForeground(tab.id, tab.windowId))) {
      settle(Date.now());
      session = null;
      await persist();
    }
  });
});
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
