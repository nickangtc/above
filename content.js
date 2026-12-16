(() => {
  "use strict";
  const host = document.createElement("div");
  host.id = "above-extension-root";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; font-family: system-ui, -apple-system, sans-serif; }
    * { box-sizing: border-box; }
    .bar-area { position: fixed; top: 0; left: 0; right: 0; height: 12px; pointer-events: auto; cursor: help; }
    .rail { height: 6px; width: 100%; background: rgba(15, 23, 42, .18); }
    .fill { height: 100%; width: 0; background: #0a66c2; transition: width .3s linear, background .3s; position: relative; overflow: hidden; }
    .fill.yellow { background: #eab308; }
    .fill.glimmer::after { content: ''; position: absolute; inset: 0; width: 35%; transform: translateX(-150%) skewX(-25deg); background: linear-gradient(90deg, transparent, rgba(255,255,255,.9), transparent); animation: gleam 5s infinite; }
    @keyframes gleam { 0%, 75% { transform: translateX(-150%) skewX(-25deg); } 92%, 100% { transform: translateX(400%) skewX(-25deg); } }
    .tip { display: none; position: absolute; top: 14px; left: 10px; max-width: min(340px, calc(100vw - 20px)); padding: 12px 14px; border-radius: 10px; background: #172335; color: white; box-shadow: 0 6px 22px #0004; font: 13px/1.5 system-ui, sans-serif; white-space: pre-line; }
    .bar-area:hover .tip, .bar-area:focus-within .tip { display: block; }
    .bar-area:focus-visible { outline: 2px solid #0a66c2; }
    .overlay { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(9, 18, 33, .94); color: #fff; pointer-events: auto; }
    .card { width: min(440px, calc(100vw - 32px)); padding: 38px; background: #172335; border: 1px solid #ffffff25; border-radius: 18px; text-align: center; box-shadow: 0 20px 70px #0007; }
    h1 { font-size: 30px; margin: 0 0 12px; } p { font-size: 16px; line-height: 1.5; color: #d2dcea; margin: 0 0 20px; }
    button { appearance: none; border: 0; border-radius: 8px; padding: 12px 18px; background: #0a66c2; color: #fff; font: 600 15px system-ui; cursor: pointer; }
    button:focus-visible { outline: 3px solid #fff; outline-offset: 3px; }
    .nudge { position: fixed; top: 18px; right: 18px; width: min(356px, calc(100vw - 32px)); padding: 18px 18px 14px; border-radius: 16px; background: rgba(252, 251, 247, .96); color: #1e221f; border: 1px solid rgba(44, 76, 63, .18); box-shadow: 0 0 0 1px rgba(255, 255, 255, .7) inset, 0 10px 30px rgba(23, 29, 26, .16), 0 2px 6px rgba(23, 29, 26, .08); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); pointer-events: auto; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; animation: nudge-in .26s cubic-bezier(.22, 1, .36, 1) both; }
    @keyframes nudge-in { from { opacity: 0; transform: translateY(-8px) scale(.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
    @media (prefers-reduced-motion: reduce) { .nudge { animation: none; } }
    .nudge-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 10px; }
    .nudge-brand { display: inline-flex; align-items: center; gap: 8px; }
    .nudge-dot { width: 7px; height: 7px; border-radius: 50%; background: #2c4c3f; box-shadow: 0 0 0 3px rgba(44, 76, 63, .15); flex-shrink: 0; }
    .nudge-eyebrow { color: #2c4c3f; font-size: 10.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
    .nudge-close { appearance: none; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 7px; background: transparent; color: #666e69; font: 500 18px/1 system-ui, sans-serif; display: grid; place-items: center; cursor: pointer; }
    .nudge-close:hover { background: #eeece5; color: #1e221f; }
    .nudge-close:focus-visible { outline: 2px solid #2c4c3f; outline-offset: 2px; }
    .nudge-title { margin: 0 0 6px; font: 400 19px/1.25 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; letter-spacing: -.015em; color: #1e221f; }
    .nudge-body { margin: 0 0 14px; font-size: 13.5px; line-height: 1.5; color: #464e49; }
    .nudge-error { margin: -6px 0 10px; font-size: 12.5px; line-height: 1.4; color: #983b32; }
    .nudge-error[hidden] { display: none; }
    .nudge-actions { display: flex; align-items: center; gap: 8px; }
    .nudge-primary { flex: 1 1 auto; padding: 9px 14px; border-radius: 9px; background: #2c4c3f; color: #f9faf8; font: 600 13.5px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; transition: background .15s ease; }
    .nudge-primary:hover:not(:disabled) { background: #213b30; }
    .nudge-primary:disabled { opacity: .65; cursor: default; }
    .nudge-primary:focus-visible { outline: 2px solid #2c4c3f; outline-offset: 2px; }
    .nudge-secondary { flex: 0 0 auto; padding: 9px 13px; border: 1px solid #d1d9d2; border-radius: 9px; background: #ffffff; color: #464e49; font: 550 13.5px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; transition: background .15s ease, color .15s ease; }
    .nudge-secondary:hover { background: #eeece5; color: #1e221f; }
    .nudge-secondary:focus-visible { outline: 2px solid #2c4c3f; outline-offset: 2px; }
    .nudge-foot { margin-top: 10px; padding-top: 8px; border-top: 1px solid rgba(44, 76, 63, .1); text-align: right; }
    .nudge-ignore { appearance: none; border: 0; padding: 2px 4px; border-radius: 5px; background: transparent; color: #666e69; font: 500 11.5px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; cursor: pointer; }
    .nudge-ignore:hover { color: #1e221f; text-decoration: underline; }
    .nudge-ignore:focus-visible { outline: 2px solid #2c4c3f; outline-offset: 2px; }
  `;
  const bar = document.createElement("div");
  bar.className = "bar-area";
  bar.tabIndex = 0;
  bar.setAttribute("role", "progressbar");
  const rail = document.createElement("div");
  rail.className = "rail";
  const fill = document.createElement("div");
  fill.className = "fill";
  rail.append(fill);
  const tip = document.createElement("div");
  tip.className = "tip";
  bar.append(rail, tip);
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  const card = document.createElement("div");
  card.className = "card";
  const heading = document.createElement("h1");
  heading.textContent = "Time's up for today";
  const description = document.createElement("p");
  const graceButton = document.createElement("button");
  graceButton.textContent = "Use my 5-minute grace period";
  card.append(heading, description, graceButton);
  overlay.append(card);

  const nudge = document.createElement("aside");
  nudge.className = "nudge";
  nudge.setAttribute("role", "dialog");
  nudge.setAttribute("aria-live", "polite");
  const nudgeHead = document.createElement("div");
  nudgeHead.className = "nudge-head";
  const nudgeBrand = document.createElement("div");
  nudgeBrand.className = "nudge-brand";
  const nudgeDot = document.createElement("span");
  nudgeDot.className = "nudge-dot";
  nudgeDot.setAttribute("aria-hidden", "true");
  const nudgeEyebrow = document.createElement("span");
  nudgeEyebrow.className = "nudge-eyebrow";
  nudgeEyebrow.textContent = "Above · Focus check";
  nudgeBrand.append(nudgeDot, nudgeEyebrow);
  const nudgeClose = document.createElement("button");
  nudgeClose.type = "button";
  nudgeClose.className = "nudge-close";
  nudgeClose.textContent = "×";
  nudgeClose.setAttribute("aria-label", "Dismiss suggestion");
  nudgeHead.append(nudgeBrand, nudgeClose);
  const nudgeTitle = document.createElement("h2");
  nudgeTitle.className = "nudge-title";
  const nudgeBody = document.createElement("p");
  nudgeBody.className = "nudge-body";
  const nudgeError = document.createElement("p");
  nudgeError.className = "nudge-error";
  nudgeError.setAttribute("role", "alert");
  nudgeError.hidden = true;
  const nudgeActions = document.createElement("div");
  nudgeActions.className = "nudge-actions";
  const nudgePrimary = document.createElement("button");
  nudgePrimary.type = "button";
  nudgePrimary.className = "nudge-primary";
  const nudgeSecondary = document.createElement("button");
  nudgeSecondary.type = "button";
  nudgeSecondary.className = "nudge-secondary";
  nudgeSecondary.textContent = "Not now";
  nudgeActions.append(nudgePrimary, nudgeSecondary);
  const nudgeFoot = document.createElement("div");
  nudgeFoot.className = "nudge-foot";
  const nudgeIgnore = document.createElement("button");
  nudgeIgnore.type = "button";
  nudgeIgnore.className = "nudge-ignore";
  nudgeFoot.append(nudgeIgnore);
  nudge.append(nudgeHead, nudgeTitle, nudgeBody, nudgeError, nudgeActions, nudgeFoot);

  shadow.append(style, bar);

  let lastInput = Date.now(); // Opening a tracked page counts as an interaction.
  let lastSentInput = 0;
  let busy = false;
  let activeSuggestion = null;
  let suggestionBusy = false;
  let suggestionSeq = 0;
  const localDay = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  let displayedDay = localDay();
  const fmt = ms => {
    const minutes = Math.ceil(ms / 60_000);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`;
  };

  function renderSuggestion(suggestion) {
    if (!suggestion || !suggestion.domain || overlay.isConnected) {
      activeSuggestion = null;
      suggestionBusy = false;
      nudge.remove();
      return;
    }
    const domainChanged = activeSuggestion?.domain !== suggestion.domain;
    activeSuggestion = suggestion;
    if (suggestionBusy && !domainChanged) return;
    suggestionBusy = false;
    nudgePrimary.disabled = false;
    if (domainChanged) {
      nudgeError.textContent = "";
      nudgeError.hidden = true;
    }
    const blockMinutes = suggestion.blockMinutes || 60;
    const count = suggestion.count || 3;
    const windowMinutes = suggestion.windowMinutes || 15;
    const hasActiveBlock = Boolean(suggestion.activeFocusBlock && suggestion.activeFocusBlock.until > Date.now());
    const remainingMs = hasActiveBlock ? suggestion.activeFocusBlock.until - Date.now() : 0;
    const extendsDuration = !hasActiveBlock || remainingMs < blockMinutes * 60_000;
    const pluralTimes = count === 1 ? "time" : "times";
    const pluralWindow = windowMinutes === 1 ? "minute" : "minutes";

    nudgeTitle.textContent = `Checking ${suggestion.domain} often?`;
    nudge.setAttribute("aria-label", `Focus suggestion for ${suggestion.domain}`);
    if (!hasActiveBlock) {
      nudgeBody.textContent = `You've opened ${suggestion.domain} ${count} ${pluralTimes} in the last ${windowMinutes} ${pluralWindow}. Set it aside for the next ${blockMinutes} minutes?`;
      nudgePrimary.textContent = `Block for ${blockMinutes} min`;
    } else if (extendsDuration) {
      nudgeBody.textContent = `You've opened ${suggestion.domain} ${count} ${pluralTimes} in the last ${windowMinutes} ${pluralWindow}. Add it to your active focus block for the next ${blockMinutes} minutes?`;
      nudgePrimary.textContent = `Add & block ${blockMinutes} min`;
    } else {
      const endTime = new Date(suggestion.activeFocusBlock.until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
      nudgeBody.textContent = `You've opened ${suggestion.domain} ${count} ${pluralTimes} in the last ${windowMinutes} ${pluralWindow}. Add it to your active focus block (until ${endTime})?`;
      nudgePrimary.textContent = "Add to focus block";
    }
    nudgeIgnore.textContent = `Don't suggest for ${suggestion.domain}`;
    if (!nudge.isConnected) shadow.append(nudge);
  }

  function dismissSuggestion() {
    if (!activeSuggestion) return;
    suggestionSeq++;
    const domain = activeSuggestion.domain;
    renderSuggestion(null);
    Promise.resolve(chrome.runtime.sendMessage({ type: "dismissBlockSuggestion", domain })).catch(() => {});
  }

  function ignoreSuggestion() {
    if (!activeSuggestion) return;
    suggestionSeq++;
    const domain = activeSuggestion.domain;
    renderSuggestion(null);
    Promise.resolve(chrome.runtime.sendMessage({ type: "ignoreSuggestionDomain", domain })).catch(() => {});
  }

  async function acceptSuggestion() {
    if (!activeSuggestion || suggestionBusy) return;
    suggestionSeq++;
    const current = activeSuggestion;
    suggestionBusy = true;
    nudgePrimary.disabled = true;
    nudgePrimary.textContent = "Blocking…";
    nudgeError.hidden = true;
    try {
      const response = await chrome.runtime.sendMessage({ type: "acceptBlockSuggestion", domain: current.domain });
      if (response?.ok) {
        renderSuggestion(null);
      } else {
        suggestionBusy = false;
        nudgeError.textContent = response?.error || "Unable to start focus block.";
        nudgeError.hidden = false;
        renderSuggestion(current);
      }
    } catch {
      suggestionBusy = false;
      nudgeError.textContent = "Unable to contact Above. Try reloading the tab.";
      nudgeError.hidden = false;
      renderSuggestion(current);
    }
  }

  function render(state) {
    // A delayed response from before midnight must not restore yesterday's grace UI.
    if (state && state.date !== localDay()) return;
    if (!state) {
      bar.remove();
      overlay.remove();
      return;
    }
    if (!bar.isConnected) shadow.append(bar);
    fill.style.width = `${(state.fraction * 100).toFixed(2)}%`;
    fill.classList.toggle("yellow", state.yellow);
    fill.classList.toggle("glimmer", state.glimmer);
    bar.setAttribute("aria-valuenow", String(Math.round(state.fraction * 100)));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-label", `${state.domain}: ${fmt(state.remainingMs)} remaining of ${state.minutes} minutes`);
    let pace = state.yellow
      ? `At today's pace, you are likely to finish your quota in ${fmt(state.etaMs)}.`
      : "You are currently using this site at a sustainable pace.";
    if (state.blocked) pace = "Your daily quota is exhausted.";
    if (state.graceClaimed && !state.blocked) pace = `Grace period: ${fmt(state.graceRemainingMs)} of active use left.`;
    tip.textContent = `${state.domain}\n${fmt(state.usedMs)} used · ${fmt(state.remainingMs)} left (${Math.round(state.fraction * 100)}%)\n${pace}`;
    if (state.blocked) {
      description.textContent = state.graceClaimed
        ? `You've used your daily limit and your one-time grace period on ${state.domain}. Come back tomorrow.`
        : `You've used your ${state.minutes}-minute daily limit on ${state.domain}. Need to finish something? You can use five more active minutes once today.`;
      graceButton.hidden = state.graceClaimed;
      if (!overlay.isConnected) shadow.append(overlay);
      renderSuggestion(null);
    } else overlay.remove();
  }

  function refreshDay() {
    const today = localDay();
    if (today !== displayedDay) {
      displayedDay = today;
      render(null); // Drop yesterday's overlay immediately, even if Chrome was asleep.
    }
  }

  async function send(type, extra = {}) {
    const seq = suggestionSeq;
    try {
      const response = await chrome.runtime.sendMessage({ type, ...extra });
      if (response?.ok) {
        render(response.value);
        if (seq === suggestionSeq && Object.prototype.hasOwnProperty.call(response, "suggestion")) {
          renderSuggestion(response.suggestion);
        }
      }
    } catch { /* Extension was reloaded or its service worker is restarting. */ }
  }

  async function pulse() {
    refreshDay();
    if (busy) return;
    busy = true;
    const visible = document.visibilityState === "visible";
    const sentInput = lastInput;
    const activity = visible && sentInput > lastSentInput;
    try {
      await send("pulse", { visible, activity });
      if (activity) lastSentInput = sentInput;
    } finally { busy = false; }
  }

  function record(event) {
    if (event.composedPath().includes(host)) return;
    lastInput = Date.now();
  }
  for (const type of ["pointerdown", "pointermove", "wheel", "scroll", "keydown", "input", "touchstart"]) {
    document.addEventListener(type, record, { capture: true, passive: true });
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && activeSuggestion) dismissSuggestion();
  });
  document.addEventListener("visibilitychange", pulse);
  window.addEventListener("focus", () => { lastInput = Date.now(); pulse(); });
  window.addEventListener("pageshow", () => { lastInput = Date.now(); pulse(); });
  window.addEventListener("pagehide", () => send("pulse", { visible: false }));
  graceButton.addEventListener("click", () => send("claimGrace"));
  nudgePrimary.addEventListener("click", acceptSuggestion);
  nudgeSecondary.addEventListener("click", dismissSuggestion);
  nudgeClose.addEventListener("click", dismissSuggestion);
  nudgeIgnore.addEventListener("click", ignoreSuggestion);
  if (chrome.runtime?.onMessage?.addListener) {
    chrome.runtime.onMessage.addListener(message => {
      if (!message || typeof message !== "object") return;
      if (message.type === "showBlockSuggestion") {
        renderSuggestion(message.suggestion);
      } else if (message.type === "hideBlockSuggestion") {
        if (!message.domain || activeSuggestion?.domain === message.domain) {
          renderSuggestion(null);
        }
      }
    });
  }
  document.documentElement.append(host);
  pulse();
  setInterval(pulse, 5_000);
})();
