// Startrampe: alle Projekte als Gruppen über einem Hintergrundbild. Ein Klick öffnet das Aktionsmenü des Projekts,
// Tippen filtert, Enter öffnet das Menü des ersten Treffers. Daten und Aktionen liefert app.js, hier liegen Darstellung und Tastatur.
export function createLauncher({ projects, categoryGroups, action, menu, meta, details, escapeHtml: esc, onClose, modKeyLabel }) {
  const root = document.querySelector("#launcher");
  const atlas = document.querySelector("#launcher-atlas");
  const input = document.querySelector("#launcher-input");
  const status = document.querySelector("#launcher-status");
  document.querySelector("#launcher-mod-key").textContent = modKeyLabel;
  let lastHtml = "";
  let firstId = null;

  // Ohne Kategorieordner im Workspace gruppiert die Startrampe nach Stack.
  const stackGroups = [
    { key: "web", label: "Web", tone: "violet", kinds: ["HTML", "Static", "PHP-Seite"] },
    { key: "php", label: "PHP", tone: "teal", kinds: ["PHP", "Laravel", "Symfony"] },
    { key: "js", label: "JavaScript", tone: "blue", kinds: ["React", "Vue", "Next.js", "Node.js", "Svelte", "Astro"] },
    { key: "py", label: "Python", tone: "amber", kinds: ["Python"] }
  ];
  const categoryTones = ["violet", "teal", "amber", "rose", "blue", "green", "orange"];
  const initialTones = 6;

  const fold = (value) => String(value ?? "").toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
  const stripEmoji = (value) => String(value).replace(/^[\p{Extended_Pictographic}️‍\s]+/u, "").trim() || String(value);
  const host = (url) => { try { return new URL(url).host; } catch { return ""; } };

  function titleParts(project) {
    const clean = stripEmoji(project.name);
    const [title, ...rest] = clean.split(/\s[–—-]\s/);
    if (rest.length) return { title, sub: rest.join(" – ") };
    const sentence = project.descriptionAuto ? "" : String(project.description || "").split(/(?<=[.!?])\s/)[0].replace(/[.!?]$/, "");
    return { title, sub: sentence && sentence !== clean ? sentence : host(project.defaultUrl) || project.kind };
  }

  function state(project) {
    const busy = project.launchers.find((launcher) => ["starting", "stopping"].includes(launcher.runtime.status))
      || project.installers?.find((installer) => ["starting", "running", "stopping"].includes(installer.runtime.status));
    if (busy) return ["busy", "startet oder stoppt"];
    if (project.launchers.some((launcher) => launcher.runtime.status === "running")) return ["run", "läuft"];
    if ([...project.launchers, ...(project.installers || [])].some((item) => item.runtime.status === "error")) return ["error", "Starter abgebrochen"];
    const git = project.git;
    if (git?.changedFiles) return ["dirty", `${git.changedFiles} Änderung${git.changedFiles === 1 ? "" : "en"}`];
    if (git?.ahead) return ["ahead", `${git.ahead} ungepusht`];
    if (git?.behind) return ["ahead", `${git.behind} zum Holen`];
    return ["", ""];
  }

  function hash(value) {
    let sum = 0;
    for (const char of String(value)) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
    return sum;
  }

  function initials(title) {
    const words = title.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || "?").slice(0, 2)).toUpperCase();
  }

  function icon(project, title, dot) {
    const mark = dot ? `<span class="launcher-dot ${dot}"></span>` : "";
    if (project.iconUrl) {
      const raster = /\.(png|jpe?g|webp)$/i.test(decodeURIComponent(project.iconUrl.split("?v=")[1] || ""));
      return `<span class="launcher-icon${raster ? " raster" : ""}"><img src="${esc(project.iconUrl)}" alt="" loading="lazy">${mark}</span>`;
    }
    return `<span class="launcher-icon initials tone-${hash(project.relativePath) % initialTones}" aria-hidden="true">${esc(initials(title))}${mark}</span>`;
  }

  function item(project) {
    const { title, sub } = titleParts(project);
    const [dot, dotLabel] = state(project);
    const next = action(project);
    const tip = [project.name, dotLabel, next.label].filter(Boolean).join(" · ");
    return `<li><button type="button" class="launcher-item" data-launch="${esc(project.id)}" title="${esc(tip)}">
      ${icon(project, title, dot)}<span class="launcher-text"><span class="launcher-name">${esc(title)}</span><span class="launcher-sub">${esc(sub)}</span></span>
    </button></li>`;
  }

  function groupsFor(list) {
    const categories = categoryGroups(list);
    if (categories) return categories.map((group, index) => ({ ...group, tone: categoryTones[index % categoryTones.length] }));
    const groups = stackGroups.map((group) => ({ ...group, items: [] }));
    const rest = { key: "rest", label: "Sonstiges", tone: "rose", items: [] };
    for (const project of list) (groups.find((group) => group.kinds.includes(project.kind)) || rest).items.push(project);
    return [...groups, rest].filter((group) => group.items.length);
  }

  function matches(project, words) {
    if (!words.length) return true;
    const haystack = fold([project.name, project.description, project.kind, project.relativePath, project.category, host(project.defaultUrl), ...project.technologies].join(" "));
    return words.every((word) => haystack.includes(word));
  }

  function render() {
    if (root.hidden) return;
    const words = fold(input.value.trim()).split(/\s+/).filter(Boolean);
    const all = projects();
    const visible = all.filter((project) => matches(project, words));
    firstId = words.length ? visible[0]?.id ?? null : null;
    let html;
    if (!all.length) html = '<p class="launcher-empty">Noch keine Projekte im Workspace.</p>';
    else if (!visible.length) html = `<p class="launcher-empty">Nichts gefunden für „${esc(input.value.trim())}“.</p>`;
    else {
      const groups = groupsFor(visible);
      // Bei einer Suche steht der erste Treffer auch optisch vorn: seine Gruppe zuerst.
      if (firstId) groups.sort((a, b) => Number(b.items.some((project) => project.id === firstId)) - Number(a.items.some((project) => project.id === firstId)));
      html = groups.map((group) => `<section class="launcher-group${group.items.length > 8 ? " wide" : ""} tone-${group.tone}">
        <h2 class="launcher-label">${esc(group.label)}<small>${group.items.length}</small></h2>
        <ul class="launcher-items">${group.items.map(item).join("")}</ul>
      </section>`).join("");
    }
    if (html !== lastHtml) {
      atlas.innerHTML = html;
      lastHtml = html;
    }
    atlas.querySelectorAll(".launcher-item.first").forEach((node) => node.classList.remove("first"));
    if (firstId) atlas.querySelector(`[data-launch="${CSS.escape(firstId)}"]`)?.classList.add("first");
    renderStatus(all);
    refreshMenu();
  }

  function renderStatus(all) {
    const running = all.filter((project) => project.launchers.some((launcher) => launcher.runtime.status === "running")).length;
    const dirty = all.filter((project) => project.git?.changedFiles).length;
    const ahead = all.filter((project) => project.git?.ahead).length;
    const part = (kind, count, label) => count ? `<span class="${kind}"><i></i><b>${count}</b> ${label}</span>` : "";
    status.innerHTML = `<span>${all.length} Projekte</span>${part("run", running, running === 1 ? "läuft" : "laufen")}${part("dirty", dirty, "mit Änderungen")}${part("ahead", ahead, "ungepusht")}`;
  }

  // ───── Aktionsmenü ─────
  const sheet = window.matchMedia("(max-width: 720px)");
  const pop = document.createElement("div");
  pop.className = "launcher-menu";
  pop.setAttribute("role", "menu");
  pop.hidden = true;
  root.append(pop);
  let menuProjectId = null;
  let menuAnchor = null;
  let menuItems = [];
  let menuHtml = "";

  const findProject = (id) => projects().find((candidate) => candidate.id === id) || null;

  function menuMarkup(project) {
    const { title, sub } = titleParts(project);
    const [dot, dotLabel] = state(project);
    const info = meta(project);
    const chips = [
      dot ? `<span class="lm-chip ${dot}"><i class="lm-chip-dot"></i>${esc(dotLabel)}</span>` : "",
      info.favorite ? '<span class="lm-chip fav"><i class="fa-solid fa-star" aria-hidden="true"></i>Favorit</span>' : "",
      info.branch ? `<span class="lm-chip"><i class="fa-solid fa-code-branch" aria-hidden="true"></i>${esc(info.branch)}</span>` : "",
      info.url ? `<span class="lm-chip"><i class="fa-solid fa-globe" aria-hidden="true"></i>${esc(info.url)}</span>` : "",
      info.when ? `<span class="lm-chip quiet"><i class="fa-regular fa-clock" aria-hidden="true"></i>${esc(info.when)}</span>` : ""
    ].join("");
    menuItems = [];
    const sections = menu(project).map((section) => `<div class="lm-section" role="group" aria-label="${esc(section.title)}">
      <p class="lm-section-title" aria-hidden="true">${esc(section.title)}</p>
      ${section.items.map((item) => {
        const index = menuItems.push(item) - 1;
        const iconStyle = item.iconStyle || (["copy", "folder-open", "clock"].includes(item.icon) ? "regular" : "solid");
        return `<button type="button" role="menuitem" class="lm-item${item.primary ? " primary" : ""}${item.tone ? ` tone-${item.tone}` : ""}" data-menu-index="${index}" tabindex="-1" ${item.disabled ? 'aria-disabled="true"' : ""}>
          <span class="lm-ico"><i class="fa-${iconStyle} fa-${esc(item.icon)}${item.spin ? " fa-spin" : ""}" aria-hidden="true"></i></span>
          <span class="lm-text"><span class="lm-label">${esc(item.label)}</span>${item.hint ? `<span class="lm-hint">${esc(item.hint)}</span>` : ""}</span>
          ${item.primary ? '<kbd class="lm-kbd" aria-label="Enter">↵</kbd>' : ""}
        </button>`;
      }).join("")}
    </div>`).join("");
    return `<div class="lm-glow" aria-hidden="true"></div>
      <header class="lm-head">
        ${icon(project, title, "")}
        <div class="lm-title"><strong>${esc(title)}</strong><span>${esc(sub)}</span></div>
        <button type="button" class="lm-close" data-menu-close aria-label="Menü schließen"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      </header>
      ${chips ? `<div class="lm-chips">${chips}</div>` : ""}
      <div class="lm-body">${sections}</div>`;
  }

  function focusIndex() {
    return menuItems.length ? Number(document.activeElement?.closest?.(".lm-item")?.dataset.menuIndex ?? -1) : -1;
  }

  function focusItem(index) {
    const buttons = [...pop.querySelectorAll(".lm-item:not([aria-disabled])")];
    if (!buttons.length) return;
    const all = buttons.map((button) => Number(button.dataset.menuIndex));
    const target = all.includes(index) ? index : all[0];
    pop.querySelector(`[data-menu-index="${target}"]`)?.focus({ preventScroll: true });
  }

  function placeMenu() {
    pop.classList.toggle("sheet", sheet.matches);
    if (sheet.matches || !menuAnchor?.isConnected) { pop.style.left = ""; pop.style.top = ""; return; }
    const gap = 12;
    const margin = 16;
    const rect = menuAnchor.getBoundingClientRect();
    const width = pop.offsetWidth;
    const height = pop.offsetHeight;
    let left = rect.right + gap;
    let side = "right";
    if (left + width > innerWidth - margin) { left = rect.left - width - gap; side = "left"; }
    if (left < margin) { left = Math.min(Math.max(margin, rect.left), innerWidth - width - margin); side = "below"; }
    let top = side === "below" ? rect.bottom + gap : rect.top - 14;
    top = Math.max(margin, Math.min(top, innerHeight - height - margin));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.dataset.side = side;
  }

  function openMenu(projectId, anchor, { focus = "primary" } = {}) {
    const project = findProject(projectId);
    if (!project) return;
    if (menuProjectId === projectId && !pop.hidden) { closeMenu(); return; }
    atlas.querySelectorAll(".launcher-item.menu-open").forEach((node) => node.classList.remove("menu-open"));
    menuProjectId = projectId;
    menuAnchor = anchor;
    anchor?.classList.add("menu-open");
    menuHtml = menuMarkup(project);
    pop.innerHTML = menuHtml;
    pop.setAttribute("aria-label", `Aktionen für ${project.name}`);
    // Das Menü übernimmt die Farbe der Gruppe, aus der es geöffnet wurde.
    const tone = anchor ? getComputedStyle(anchor).getPropertyValue("--tone").trim() : "";
    if (tone) pop.style.setProperty("--tone", tone);
    else pop.style.removeProperty("--tone");
    pop.hidden = false;
    pop.classList.remove("enter");
    placeMenu();
    void pop.offsetWidth;
    pop.classList.add("enter");
    const primary = menuItems.findIndex((item) => item.primary && !item.disabled);
    if (focus) focusItem(primary >= 0 ? primary : 0);
  }

  function closeMenu({ restoreFocus = true } = {}) {
    if (pop.hidden) return;
    pop.hidden = true;
    pop.classList.remove("enter");
    menuAnchor?.classList.remove("menu-open");
    const anchorId = menuProjectId;
    menuProjectId = null;
    menuItems = [];
    menuHtml = "";
    if (restoreFocus && !root.hidden) {
      const anchor = atlas.querySelector(`[data-launch="${CSS.escape(anchorId || "")}"]`);
      (anchor || input).focus({ preventScroll: true });
    }
    menuAnchor = null;
  }

  // Live-Updates (Starter läuft jetzt, Favorit gesetzt …) zeichnen das offene Menü neu, ohne es zu schließen.
  function refreshMenu() {
    if (pop.hidden || !menuProjectId) return;
    const project = findProject(menuProjectId);
    if (!project) { closeMenu({ restoreFocus: false }); return; }
    const anchor = atlas.querySelector(`[data-launch="${CSS.escape(menuProjectId)}"]`);
    if (anchor && anchor !== menuAnchor) { menuAnchor = anchor; anchor.classList.add("menu-open"); }
    const html = menuMarkup(project);
    if (html === menuHtml) return;
    const focused = focusIndex();
    menuHtml = html;
    pop.innerHTML = html;
    placeMenu();
    if (focused >= 0) focusItem(focused);
  }

  function activate(index) {
    const item = menuItems[index];
    if (!item || item.disabled || !item.run) return;
    if (!item.keepOpen) closeMenu({ restoreFocus: !item.keepLauncher });
    item.run();
  }

  pop.addEventListener("click", (event) => {
    if (event.target.closest("[data-menu-close]")) { closeMenu(); return; }
    const button = event.target.closest(".lm-item");
    if (button) activate(Number(button.dataset.menuIndex));
  });
  pop.addEventListener("pointermove", (event) => {
    const button = event.target.closest(".lm-item:not([aria-disabled])");
    if (button && document.activeElement !== button) button.focus({ preventScroll: true });
  });
  pop.addEventListener("keydown", (event) => {
    const buttons = [...pop.querySelectorAll(".lm-item:not([aria-disabled])")];
    const current = buttons.indexOf(document.activeElement);
    const move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (move) { event.preventDefault(); buttons[(current + move + buttons.length) % buttons.length]?.focus(); return; }
    if (event.key === "Home") { event.preventDefault(); buttons[0]?.focus(); return; }
    if (event.key === "End") { event.preventDefault(); buttons.at(-1)?.focus(); return; }
    if (event.key === "Escape" || event.key === "ArrowLeft") { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.key === "Tab") { event.preventDefault(); buttons[(current + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus(); }
  });
  document.addEventListener("pointerdown", (event) => {
    if (pop.hidden || pop.contains(event.target) || event.target.closest?.("[data-launch]")) return;
    closeMenu({ restoreFocus: false });
  });
  root.addEventListener("scroll", () => closeMenu({ restoreFocus: false }), { passive: true });
  addEventListener("resize", () => closeMenu({ restoreFocus: false }));

  function runPrimary(projectId) {
    const project = findProject(projectId);
    if (project) action(project).run();
  }

  atlas.addEventListener("click", (event) => {
    const button = event.target.closest("[data-launch]");
    if (!button) return;
    if (event.altKey) { const project = findProject(button.dataset.launch); if (project) details(project); return; }
    if (event.metaKey || event.ctrlKey) { runPrimary(button.dataset.launch); return; }
    // Mit der Maus geöffnet bleibt der Fokus beim Projekt; per Tastatur springt er in das Menü.
    openMenu(button.dataset.launch, button, { focus: event.detail === 0 ? "primary" : null });
  });
  atlas.addEventListener("contextmenu", (event) => {
    const button = event.target.closest("[data-launch]");
    if (!button) return;
    event.preventDefault();
    if (menuProjectId !== button.dataset.launch || pop.hidden) openMenu(button.dataset.launch, button, { focus: null });
  });
  atlas.addEventListener("keydown", (event) => {
    const button = event.target.closest("[data-launch]");
    if (!button) return;
    if (event.key === "ArrowRight" && !pop.hidden && menuProjectId === button.dataset.launch) { event.preventDefault(); focusItem(menuItems.findIndex((item) => item.primary)); }
  });
  input.addEventListener("input", () => { closeMenu({ restoreFocus: false }); render(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && firstId) {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) { runPrimary(firstId); return; }
      openMenu(firstId, atlas.querySelector(`[data-launch="${CSS.escape(firstId)}"]`));
      return;
    }
    if (event.key === "Escape" && input.value) { event.preventDefault(); input.value = ""; render(); }
    if (event.key === "ArrowDown") { event.preventDefault(); atlas.querySelector(".launcher-item")?.focus(); }
  });
  // Tippen irgendwo in der Startrampe landet im Suchfeld, / springt hinein.
  root.addEventListener("keydown", (event) => {
    // Mit der Maus geöffnet hat das Menü keinen Fokus; Escape schließt es trotzdem.
    if (event.key === "Escape" && !pop.hidden && !pop.contains(event.target)) { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.target === input || pop.contains(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === "/") { event.preventDefault(); input.focus(); return; }
    if (event.key.length === 1 && /\S/.test(event.key)) input.focus();
  });
  document.querySelector("#launcher-close").addEventListener("click", onClose);

  return {
    open() {
      root.hidden = false;
      document.body.classList.add("launcher-open");
      lastHtml = "";
      render();
      input.focus({ preventScroll: true });
    },
    close() {
      closeMenu({ restoreFocus: false });
      root.hidden = true;
      document.body.classList.remove("launcher-open");
    },
    render,
    get isOpen() { return !root.hidden; },
    get menuOpen() { return !pop.hidden; }
  };
}
