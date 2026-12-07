(() => {
  const form = document.getElementById("form");
  const list = document.getElementById("sites");
  const notice = document.getElementById("notice");
  const C = globalThis.AboveCore;
  const focusInput = document.getElementById('focus-sites');
  const focusStatus = document.getElementById('focus-status');
  const focusToggle = document.getElementById('focus-toggle');
  const focusDuration = document.getElementById('focus-duration');
  const focusProgress = document.getElementById('focus-progress');
  const focusFrequent = document.getElementById('focus-frequent');
  const focusChips = document.getElementById('focus-chips');
  const focusCard = focusProgress.closest('.focus');
  const progressRects = focusProgress.querySelectorAll('rect');
  const schedulesToggle = document.getElementById('schedules-toggle');
  const schedulesPanel = document.getElementById('schedules-panel');
  const schedulesBadge = document.getElementById('schedules-badge');
  const schedulesHint = document.getElementById('schedules-hint');
  const schedulesList = document.getElementById('schedules-list');
  const schedulesFooter = document.getElementById('schedules-footer');
  const scheduleAdd = document.getElementById('schedule-add');
  const scheduleEditor = document.getElementById('schedule-editor');
  const scheduleDomainsInput = document.getElementById('schedule-domains');
  const scheduleDaysGroup = document.getElementById('schedule-days');
  const dayPills = Array.from(scheduleDaysGroup.querySelectorAll('.day-pill'));
  const presetBtns = Array.from(scheduleEditor.querySelectorAll('.preset-btn'));
  const timeModeAllday = document.getElementById('time-mode-allday');
  const timeModeCustom = document.getElementById('time-mode-custom');
  const scheduleTimeRange = document.getElementById('schedule-time-range');
  const scheduleStartInput = document.getElementById('schedule-start');
  const scheduleEndInput = document.getElementById('schedule-end');
  const scheduleOvernightNote = document.getElementById('schedule-overnight-note');
  const scheduleError = document.getElementById('schedule-error');
  const scheduleSave = document.getElementById('schedule-save');
  const scheduleCancel = document.getElementById('schedule-cancel');
  let focusActive = false;
  let currentFocusBlock = null;
  let focusDomainCounts = {};
  let focusSchedules = [];
  let editingScheduleId = null;
  let editorAllDay = true;

  const PRESET_DAYS = {
    everyday: [0, 1, 2, 3, 4, 5, 6],
    weekdays: [1, 2, 3, 4, 5],
    weekends: [0, 6]
  };

  function sizeFocusProgress() {
    for (const rect of progressRects) {
      rect.setAttribute('width', Math.max(0, focusCard.clientWidth - 4));
      rect.setAttribute('height', Math.max(0, focusCard.clientHeight - 4));
    }
  }
  new ResizeObserver(sizeFocusProgress).observe(focusCard);

  function updateFocusProgress() {
    if (!currentFocusBlock) return;
    const { startedAt, until } = currentFocusBlock;
    const remaining = until - Date.now();
    if (remaining <= 0) { renderFocus(null); return; }
    // Sessions created before the ring was added don't have a known start time.
    if (!Number.isFinite(startedAt) || startedAt >= until) return;
    const percent = Math.min(100, remaining / (until - startedAt) * 100);
    progressRects[1].style.strokeDashoffset = 100 - percent;
    focusProgress.setAttribute('aria-valuenow', Math.ceil(percent));
    focusProgress.setAttribute('aria-valuetext', `${Math.ceil(remaining / 60_000)} minutes remaining`);
    focusProgress.removeAttribute('hidden');
  }
  setInterval(updateFocusProgress, 1000);
  document.addEventListener('visibilitychange', updateFocusProgress);

  function updateFocusChipStates() {
    const selected = C.focusInputDomains(focusInput.value);
    for (const chip of focusChips.querySelectorAll('.focus-chip')) {
      const added = selected.has(chip.dataset.domain);
      chip.classList.toggle('is-added', added);
      chip.disabled = focusActive || added;
      chip.setAttribute('aria-pressed', String(added));
    }
  }

  function renderFrequentDomains(counts) {
    focusDomainCounts = counts && typeof counts === 'object' ? counts : {};
    const top = C.topFocusDomains(focusDomainCounts, 10);
    focusChips.replaceChildren();
    focusFrequent.hidden = top.length === 0;
    for (const { domain, count } of top) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'focus-chip';
      chip.dataset.domain = domain;
      chip.textContent = domain;
      chip.title = `Used ${count} ${count === 1 ? 'time' : 'times'}`;
      chip.addEventListener('click', () => {
        if (focusActive) return;
        focusInput.value = C.appendFocusDomain(focusInput.value, domain);
        updateFocusChipStates();
      });
      focusChips.append(chip);
    }
    updateFocusChipStates();
  }

  function renderFocus(block) {
    focusActive = !!block && block.until > Date.now();
    currentFocusBlock = focusActive ? block : null;
    focusProgress.setAttribute('hidden', '');
    focusInput.disabled = focusDuration.disabled = focusActive;
    if (focusActive) focusInput.value = block.domains.join(', ');
    focusStatus.textContent = focusActive ? `Focus block ends at ${new Date(block.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.` : '';
    focusToggle.textContent = focusActive ? 'End focus block' : 'Start focusing';
    updateFocusChipStates();
    updateFocusProgress();
  }
  function minutesToTimeInput(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  function timeInputToMinutes(value) {
    const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
    if (!match) return null;
    const h = Number(match[1]);
    const m = Number(match[2]);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }

  function selectedEditorDays() {
    return dayPills
      .filter(btn => btn.getAttribute('aria-pressed') === 'true')
      .map(btn => Number(btn.dataset.day))
      .sort((a, b) => a - b);
  }

  function updatePresetHighlights() {
    const current = selectedEditorDays().join(',');
    for (const btn of presetBtns) {
      const target = PRESET_DAYS[btn.dataset.preset].join(',');
      btn.classList.toggle('is-active', current === target);
    }
  }

  function setEditorDays(days) {
    const set = new Set(days);
    for (const pill of dayPills) {
      pill.setAttribute('aria-pressed', String(set.has(Number(pill.dataset.day))));
    }
    updatePresetHighlights();
  }

  function updateOvernightNote() {
    if (editorAllDay) {
      scheduleOvernightNote.hidden = true;
      return;
    }
    const start = timeInputToMinutes(scheduleStartInput.value);
    const end = timeInputToMinutes(scheduleEndInput.value);
    scheduleOvernightNote.hidden = !(start != null && end != null && start > end);
  }

  function setEditorTimeMode(allDay) {
    editorAllDay = Boolean(allDay);
    timeModeAllday.classList.toggle('is-selected', editorAllDay);
    timeModeAllday.setAttribute('aria-pressed', String(editorAllDay));
    timeModeCustom.classList.toggle('is-selected', !editorAllDay);
    timeModeCustom.setAttribute('aria-pressed', String(!editorAllDay));
    scheduleTimeRange.hidden = editorAllDay;
    updateOvernightNote();
  }

  function openScheduleEditor(schedule = null) {
    editingScheduleId = schedule ? schedule.id : null;
    scheduleDomainsInput.value = schedule ? schedule.domains.join(', ') : '';
    setEditorDays(schedule ? schedule.days : PRESET_DAYS.everyday);
    scheduleStartInput.value = minutesToTimeInput(schedule ? schedule.startMin : 540);
    scheduleEndInput.value = minutesToTimeInput(schedule ? schedule.endMin : 1020);
    setEditorTimeMode(schedule ? schedule.allDay : true);
    scheduleError.textContent = '';
    scheduleSave.textContent = schedule ? 'Update block' : 'Save block';
    scheduleEditor.hidden = false;
    schedulesFooter.hidden = true;
    scheduleDomainsInput.focus();
  }

  function closeScheduleEditor() {
    editingScheduleId = null;
    scheduleError.textContent = '';
    scheduleEditor.hidden = true;
    schedulesFooter.hidden = false;
  }

  function newScheduleId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    return `sched-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }

  async function saveSchedules(nextList) {
    const saved = await message('saveFocusSchedules', { schedules: nextList });
    focusSchedules = Array.isArray(saved) ? saved : [];
    renderSchedules();
  }

  function renderSchedules() {
    const now = Date.now();
    const activeCount = focusSchedules.filter(s => C.isScheduleActive(s, now)).length;
    const total = focusSchedules.length;

    if (activeCount > 0) {
      schedulesBadge.textContent = `${activeCount} active`;
      schedulesBadge.hidden = false;
      schedulesHint.textContent = total > activeCount ? `${total} total` : '';
      schedulesHint.hidden = total === activeCount;
    } else {
      schedulesBadge.hidden = true;
      schedulesHint.hidden = false;
      if (total === 0) {
        schedulesHint.textContent = 'Schedules & always-on';
      } else {
        const enabledCount = focusSchedules.filter(s => s.enabled).length;
        schedulesHint.textContent = enabledCount > 0 ? `${total} scheduled` : `${total} paused`;
      }
    }

    schedulesList.replaceChildren();
    for (const schedule of focusSchedules) {
      const active = C.isScheduleActive(schedule, now);
      const item = document.createElement('div');
      item.className = `schedule-item${schedule.enabled ? '' : ' is-disabled'}`;

      const top = document.createElement('div');
      top.className = 'schedule-item-top';

      const domainsWrap = document.createElement('div');
      domainsWrap.className = 'schedule-item-domains-wrap';
      const domainsEl = document.createElement('span');
      domainsEl.className = 'schedule-item-domains';
      domainsEl.textContent = schedule.domains.join(', ');
      domainsWrap.append(domainsEl);

      if (active) {
        const pill = document.createElement('span');
        pill.className = 'schedule-active-pill';
        pill.textContent = 'Active';
        domainsWrap.append(pill);
      }

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'switch-btn';
      toggleBtn.setAttribute('role', 'switch');
      toggleBtn.setAttribute('aria-checked', String(schedule.enabled));
      toggleBtn.setAttribute('aria-label', `${schedule.enabled ? 'Disable' : 'Enable'} recurring block for ${schedule.domains.join(', ')}`);
      toggleBtn.addEventListener('click', async () => {
        toggleBtn.disabled = true;
        try {
          const next = focusSchedules.map(s => s.id === schedule.id ? { ...s, enabled: !s.enabled } : s);
          await saveSchedules(next);
        } catch (error) {
          scheduleError.textContent = error.message;
        } finally {
          toggleBtn.disabled = false;
        }
      });

      top.append(domainsWrap, toggleBtn);

      const bottom = document.createElement('div');
      bottom.className = 'schedule-item-bottom';

      const summary = document.createElement('span');
      summary.className = 'schedule-item-summary';
      summary.textContent = schedule.enabled
        ? C.formatScheduleSummary(schedule)
        : `${C.formatScheduleSummary(schedule)} · Paused`;

      const actions = document.createElement('div');
      actions.className = 'schedule-item-actions';

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'schedule-action-btn';
      editBtn.textContent = 'Edit';
      editBtn.addEventListener('click', () => openScheduleEditor(schedule));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'schedule-action-btn is-danger';
      deleteBtn.textContent = 'Remove';
      deleteBtn.addEventListener('click', async () => {
        deleteBtn.disabled = true;
        try {
          if (editingScheduleId === schedule.id) closeScheduleEditor();
          await saveSchedules(focusSchedules.filter(s => s.id !== schedule.id));
        } catch (error) {
          scheduleError.textContent = error.message;
        } finally {
          deleteBtn.disabled = false;
        }
      });

      actions.append(editBtn, deleteBtn);
      bottom.append(summary, actions);
      item.append(top, bottom);
      schedulesList.append(item);
    }
  }

  schedulesToggle.addEventListener('click', () => {
    const expanded = schedulesToggle.getAttribute('aria-expanded') === 'true';
    const nextExpanded = !expanded;
    schedulesToggle.setAttribute('aria-expanded', String(nextExpanded));
    schedulesPanel.classList.toggle('is-open', nextExpanded);
    schedulesPanel.inert = !nextExpanded;
    if (nextExpanded && focusSchedules.length === 0 && scheduleEditor.hidden) {
      openScheduleEditor(null);
    }
  });

  scheduleAdd.addEventListener('click', () => openScheduleEditor(null));
  scheduleCancel.addEventListener('click', closeScheduleEditor);

  for (const pill of dayPills) {
    pill.addEventListener('click', () => {
      const pressed = pill.getAttribute('aria-pressed') === 'true';
      pill.setAttribute('aria-pressed', String(!pressed));
      updatePresetHighlights();
    });
  }

  for (const btn of presetBtns) {
    btn.addEventListener('click', () => setEditorDays(PRESET_DAYS[btn.dataset.preset]));
  }

  timeModeAllday.addEventListener('click', () => setEditorTimeMode(true));
  timeModeCustom.addEventListener('click', () => setEditorTimeMode(false));
  scheduleStartInput.addEventListener('input', updateOvernightNote);
  scheduleEndInput.addEventListener('input', updateOvernightNote);

  scheduleDomainsInput.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      scheduleSave.click();
    }
  });

  scheduleSave.addEventListener('click', async () => {
    scheduleError.textContent = '';
    const rawDomains = scheduleDomainsInput.value.split(',').map(s => s.trim()).filter(Boolean);
    const domains = rawDomains.map(C.focusDomain);
    if (!domains.length || domains.length > 50 || domains.some(d => !d)) {
      scheduleError.textContent = 'Enter up to 50 valid comma-separated site URLs or domains.';
      return;
    }
    const days = selectedEditorDays();
    if (!days.length) {
      scheduleError.textContent = 'Choose at least one day of the week.';
      return;
    }
    let startMin = 540;
    let endMin = 1020;
    if (!editorAllDay) {
      startMin = timeInputToMinutes(scheduleStartInput.value);
      endMin = timeInputToMinutes(scheduleEndInput.value);
      if (startMin == null || endMin == null) {
        scheduleError.textContent = 'Choose valid start and end times.';
        return;
      }
      if (startMin === endMin) {
        scheduleError.textContent = 'Start and end times must be different (or choose All day).';
        return;
      }
    }
    const existing = editingScheduleId ? focusSchedules.find(s => s.id === editingScheduleId) : null;
    const entry = {
      id: existing ? existing.id : newScheduleId(),
      domains: [...new Set(domains)],
      days,
      allDay: editorAllDay,
      startMin,
      endMin,
      enabled: existing ? existing.enabled : true
    };
    const nextList = existing
      ? focusSchedules.map(s => s.id === existing.id ? entry : s)
      : [...focusSchedules, entry];

    scheduleSave.disabled = true;
    try {
      await saveSchedules(nextList);
      closeScheduleEditor();
    } catch (error) {
      scheduleError.textContent = error.message;
    } finally {
      scheduleSave.disabled = false;
    }
  });

  setInterval(renderSchedules, 30_000);
  document.addEventListener('visibilitychange', renderSchedules);

  focusInput.addEventListener('input', updateFocusChipStates);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.focusBlock) renderFocus(changes.focusBlock.newValue);
    if (changes.focusDomainCounts) renderFrequentDomains(changes.focusDomainCounts.newValue);
    if (changes.focusSchedules) {
      focusSchedules = Array.isArray(changes.focusSchedules.newValue) ? changes.focusSchedules.newValue : [];
      renderSchedules();
    }
  });
  focusToggle.addEventListener('click', async () => {
    focusToggle.disabled = true;
    try {
      const block = focusActive ? await message('endFocusBlock') : await message('startFocusBlock', {
        domains: focusInput.value.split(','), minutes: Number(focusDuration.value)
      });
      renderFocus(block);
    } catch (error) { focusStatus.textContent = error.message; }
    finally { focusToggle.disabled = false; }
  });
  chrome.storage.local.get(['focusBlock', 'focusDomainCounts', 'focusSchedules']).then(({ focusBlock, focusDomainCounts, focusSchedules: savedSchedules }) => {
    focusSchedules = Array.isArray(savedSchedules) ? savedSchedules : [];
    renderFrequentDomains(focusDomainCounts);
    renderFocus(focusBlock);
    renderSchedules();
  });
  function row(domain = "", minutes = 60) {
    const el = document.createElement("div");
    el.className = "row";
    const domainLabel = document.createElement("label");
    domainLabel.textContent = "Domain";
    const domainInput = document.createElement("input");
    domainInput.type = "text";
    domainInput.placeholder = "linkedin.com";
    domainInput.value = domain;
    domainInput.required = true;
    domainLabel.append(domainInput);
    const minutesLabel = document.createElement("label");
    minutesLabel.textContent = "Minutes / day";
    const minutesInput = document.createElement("input");
    minutesInput.type = "number";
    minutesInput.min = "1";
    minutesInput.max = "1440";
    minutesInput.step = "1";
    minutesInput.value = minutes;
    minutesInput.required = true;
    minutesLabel.append(minutesInput);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "secondary";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${domain || "site"}`);
    remove.addEventListener("click", () => el.remove());
    el.append(domainLabel, minutesLabel, remove);
    list.append(el);
    return el;
  }
  async function message(type, extra = {}) {
    const response = await chrome.runtime.sendMessage({ type, ...extra });
    if (!response?.ok) throw new Error(response?.error || "Unable to contact extension");
    return response.value;
  }
  document.getElementById("add").addEventListener("click", () => row().querySelector("input").focus());
  form.addEventListener("submit", async event => {
    event.preventDefault();
    notice.className = "";
    const sites = Array.from(list.children, el => {
      const [domainInput, minutesInput] = el.querySelectorAll("input");
      return { domain: C.normalizeDomain(domainInput.value), minutes: Number(minutesInput.value) };
    });
    if (sites.some(s => !s.domain || !Number.isInteger(s.minutes) || s.minutes < 1 || s.minutes > 1440) ||
      new Set(sites.map(s => s.domain)).size !== sites.length) {
      notice.textContent = "Enter unique valid domains and limits between 1 and 1440 minutes.";
      return;
    }
    try {
      await message("saveSites", { sites });
      notice.className = "success";
      notice.textContent = "Saved. Open tabs will pick up your changes within five seconds.";
    } catch (error) { notice.textContent = error.message; }
  });
  message("getSettings").then(({ sites }) => {
    sites.forEach(s => row(s.domain, s.minutes));
    if (!sites.length) row("linkedin.com", 60);
  }).catch(error => { notice.textContent = error.message; });
})();
