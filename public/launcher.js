// Startrampe: alle Projekte als Gruppen über einem Hintergrundbild. Tippen filtert, Enter führt beim
// ersten Treffer die Hauptaktion aus. Daten und Aktionen liefert app.js, hier liegen Darstellung und Tastatur.
export function createLauncher({ projects, categoryGroups, action, details, escapeHtml: esc, onClose, altKeyLabel }) {
  const root = document.querySelector("#launcher");
  const atlas = document.querySelector("#launcher-atlas");
  const input = document.querySelector("#launcher-input");
  const status = document.querySelector("#launcher-status");
  document.querySelector("#launcher-alt-key").textContent = altKeyLabel;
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
  }

  function renderStatus(all) {
    const running = all.filter((project) => project.launchers.some((launcher) => launcher.runtime.status === "running")).length;
    const dirty = all.filter((project) => project.git?.changedFiles).length;
    const ahead = all.filter((project) => project.git?.ahead).length;
    const part = (kind, count, label) => count ? `<span class="${kind}"><i></i><b>${count}</b> ${label}</span>` : "";
    status.innerHTML = `<span>${all.length} Projekte</span>${part("run", running, running === 1 ? "läuft" : "laufen")}${part("dirty", dirty, "mit Änderungen")}${part("ahead", ahead, "ungepusht")}`;
  }

  function run(projectId, showDetails) {
    const project = projects().find((candidate) => candidate.id === projectId);
    if (!project) return;
    if (showDetails) { details(project); return; }
    action(project).run();
  }

  atlas.addEventListener("click", (event) => {
    const button = event.target.closest("[data-launch]");
    if (button) run(button.dataset.launch, event.altKey);
  });
  atlas.addEventListener("contextmenu", (event) => {
    const button = event.target.closest("[data-launch]");
    if (!button) return;
    event.preventDefault();
    run(button.dataset.launch, true);
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && firstId) { event.preventDefault(); run(firstId, event.altKey); return; }
    if (event.key === "Escape" && input.value) { event.preventDefault(); input.value = ""; render(); }
    if (event.key === "ArrowDown") { event.preventDefault(); atlas.querySelector(".launcher-item")?.focus(); }
  });
  // Tippen irgendwo in der Startrampe landet im Suchfeld, / springt hinein.
  root.addEventListener("keydown", (event) => {
    if (event.target === input || event.metaKey || event.ctrlKey || event.altKey) return;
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
      root.hidden = true;
      document.body.classList.remove("launcher-open");
    },
    render,
    get isOpen() { return !root.hidden; }
  };
}
