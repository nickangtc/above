/* Shared, side-effect-free rules for Above. Also loadable in Node for tests. */
(function (root) {
  "use strict";
  const IDLE_MS = 60_000;
  const GRACE_MS = 5 * 60_000;
  const MAX_GAP_MS = 10_000; // Never charge an unobserved browser sleep as active time.
  const MAX_REASON_LENGTH = 280;
  const SUGGESTION_COOLDOWN_MS = 60 * 60_000;
  const DEFAULT_PROCRASTINATION_SETTINGS = Object.freeze({
    enabled: true,
    threshold: 3,
    windowMinutes: 15,
    blockMinutes: 60,
    ignoredDomains: []
  });

  function dayKey(time) {
    const d = new Date(time);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function nextMidnight(time) {
    const d = new Date(time);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
  }

  function startOfDay(time) {
    const d = new Date(time);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function normalizeDomain(input) {
    const text = String(input || "").trim();
    if (!text || /\s/.test(text)) return null;
    try {
      const url = new URL(text.includes("://") ? text : `https://${text}`);
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      if (!host || !/^[a-z0-9.-]+$/.test(host) || host.includes("..") || host.startsWith("-") || host.endsWith("-")) return null;
      return host;
    } catch {
      return null;
    }
  }

  function matchingSite(url, sites) {
    let host;
    try {
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) return null;
      host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    } catch {
      return null;
    }
    return sites.filter(s => host === s.domain || host.endsWith(`.${s.domain}`))
      .sort((a, b) => b.domain.length - a.domain.length)[0] || null;
  }

  function freshUsage(time) {
    return { date: dayKey(time), usedMs: 0, graceUsedMs: 0, graceClaimed: false };
  }

  function usageForDay(usage, time) {
    return usage && usage.date === dayKey(time) ? usage : freshUsage(time);
  }

  // Charges only time in the current continuous, foreground, recently active session.
  // Splits at local midnight (including DST days), so no time leaks into the wrong day.
  function charge(usage, site, from, to, lastActivity) {
    let result = usage;
    const end = Math.min(to, from + MAX_GAP_MS, lastActivity + IDLE_MS);
    for (let cursor = from; cursor < end;) {
      result = usageForDay(result, cursor);
      const boundary = Math.min(end, nextMidnight(cursor));
      let remaining = boundary - cursor;
      const quota = site.minutes * 60_000;
      const regular = Math.min(remaining, Math.max(0, quota - result.usedMs));
      result.usedMs += regular;
      remaining -= regular;
      if (result.graceClaimed && remaining > 0) {
        result.graceUsedMs += Math.min(remaining, Math.max(0, GRACE_MS - result.graceUsedMs));
      }
      cursor = boundary;
    }
    return usageForDay(result, to);
  }

  function status(site, usage, now) {
    const today = usageForDay(usage, now);
    const quota = site.minutes * 60_000;
    const fraction = Math.min(1, today.usedMs / quota);
    const dayFraction = Math.min(1, (now - startOfDay(now)) / (nextMidnight(now) - startOfDay(now)));
    const blocked = today.usedMs >= quota && (!today.graceClaimed || today.graceUsedMs >= GRACE_MS);
    const yellow = !blocked && fraction > dayFraction;
    // Project today's rate so far linearly to the point at which the quota runs out.
    const elapsed = now - startOfDay(now);
    const etaMs = today.usedMs > 0 ? Math.max(0, quota * elapsed / today.usedMs - elapsed) : null;
    return {
      date: today.date, domain: site.domain, minutes: site.minutes, usedMs: today.usedMs,
      remainingMs: Math.max(0, quota - today.usedMs), fraction, yellow,
      glimmer: fraction >= 0.9 && !blocked, blocked,
      graceClaimed: today.graceClaimed,
      graceRemainingMs: Math.max(0, GRACE_MS - today.graceUsedMs),
      etaMs: yellow ? etaMs : null,
      dayFraction
    };
  }

  function focusDomain(input) {
    const domain = normalizeDomain(input);
    return domain ? domain.replace(/^www\.(?=.+\.)/, "") : null;
  }

  function topFocusDomains(counts, limit = 10) {
    if (!counts || typeof counts !== "object") return [];
    return Object.entries(counts)
      .map(([domain, count]) => ({ domain: focusDomain(domain), count: Number(count) }))
      .filter(entry => entry.domain && Number.isFinite(entry.count) && entry.count > 0)
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
      .slice(0, limit);
  }

  function focusInputDomains(input) {
    return new Set(String(input || "").split(",").map(focusDomain).filter(Boolean));
  }

  function appendFocusDomain(input, domain) {
    const target = focusDomain(domain);
    if (!target) return String(input || "");
    const raw = String(input || "");
    if (focusInputDomains(raw).has(target)) return raw;
    const parts = raw.split(",").map(part => part.trim()).filter(Boolean);
    parts.push(target);
    return parts.join(", ");
  }

  function normalizeReason(input) {
    if (typeof input !== "string") return "";
    return input.trim().replace(/\s+/g, " ").slice(0, MAX_REASON_LENGTH);
  }

  function normalizeSchedule(raw) {
    if (!raw || typeof raw !== "object") return null;
    const id = typeof raw.id === "string" ? raw.id.trim() : "";
    if (!id || id.length > 64) return null;
    if (!Array.isArray(raw.domains) || !raw.domains.length || raw.domains.length > 50) return null;
    const normalizedDomains = raw.domains.map(focusDomain);
    if (normalizedDomains.some(d => !d)) return null;
    const domains = [...new Set(normalizedDomains)];
    if (!Array.isArray(raw.days) || !raw.days.length) return null;
    const daySet = new Set();
    for (const day of raw.days) {
      const n = Number(day);
      if (!Number.isInteger(n) || n < 0 || n > 6) return null;
      daySet.add(n);
    }
    const days = [...daySet].sort((a, b) => a - b);
    const allDay = Boolean(raw.allDay);
    const startMin = raw.startMin === undefined ? 540 : Number(raw.startMin);
    const endMin = raw.endMin === undefined ? 1020 : Number(raw.endMin);
    if (!Number.isInteger(startMin) || startMin < 0 || startMin > 1439) return null;
    if (!Number.isInteger(endMin) || endMin < 0 || endMin > 1439) return null;
    if (!allDay && startMin === endMin) return null;
    const committed = Boolean(raw.committed);
    const reason = normalizeReason(raw.reason);
    return { id, domains, days, allDay, startMin, endMin, enabled: raw.enabled !== false, committed, reason };
  }

  function isScheduleActive(schedule, now) {
    if (!schedule || !schedule.enabled || !Array.isArray(schedule.days) || !schedule.days.length) return false;
    const d = new Date(now);
    const today = d.getDay();
    if (schedule.allDay) return schedule.days.includes(today);
    const y = d.getFullYear();
    const m = d.getMonth();
    const date = d.getDate();
    const startAt = new Date(y, m, date, Math.floor(schedule.startMin / 60), schedule.startMin % 60).getTime();
    const endAt = new Date(y, m, date, Math.floor(schedule.endMin / 60), schedule.endMin % 60).getTime();
    if (schedule.startMin < schedule.endMin) {
      return schedule.days.includes(today) && now >= startAt && now < endAt;
    }
    const yesterday = (today + 6) % 7;
    return (schedule.days.includes(today) && now >= startAt) ||
      (schedule.days.includes(yesterday) && now < endAt);
  }

  function effectiveBlockedDomains(focusBlock, schedules, now) {
    const active = new Set();
    if (focusBlock && focusBlock.until > now && Array.isArray(focusBlock.domains)) {
      for (const domain of focusBlock.domains) {
        const norm = focusDomain(domain);
        if (norm) active.add(norm);
      }
    }
    if (Array.isArray(schedules)) {
      for (const schedule of schedules) {
        if (!isScheduleActive(schedule, now) || !Array.isArray(schedule.domains)) continue;
        for (const domain of schedule.domains) {
          const norm = focusDomain(domain);
          if (norm) active.add(norm);
        }
      }
    }
    return [...active];
  }

  function activeBlockReasons(focusBlock, schedules, now) {
    const entries = [];
    const seen = new Set();
    const push = (domains, rawReason) => {
      const reason = normalizeReason(rawReason);
      if (!reason || seen.has(reason)) return;
      seen.add(reason);
      const cleaned = Array.isArray(domains) ? domains.map(focusDomain).filter(Boolean) : [];
      entries.push({ domains: cleaned, reason });
    };
    if (focusBlock && focusBlock.until > now) {
      push(focusBlock.domains, focusBlock.reason);
    }
    if (Array.isArray(schedules)) {
      for (const schedule of schedules) {
        if (isScheduleActive(schedule, now)) push(schedule.domains, schedule.reason);
      }
    }
    return entries;
  }

  function nextScheduleBoundary(schedules, now) {
    if (!Array.isArray(schedules) || !schedules.length) return null;
    const base = new Date(now);
    const y = base.getFullYear();
    const m = base.getMonth();
    const date = base.getDate();
    let earliest = null;
    const consider = ts => {
      if (ts > now && (earliest === null || ts < earliest)) earliest = ts;
    };
    for (const s of schedules) {
      if (!s || !s.enabled || !Array.isArray(s.days) || !s.days.length) continue;
      if (s.allDay) {
        if (s.days.length === 7) continue;
        for (let offset = 1; offset <= 7; offset++) {
          const mid = new Date(y, m, date + offset, 0, 0, 0, 0);
          const day = mid.getDay();
          const prevDay = (day + 6) % 7;
          if (s.days.includes(day) !== s.days.includes(prevDay)) consider(mid.getTime());
        }
      } else {
        for (let offset = -1; offset <= 7; offset++) {
          const dayDate = new Date(y, m, date + offset);
          if (!s.days.includes(dayDate.getDay())) continue;
          const startTs = new Date(y, m, date + offset, Math.floor(s.startMin / 60), s.startMin % 60).getTime();
          const endOffset = s.startMin < s.endMin ? offset : offset + 1;
          const endTs = new Date(y, m, date + endOffset, Math.floor(s.endMin / 60), s.endMin % 60).getTime();
          consider(startTs);
          consider(endTs);
        }
      }
    }
    return earliest;
  }

  const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

  function formatMinutesOfDay(minutes) {
    const h24 = Math.floor(minutes / 60);
    const m = minutes % 60;
    const suffix = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 || 12;
    return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
  }

  function formatScheduleSummary(schedule) {
    const days = Array.isArray(schedule?.days) ? [...new Set(schedule.days)] : [];
    const sorted = [...days].sort((a, b) => a - b);
    let dayLabel;
    if (sorted.length === 7) dayLabel = "Every day";
    else if (sorted.length === 5 && sorted.every((d, i) => d === i + 1)) dayLabel = "Weekdays";
    else if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) dayLabel = "Weekends";
    else dayLabel = DAY_ORDER.filter(d => days.includes(d)).map(d => DAY_SHORT[d]).join(", ");
    const timeLabel = schedule.allDay
      ? "All day"
      : `${formatMinutesOfDay(schedule.startMin)} – ${formatMinutesOfDay(schedule.endMin)}`;
    return `${dayLabel} · ${timeLabel}`;
  }

  function normalizeProcrastinationSettings(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const thresholdNum = Number(src.threshold);
    const windowNum = Number(src.windowMinutes);
    const blockNum = Number(src.blockMinutes);
    const ignored = Array.isArray(src.ignoredDomains)
      ? [...new Set(src.ignoredDomains.map(focusDomain).filter(Boolean))].slice(0, 100)
      : [];
    return {
      enabled: src.enabled !== false,
      threshold: Number.isInteger(thresholdNum) && thresholdNum >= 2 && thresholdNum <= 20
        ? thresholdNum : DEFAULT_PROCRASTINATION_SETTINGS.threshold,
      windowMinutes: Number.isInteger(windowNum) && windowNum >= 1 && windowNum <= 120
        ? windowNum : DEFAULT_PROCRASTINATION_SETTINGS.windowMinutes,
      blockMinutes: [30, 60, 120, 240, 480].includes(blockNum)
        ? blockNum : DEFAULT_PROCRASTINATION_SETTINGS.blockMinutes,
      ignoredDomains: ignored
    };
  }

  function isTrackableProcrastinationDomain(input) {
    const domain = focusDomain(input);
    if (!domain || !domain.includes(".")) return false;
    if (domain === "localhost" || domain.endsWith(".localhost") || domain.endsWith(".local")) return false;
    if (/^\d+(\.\d+){3}$/.test(domain)) return false;
    return true;
  }

  function recordDomainOpen(timestamps, now, windowMs) {
    const cutoff = now - windowMs;
    const recent = Array.isArray(timestamps)
      ? timestamps.filter(ts => Number.isFinite(ts) && ts > cutoff && ts <= now)
      : [];
    recent.push(now);
    return recent.slice(-50);
  }

  function evaluateVisitSuggestion(timestamps, cooldownUntil, now, rawSettings) {
    const settings = normalizeProcrastinationSettings(rawSettings);
    if (!settings.enabled) return null;
    if (Number.isFinite(cooldownUntil) && cooldownUntil > now) return null;
    const cutoff = now - settings.windowMinutes * 60_000;
    const recent = Array.isArray(timestamps)
      ? timestamps.filter(ts => Number.isFinite(ts) && ts > cutoff && ts <= now)
      : [];
    if (recent.length < settings.threshold) return null;
    return {
      count: recent.length,
      windowMinutes: settings.windowMinutes,
      blockMinutes: settings.blockMinutes
    };
  }

  function mergeFocusBlockDomain(currentFocusBlock, domain, minutes, now) {
    const target = focusDomain(domain);
    if (!target) return { error: "Enter a valid site URL or domain." };
    if (![30, 60, 120, 240, 480].includes(minutes)) return { error: "Choose a focus duration." };
    const targetUntil = now + minutes * 60_000;
    if (currentFocusBlock && currentFocusBlock.until > now) {
      const existing = Array.isArray(currentFocusBlock.domains)
        ? [...new Set(currentFocusBlock.domains.map(focusDomain).filter(Boolean))]
        : [];
      const alreadyPresent = existing.includes(target);
      if (!alreadyPresent && existing.length >= 50) {
        return { error: "Focus block already has 50 sites." };
      }
      const domains = alreadyPresent ? existing : [...existing, target];
      const reason = normalizeReason(currentFocusBlock.reason);
      return {
        focusBlock: {
          domains,
          startedAt: Number.isFinite(currentFocusBlock.startedAt) ? currentFocusBlock.startedAt : now,
          until: Math.max(currentFocusBlock.until, targetUntil),
          ...(reason ? { reason } : {})
        },
        added: !alreadyPresent,
        appended: true
      };
    }
    return {
      focusBlock: {
        domains: [target],
        startedAt: now,
        until: targetUntil
      },
      added: true,
      appended: false
    };
  }

  root.AboveCore = {
    IDLE_MS, GRACE_MS, MAX_REASON_LENGTH, SUGGESTION_COOLDOWN_MS, DEFAULT_PROCRASTINATION_SETTINGS,
    dayKey, normalizeDomain, focusDomain,
    topFocusDomains, focusInputDomains, appendFocusDomain,
    normalizeReason, normalizeSchedule, isScheduleActive, effectiveBlockedDomains,
    activeBlockReasons, nextScheduleBoundary, formatMinutesOfDay, formatScheduleSummary,
    normalizeProcrastinationSettings, isTrackableProcrastinationDomain,
    recordDomainOpen, evaluateVisitSuggestion, mergeFocusBlockDomain,
    matchingSite, freshUsage, usageForDay, charge, status
  };
  if (typeof module !== "undefined") module.exports = root.AboveCore;
})(globalThis);
