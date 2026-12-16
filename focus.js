(() => {
  const C = globalThis.AboveCore;
  const container = document.getElementById("focus-reasons");
  if (!C || !container || !globalThis.chrome?.storage?.local) return;

  function render(focusBlock, focusSchedules) {
    const entries = C.activeBlockReasons(focusBlock, focusSchedules, Date.now());
    container.replaceChildren();
    container.hidden = entries.length === 0;
    for (const entry of entries) {
      const card = document.createElement("blockquote");
      card.className = "reason-card";

      const label = document.createElement("span");
      label.className = "reason-label";
      label.textContent = entries.length > 1 && entry.domains.length
        ? `Your note · ${entry.domains.join(", ")}`
        : "Your note";

      const text = document.createElement("p");
      text.className = "reason-text";
      text.textContent = `“${entry.reason}”`;

      card.append(label, text);
      container.append(card);
    }
  }

  let currentBlock = null;
  let currentSchedules = [];

  chrome.storage.local.get(["focusBlock", "focusSchedules"]).then(({ focusBlock, focusSchedules }) => {
    currentBlock = focusBlock || null;
    currentSchedules = Array.isArray(focusSchedules) ? focusSchedules : [];
    render(currentBlock, currentSchedules);
  }).catch(() => {});

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.focusBlock) currentBlock = changes.focusBlock.newValue || null;
    if (changes.focusSchedules) {
      currentSchedules = Array.isArray(changes.focusSchedules.newValue) ? changes.focusSchedules.newValue : [];
    }
    if (changes.focusBlock || changes.focusSchedules) render(currentBlock, currentSchedules);
  });
})();
