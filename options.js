(() => {
  const form = document.getElementById("form");
  const list = document.getElementById("sites");
  const notice = document.getElementById("notice");
  const C = globalThis.AboveCore;
  const focusInput = document.getElementById('focus-sites');
  const focusReason = document.getElementById('focus-reason');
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
  const scheduleReasonInput = document.getElementById('schedule-reason');
  const scheduleCommittedBtn = document.getElementById('schedule-committed');
  const scheduleError = document.getElementById('schedule-error');
  const scheduleSave = document.getElementById('schedule-save');
  const scheduleCancel = document.getElementById('schedule-cancel');
  const nudgeToggle = document.getElementById('nudge-toggle');
  const nudgePanel = document.getElementById('nudge-panel');
  const nudgeBadge = document.getElementById('nudge-badge');
  const nudgeHint = document.getElementById('nudge-hint');
  const nudgeEnabledBtn = document.getElementById('nudge-enabled');
  const nudgeThreshold = document.getElementById('nudge-threshold');
  const nudgeWindow = document.getElementById('nudge-window');
  const nudgeIgnoredWrap = document.getElementById('nudge-ignored-wrap');
  const nudgeIgnoredList = document.getElementById('nudge-ignored-list');
  const nudgeSave = document.getElementById('nudge-save');
  const nudgeStatus = document.getElementById('nudge-status');
  let focusActive = false;
  let currentFocusBlock = null;
  let focusDomainCounts = {};
  let focusSchedules = [];
  let savedProcrastinationSettings = C.normalizeProcrastinationSettings();
  let draftProcrastinationSettings = C.normalizeProcrastinationSettings();
  let editingScheduleId = null;
  let editorAllDay = true;
  let editorCommitted = false;
  let activeUnlock = null; // { scheduleId, action, cleanup }

  const STILLNESS_MS = 12_000;
  const HOLD_MS = 8_000;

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
    focusInput.disabled = focusReason.disabled = focusDuration.disabled = focusActive;
    if (focusActive) {
      focusInput.value = block.domains.join(', ');
      focusReason.value = block.reason || '';
      if (Number.isFinite(block.startedAt) && block.until > block.startedAt) {
        const blockMinutes = Math.round((block.until - block.startedAt) / 60_000);
        if (Array.from(focusDuration.options).some(opt => Number(opt.value) === blockMinutes)) {
          focusDuration.value = String(blockMinutes);
        }
      }
    }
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

  function setEditorCommitted(committed) {
    editorCommitted = Boolean(committed);
    scheduleCommittedBtn.setAttribute('aria-checked', String(editorCommitted));
  }

  function closeActiveUnlock() {
    if (!activeUnlock) return;
    const { cleanup } = activeUnlock;
    activeUnlock = null;
    cleanup();
  }

  function openScheduleEditor(schedule = null) {
    closeActiveUnlock();
    editingScheduleId = schedule ? schedule.id : null;
    scheduleDomainsInput.value = schedule ? schedule.domains.join(', ') : '';
    setEditorDays(schedule ? schedule.days : PRESET_DAYS.everyday);
    scheduleStartInput.value = minutesToTimeInput(schedule ? schedule.startMin : 540);
    scheduleEndInput.value = minutesToTimeInput(schedule ? schedule.endMin : 1020);
    setEditorTimeMode(schedule ? schedule.allDay : true);
    scheduleReasonInput.value = schedule ? (schedule.reason || '') : '';
    setEditorCommitted(schedule ? schedule.committed : false);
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
    closeActiveUnlock();
    const saved = await message('saveFocusSchedules', { schedules: nextList });
    focusSchedules = Array.isArray(saved) ? saved : [];
    renderSchedules();
  }

  function openUnlockDrawer(item, schedule, action, onConfirm) {
    if (activeUnlock && activeUnlock.scheduleId === schedule.id && activeUnlock.action === action) {
      closeActiveUnlock();
      return;
    }
    closeActiveUnlock();

    const verb = action === 'pause' ? 'pause' : action === 'edit' ? 'edit' : 'remove';
    const drawer = document.createElement('div');
    drawer.className = 'unlock-drawer';

    if (schedule.reason) {
      const quote = document.createElement('blockquote');
      quote.className = 'unlock-reason';
      const quoteLabel = document.createElement('span');
      quoteLabel.className = 'unlock-reason-label';
      quoteLabel.textContent = 'Your note';
      const quoteText = document.createElement('span');
      quoteText.textContent = `“${schedule.reason}”`;
      quote.append(quoteLabel, quoteText);
      drawer.append(quote);
    }

    const steps = document.createElement('div');
    steps.className = 'unlock-steps';
    const dot1 = document.createElement('div');
    dot1.className = 'unlock-step is-active';
    const dot2 = document.createElement('div');
    dot2.className = 'unlock-step';
    steps.append(dot1, dot2);

    const title = document.createElement('p');
    title.className = 'unlock-title';
    title.textContent = `Take a 12-second pause to ${verb} this block`;

    const sub = document.createElement('p');
    sub.className = 'unlock-sub';
    sub.textContent = 'Keep this tab open. Switching tabs pauses the timer.';

    const track = document.createElement('div');
    track.className = 'unlock-progress';
    const fill = document.createElement('div');
    fill.className = 'unlock-progress-fill';
    track.append(fill);

    const actionsRow = document.createElement('div');
    actionsRow.className = 'unlock-actions';

    const holdBtn = document.createElement('button');
    holdBtn.type = 'button';
    holdBtn.className = `unlock-hold-btn${action === 'remove' ? ' is-danger' : ''}`;
    holdBtn.disabled = true;
    const holdFill = document.createElement('span');
    holdFill.className = 'unlock-hold-fill';
    const holdLabel = document.createElement('span');
    holdLabel.className = 'unlock-hold-label';
    holdLabel.textContent = 'Wait 12s…';
    holdBtn.append(holdFill, holdLabel);

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'secondary unlock-cancel-btn';
    cancelBtn.textContent = 'Keep blocking';

    actionsRow.append(holdBtn, cancelBtn);

    const note = document.createElement('p');
    note.className = 'unlock-note';
    note.setAttribute('role', 'status');

    drawer.append(steps, title, sub, track, actionsRow, note);
    item.append(drawer);

    let elapsed = 0;
    let lastTick = performance.now();
    let holding = false;
    let holdStart = 0;
    let holdFrame = null;
    let disposed = false;

    const timer = setInterval(() => {
      const now = performance.now();
      if (document.visibilityState === 'visible') {
        elapsed += now - lastTick;
        const pct = Math.min(100, (elapsed / STILLNESS_MS) * 100);
        fill.style.width = `${pct}%`;
        const rem = Math.ceil(Math.max(0, STILLNESS_MS - elapsed) / 1000);
        if (rem > 0) {
          holdLabel.textContent = `Wait ${rem}s…`;
          note.textContent = '';
        } else {
          clearInterval(timer);
          dot1.className = 'unlock-step is-done';
          dot2.className = 'unlock-step is-active';
          title.textContent = `Now press & hold for 8 seconds to ${verb} this block`;
          sub.textContent = 'Releasing early resets the hold.';
          holdBtn.disabled = false;
          holdLabel.textContent = 'Press & hold for 8s';
          note.textContent = '';
        }
      } else {
        note.textContent = 'Paused while this tab is hidden…';
      }
      lastTick = now;
    }, 80);

    function resetHold(messageText = '') {
      if (!holding) return;
      holding = false;
      if (holdFrame != null) {
        cancelAnimationFrame(holdFrame);
        holdFrame = null;
      }
      holdFill.style.width = '0%';
      holdLabel.textContent = 'Press & hold for 8s';
      if (messageText) note.textContent = messageText;
    }

    function startHold() {
      if (disposed || holdBtn.disabled || holding) return;
      holding = true;
      holdStart = performance.now();
      note.textContent = '';
      const tick = () => {
        if (!holding || disposed) return;
        const dur = performance.now() - holdStart;
        const pct = Math.min(100, (dur / HOLD_MS) * 100);
        holdFill.style.width = `${pct}%`;
        const rem = Math.ceil(Math.max(0, HOLD_MS - dur) / 1000);
        holdLabel.textContent = rem > 0 ? `Holding… ${rem}s` : 'Unlocking…';
        if (dur >= HOLD_MS) {
          holding = false;
          holdFrame = null;
          closeActiveUnlock();
          onConfirm();
          return;
        }
        holdFrame = requestAnimationFrame(tick);
      };
      holdFrame = requestAnimationFrame(tick);
    }

    const onPointerUp = () => resetHold('Released early — hold continuously for 8 seconds.');
    const onBlur = () => resetHold('Focus lost — hold continuously for 8 seconds.');
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') resetHold('Tab hidden — hold continuously for 8 seconds.');
    };
    const onKeyDown = event => {
      if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
        event.preventDefault();
        startHold();
      }
    };
    const onKeyUp = event => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault();
        resetHold('Released early — hold continuously for 8 seconds.');
      }
    };

    holdBtn.addEventListener('pointerdown', startHold);
    holdBtn.addEventListener('pointerleave', onPointerUp);
    holdBtn.addEventListener('pointercancel', onPointerUp);
    holdBtn.addEventListener('keydown', onKeyDown);
    holdBtn.addEventListener('keyup', onKeyUp);
    holdBtn.addEventListener('blur', onBlur);
    window.addEventListener('pointerup', onPointerUp);
    document.addEventListener('visibilitychange', onVisibility);
    cancelBtn.addEventListener('click', closeActiveUnlock);

    activeUnlock = {
      scheduleId: schedule.id,
      action,
      cleanup() {
        disposed = true;
        holding = false;
        clearInterval(timer);
        if (holdFrame != null) cancelAnimationFrame(holdFrame);
        window.removeEventListener('pointerup', onPointerUp);
        document.removeEventListener('visibilitychange', onVisibility);
        drawer.remove();
      }
    };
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

      if (schedule.committed) {
        const pill = document.createElement('span');
        pill.className = 'schedule-committed-pill';
        pill.textContent = 'Committed';
        domainsWrap.append(pill);
      }

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'switch-btn';
      toggleBtn.setAttribute('role', 'switch');
      toggleBtn.setAttribute('aria-checked', String(schedule.enabled));
      toggleBtn.setAttribute('aria-label', `${schedule.enabled ? 'Disable' : 'Enable'} recurring block for ${schedule.domains.join(', ')}`);
      toggleBtn.addEventListener('click', async () => {
        const doToggle = async () => {
          toggleBtn.disabled = true;
          try {
            const next = focusSchedules.map(s => s.id === schedule.id ? { ...s, enabled: !s.enabled } : s);
            await saveSchedules(next);
          } catch (error) {
            scheduleError.textContent = error.message;
          } finally {
            toggleBtn.disabled = false;
          }
        };
        if (schedule.enabled && schedule.committed) {
          openUnlockDrawer(item, schedule, 'pause', doToggle);
          return;
        }
        await doToggle();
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
      editBtn.addEventListener('click', () => {
        if (schedule.enabled && schedule.committed) {
          openUnlockDrawer(item, schedule, 'edit', () => openScheduleEditor(schedule));
          return;
        }
        openScheduleEditor(schedule);
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'schedule-action-btn is-danger';
      deleteBtn.textContent = 'Remove';
      deleteBtn.addEventListener('click', async () => {
        const doDelete = async () => {
          deleteBtn.disabled = true;
          try {
            if (editingScheduleId === schedule.id) closeScheduleEditor();
            await saveSchedules(focusSchedules.filter(s => s.id !== schedule.id));
          } catch (error) {
            scheduleError.textContent = error.message;
          } finally {
            deleteBtn.disabled = false;
          }
        };
        if (schedule.enabled && schedule.committed) {
          openUnlockDrawer(item, schedule, 'remove', doDelete);
          return;
        }
        await doDelete();
      });

      actions.append(editBtn, deleteBtn);
      bottom.append(summary, actions);
      item.append(top, bottom);

      if (schedule.reason) {
        const reasonEl = document.createElement('p');
        reasonEl.className = 'schedule-item-reason';
        reasonEl.textContent = `“${schedule.reason}”`;
        item.append(reasonEl);
      }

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
  scheduleCommittedBtn.addEventListener('click', () => setEditorCommitted(!editorCommitted));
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
      enabled: existing ? existing.enabled : true,
      committed: editorCommitted,
      reason: C.normalizeReason(scheduleReasonInput.value)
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

  setInterval(() => { if (!activeUnlock) renderSchedules(); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (!activeUnlock) renderSchedules(); });

  function isProcrastinationDirty() {
    const a = savedProcrastinationSettings;
    const b = draftProcrastinationSettings;
    if (a.enabled !== b.enabled || a.threshold !== b.threshold || a.windowMinutes !== b.windowMinutes) {
      return true;
    }
    if (a.ignoredDomains.length !== b.ignoredDomains.length) return true;
    return a.ignoredDomains.some((d, i) => d !== b.ignoredDomains[i]);
  }

  function setNudgeStatus(text, tone = '') {
    nudgeStatus.textContent = text;
    nudgeStatus.className = tone ? `nudge-status ${tone}` : 'nudge-status';
  }

  function renderProcrastinationHeader() {
    const { enabled, threshold, windowMinutes } = savedProcrastinationSettings;
    nudgeBadge.hidden = !enabled;
    nudgeBadge.textContent = 'On';
    nudgeHint.textContent = enabled ? `${threshold} opens / ${windowMinutes} min` : 'Paused';
  }

  function renderProcrastinationDraft() {
    const { enabled, threshold, windowMinutes, ignoredDomains } = draftProcrastinationSettings;
    nudgeEnabledBtn.setAttribute('aria-checked', String(enabled));
    nudgeThreshold.disabled = !enabled;
    nudgeWindow.disabled = !enabled;
    if (Array.from(nudgeThreshold.options).some(opt => Number(opt.value) === threshold)) {
      nudgeThreshold.value = String(threshold);
    }
    if (Array.from(nudgeWindow.options).some(opt => Number(opt.value) === windowMinutes)) {
      nudgeWindow.value = String(windowMinutes);
    }
    nudgeIgnoredList.replaceChildren();
    nudgeIgnoredWrap.hidden = ignoredDomains.length === 0;
    for (const domain of ignoredDomains) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'nudge-ignored-chip';
      chip.textContent = `${domain} ×`;
      chip.title = `Allow repeat-visit suggestions for ${domain} again`;
      chip.setAttribute('aria-label', `Remove ${domain} from ignored sites`);
      chip.addEventListener('click', () => {
        draftProcrastinationSettings = {
          ...draftProcrastinationSettings,
          ignoredDomains: draftProcrastinationSettings.ignoredDomains.filter(d => d !== domain)
        };
        renderProcrastinationDraft();
        setNudgeStatus(isProcrastinationDirty() ? 'Unsaved changes' : '');
      });
      nudgeIgnoredList.append(chip);
    }
  }

  function renderProcrastinationSettings(rawSettings, { preserveDraft = false } = {}) {
    const normalized = C.normalizeProcrastinationSettings(rawSettings);
    const prevSaved = savedProcrastinationSettings;
    savedProcrastinationSettings = normalized;
    if (!preserveDraft || !isProcrastinationDirty()) {
      draftProcrastinationSettings = C.normalizeProcrastinationSettings(normalized);
    } else {
      const newlyAdded = normalized.ignoredDomains.filter(d => !prevSaved.ignoredDomains.includes(d));
      if (newlyAdded.length) {
        draftProcrastinationSettings = C.normalizeProcrastinationSettings({
          ...draftProcrastinationSettings,
          ignoredDomains: [...draftProcrastinationSettings.ignoredDomains, ...newlyAdded]
        });
      }
    }
    renderProcrastinationHeader();
    renderProcrastinationDraft();
  }

  nudgeToggle.addEventListener('click', () => {
    const expanded = nudgeToggle.getAttribute('aria-expanded') === 'true';
    const nextExpanded = !expanded;
    nudgeToggle.setAttribute('aria-expanded', String(nextExpanded));
    nudgePanel.classList.toggle('is-open', nextExpanded);
    nudgePanel.inert = !nextExpanded;
  });

  nudgeEnabledBtn.addEventListener('click', () => {
    draftProcrastinationSettings = {
      ...draftProcrastinationSettings,
      enabled: !draftProcrastinationSettings.enabled
    };
    renderProcrastinationDraft();
    setNudgeStatus(isProcrastinationDirty() ? 'Unsaved changes' : '');
  });

  nudgeThreshold.addEventListener('change', () => {
    draftProcrastinationSettings = {
      ...draftProcrastinationSettings,
      threshold: Number(nudgeThreshold.value)
    };
    setNudgeStatus(isProcrastinationDirty() ? 'Unsaved changes' : '');
  });

  nudgeWindow.addEventListener('change', () => {
    draftProcrastinationSettings = {
      ...draftProcrastinationSettings,
      windowMinutes: Number(nudgeWindow.value)
    };
    setNudgeStatus(isProcrastinationDirty() ? 'Unsaved changes' : '');
  });

  nudgeSave.addEventListener('click', async () => {
    nudgeSave.disabled = true;
    setNudgeStatus('');
    try {
      const saved = await message('saveProcrastinationSettings', { settings: draftProcrastinationSettings });
      renderProcrastinationSettings(saved);
      setNudgeStatus('Saved.', 'success');
    } catch (error) {
      setNudgeStatus(error.message, 'error');
    } finally {
      nudgeSave.disabled = false;
    }
  });

  focusInput.addEventListener('input', updateFocusChipStates);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.focusBlock) renderFocus(changes.focusBlock.newValue);
    if (changes.focusDomainCounts) renderFrequentDomains(changes.focusDomainCounts.newValue);
    if (changes.focusSchedules) {
      focusSchedules = Array.isArray(changes.focusSchedules.newValue) ? changes.focusSchedules.newValue : [];
      closeActiveUnlock();
      renderSchedules();
    }
    if (changes.procrastinationSettings) {
      renderProcrastinationSettings(changes.procrastinationSettings.newValue, { preserveDraft: true });
    }
  });
  focusToggle.addEventListener('click', async () => {
    focusToggle.disabled = true;
    try {
      const block = focusActive ? await message('endFocusBlock') : await message('startFocusBlock', {
        domains: focusInput.value.split(','), minutes: Number(focusDuration.value), reason: focusReason.value
      });
      renderFocus(block);
    } catch (error) { focusStatus.textContent = error.message; }
    finally { focusToggle.disabled = false; }
  });
  chrome.storage.local.get([
    'focusBlock', 'focusDomainCounts', 'focusSchedules', 'procrastinationSettings'
  ]).then(({ focusBlock, focusDomainCounts, focusSchedules: savedSchedules, procrastinationSettings: savedNudge }) => {
    focusSchedules = Array.isArray(savedSchedules) ? savedSchedules : [];
    renderFrequentDomains(focusDomainCounts);
    renderFocus(focusBlock);
    renderSchedules();
    renderProcrastinationSettings(savedNudge);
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
