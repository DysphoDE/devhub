// The Git workspace owns its view state; project discovery and system actions stay in app.js.
// Zwei Orte: die Übersicht, in der der Planet das Remote ist und die Repositories auf Bahnen um ihn stehen,
// und ein Repository, dessen Arbeitskopie und Verlauf an einem Faden hängen. Alles Seltene liegt im Repository-Menü.
import { planetGeometry } from "./launcher-scene.js";

export function createGitWorkspace({ root, state, api, renderApp, renderPatch, escapeHtml: esc, toast, projectAction, rescan, projectIcon, projectTitle, setPlace }) {
  const rail = document.querySelector("#sidebar-git-repositories");
  const sessions = new Map();
  const cache = new Map();
  const pendingReads = new Map();
  const activity = [];
  let busy = null;
  let notice = null;
  let searchTimer;
  let menu = null;
  let menuQuery = "";
  let view = localStorage.getItem("devhub_git_view") === "overview" ? "overview" : "repo";
  let overviewFilter = "all";
  let dismissedGuides = new Set();
  let github = null;
  let githubLoading = false;
  let githubQuery = "";
  // Offene Pull Requests und CI-Status aus GitHub, geladen sobald die Übersicht sichtbar ist, höchstens alle zwei Minuten.
  let githubStatus = null;
  let githubStatusAt = 0;
  let githubStatusLoading = false;
  // Laufende Übertragungen (Fetch, Pull, Push, Klonen) je Projekt-ID; ein Klon hat noch kein Projekt und läuft unter "clone".
  const transfers = new Map();
  // Lauf von „Alle holen“ wie vom Server gemeldet: Phase und ein Eintrag je Repository.
  let fetchRun = null;
  let fetchError = null;
  let fetchCurrentOpen = false;
  try { dismissedGuides = new Set(JSON.parse(localStorage.getItem("devhub_git_guides") || "[]")); } catch { /* ignore */ }
  const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  const selected = () => state.projects.find(p => p.id === state.activeGitProjectId);
  // Auch direkte Einstiege aus einem Projekt oder der Befehlspalette verlassen die Übersicht.
  function selectRepository(projectId) {
    menu = null;
    state.activeGitProjectId = projectId;
    view = "repo";
    localStorage.setItem("devhub_git_project", projectId);
    localStorage.setItem("devhub_git_view", view);
  }
  const session = id => {
    if (!sessions.has(id)) {
      let draft = {};
      try { draft = JSON.parse(sessionStorage.getItem(`devhub_git_draft_${id}`) || "{}"); } catch { /* invalid stored draft */ }
      sessions.set(id, { tab: "changes", file: null, scope: "working", fileQuery: "", branchQuery: "", historyQuery: "", historyAll: false, historyFile: "", commit: null, wrap: false, advanced: false, excluded: new Set(), collapsed: new Set(), cleanupToggled: new Set(), ...draft, summary: draft.summary || "", description: draft.description || "", amend: false });
    }
    return sessions.get(id);
  };
  const saveDraft = id => { const s = session(id); sessionStorage.setItem(`devhub_git_draft_${id}`, JSON.stringify({ summary: s.summary, description: s.description })); };
  const key = (id, resource) => `${id}:${resource}`;
  const data = (id, resource) => cache.get(key(id, resource));
  const base = id => `/api/projects/${id}/git/`;
  const conflict = f => f.indexStatus === "U" || f.worktreeStatus === "U" || ["AA", "DD"].includes(f.indexStatus + f.worktreeStatus);
  const needsAttention = p => Boolean(p.git.dirty || p.git.ahead || p.git.behind);
  const staged = f => !conflict(f) && ![".", "?"].includes(f.indexStatus);
  const working = f => conflict(f) || f.worktreeStatus !== ".";
  const includedFiles = p => p.git.files.filter(f => !session(p.id).excluded.has(f.path));
  const count = (p, filter) => p.git.files.filter(filter).length;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const formatDate = date => date ? new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(date)) : "";
  const ago = value => {
    if (!value) return null;
    const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000);
    if (minutes < 1) return "gerade eben";
    if (minutes < 60) return `vor ${plural(minutes, "Minute", "Minuten")}`;
    const hours = Math.round(minutes / 60);
    if (hours < 24) return `vor ${plural(hours, "Stunde", "Stunden")}`;
    const days = Math.round(hours / 24);
    if (days === 1) return "gestern";
    if (days < 30) return `vor ${days} Tagen`;
    return `am ${formatDate(value)}`;
  };
  const initials = name => (name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join("") || "?";
  const statusLabel = status => ({ M: "Geändert", A: "Neu", D: "Gelöscht", R: "Umbenannt", U: "Konflikt", C: "Kopiert", T: "Typ geändert", "?": "Neu" })[status] || status;
  const button = (label, action, attrs = "", disabled = false, style = "") => `<button type="button" class="wb-btn ${style}" data-gw="${action}" ${attrs} ${disabled || busy ? "disabled" : ""}>${label}</button>`;
  const empty = (glyph, title, text, actions = "") => `<div class="gw-empty"><span class="gw-empty-icon">${icon(glyph)}</span><h3>${title}</h3><p>${text}</p>${actions}</div>`;
  const field = (label, name, value = "", options = "") => `<label class="gw-field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${options}></label>`;
  const resourceError = value => value?.error ? `<div class="gw-resource-error" role="alert">${icon("triangle-exclamation")}<span>${esc(value.error)}</span>${button("Erneut laden", "refresh")}</div>` : "";
  const operationName = op => ({ merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert" })[op] || "Git-Vorgang";
  const transferSize = value => value ? value.replace(" bytes", " B").replace(/^[\d.]+/, n => Number(n).toLocaleString("de-DE", { maximumFractionDigits: 1 })) : "";
  const transferText = t => [t.percent === null ? t.phase : `${t.phase} ${t.percent} %`, transferSize(t.amount), transferSize(t.rate)].filter(Boolean).join(" · ");
  const transferView = key => {
    const t = transfers.get(key);
    return t ? `<span class="gw-progress ${t.percent === null ? "indeterminate" : ""}" data-gw-progress="${esc(key)}" title="Git zählt die Prozent nach Objekten, die Gesamtgröße kennt es vorher nicht. Große Dateien lassen den Balken deshalb langsamer wachsen." role="progressbar" aria-label="Übertragung" aria-valuemin="0" aria-valuemax="100" ${t.percent === null ? "" : `aria-valuenow="${t.percent}"`}><span class="gw-progress-track"><i data-width="${t.percent ?? 100}"></i></span><span class="gw-progress-text">${esc(transferText(t))}</span></span>` : "";
  };

  async function read(id, resource, url, force = false) {
    const k = key(id, resource);
    if (!force && (cache.has(k) || pendingReads.has(k))) return;
    const ticket = {};
    pendingReads.set(k, ticket);
    try {
      const result = await api(base(id) + url);
      if (pendingReads.get(k) === ticket) cache.set(k, result);
    } catch (error) {
      if (pendingReads.get(k) === ticket) cache.set(k, { error: error.message });
    } finally {
      if (pendingReads.get(k) === ticket) pendingReads.delete(k);
      if (state.activeGitProjectId === id && state.page === "git") render();
    }
  }
  function invalidate(id) {
    for (const k of cache.keys()) if (k.startsWith(`${id}:`)) cache.delete(k);
    for (const k of pendingReads.keys()) if (k.startsWith(`${id}:`)) pendingReads.delete(k);
  }
  function ensure(id, force = false) {
    const p = state.projects.find(p => p.id === id);
    if (!p?.git) return;
    if (force) invalidate(id);
    const s = session(id);
    read(id, "workspace", "workspace");
    read(id, `history:${s.historyQuery}:${s.historyAll}`, `history?query=${encodeURIComponent(s.historyQuery)}&all=${s.historyAll}`);
    if (s.tab === "changes") {
      if (p.git.files.length) read(id, "stats", "stats");
      const available = p.git.files.filter(s.advanced ? (s.scope === "staged" ? staged : working) : () => true);
      filterFiles(available, s);
      if (s.file) read(id, `diff:${s.advanced ? "index" : "all"}:${s.file}`, `diff?file=${encodeURIComponent(s.file)}&combined=${!s.advanced}`);
    }
    if (s.tab === "history") {
      if (s.commit) read(id, `commit:${s.commit}:${s.historyFile}`, `commits/${s.commit}${s.historyFile ? `?file=${encodeURIComponent(s.historyFile)}` : ""}`);
    }
    if (s.tab === "stashes" && s.stash) {
      const stash = data(id, "workspace")?.stashes?.find(item => item.hash === s.stash);
      if (stash) read(id, `stash:${stash.hash}`, `stash-diff?stash=${encodeURIComponent(stash.ref)}&hash=${stash.hash}`);
    }
  }

  // One state machine decides what the sync segment, the guidance strip and the empty states say.
  function syncState(p, w) {
    const g = p.git;
    if (w?.operation) return "operation";
    if (count(p, conflict)) return "conflict";
    if (!g.branch) return "detached";
    if (!g.remoteName) return "noremote";
    if (!g.lastCommit) return "nocommit";
    if (!g.upstream) return "publish";
    if (g.ahead && g.behind) return "diverged";
    if (g.behind) return "behind";
    if (g.ahead) return "ahead";
    return "clean";
  }
  function syncInfo(p, w) {
    const g = p.git; const key = syncState(p, w); const conflicts = count(p, conflict); const remote = g.remoteName || "origin";
    const fetched = g.lastFetchAt ? `Zuletzt geholt ${ago(g.lastFetchAt)}` : "Noch nie vom Remote geholt";
    const op = operationName(w?.operation);
    const table = {
      operation: { tone: "danger", glyph: "triangle-exclamation", title: conflicts ? "Konflikte lösen" : `${op} fortsetzen`, hint: conflicts ? `${op} angehalten · ${plural(conflicts, "Datei", "Dateien")} betroffen` : `${op} läuft · keine offenen Konflikte`, action: conflicts ? { label: "Abbrechen …", gw: "confirm-abort", style: "gw-danger-soft" } : { label: "Fortsetzen", gw: "continue", style: "primary" }, dismissible: false,
        guide: conflicts ? `<strong>${op} angehalten: ${plural(conflicts, "Datei hat", "Dateien haben")} Konflikte.</strong> Wähle links eine Datei mit <b class="gw-status status-U">!</b> und übernimm eine Version oder löse sie im Editor. „Abbrechen“ stellt den Stand von vor dem ${op} wieder her, nichts geht verloren.` : `<strong>Alle Konflikte sind gelöst.</strong> Mit „Fortsetzen“ schließt Git den ${op} ab.` },
      conflict: { tone: "danger", glyph: "triangle-exclamation", title: "Konflikte lösen", hint: `${plural(conflicts, "Datei", "Dateien")} mit Konfliktmarkierungen`, action: null, dismissible: false,
        guide: `<strong>${plural(conflicts, "Datei hat", "Dateien haben")} Konflikte.</strong> Übernimm pro Datei eine Version oder bearbeite sie im Editor und markiere sie danach als gelöst.` },
      detached: { tone: "warn", glyph: "code-branch", title: "Kein Branch aktiv", hint: "Detached HEAD · Commits landen auf keinem Branch", action: { label: "Branch wählen", gw: "menu", attrs: 'data-value="branch"' }, dismissible: false,
        guide: `<strong>Du arbeitest auf keinem Branch.</strong> Wechsle auf einen Branch oder erstelle einen neuen, damit deine Commits nicht verloren gehen.` },
      noremote: { tone: "neutral", glyph: "cloud", title: "Remote hinzufügen", hint: "Dieses Repository existiert nur auf diesem Rechner", action: { label: "Remote hinzufügen", gw: "remote-add-dialog", style: "primary" }, dismissible: true,
        guide: `<strong>Nur lokal gesichert.</strong> Lege ein Remote an, um das Repository zu sichern oder zu teilen. Eine GitHub-, GitLab- oder SSH-URL reicht.` },
      nocommit: { tone: "neutral", glyph: "code-commit", title: "Erster Commit", hint: "Noch keine Commits in diesem Repository", action: null, dismissible: true,
        guide: `<strong>Dieses Repository hat noch keinen Commit.</strong> Wähle unten Dateien aus und schreibe eine Zusammenfassung, dann steht der erste Stand.` },
      publish: { tone: "info", glyph: "cloud-arrow-up", title: `Auf ${remote} veröffentlichen`, hint: `Branch ${g.branch} ist noch nicht auf ${remote}`, action: { label: "Veröffentlichen", gw: "push", style: "primary" }, dismissible: true,
        guide: `<strong>„${esc(g.branch)}“ gibt es bisher nur hier.</strong> Veröffentlichen legt den Branch auf ${esc(remote)} an und verbindet ihn, danach reicht ein Push.` },
      diverged: { tone: "danger", glyph: "code-compare", title: "Pull, dann Push", hint: `${g.ahead} voraus · ${g.behind} zurück · ${fetched}`, chip: `${icon("arrow-up")}${g.ahead} ${icon("arrow-down")}${g.behind}`, action: { label: "Pull …", gw: "pull-dialog", style: "primary" }, dismissible: false,
        guide: `<strong>„${esc(g.branch)}“ und ${esc(g.upstream)} sind auseinandergelaufen.</strong> Du hast ${plural(g.ahead, "Commit", "Commits")}, die das Remote nicht kennt, das Remote hat ${g.behind}, die dir fehlen. Hole zuerst, dann pushe. Rebase hält den Verlauf gerade, Merge behält beide Stränge.`,
        actions: [["Pull mit Merge", "pull-method", 'data-value="merge"', ""], ["Pull mit Rebase", "pull-method", 'data-value="rebase"', "primary"]] },
      behind: { tone: "warn", glyph: "arrow-down", title: `Pull ${remote}`, hint: `${plural(g.behind, "neuer Commit", "neue Commits")} von ${g.upstream} · ${fetched}`, chip: `${icon("arrow-down")}${g.behind}`, action: { label: "Pull", gw: "pull", style: "primary" }, dismissible: true,
        guide: `<strong>${esc(g.upstream)} hat ${plural(g.behind, "Commit", "Commits")}, ${g.behind === 1 ? "der" : "die"} dir ${g.behind === 1 ? "fehlt" : "fehlen"}.</strong> Du hast keine eigenen Commits voraus, ein Pull ist gefahrlos und erzeugt keinen Merge-Commit.`,
        actions: [["Was kommt rein?", "compare", `data-branch="${esc(g.upstream)}"`, ""]] },
      ahead: { tone: "info", glyph: "arrow-up", title: `Push ${remote}`, hint: `${plural(g.ahead, "lokaler Commit", "lokale Commits")} hochladen · ${fetched}`, chip: `${icon("arrow-up")}${g.ahead}`, action: { label: "Push", gw: "push", style: "primary" }, dismissible: true,
        guide: `<strong>${plural(g.ahead, "Commit liegt", "Commits liegen")} nur auf diesem Rechner.</strong> Solange du nicht pushst, sieht ${g.ahead === 1 ? "ihn" : "sie"} niemand und ein Festplattenschaden nimmt ${g.ahead === 1 ? "ihn" : "sie"} mit.` },
      clean: { tone: "ok", glyph: "arrows-rotate", title: `Fetch ${remote}`, hint: fetched, action: { label: "Fetch", gw: "fetch" }, dismissible: true,
        guide: `<strong>Alles synchron.</strong> „${esc(g.branch)}“ und ${esc(g.upstream)} zeigen auf denselben Commit.${g.dirty ? ` ${plural(g.changedFiles, "Datei wartet", "Dateien warten")} auf einen Commit.` : ""}` }
    };
    return { key, ...table[key] };
  }

  // Die Repositories stehen als Symbole auf dem Rand des Planeten (layoutDock setzt sie auf den Bogen): zuerst,
  // was Arbeit braucht, dahinter gedimmt alles Saubere. Gefiltert wird über die Suche in der Kopfzeile.
  function repositoryRail(repositories) {
    const q = state.gitQuery.trim().toLocaleLowerCase();
    const filtered = repositories.filter(p => `${p.name} ${p.relativePath} ${p.git.branch}`.toLocaleLowerCase().includes(q));
    const mark = p => p.git.files.some(conflict) ? "conflict" : p.git.dirty ? "dirty" : p.git.ahead ? "ahead" : p.git.behind ? "behind" : "";
    const title = p => `${p.name} · ${p.git.branch || "Detached HEAD"}${p.git.dirty ? ` · ${plural(p.git.changedFiles, "Datei", "Dateien")} geändert` : ""}${p.git.ahead ? ` · ↑${p.git.ahead}` : ""}${p.git.behind ? ` · ↓${p.git.behind}` : ""}`;
    const row = p => `<button type="button" class="gw-dock-item ${p.id === state.activeGitProjectId ? "active" : ""} ${needsAttention(p) ? "" : "clean"}" data-gw="repository" data-id="${p.id}" title="${esc(title(p))}" aria-label="${esc(title(p))}" aria-pressed="${p.id === state.activeGitProjectId}">${projectIcon(p)}${mark(p) ? `<b class="gw-dock-mark ${mark(p)}"></b>` : ""}</button>`;
    return `<nav class="gw-dock" aria-label="Repositories">${button(icon("chevron-left") + "<span>Alle</span>", "overview", 'title="Alle Repositories auf einen Blick"', false, "sm gw-dock-all")}
      <div class="gw-dock-list" data-gw-scroll="repositories">${filtered.map(row).join("")}</div></nav>`;
  }

  // Kopfzeile des Repositorys: Name und Branch (beide öffnen ihr Menü), rechts die seltenen Orte und das Menü.
  // Der Sync-Schritt steht nicht hier, sondern am Faden, dort wo lokaler Stand und Remote sich treffen.
  function header(p, w) {
    const g = p.git; const s = session(p.id);
    const crumb = (value, cls, label, title, popover) => `<span class="gw-seg-wrap"><button type="button" class="gw-crumb ${cls} ${menu === value ? "open" : ""}" data-gw="menu" data-value="${value}" aria-haspopup="dialog" aria-expanded="${menu === value}" title="${title}">${label}${icon("chevron-down")}</button>${menu === value ? popover() : ""}</span>`;
    const place = (value, label, total) => button(`<span>${label}</span>${total ? `<b>${total}</b>` : ""}`, "tab", `data-value="${s.tab === value ? "changes" : value}" aria-pressed="${s.tab === value}"`, false, `ghost gw-place ${s.tab === value ? "active" : ""}`);
    return `<header class="gw-bar">
      <nav class="gw-crumbs" aria-label="Repository und Branch">
        ${crumb("repo", "gw-crumb-repo", `<strong>${esc(projectTitle(p))}</strong>`, `${esc(p.relativePath)} · Repository wechseln`, () => repoPopover(p))}
        ${crumb("branch", "gw-crumb-branch", `<strong class="gw-mono">${esc(g.branch || "Detached HEAD")}</strong>`, `${g.upstream ? `verfolgt ${esc(g.upstream)}` : g.remoteName ? "noch kein Upstream" : "nur lokal"} · Branch wechseln oder erstellen`, () => branchPopover(p, w))}
      </nav>
      <span class="gw-bar-spacer"></span>
      <nav class="gw-places" aria-label="Verwaltung">${place("branches", "Branches", w?.branches?.filter(b => !b.remote).length)}${place("stashes", "Stashes", w?.stashes?.length)}${place("tags", "Tags", w?.tags?.length)}${s.tab === "settings" ? place("settings", "Repository") : ""}</nav>
      <span class="gw-more-wrap">${button(icon("ellipsis"), "menu", `data-value="more" aria-haspopup="menu" aria-expanded="${menu === "more"}" aria-label="Repository-Menü" title="Repository-Menü"`, false, `icon ghost gw-more ${menu === "more" ? "open" : ""}`)}${menu === "more" ? morePopover(p, w) : ""}</span>
    </header>`;
  }

  // Der Faden: oben die Arbeitskopie mit dem Commit-Feld, darunter, was noch bei dir liegt, ab dem Stand des Remotes
  // der Verlauf. Ein Klick auf die Arbeitskopie zeigt die Änderungen, ein Klick auf einen Commit dessen Inhalt.
  // Branches laufen als Nebenfäden in den Farben der Lichtfäden am Himmel.
  const LANE = 16, ROW = 56, LANE_MAX = 4, LANE_X = 20;
  function laneRows(commits) {
    const active = [];
    const free = () => { const i = active.indexOf(null); return i < 0 ? active.length : i; };
    return commits.map((c, index) => {
      const before = active.slice();
      let lane = active.indexOf(c.hash);
      if (lane < 0) lane = index === 0 ? 0 : free();
      const ins = [];
      before.forEach((hash, i) => { if (hash === c.hash) { ins.push(i); active[i] = null; } });
      if (index === 0) ins.push(0);
      if (active[lane] === undefined) active[lane] = null;
      const outs = [];
      c.parents.forEach((parent, n) => {
        let i = active.indexOf(parent);
        if (i < 0) { i = n === 0 ? lane : free(); active[i] = parent; }
        outs.push(i);
      });
      while (active.length && active[active.length - 1] == null) active.pop();
      const pass = [];
      before.forEach((hash, i) => { if (hash && hash !== c.hash) { const j = active.indexOf(hash); if (j >= 0) pass.push([i, j]); } });
      return { lane, ins, outs, pass, merge: c.parents.length > 1, width: Math.max(0, lane, ...ins, ...outs, ...pass.flat()) };
    });
  }
  function laneSvg(row, width, ahead) {
    const x = lane => LANE_X + Math.min(lane, LANE_MAX) * LANE, mid = ROW / 2;
    const tone = lane => lane === 0 ? (ahead ? "ahead" : "main") : `side${1 + (lane - 1) % 4}`;
    const seg = (a, y1, b, y2) => `<path class="${tone(Math.max(a, b))}" d="${x(a) === x(b) ? `M${x(a)} ${y1}V${y2}` : `M${x(a)} ${y1}C${x(a)} ${(y1 + y2) / 2} ${x(b)} ${(y1 + y2) / 2} ${x(b)} ${y2}`}"/>`;
    return `<svg class="gw-lanes" width="${width}" height="${ROW}" viewBox="0 0 ${width} ${ROW}" aria-hidden="true">${row.pass.map(([a, b]) => seg(a, 0, b, ROW)).join("")}${row.ins.map(a => seg(a, 0, row.lane, mid)).join("")}${row.outs.map(b => seg(row.lane, mid, b, ROW)).join("")}<circle class="${tone(row.lane)} ${row.merge ? "merge" : ""}" cx="${x(row.lane)}" cy="${mid}" r="5"/></svg>`;
  }
  function threadView(p, w) {
    const s = session(p.id); const g = p.git; const info = syncInfo(p, w);
    const history = data(p.id, `history:${s.historyQuery}:${s.historyAll}`);
    const commits = history?.commits || [];
    const plain = !s.historyAll && !s.historyQuery;
    const unpushed = plain && g.upstream && g.branch ? Math.min(g.ahead, commits.length) : 0;
    const rows = laneRows(commits);
    const width = LANE_X + 16 + Math.min(LANE_MAX, Math.max(0, ...rows.map(row => row.width))) * LANE;
    const inOperation = w?.operation || count(p, conflict);
    const syncing = busy && ["fetch", "pull", "push", "continue"].includes(busy.action);
    const action = info.action;
    const sync = action ? button(`${icon(syncing ? "spinner fa-spin" : info.glyph)}<span>${esc(action.label)}</span>`, action.gw, `${action.attrs || ""} title="${esc(info.title)} · ${esc(info.hint)}"`, action.disabled, `sm gw-sync tone-${info.tone}`) : "";
    const commitRow = (c, index) => `<button type="button" class="gw-commit ${s.tab === "history" && s.commit === c.hash ? "active" : ""} ${index < unpushed ? "ahead" : ""}" data-gw="commit-detail" data-hash="${c.hash}" aria-pressed="${s.tab === "history" && s.commit === c.hash}">${laneSvg(rows[index], width, index < unpushed)}<span class="gw-commit-text"><strong>${esc(c.subject)}</strong><small><code>${esc(c.shortHash)}</code> · ${ago(c.date)}${c.parents.length > 1 ? " · Merge" : ""}${plain ? "" : ` · ${esc(c.author)}`}</small></span></button>`;
    const list = commits.map(commitRow);
    const work = `<section class="gw-work ${g.dirty ? "dirty" : ""} ${unpushed ? "ahead" : ""}"><button type="button" class="gw-work-head ${s.tab === "changes" ? "active" : ""}" data-gw="tab" data-value="changes" aria-pressed="${s.tab === "changes"}"><i class="gw-node work"></i><strong>Arbeitskopie</strong><small>${g.dirty ? `${plural(g.changedFiles, "Datei", "Dateien")} geändert` : "keine Änderungen"}</small></button>${g.files.length || w?.operation ? `<div class="gw-work-body">${inOperation ? operationPanel(p, w) : composer(p)}</div>` : ""}</section>`;
    const remote = g.upstream || (g.remoteName ? `${g.remoteName} · nicht veröffentlicht` : "kein Remote");
    const origin = `<section class="gw-origin tone-${info.tone}"><i class="gw-node origin"></i><div class="gw-origin-text"><strong class="gw-mono">${esc(remote)}</strong><small>${transfers.has(p.id) ? transferView(p.id) : esc(info.hint)}</small></div>${sync}</section>
      <div class="gw-thread-tools"><label class="gw-search">${icon("magnifying-glass")}<input type="search" data-gw-input="historyQuery" data-focus-key="gw-history-search" aria-label="Commits durchsuchen" placeholder="Verlauf durchsuchen …" value="${esc(s.historyQuery)}"></label><label class="gw-history-all" title="Auch Commits anderer Branches zeigen"><input type="checkbox" data-gw-input="historyAll" ${s.historyAll ? "checked" : ""}> Alle Branches</label></div>`;
    const note = history?.error ? resourceError(history) : !history ? '<p class="gw-list-empty">Verlauf wird geladen …</p>' : commits.length ? "" : `<p class="gw-list-empty">${s.historyQuery ? "Keine Commits gefunden." : "Noch keine Commits."}</p>`;
    return `<aside class="gw-thread" aria-label="Arbeitskopie und Verlauf"><div class="gw-thread-scroll" data-gw-scroll="thread">${work}
      ${unpushed ? `<p class="gw-thread-cap">Noch bei dir · ${unpushed}</p>${list.slice(0, unpushed).join("")}` : ""}${origin}
      <div class="gw-commits">${note}${list.slice(unpushed).join("")}</div>
      ${history?.hasMore ? button("Weitere Commits laden", "history-more", "", pendingReads.has(key(p.id, "history-more")), "sm gw-history-more") : ""}</div></aside>`;
  }
  function repoPopover(p) {
    const repositories = state.projects.filter(x => x.git).sort((a, b) => Number(Boolean(b.git.dirty)) - Number(Boolean(a.git.dirty)) || a.name.localeCompare(b.name, "de"));
    const q = menuQuery.toLocaleLowerCase();
    const rows = repositories.filter(x => `${x.name} ${x.relativePath}`.toLocaleLowerCase().includes(q));
    return `<div class="gw-popover gw-popover-repo" role="dialog" aria-label="Repository wechseln">
      <label class="gw-search">${icon("magnifying-glass")}<input type="search" data-gw-input="menuQuery" data-focus-key="gw-menu-search" aria-label="Repository suchen" placeholder="Repository suchen …" value="${esc(menuQuery)}"></label>
      <div class="gw-popover-list" data-gw-scroll="repo-menu">${rows.map(x => `<button type="button" class="gw-menu-row gw-menu-main ${x.id === p.id ? "current" : ""}" data-gw="repository" data-id="${x.id}">${icon(x.id === p.id ? "check" : "book-bookmark")}<span><strong>${esc(x.name)}</strong><small>${esc(x.git.branch || "Detached HEAD")} · ${x.git.dirty ? plural(x.git.changedFiles, "Änderung", "Änderungen") : "sauber"}${x.git.ahead ? ` · ↑${x.git.ahead}` : ""}${x.git.behind ? ` · ↓${x.git.behind}` : ""}</small></span></button>`).join("") || '<p class="gw-list-empty">Kein passendes Repository.</p>'}</div>
      <footer>${button(icon("table-cells-large") + " Alle Repositories", "overview", "", false, "ghost sm gw-link")}${button(icon("plus") + " Klonen oder anlegen …", "add", "", false, "ghost sm gw-link")}</footer></div>`;
  }
  function branchPopover(p, w) {
    const s = session(p.id); const g = p.git;
    const q = s.branchQuery.trim(); const ql = q.toLocaleLowerCase();
    const all = w?.branches || [];
    const locals = all.filter(b => !b.remote);
    const remotes = all.filter(b => b.remote && !locals.some(l => b.name.endsWith(`/${l.name}`)));
    const matches = list => list.filter(b => b.name.toLocaleLowerCase().includes(ql));
    const exact = all.some(b => b.name === q || b.name.endsWith(`/${q}`));
    const row = b => `<div class="gw-menu-row ${b.current ? "current" : ""}"><button type="button" class="gw-menu-main" data-gw="${b.remote ? "checkout-remote" : "checkout"}" data-branch="${esc(b.name)}" ${b.current ? "disabled" : ""} title="${b.remote ? "Lokal auschecken" : b.current ? "Aktueller Branch" : "Zu diesem Branch wechseln"}">${icon(b.current ? "check" : b.remote ? "cloud" : "code-branch")}<span><strong class="gw-mono">${esc(b.name)}</strong><small>${b.current ? "aktuell" : b.remote ? "nur auf dem Remote" : b.upstream ? `verfolgt ${esc(b.upstream)}` : "nur lokal"}${b.lastCommitDate ? ` · ${ago(b.lastCommitDate)}` : ""}</small></span></button>${!b.current && g.branch ? button("Vergleichen", "compare", `data-branch="${esc(b.name)}" title="Änderungen gegenüber ${esc(g.branch)} zeigen"`, false, "ghost sm gw-link") : ""}</div>`;
    const creatable = q && !exact && g.lastCommit;
    return `<div class="gw-popover gw-popover-branch" role="dialog" aria-label="Branches">
      <label class="gw-search">${icon("magnifying-glass")}<input type="search" data-gw-input="branchQuery" data-focus-key="gw-branch-search" aria-label="Branch suchen oder erstellen" placeholder="Branch suchen oder neu anlegen …" value="${esc(s.branchQuery)}" autocomplete="off"></label>
      <div class="gw-popover-list" data-gw-scroll="branch-menu">${resourceError(w)}
        ${creatable ? `<button type="button" class="gw-menu-row gw-menu-create gw-menu-main" data-gw="create-branch-now" data-branch="${esc(q)}">${icon("plus")}<span><strong>Branch „${esc(q)}“ erstellen</strong><small>von ${esc(g.branch || "HEAD")} · wechselt direkt dorthin</small></span><kbd>↵</kbd></button>` : ""}
        ${!w ? '<p class="gw-list-empty">Branches werden geladen …</p>' : ""}
        ${matches(locals).length ? `<p class="gw-menu-label">Lokal</p>${matches(locals).map(row).join("")}` : ""}
        ${matches(remotes).length ? `<p class="gw-menu-label">Nur auf dem Remote</p>${matches(remotes).map(row).join("")}` : ""}
        ${w && !creatable && !matches(locals).length && !matches(remotes).length ? '<p class="gw-list-empty">Kein passender Branch.</p>' : ""}</div>
      <footer>${button(icon("diagram-project") + " Alle Branches verwalten", "tab", 'data-value="branches"', false, "ghost sm gw-link")}${button(icon("plus") + " Neuer Branch …", "create-branch-dialog", "", !g.lastCommit, "ghost sm gw-link")}</footer></div>`;
  }
  function morePopover(p, w) {
    const canStash = p.git.dirty && !!p.git.lastCommit && !count(p, conflict);
    const item = (glyph, label, action, attrs = "", meta = "", disabled = false) => `<button type="button" class="gw-menu-row gw-menu-main" data-gw="${action}" ${attrs} ${disabled || busy ? "disabled" : ""}>${icon(glyph)}<span><strong>${label}</strong></span>${meta ? `<small>${meta}</small>` : ""}</button>`;
    return `<div class="gw-popover gw-popover-more" role="dialog" aria-label="Repository-Menü">
      <p class="gw-menu-label">Verwalten</p>
      ${item("diagram-project", "Branches …", "tab", 'data-value="branches"', `${w?.branches?.filter(b => !b.remote).length ?? ""}`)}
      ${item("box-archive", "Stashes", "tab", 'data-value="stashes"', `${w?.stashes?.length || ""}`)}
      ${item("tag", "Tags", "tab", 'data-value="tags"', `${w?.tags?.length || ""}`)}
      ${item("sliders", "Remotes & Identität", "tab", 'data-value="settings"', w?.remotes?.[0]?.name || "")}
      <p class="gw-menu-label">Aktionen</p>
      ${item("box-archive", "Änderungen im Stash sichern …", "stash-save-dialog", "", "", !canStash)}
      ${item("arrows-rotate", "Fetch", "fetch", "", "", !p.git.remoteName)}
      ${item("arrow-down", "Pull", "pull", "", "", !p.git.upstream || !p.git.behind || !!w?.operation)}
      ${item("arrow-up", p.git.upstream ? "Push" : "Veröffentlichen", "push", "", "", !p.git.remoteName || !p.git.lastCommit || !p.git.branch || (!!p.git.upstream && !p.git.ahead) || !!w?.operation)}
      ${item("rotate-left", "Letzten Commit zurücknehmen …", "undo-dialog", "", "", !p.git.lastCommit || !p.git.branch || (!!p.git.upstream && !p.git.ahead) || !!w?.operation)}
      <p class="gw-menu-label">Öffnen</p>
      ${item("code", "Im Editor", "editor", "", "", !state.capabilities?.editor.available)}
      ${item("terminal", "Im Terminal", "terminal", "", "", !state.capabilities?.terminal.available)}
      ${item("folder-open", "Ordner zeigen", "folder")}
      ${item("rotate", "Git-Status neu lesen", "refresh")}
      <p class="gw-menu-label">Workspace</p>
      ${item("table-cells-large", "Alle Repositories", "overview")}
      ${item("plus", "Repository klonen oder anlegen …", "add")}</div>`;
  }

  function guide(p, w) {
    const info = syncInfo(p, w);
    if (info.dismissible && dismissedGuides.has(info.key)) return "";
    if (info.key === "clean") return "";
    return `<div class="gw-guide tone-${info.tone}" role="status">${icon(info.glyph)}<p>${info.guide}</p><div class="gw-guide-actions">${(info.actions || []).map(([label, action, attrs, style]) => button(label, action, attrs, false, `sm ${style}`)).join("")}${info.dismissible ? button(icon("xmark"), "dismiss-guide", `data-value="${info.key}" aria-label="Hinweis nicht mehr zeigen" title="Für diesen Zustand nicht mehr zeigen"`, false, "icon ghost") : ""}</div></div>`;
  }
  function commitStatus(p) {
    const s = session(p.id); const w = data(p.id, "workspace");
    const total = s.advanced ? count(p, staged) : includedFiles(p).length;
    const conflicts = count(p, conflict);
    if (["commit", "amend", "commit-files", "amend-files"].includes(busy?.action)) return { ready: false, total, label: "Commit läuft …" };
    if (w?.operation) return { ready: false, total, label: `Erst ${operationName(w.operation)} abschließen` };
    if (conflicts) return { ready: false, total, label: "Erst Konflikte lösen" };
    if (s.summary.trim().length < 3) return { ready: false, total, label: s.summary.trim() ? "Zusammenfassung zu kurz" : "Zusammenfassung fehlt" };
    if (!total && !(s.advanced && s.amend)) return { ready: false, total, label: s.advanced ? "Nichts vorgemerkt" : "Keine Datei ausgewählt" };
    if (s.amend) return { ready: true, total, label: "Letzten Commit aktualisieren" };
    return { ready: true, total, label: `Commit ${plural(total, "Datei", "Dateien")} auf ${p.git.branch || "HEAD"}` };
  }
  const meterTone = summary => summary.length > 72 ? "over" : summary.length > 50 ? "long" : "ok";
  function composer(p) {
    const s = session(p.id);
    const w = data(p.id, "workspace");
    const status = commitStatus(p);
    const excluded = s.advanced ? 0 : p.git.files.length - includedFiles(p).length;
    return `<form class="gw-composer" data-gw-form="commit"><div class="gw-composer-heading"><span>${icon("code-commit")} ${s.amend ? "Letzten Commit bearbeiten" : "Neuer Commit"}</span><small>${s.advanced ? `${status.total} im Index` : `${status.total} von ${p.git.files.length} ausgewählt`}</small></div>
      <div class="gw-composer-row"><span class="gw-avatar" title="${esc(w?.identity?.name || "Commit-Identität")}">${esc(initials(w?.identity?.name))}</span><div class="gw-composer-fields">
      <div class="gw-summary-field"><input name="summary" data-gw-input="summary" data-focus-key="gw-summary" aria-label="Commit-Zusammenfassung" placeholder="Zusammenfassung der Änderung" value="${esc(s.summary)}" maxlength="200" autocomplete="off">${button(icon("wand-magic-sparkles"), "suggest", 'aria-label="Commit-Nachricht vorschlagen" title="Zusammenfassung aus den Änderungen vorschlagen"', !status.total, "icon ghost")}</div>
      <div class="gw-summary-meter ${meterTone(s.summary)}" ${s.summary.length ? "" : "hidden"} aria-hidden="true"><i data-width="${Math.min(100, s.summary.length / 72 * 100)}"></i><span>${s.summary.length} / 72</span></div>
      <textarea name="description" data-gw-input="description" data-focus-key="gw-description" aria-label="Commit-Beschreibung" placeholder="Beschreibung (optional)" maxlength="10000" rows="2">${esc(s.description)}</textarea></div></div>
      <div class="gw-composer-options"><label><input type="checkbox" data-gw-input="amend" ${s.amend ? "checked" : ""} ${!p.git.lastCommit || !p.git.branch || (p.git.upstream && !p.git.ahead) || busy || w?.operation ? "disabled" : ""}> Letzten Commit ändern</label>${excluded ? `<span>${plural(excluded, "Datei", "Dateien")} ausgeschlossen</span>` : ""}</div>
      <button type="submit" class="wb-btn primary gw-commit-submit" ${!status.ready || busy ? "disabled" : ""}>${icon(["commit", "amend", "commit-files", "amend-files"].includes(busy?.action) ? "spinner fa-spin" : "check")}<span>${esc(status.label)}</span><kbd>⌘↵</kbd></button>
      <small class="gw-identity">${w?.identity?.name ? `als ${esc(w.identity.name)} · ${button("ändern", "tab", 'data-value="settings"', false, "ghost sm gw-link")}` : `${icon("circle-user")} Commit-Identität fehlt ${button("Einrichten", "tab", 'data-value="settings"', false, "ghost sm gw-link")}`}</small></form>`;
  }
  function refreshComposer(p) {
    const s = session(p.id); const form = root.querySelector(".gw-composer"); if (!form) return;
    const status = commitStatus(p); const submit = form.querySelector(".gw-commit-submit");
    if (submit) { submit.disabled = !status.ready || !!busy; submit.querySelector("span").textContent = status.label; }
    const meter = form.querySelector(".gw-summary-meter");
    if (meter) { meter.hidden = !s.summary.length; meter.className = `gw-summary-meter ${meterTone(s.summary)}`; meter.querySelector("i").style.width = `${Math.min(100, s.summary.length / 72 * 100)}%`; meter.querySelector("span").textContent = `${s.summary.length} / 72`; }
  }
  function operationPanel(p, w) {
    const conflicts = count(p, conflict); const op = operationName(w?.operation);
    return `<div class="gw-operation-panel"><header>${icon("triangle-exclamation")}<div><strong>${w?.operation ? `${op} läuft` : "Konflikte lösen"}</strong><span>${conflicts ? `${plural(conflicts, "Datei", "Dateien")} mit Konflikten` : "Keine offenen Konflikte"}</span></div></header>
      <p>${conflicts ? "Wähle links eine Datei mit Konflikt. Übernimm eine Version oder löse sie im Editor und markiere sie als gelöst." : w?.operation ? `Alle Konflikte gelöst. „Fortsetzen“ schließt den ${op} ab.` : "Alle Konflikte sind vorgemerkt."}</p>
      ${w?.operation ? button(icon("check") + `<span>Fortsetzen${conflicts ? ` · noch ${plural(conflicts, "Konflikt", "Konflikte")}` : ""}</span>`, "continue", "", conflicts > 0, "primary gw-commit-submit") : ""}
      ${w?.operation ? button(`${op} abbrechen …`, "confirm-abort", "", false, "gw-danger-soft gw-block") : ""}
      ${w?.operation ? `<small>Abbrechen stellt den Stand von vor dem ${op} wieder her. Deine bisherigen Commits bleiben erhalten.</small>` : ""}</div>`;
  }

  function fileRow(p, f, status, extra = "") {
    const s = session(p.id);
    const stats = data(p.id, "stats")?.[f.path];
    const name = f.path.split("/").pop();
    return `<div class="gw-file ${s.file === f.path ? "active" : ""} ${s.excluded.has(f.path) && !s.advanced ? "excluded" : ""} ${status === "U" ? "conflict" : ""}">${s.advanced ? "" : `<input type="checkbox" data-gw-input="includeFile" data-focus-key="gw-check-${esc(f.path)}" data-path="${esc(f.path)}" aria-label="${esc(f.path)} in Commit aufnehmen" ${s.excluded.has(f.path) ? "" : "checked"} ${busy ? "disabled" : ""}>`}
      <button type="button" data-gw="file" data-path="${esc(f.path)}" aria-pressed="${s.file === f.path}" title="${esc(f.path)}"><b class="gw-status status-${esc(status)}" title="${esc(statusLabel(status))}">${status === "U" ? "!" : status === "?" ? "A" : esc(status)}</b><span class="gw-file-name"><strong>${esc(name)}</strong>${f.originalPath ? `<small>← ${esc(f.originalPath)}</small>` : ""}</span>${stats ? `<span class="gw-file-stats">${stats.binary ? "<em>binär</em>" : `${stats.additions ? `<b>+${stats.additions}</b>` : ""}${stats.deletions ? `<s>−${stats.deletions}</s>` : ""}`}</span>` : ""}</button>
      <span class="gw-file-actions">${extra}</span></div>`;
  }
  function fileGroups(p, files, status, extra) {
    const s = session(p.id);
    const groups = new Map();
    for (const f of files) { const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""; if (!groups.has(dir)) groups.set(dir, []); groups.get(dir).push(f); }
    const dirs = [...groups.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "de")));
    if (dirs.length === 1 && dirs[0] === "") return files.map(f => fileRow(p, f, status(f), extra(f))).join("");
    return dirs.map(dir => `<div class="gw-file-group ${s.collapsed.has(dir) ? "collapsed" : ""}"><button type="button" class="gw-file-group-head" data-gw="fold" data-dir="${esc(dir)}" aria-expanded="${!s.collapsed.has(dir)}">${icon(s.collapsed.has(dir) ? "chevron-right" : "chevron-down")}<span>${dir ? esc(dir) : "Projektordner"}</span><b>${groups.get(dir).length}</b></button>${s.collapsed.has(dir) ? "" : groups.get(dir).map(f => fileRow(p, f, status(f), extra(f))).join("")}</div>`).join("");
  }
  function calmView(p, w) {
    const info = syncInfo(p, w);
    const g = p.git;
    const editor = state.capabilities?.editor.available ? button(icon("code") + " Im Editor öffnen", "editor") : "";
    const states = {
      clean: ["check", "Alles committet und hochgeladen", `„${esc(g.branch || "HEAD")}“ und ${esc(g.upstream || "das Remote")} zeigen auf denselben Commit. Sobald du eine Datei änderst, erscheint sie hier mit dem Commit-Formular.`, editor],
      ahead: ["arrow-up", `${plural(g.ahead, "Commit wartet", "Commits warten")} auf den Push`, "Der Arbeitsbaum ist sauber. Lade die lokalen Commits hoch, damit dein Stand gesichert ist.", button(icon("arrow-up") + " Jetzt pushen", "push", "", false, "primary")],
      behind: ["arrow-down", `${plural(g.behind, "neuer Commit", "neue Commits")} auf ${esc(g.upstream || "dem Remote")}`, "Ein Pull übernimmt sie per Fast-forward, ohne Merge-Commit.", button("Was kommt rein?", "compare", `data-branch="${esc(g.upstream || "")}"`) + button(icon("arrow-down") + " Pull", "pull", "", false, "primary")],
      diverged: ["code-compare", "Erst holen, dann pushen", "Nach dem Pull zeigt DevHub, ob Konflikte entstanden sind.", button("Pull …", "pull-dialog", "", false, "primary")],
      publish: ["cloud-arrow-up", `„${esc(g.branch || "")}“ gibt es nur hier`, `Veröffentlichen legt den Branch auf ${esc(g.remoteName || "dem Remote")} an.`, button(icon("cloud-arrow-up") + " Veröffentlichen", "push", "", false, "primary")],
      noremote: ["cloud", "Noch nirgends gesichert", g.lastCommit ? `Letzter Commit ${ago(g.lastCommit.date)}, nur auf diesem Rechner.` : "Dieses Repository existiert nur lokal.", button(icon("cloud") + " Remote hinzufügen", "remote-add-dialog", "", false, "primary")],
      nocommit: ["code-commit", "Bereit für den ersten Commit", "Sobald Dateien im Projekt liegen, erscheinen sie hier.", editor],
      detached: ["code-branch", "Kein Branch aktiv", "Wähle einen Branch, damit Commits einen Platz haben.", button(icon("code-branch") + " Branch wählen", "menu", 'data-value="branch"')]
    };
    const [glyph, title, text, actions] = states[info.key] || states.clean;
    const tone = info.key === "clean" ? "ok" : info.key === "ahead" || info.key === "publish" ? "accent" : info.key === "behind" || info.key === "detached" ? "warn" : info.key === "diverged" ? "danger" : "neutral";
    return `<div class="gw-calm"><section class="gw-calm-main"><span class="gw-calm-icon tone-${tone}">${icon(glyph)}</span><h3>${title}</h3><p>${text}</p>${actions ? `<div class="gw-calm-actions">${actions}</div>` : ""}</section></div>`;
  }
  // Dieselbe Dateiauswahl für Liste, Diff und nachgeladene Daten. Ein aktiver
  // Filter bleibt auch im Index und in kleiner gewordenen Listen erreichbar.
  function filterFiles(files, s) {
    const query = s.fileQuery.toLocaleLowerCase();
    const visible = query ? files.filter(f => f.path.toLocaleLowerCase().includes(query)) : files;
    if (!visible.some(f => f.path === s.file)) s.file = visible[0]?.path || null;
    return visible;
  }
  function fileSearch(files, s) {
    if (files.length <= 6 && !s.fileQuery) return "";
    return `<label class="gw-search">${icon("magnifying-glass")}<input type="search" data-gw-input="fileQuery" data-focus-key="gw-file-search" aria-label="Dateien filtern" placeholder="Dateien filtern …" value="${esc(s.fileQuery)}"></label>`;
  }
  function changeView(p) {
    const s = session(p.id);
    const w = data(p.id, "workspace");
    if (!p.git.files.length && !w?.operation) return calmView(p, w);
    if (s.advanced) return indexView(p);
    const files = p.git.files;
    const visible = filterFiles(files, s);
    const chosen = includedFiles(p).length;
    const status = f => conflict(f) ? "U" : f.worktreeStatus === "?" ? "A" : f.worktreeStatus !== "." ? f.worktreeStatus : f.indexStatus;
    const extra = f => button(icon("rotate-left"), "discard", `data-path="${esc(f.path)}" aria-label="Änderungen an ${esc(f.path)} verwerfen" title="Änderungen verwerfen …"`, false, "icon ghost gw-danger-link") + button(icon("ban"), "file-menu", `data-path="${esc(f.path)}" aria-label="${esc(f.path)} ignorieren" title="Datei oder Ordner ignorieren …"`, false, "icon ghost");
    const inOperation = w?.operation || count(p, conflict);
    return `<div class="gw-changes"><section class="gw-change-list"><header class="gw-list-head"><label class="gw-select-all"><input type="checkbox" data-gw-input="selectAll" data-focus-key="gw-check-all" aria-label="Alle Dateien für den Commit auswählen" ${chosen === files.length && files.length ? "checked" : ""} ${!files.length || busy || inOperation ? "disabled" : ""}><strong>${plural(files.length, "Datei", "Dateien")}</strong>${files.length ? `<small>${chosen} ausgewählt</small>` : ""}</label><span>${button(icon("layer-group"), "advanced-mode", 'aria-label="Einzelne Abschnitte vormerken" title="Index-Modus: einzelne Diff-Abschnitte vormerken"', false, "icon ghost")}</span></header>
      ${fileSearch(files, s)}
      <div class="gw-files" data-gw-scroll="files" aria-label="Dateien für den Commit">${visible.length ? fileGroups(p, visible, status, extra) : `<div class="gw-list-empty">${icon(files.length ? "magnifying-glass" : "check")}<strong>${files.length ? "Keine passenden Dateien" : "Keine Änderungen"}</strong><span>${files.length ? "Anderen Suchbegriff versuchen." : "Öffne das Projekt im Editor, dann erscheinen deine Änderungen hier."}</span></div>`}${p.git.filesTruncated ? '<p class="gw-list-empty">Die ersten 500 Dateien werden angezeigt. Die Auswahl gilt für diese Dateien.</p>' : ""}</div></section>${diffView(p)}</div>`;
  }
  function indexView(p) {
    const s = session(p.id);
    const w = data(p.id, "workspace");
    const files = p.git.files.filter(s.scope === "staged" ? staged : working);
    const visible = filterFiles(files, s);
    const status = f => conflict(f) ? "U" : s.scope === "staged" ? f.indexStatus : f.worktreeStatus;
    const extra = f => button(icon(s.scope === "staged" ? "minus" : "plus"), s.scope === "staged" ? "unstage-file" : "stage-file", `data-path="${esc(f.path)}" title="${s.scope === "staged" ? "Vormerkung lösen" : "Datei vormerken"}" aria-label="${s.scope === "staged" ? "Vormerkung lösen" : "Datei vormerken"}: ${esc(f.path)}"`, false, "icon ghost gw-visible");
    const inOperation = w?.operation || count(p, conflict);
    return `<div class="gw-changes"><section class="gw-change-list"><div class="gw-advanced-note"><span>${icon("layer-group")} Index-Modus · Abschnitte einzeln vormerken</span>${button("Zur Dateiauswahl", "simple-mode", "", false, "ghost sm gw-link")}</div>
      <div class="gw-change-switch" aria-label="Änderungen filtern">${button(`Arbeitsbaum <b>${count(p, working)}</b>`, "scope", 'data-value="working"', false, s.scope === "working" ? "active" : "")}${button(`Vorgemerkt <b>${count(p, staged)}</b>`, "scope", 'data-value="staged"', false, s.scope === "staged" ? "active" : "")}</div>
      <div class="gw-file-list-actions"><span>${plural(files.length, "Datei", "Dateien")}</span>${button(s.scope === "working" ? "Alle vormerken" : "Alle lösen", s.scope === "working" ? "stage-all" : "unstage-all", "", !files.length, "ghost sm gw-link")}</div>
      ${fileSearch(files, s)}
      <div class="gw-files" data-gw-scroll="files" aria-label="Geänderte Dateien">${visible.length ? fileGroups(p, visible, status, extra) : `<div class="gw-list-empty">${icon(files.length ? "magnifying-glass" : "check")}<strong>${files.length ? "Keine passenden Dateien" : s.scope === "staged" ? "Noch nichts vorgemerkt" : "Keine lokalen Änderungen"}</strong><span>${s.scope === "staged" ? "Mit + Dateien oder Abschnitte für den nächsten Commit vormerken." : "Hier erscheinen deine Änderungen."}</span></div>`}${p.git.filesTruncated ? '<p class="gw-list-empty">Die ersten 500 Dateien werden angezeigt. „Alle vormerken“ erfasst auch weitere Dateien.</p>' : ""}</div></section>${diffView(p)}</div>`;
  }
  function patchView(patch, wrap = false) { return `<div class="gw-patch ${wrap ? "wrap" : ""}">${renderPatch(patch)}</div>`; }
  function conflictBar(p, f, w) {
    const rebase = w?.operation === "rebase";
    return `<div class="gw-conflict-bar" role="status">${icon("triangle-exclamation")}<span><strong>Konflikt.</strong> ${rebase ? "Der Ziel-Branch und dein Commit ändern dieselben Zeilen." : "Beide Seiten ändern dieselben Zeilen."}</span>
      ${button(rebase ? "Ziel-Branch behalten" : `Meine Version behalten`, "resolve-dialog", `data-path="${esc(f.path)}" data-side="ours" title="${rebase ? "Version des Branch, auf den rebased wird (git checkout --ours)" : `Version von ${esc(p.git.branch || "HEAD")} (git checkout --ours)`}"`, false, "sm")}
      ${button(rebase ? "Meinen Commit übernehmen" : "Eingehende Version übernehmen", "resolve-dialog", `data-path="${esc(f.path)}" data-side="theirs" title="${rebase ? "Version aus deinem Commit (git checkout --theirs)" : "Version des integrierten Branch (git checkout --theirs)"}"`, false, "sm")}
      ${button(icon("code") + " Im Editor lösen", "editor", "", !state.capabilities?.editor.available, "sm")}${button("Als gelöst markieren", "stage-file", `data-path="${esc(f.path)}" title="Datei ohne Konfliktmarkierungen vormerken"`, false, "sm primary")}</div>`;
  }
  function diffView(p) {
    const s = session(p.id);
    const w = data(p.id, "workspace");
    const f = p.git.files.find(f => f.path === s.file);
    if (!f) {
      if (s.fileQuery) return `<section class="gw-diff">${empty("magnifying-glass", "Keine passenden Dateien", "Ändere den Dateifilter, um einen Diff zu sehen.")}</section>`;
      const info = syncInfo(p, w);
      const emptyByState = {
        clean: ["check", "Alles synchron", `Arbeitsbaum sauber, ${esc(p.git.branch || "HEAD")} entspricht ${esc(p.git.upstream || "dem Remote")}.`, button(icon("clock-rotate-left") + " Verlauf ansehen", "tab", 'data-value="history"')],
        ahead: ["arrow-up", `${plural(p.git.ahead, "Commit wartet", "Commits warten")} auf den Push`, `Zuletzt: „${esc(p.git.lastCommit?.subject || "")}“`, button(icon("arrow-up") + " Jetzt pushen", "push", "", false, "primary")],
        behind: ["arrow-down", `${plural(p.git.behind, "neuer Commit", "neue Commits")} auf ${esc(p.git.upstream || "dem Remote")}`, "Ein Pull übernimmt sie per Fast-forward, ohne Merge-Commit.", button("Was kommt rein?", "compare", `data-branch="${esc(p.git.upstream || "")}"`) + button(icon("arrow-down") + " Pull", "pull", "", false, "primary")],
        diverged: ["code-compare", "Erst holen, dann pushen", "Nach dem Pull zeigt DevHub, ob Konflikte entstanden sind.", button("Pull …", "pull-dialog", "", false, "primary")],
        publish: ["cloud-arrow-up", `„${esc(p.git.branch || "")}“ gibt es nur hier`, `Veröffentlichen legt den Branch auf ${esc(p.git.remoteName || "dem Remote")} an.`, button(icon("cloud-arrow-up") + " Veröffentlichen", "push", "", false, "primary")],
        noremote: ["cloud", "Noch nirgends gesichert", p.git.lastCommit ? `Letzter Commit ${ago(p.git.lastCommit.date)}, nur auf diesem Rechner.` : "Dieses Repository existiert nur lokal.", button(icon("cloud") + " Remote hinzufügen", "remote-add-dialog", "", false, "primary")],
        nocommit: ["code-commit", "Bereit für den ersten Commit", "Sobald Dateien im Projekt liegen, erscheinen sie links.", ""],
        detached: ["code-branch", "Kein Branch aktiv", "Wähle einen Branch, damit Commits einen Platz haben.", button(icon("code-branch") + " Branch wählen", "menu", 'data-value="branch"')],
        operation: ["triangle-exclamation", `${operationName(w?.operation)} läuft`, "Links stehen die betroffenen Dateien.", ""],
        conflict: ["triangle-exclamation", "Konflikte offen", "Links stehen die betroffenen Dateien.", ""]
      };
      const [glyph, title, text, actions] = s.advanced && s.scope === "staged" ? ["layer-group", "Bereit für deinen nächsten Commit", "Merke Dateien oder einzelne Abschnitte im Arbeitsbaum vor. Hier prüfst du genau das, was dein Commit enthalten wird.", ""] : emptyByState[info.key] || emptyByState.clean;
      return `<section class="gw-diff">${empty(glyph, title, text, actions)}</section>`;
    }
    const result = data(p.id, `diff:${s.advanced ? "index" : "all"}:${f.path}`);
    const section = result?.sections?.find(section => section.scope === (s.advanced ? s.scope : "working"));
    const patch = section?.patch || "";
    const additions = patch.split("\n").filter(l => /^\+(?!\+\+)/.test(l)).length;
    const deletions = patch.split("\n").filter(l => /^-(?!--)/.test(l)).length;
    const status = conflict(f) ? "U" : f.worktreeStatus === "?" ? "A" : f.worktreeStatus !== "." ? f.worktreeStatus : f.indexStatus;
    const title = `<header class="gw-diff-header"><div><b class="gw-status status-${esc(status)}">${status === "U" ? "!" : status === "?" ? "A" : esc(status)}</b><strong title="${esc(f.path)}">${esc(f.path)}</strong><span class="gw-diff-stats"><b>+${additions}</b><b>−${deletions}</b></span></div><div>${button(icon("text-width"), "wrap", `aria-label="Zeilenumbruch umschalten" title="Lange Zeilen umbrechen" aria-pressed="${s.wrap}"`, false, `icon ghost ${s.wrap ? "active" : ""}`)}${button(icon("copy"), "copy-file", 'aria-label="Dateipfad kopieren" title="Dateipfad kopieren"', false, "icon ghost")}${button(icon("code"), "editor", 'aria-label="Im Editor öffnen" title="Im Editor öffnen"', !state.capabilities?.editor.available, "icon ghost")}${button(icon("ban") + " Ignorieren …", "file-menu", `data-path="${esc(f.path)}"`, false, "ghost sm gw-link")}${button(icon("rotate-left") + " Verwerfen …", "discard", `data-path="${esc(f.path)}"`, false, "ghost sm gw-danger-link")}</div></header>`;
    let content;
    if (result?.error) content = resourceError(result);
    else if (!result) content = empty("spinner fa-spin", "Diff wird geladen", "Änderungen werden eingelesen …");
    else if (/^Binary files |^GIT binary patch/m.test(patch)) content = empty("file-image", "Binärdatei geändert", "Für diese Datei ist kein Textvergleich verfügbar. Du kannst sie als Ganzes committen oder im Editor öffnen.", button("Im Editor öffnen", "editor"));
    else if (!patch) content = empty("file-lines", "Kein Text-Diff vorhanden", "Die Änderung betrifft Dateimetadaten, einen Submodul-Verweis oder eine leere Datei.");
    else {
      const start = patch.indexOf("\n@@ ");
      const hunks = start < 0 ? [] : patch.slice(start + 1).split(/(?=^@@ )/m);
      const canHunk = s.advanced && !section.truncated && !/^(old|new) mode /m.test(patch) && !f.originalPath && !conflict(f) && ["M", "."].includes(f.indexStatus) && ["M", "."].includes(f.worktreeStatus) && hunks.length;
      content = canHunk ? hunks.map((hunk, index) => `<section class="gw-hunk"><header><span>Abschnitt ${index + 1} von ${hunks.length}</span>${button(icon(s.scope === "staged" ? "minus" : "plus") + (s.scope === "staged" ? " Abschnitt lösen" : " Abschnitt vormerken"), "hunk", `data-index="${index}"`, false, "ghost sm gw-link")}</header>${patchView(hunk, s.wrap)}</section>`).join("") : patchView(patch, s.wrap);
    }
    const footer = conflict(f) ? "" : `<footer class="gw-diff-footer"><span>${s.advanced ? (s.scope === "staged" ? "Index · Inhalt des nächsten Commits" : "Arbeitsbaum") : s.excluded.has(f.path) ? "Vom nächsten Commit ausgeschlossen" : "Im nächsten Commit enthalten"}</span>${s.advanced ? button(s.scope === "staged" ? "Datei aus Index lösen" : "Datei in Index aufnehmen", s.scope === "staged" ? "unstage-file" : "stage-file", `data-path="${esc(f.path)}"`, false, "ghost sm gw-link") : button(s.excluded.has(f.path) ? "In Commit aufnehmen" : "Von Commit ausschließen", "toggle-include", `data-path="${esc(f.path)}"`, false, "ghost sm gw-link")}</footer>`;
    return `<section class="gw-diff">${title}${conflict(f) ? conflictBar(p, f, w) : ""}<div class="gw-diff-content" data-gw-scroll="diff">${content}${section?.truncated ? '<p class="gw-limit">Großer Diff gekürzt. Für den vollständigen Inhalt den Editor öffnen.</p>' : ""}</div>${footer}</section>`;
  }

  function historyView(p) {
    const s = session(p.id);
    const history = data(p.id, `history:${s.historyQuery}:${s.historyAll}`);
    if (!s.commit && history?.commits?.length) { s.commit = history.commits[0].hash; queueMicrotask(() => ensure(p.id)); }
    const detail = s.commit ? data(p.id, `commit:${s.commit}:${s.historyFile}`) : null;
    const current = history?.commits?.find(c => c.hash === s.commit);
    const detailPatch = detail?.patch;
    return `<div class="gw-history">
      <section class="gw-history-detail">${detail?.error ? resourceError(detail) : detail ? `<header class="gw-commit-detail-header"><div class="gw-commit-caption"><span class="gw-avatar">${esc(initials(detail.author))}</span><span>${esc(detail.author)} · ${formatDate(detail.date)}</span><button type="button" class="gw-hash" data-gw="copy-hash" title="Vollständigen Commit-Hash kopieren">${esc(detail.shortHash)} ${icon("copy")}</button>${detail.parents.length > 1 ? '<span class="gw-badge">Merge</span>' : ""}</div><h3>${esc(detail.subject)}</h3>${detail.body ? `<pre class="gw-commit-body">${esc(detail.body)}</pre>` : ""}<div class="gw-inline-actions">${button(icon("rotate-left") + " Revert …", "revert-dialog", `data-hash="${detail.hash}"`, p.git.dirty || detail.parents.length > 1)}${button(icon("code-commit") + " Cherry-pick …", "cherry-pick-dialog", `data-hash="${detail.hash}"`, p.git.dirty || detail.parents.length > 1)}${button(icon("tag") + " Tag erstellen …", "create-tag-dialog", `data-hash="${detail.hash}"`)}</div></header>
      <label class="gw-commit-file-select"><span>${icon("file-lines")} ${plural(detail.files.length, "Datei", "Dateien")}</span><select data-gw-input="historyFile" aria-label="Datei im Commit auswählen"><option value="">Alle ${detail.files.length} Dateien</option>${detail.files.map(f => `<option value="${esc(f.path)}" ${s.historyFile === f.path ? "selected" : ""}>${esc(f.status)} · ${esc(f.path)}</option>`).join("")}</select></label><div class="gw-diff-content" data-gw-scroll="history-diff">${detailPatch ? patchView(detailPatch, s.wrap) : empty("file-lines", "Kein Text-Diff", "Für diese Auswahl ist kein Textvergleich verfügbar.")}${detail.truncated ? '<p class="gw-limit">Großer Commit-Diff wurde gekürzt.</p>' : ""}</div>` : empty(current ? "spinner fa-spin" : "clock-rotate-left", current ? "Commit wird geladen" : "Deine Projektgeschichte", "Wähle am Faden einen Commit, um Nachricht, Dateien und Änderungen zu prüfen.")}</section></div>`;
  }
  function branchView(p, w) {
    const s = session(p.id);
    const branches = (w?.branches || []).filter(b => b.name.toLocaleLowerCase().includes(s.branchQuery.toLocaleLowerCase()));
    // Aufräumen: gemergte Branches sind vorausgewählt, nicht gemergte mit gelöschtem Remote nur auf Wunsch.
    const stale = (w?.branches || []).filter(b => b.stale);
    const picked = stale.filter(b => cleanupChosen(s, b));
    const cleanup = stale.length ? `<section class="gw-card gw-cleanup"><header><h4>${icon("broom")} Aufräumen</h4><span>${stale.length}</span></header>
        <p class="gw-card-note">Diese lokalen Branches werden nicht mehr gebraucht. Gemergte lassen sich ohne Verlust löschen.</p>
        ${stale.map(b => `<label class="gw-cleanup-row"><input type="checkbox" data-gw-input="cleanupBranch" data-branch="${esc(b.name)}" ${cleanupChosen(s, b) ? "checked" : ""} ${busy ? "disabled" : ""}><span class="gw-row-copy"><strong>${esc(b.name)}</strong><small class="${b.mergedInto ? "" : "gw-warn-text"}">${b.mergedInto ? `in ${esc(b.mergedInto)} enthalten` : "Remote-Branch gelöscht, aber nicht gemergt. Seine Commits gehen beim Löschen verloren."}</small></span><small>${formatDate(b.lastCommitDate)}</small></label>`).join("")}
        <footer>${button(icon("trash-can") + (picked.length ? ` ${plural(picked.length, "Branch", "Branches")} löschen …` : " Nichts ausgewählt"), "cleanup-dialog", "", !picked.length, "gw-danger-soft")}</footer></section>` : "";
    const row = b => `<article class="gw-branch-row"><span class="gw-branch-glyph ${b.current ? "current" : ""}">${icon(b.remote ? "cloud" : "code-branch")}</span><div class="gw-row-copy"><strong>${esc(b.name)} ${b.current ? '<span class="gw-badge">Aktuell</span>' : ""}</strong><small>${b.upstream ? `Verfolgt ${esc(b.upstream)} · ` : ""}${formatDate(b.lastCommitDate)}</small></div><div class="gw-row-actions">${!b.current ? button(b.remote ? "Lokal auschecken" : "Wechseln", b.remote ? "checkout-remote" : "checkout", `data-branch="${esc(b.name)}"`) + button("Vergleichen", "compare", `data-branch="${esc(b.name)}"`) : ""}${!b.current && p.git.branch ? button("Integrieren …", "integrate-dialog", `data-branch="${esc(b.name)}"`, p.git.dirty || !!w?.operation) : ""}${!b.remote ? button(icon("pen"), "rename-branch-dialog", `data-branch="${esc(b.name)}" aria-label="Branch ${esc(b.name)} umbenennen" title="Branch umbenennen"`, false, "icon ghost") : ""}${!b.current && !b.remote ? button(icon("trash-can"), "delete-branch-dialog", `data-branch="${esc(b.name)}" aria-label="Branch ${esc(b.name)} löschen" title="Zusammengeführten Branch löschen"`, false, "icon ghost gw-danger-link") : ""}</div></article>`;
    return `<section class="gw-management"><header class="gw-section-heading"><div><h3>Branches</h3><p>Arbeitsstände wechseln, vergleichen und zusammenführen. Zum schnellen Wechseln reicht das Branch-Menü im Kopf.</p></div>${button(icon("plus") + " Neuer Branch", "create-branch-dialog", "", false, "primary")}</header><label class="gw-search gw-management-search">${icon("magnifying-glass")}<input type="search" data-gw-input="branchQuery" data-focus-key="gw-branch-search" aria-label="Branches durchsuchen" placeholder="Branch suchen …" value="${esc(s.branchQuery)}"></label>${resourceError(w)}
      ${cleanup}${s.comparison ? `<section class="gw-card gw-comparison"><header><div><h4>Änderungen aus ${esc(s.comparison)}</h4><p>Vergleich seit dem gemeinsamen Ausgangscommit mit ${esc(p.git.branch || "HEAD")}.</p></div>${button("Schließen", "close-comparison")}</header>${resourceError(data(p.id, `compare:${s.comparison}`))}${data(p.id, `compare:${s.comparison}`)?.patch ? patchView(data(p.id, `compare:${s.comparison}`).patch) : '<p class="gw-card-note">Keine Textänderungen oder Vergleich wird geladen …</p>'}</section>` : ""}
      ${[false, true].map(remote => `<section class="gw-card"><header><h4>${remote ? "Remote-Branches" : "Lokale Branches"}</h4><span>${branches.filter(b => !!b.remote === remote).length}</span></header>${branches.filter(b => !!b.remote === remote).map(row).join("") || `<p class="gw-card-note">${remote ? "Keine Remote-Branches. Mit Fetch den aktuellen Stand abrufen." : "Keine passenden lokalen Branches."}</p>`}</section>`).join("")}</section>`;
  }
  function cleanupChosen(s, b) { return Boolean(b.mergedInto) !== s.cleanupToggled.has(b.name); }
  function stashView(p, w) {
    const s = session(p.id);
    const current = w?.stashes?.find(stash => stash.hash === s.stash);
    const patch = current ? data(p.id, `stash:${current.hash}`) : null;
    return `<section class="gw-management"><header class="gw-section-heading"><div><h3>Stashes</h3><p>Änderungen zwischenspeichern und später weiterarbeiten.</p></div>${button(icon("plus") + " Änderungen sichern", "stash-save-dialog", "", !p.git.dirty || !p.git.lastCommit || !!count(p, conflict), "primary")}</header>${resourceError(w)}${w?.stashes?.length ? `<div class="gw-card">${w.stashes.map(stash => `<article class="gw-stash-row"><span class="gw-branch-glyph">${icon("box-archive")}</span><div class="gw-row-copy"><strong>${esc(stash.subject)}</strong><small>${esc(stash.ref)} · ${formatDate(stash.date)}</small></div><div class="gw-row-actions">${button("Ansehen", "stash-detail", `data-hash="${stash.hash}"`)}${button("Anwenden …", "stash-apply-dialog", `data-hash="${stash.hash}"`, p.git.dirty)}${button(icon("trash-can"), "stash-drop-dialog", `data-hash="${stash.hash}" aria-label="Stash löschen: ${esc(stash.subject)}" title="Stash löschen"`, false, "icon ghost gw-danger-link")}</div></article>`).join("")}</div>` : empty("box-archive", "Platz für deinen Zwischenstand", "Sichere offene Änderungen inklusive neuer Dateien, um mit einem sauberen Arbeitsbaum auf einem anderen Branch weiterzuarbeiten.")}${current ? `<section class="gw-card gw-comparison"><header><h4>${esc(current.subject)}</h4></header>${resourceError(patch)}${patch?.patch ? patchView(patch.patch) : '<p class="gw-card-note">Diff wird geladen oder enthält keine Textänderungen.</p>'}${patch?.truncated ? '<p class="gw-limit">Großer Stash-Diff gekürzt.</p>' : ""}</section>` : ""}</section>`;
  }
  function tagsView(p, w) {
    return `<section class="gw-management"><header class="gw-section-heading"><div><h3>Tags & Releases</h3><p>Versionen markieren und einzelne Tags veröffentlichen.</p></div>${button(icon("plus") + " Neues Tag", "create-tag-dialog", "", !p.git.lastCommit, "primary")}</header>${resourceError(w)}${w?.tags?.length ? `<section class="gw-card">${w.tags.map(tag => `<article class="gw-tag-row"><span class="gw-branch-glyph">${icon("tag")}</span><div class="gw-row-copy"><strong>${esc(tag.name)}</strong><small>${esc(tag.subject)} · ${formatDate(tag.date)}</small></div><div class="gw-row-actions">${button(icon("arrow-up") + " Veröffentlichen …", "push-tag-dialog", `data-name="${esc(tag.name)}"`, !w.remotes.length)}${button(icon("trash-can"), "delete-tag-dialog", `data-name="${esc(tag.name)}" aria-label="Lokales Tag ${esc(tag.name)} löschen" title="Lokales Tag löschen"`, false, "icon ghost gw-danger-link")}</div></article>`).join("")}</section>` : empty("tags", "Meilensteine festhalten", "Erstelle ein Tag auf dem aktuellen Commit oder wähle einen Commit im Verlauf.")}</section>`;
  }
  function settingsView(p, w) {
    return `<section class="gw-management"><header class="gw-section-heading"><div><h3>Repository</h3><p>Remotes, Commit-Identität und Werkzeuge für ${esc(p.name)}.</p></div>${button(icon("folder-open") + " Ordner öffnen", "folder")}</header>${resourceError(w)}<div class="gw-settings-grid"><section class="gw-card"><header><h4>${icon("cloud")} Remotes</h4>${button(icon("plus") + " Hinzufügen", "remote-add-dialog")}</header>${w?.remotes?.map(remote => `<article class="gw-remote-row"><div class="gw-row-copy"><strong>${esc(remote.name)}</strong><code title="${esc(remote.url)}">${esc(remote.url)}</code></div><div class="gw-row-actions">${button(icon("pen"), "remote-edit-dialog", `data-name="${esc(remote.name)}" aria-label="Remote ${esc(remote.name)} bearbeiten"`, false, "icon ghost")}${button(icon("trash-can"), "remote-remove-dialog", `data-name="${esc(remote.name)}" aria-label="Remote ${esc(remote.name)} entfernen"`, false, "icon ghost gw-danger-link")}</div></article>`).join("") || '<p class="gw-card-note">Noch kein Remote eingerichtet. Verbinde ein Repository, um Commits zu synchronisieren.</p>'}</section>
      <section class="gw-card"><header><h4>${icon("circle-user")} Commit-Identität</h4><span>Nur dieses Repository</span></header><form class="gw-settings-form" data-gw-form="identity">${field("Name", "name", w?.identity?.name, 'required maxlength="200" autocomplete="name"')}${field("E-Mail-Adresse", "email", w?.identity?.email, 'type="email" required maxlength="200" autocomplete="email"')}<p>Diese Identität erscheint in neu erstellten Commits.</p><button class="wb-btn" ${busy || !w || w.error ? "disabled" : ""}>Identität speichern</button></form></section>
      <section class="gw-card"><header><h4>${icon("rotate-left")} Letzter Commit</h4></header><div class="gw-settings-form"><strong>${esc(p.git.lastCommit?.subject || "Noch keine Commits")}</strong><p>Den letzten lokalen Commit zurücknehmen. Seine Änderungen bleiben im Index vorgemerkt.</p>${button("Letzten Commit zurücknehmen …", "undo-dialog", "", !p.git.lastCommit || !p.git.branch || (!!p.git.upstream && !p.git.ahead) || !!w?.operation)}</div></section>
      <section class="gw-card"><header><h4>${icon("list-check")} Aktivität dieser Sitzung</h4></header><div class="gw-activity">${activity.filter(a => a.id === p.id).slice(0, 12).map(a => `<div class="${a.error ? "error" : ""}">${icon(a.error ? "circle-exclamation" : "circle-check")}<span>${esc(a.message)}</span><time>${a.time}</time></div>`).join("") || '<p class="gw-card-note">Git-Aktionen und ihre Ergebnisse erscheinen hier.</p>'}</div></section></div></section>`;
  }

  function loadGitHubStatus(force = false) {
    // Im Hintergrund-Tab wird nicht nachgeladen; die nächste Darstellung im sichtbaren Tab holt es nach.
    if (githubStatusLoading || (!force && (document.hidden || Date.now() - githubStatusAt < 120_000))) return;
    githubStatusLoading = true;
    api(`/api/git/github/status${force ? "?force=1" : ""}`)
      .then(result => { githubStatus = result; })
      .catch(() => { githubStatus = null; })
      .finally(() => { githubStatusLoading = false; githubStatusAt = Date.now(); render(); });
  }
  const ciLabels = { success: ["circle-check", "CI grün"], failure: ["circle-xmark", "CI rot"], running: ["circle-notch fa-spin", "CI läuft"], cancelled: ["circle-minus", "CI abgebrochen"] };
  function githubLine(p) {
    const gh = githubStatus?.repositories?.[p.id];
    if (!gh || (!gh.pullRequests.length && !gh.ci)) return "";
    const link = (href, cls, title, body) => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener noreferrer" title="${esc(title)}">${body}</a>`;
    const pulls = gh.pullRequests.length ? link(gh.pullRequestsUrl, "gw-gh-pulls", gh.pullRequests.map(pr => `#${pr.number} ${pr.title}${pr.draft ? " (Entwurf)" : ""}`).join("\n"), `${icon("code-pull-request")} ${plural(gh.pullRequests.length, "PR offen", "PRs offen")}`) : "";
    const [glyph, label] = gh.ci ? ciLabels[gh.ci.state] : [];
    const ci = gh.ci ? link(gh.ci.url, `gw-gh-ci ${gh.ci.state}`, `${gh.ci.workflow} · ${gh.ci.branch} · ${ago(gh.ci.updatedAt)}`, `${icon(glyph)} ${label}`) : "";
    return `<div class="gw-board-gh">${pulls}${ci}</div>`;
  }

  // Übersicht: der Planet ist das Remote. Repositories, die dich brauchen, hängen an einer Leine am Planeten:
  // blaue Perlen am Repository sind Commits, die noch bei dir liegen, weiße am Planeten warten dort auf dich.
  // Saubere Repositories stehen ruhig auf den äußeren Bahnen und zeigen ihre Einzelheiten unter dem Zeiger.
  // layoutOverview setzt alles auf die Bögen.
  function overviewView(repositories) {
    const conflicts = p => p.git.files.some(conflict);
    const kind = p => conflicts(p) ? "conflict" : !p.git.remoteName ? "noremote" : !p.git.upstream && p.git.branch && p.git.lastCommit ? "publish" : p.git.ahead && p.git.behind ? "diverged" : p.git.behind ? "behind" : p.git.ahead ? "ahead" : "clean";
    const q = state.gitQuery.trim().toLocaleLowerCase();
    const matches = p => `${p.name} ${p.relativePath} ${p.git?.branch || ""}`.toLocaleLowerCase().includes(q);
    const wants = p => needsAttention(p) || ["conflict", "publish"].includes(kind(p));
    // Die Zähler beziehen sich immer auf die Suche. Ein auseinander gelaufener Branch
    // erscheint sowohl bei eingehenden als auch bei ausgehenden Commits.
    const repos = repositories.filter(matches);
    const local = state.projects.filter(p => !p.git && matches(p));
    const filters = [
      ["all", "Alle", "layer-group", repos.concat(local)],
      ["dirty", "Geändert", "pen", repos.filter(p => p.git.dirty)],
      ["out", "Ausgehend", "arrow-up", repos.filter(p => p.git.ahead || kind(p) === "publish")],
      ["in", "Eingehend", "arrow-down", repos.filter(p => p.git.behind)],
      ["conflict", "Konflikte", "triangle-exclamation", repos.filter(conflicts)],
      ["nogit", "Ohne Git", "folder", local]
    ];
    const visible = filters.find(([id]) => id === overviewFilter)[3];
    const need = visible.filter(p => p.git && wants(p));
    const calm = visible.filter(p => p.git && !wants(p));
    const withoutGit = visible.filter(p => !p.git);
    const controls = filters.map(([id, label, glyph, items]) =>
      `<button type="button" data-gw="ov-filter" data-value="${id}" data-focus-key="gw-ov-${id}" aria-pressed="${overviewFilter === id}" ${!items.length && id !== "all" && overviewFilter !== id ? "disabled" : ""}>${icon(glyph)}${label}<b>${items.length}</b></button>`
    ).join("");
    const pushable = repositories.filter(p => p.git.remoteName && p.git.branch && p.git.lastCommit && (p.git.ahead || !p.git.upstream) && !p.git.behind);
    const latestFetch = repositories.map(p => p.git.lastFetchAt).filter(Boolean).sort().pop();
    const tone = p => { const k = kind(p); return k === "conflict" || k === "diverged" ? "danger" : p.git.dirty ? "warn" : k === "ahead" || k === "publish" ? "info" : "neutral"; };
    const say = p => {
      const g = p.git; const k = kind(p);
      if (k === "conflict") return "Konflikt";
      const parts = [g.dirty ? `${g.changedFiles} geändert` : "", k === "diverged" ? `${g.ahead} voraus, ${g.behind} zurück` : k === "ahead" ? `${g.ahead} ${g.ahead === 1 ? "wartet" : "warten"}${g.dirty ? "" : " auf Push"}` : k === "behind" ? `${plural(g.behind, "neuer", "neue")} am Remote` : k === "publish" ? "nicht veröffentlicht" : ""];
      return parts.filter(Boolean).join(" · ");
    };
    const quick = p => {
      const k = kind(p);
      if (k === "conflict" || k === "diverged") return button(k === "conflict" ? "Lösen" : "Zusammenführen", "repository", `data-id="${p.id}"`, false, "sm gw-tint tone-danger");
      if (p.git.dirty) return button("Committen", "repository", `data-id="${p.id}"`, false, "sm gw-tint tone-warn");
      if (k === "ahead" || k === "publish") return button(icon("arrow-up") + (k === "publish" ? " Veröffentlichen" : " Push"), "ov-action", `data-id="${p.id}" data-action="push"`, false, "sm gw-tint tone-info");
      if (k === "behind") return button(icon("arrow-down") + " Pull", "ov-action", `data-id="${p.id}" data-action="pull"`, false, "sm");
      if (k === "noremote") return button("Remote …", "repository", `data-id="${p.id}"`, false, "sm");
      return button(icon("arrows-rotate") + " Fetch", "ov-action", `data-id="${p.id}" data-action="fetch"`, false, "sm");
    };
    // 30 Balken, einer pro Tag; die letzte Woche ist hervorgehoben.
    const spark = p => {
      const days = p.git.activity?.length ? p.git.activity : new Array(30).fill(0);
      const max = Math.max(1, ...days);
      const bars = days.map((n, i) => { const h = n ? Math.max(5, Math.round(n / max * 30)) : 2; return `<rect x="${i * 10 + 1}" y="${32 - h}" width="7" height="${h}" class="${n ? i >= 23 ? "recent" : "on" : ""}"/>`; }).join("");
      return `<svg class="gw-spark" viewBox="0 0 300 32" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
    };
    const total = p => (p.git.activity || []).reduce((sum, n) => sum + n, 0);
    const beads = (n, cls) => `<i class="${cls}"></i>`.repeat(Math.min(n, 6));
    const needEntry = p => `<article class="gw-need tone-${tone(p)}">
        <span class="gw-leash" aria-hidden="true">${beads(p.git.ahead, "out")}${beads(p.git.behind, "in")}</span>
        <button type="button" class="gw-need-icon" data-gw="repository" data-id="${p.id}" tabindex="-1" aria-hidden="true">${projectIcon(p)}</button>
        <div class="gw-need-text"><button type="button" class="gw-need-name" data-gw="repository" data-id="${p.id}" title="${esc(p.name)} öffnen">${esc(projectTitle(p))}</button><small><code>${esc(p.git.branch || "detached")}</code> · <span>${esc(say(p))}</span></small>${transfers.has(p.id) ? transferView(p.id) : githubLine(p)}</div>
        ${quick(p)}</article>`;
    const card = p => `<div class="gw-calm-card" role="group" aria-label="${esc(p.name)}"><strong>${esc(p.name)}</strong><code>${esc(p.relativePath)} · ${esc(p.git.branch || "detached")}</code>
        ${spark(p)}<p title="${esc(p.git.lastCommit?.subject || "")}">${p.git.lastCommit ? esc(p.git.lastCommit.subject) : "Noch kein Commit"}</p>${githubLine(p)}
        <footer><span>${p.git.lastCommit ? ago(p.git.lastCommit.date) : ""} · ${total(p)} in 30 Tagen${kind(p) === "noremote" ? " · kein Remote" : ""}</span>${p.git.staleBranches?.length ? button(`${icon("broom")} ${p.git.staleBranches.length}`, "cleanup-branches", `data-id="${p.id}" title="Aufräumen: ${esc(p.git.staleBranches.join(", "))}"`, false, "sm ghost") : ""}${quick(p)}</footer></div>`;
    const calmEntry = p => `<div class="gw-calm-repo"><button type="button" class="gw-calm-name" data-gw="repository" data-id="${p.id}" aria-label="${esc(p.name)} öffnen">${projectIcon(p)}<span>${esc(projectTitle(p))}</span></button>${card(p)}</div>`;
    const noGitEntry = p => `<div class="gw-calm-repo nogit"><button type="button" class="gw-calm-name" data-gw="init-dialog" data-id="${p.id}" aria-label="Git für ${esc(p.name)} anlegen" title="Noch kein Git-Repository">${projectIcon(p)}<span>${esc(projectTitle(p))}</span></button><div class="gw-calm-card"><strong>${esc(p.name)}</strong><p>Noch kein Git-Repository.</p><footer><span></span>${button("Git anlegen", "init-dialog", `data-id="${p.id}"`, false, "sm")}</footer></div></div>`;
    queueMicrotask(() => loadGitHubStatus());
    const label = (name, tone, text, n) => n ? `<div class="gw-lab ${tone}" data-gw-lab="${name}"><span class="launcher-label"><span>${text}</span><small>${n}</small></span></div>` : "";
    const secondary = withoutGit.length ? calm.length ? "Weitere Projekte" : "Ohne Git" : "Sauber";
    const heading = !visible.length ? "Keine Treffer"
      : need.length ? `${plural(need.length, "Repository braucht", "Repositories brauchen")} dich`
      : !calm.length ? `${plural(withoutGit.length, "Projekt", "Projekte")} ohne Git`
      : "Alles erledigt";
    const summary = !visible.length ? "Ändere die Suche oder den Filter."
      : visible.length === withoutGit.length ? "Wähle ein Projekt, um Git darin einzurichten."
      : [calm.length ? `${plural(calm.length, "Repository ist", "Repositories sind")} sauber.` : "", latestFetch ? `Zuletzt geholt ${ago(latestFetch)}.` : ""].filter(Boolean).join(" ");
    return `<div class="gw-orbitview">
      <svg class="gw-orbits" aria-hidden="true"></svg>
      <section class="gw-planet">
        <p class="gw-cap">Git-Zentrale</p>
        <h2 aria-live="polite">${heading}</h2>
        ${summary ? `<p>${summary}</p>` : ""}
        <div class="gw-filters" role="group" aria-label="Projekte nach Git-Status filtern">${controls}</div>
        <div class="gw-planet-actions">${!repositories.length || overviewFilter === "nogit"
          ? button(icon("plus") + " Repository hinzufügen", "add", "", false, "primary")
          : fetchAllButton(repositories).replace('class="wb-btn"', 'class="wb-btn primary"')}${pushable.length && !q && overviewFilter === "all" ? button(icon("arrow-up") + ` ${plural(pushable.length, "Repo", "Repos")} pushen`, "push-all", 'title="Alle Repositories mit lokalen Commits pushen"', false, "gw-tint tone-info") : ""}</div>
        ${notice ? `<div class="gw-notice ${notice.error ? "error" : "success"}" role="${notice.error ? "alert" : "status"}">${icon(notice.error ? "circle-exclamation" : "circle-check")}<span>${notice.id ? `<b>${esc(state.projects.find(x => x.id === notice.id)?.name || "")}</b> · ` : ""}${esc(notice.message)}</span>${button(icon("xmark"), "dismiss-notice", 'aria-label="Meldung schließen"', false, "icon ghost")}</div>` : ""}
      </section>
      <span class="gw-planet-name" aria-hidden="true">origin</span>
      <div class="gw-overview-projects" data-gw-scroll="overview">
        ${label("need", "tone-amber", "Braucht dich", need.length)}<div class="gw-needs">${need.map(needEntry).join("")}</div>
        ${label("calm", "tone-blue", secondary, calm.length + withoutGit.length)}<div class="gw-calms">${calm.map(calmEntry).join("")}${withoutGit.map(noGitEntry).join("")}</div>
      </div>
    </div>`;
  }

  // Nur auf Bögen anordnen, wenn auch der letzte Eintrag erreichbar bleibt.
  function layoutOverview() {
    const stage = root.querySelector(".gw-orbitview");
    if (!stage) return;
    const needs = [...stage.querySelectorAll(".gw-need")], calms = [...stage.querySelectorAll(".gw-calm-repo")];
    const labels = { need: stage.querySelector('[data-gw-lab="need"]'), calm: stage.querySelector('[data-gw-lab="calm"]') };
    const svg = stage.querySelector(".gw-orbits");
    const { cx, cy, r, unit } = planetGeometry();
    const hubTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--hub-top")) || 80;
    const top = hubTop + 62, bottom = innerHeight - 52, span = Math.max(120, bottom - top);
    const arcX = (radius, y) => cx + Math.sqrt(Math.max(0, radius * radius - (y - cy) * (y - cy)));
    const put = (el, radius, y) => { el.style.left = `${Math.round(arcX(radius, y))}px`; el.style.top = `${Math.round(y)}px`; };
    const radii = [];
    // Was dich braucht: innen, mit Abstand zueinander; passen nicht alle auf einen Bogen, folgt ein weiterer.
    const inner = r + Math.max(124, unit * .07), needWidth = 396, perNeed = Math.max(1, Math.floor(span / 92));
    const first = inner + Math.ceil(needs.length / perNeed) * needWidth;
    const room = innerWidth - 20 - (cx + first);
    const capacity = (pitch, gap) => Math.floor(span / pitch) * Math.floor(room / gap);
    const named = calms.length <= capacity(38, 176);
    const flat = innerWidth < 1181 || innerHeight < 620 || room < 0 ||
      (calms.length > 0 && (room < 176 || (!named && calms.length > capacity(46, 54))));
    stage.classList.toggle("flat", flat);
    stage.classList.toggle("icons", !flat && !named);
    if (flat) {
      for (const el of [...needs, ...calms, labels.need, labels.calm]) {
        if (el) { el.style.left = ""; el.style.top = ""; }
      }
      svg.innerHTML = "";
      return;
    }
    let radius = inner;
    for (let start = 0; start < needs.length; start += perNeed) {
      const group = needs.slice(start, start + perNeed), pitch = Math.max(92, Math.min(170, span / group.length));
      group.forEach((el, index) => {
        const y = (top + bottom) / 2 + (index - (group.length - 1) / 2) * pitch;
        put(el, radius, y);
        const leash = el.querySelector(".gw-leash"), length = radius - r - 4;
        el.classList.toggle("far", start > 0);
        leash.style.width = `${length}px`;
        leash.style.transform = `rotate(${Math.atan2(y - cy, arcX(radius, y) - cx) + Math.PI}rad)`;
        leash.querySelectorAll(".out").forEach((bead, k) => { bead.style.left = `${36 + k * 14}px`; });
        leash.querySelectorAll(".in").forEach((bead, k) => { bead.style.left = `${length - 14 - k * 14}px`; });
      });
      radii.push(radius);
      radius += needWidth;
    }
    if (labels.need) put(labels.need, inner, top - 36);
    // Saubere: außen, eng. Reicht der Platz nicht für Namen, stehen nur die Symbole.
    const pitch = named ? 38 : 46, gap = named ? 176 : 54, per = Math.max(1, Math.floor(span / pitch));
    calms.forEach((el, index) => {
      const ring = Math.floor(index / per), y = top + pitch / 2 + (index % per) * pitch;
      put(el, first + ring * gap, y);
      el.classList.toggle("up", y > cy + 60);
      el.classList.toggle("left", arcX(first + ring * gap, y) + (named ? 166 : 34) > innerWidth - 310);
      if (!radii.includes(first + ring * gap)) radii.push(first + ring * gap);
    });
    if (labels.calm) put(labels.calm, first, top - 36);
    svg.setAttribute("viewBox", `0 0 ${innerWidth} ${innerHeight}`);
    svg.innerHTML = radii.map(value => `<circle cx="${cx}" cy="${cy}" r="${value}"/>`).join("");
    const name = stage.querySelector(".gw-planet-name");
    name.hidden = cx + r - 74 < 48 + Math.min(392, Math.max(270, innerWidth * .24));
    name.style.left = `${Math.round(cx + r - 74)}px`; name.style.top = `${Math.round(cy + 12)}px`;
  }

  // Setzt die Symbole der Repositories auf den Rand des Planeten, der in dieser Ansicht nach links gerückt ist,
  // und zieht die Leine vom gewählten Repository zum Stand des Remotes am Faden.
  let dockFrame = 0;
  function layoutDock() {
    dockFrame = 0;
    const list = rail.querySelector(".gw-dock-list");
    const leash = root.querySelector(".gw-dock-leash path");
    if (!list || view !== "repo") return;
    const wide = innerWidth >= 1181;
    const { cx, cy, r, unit } = planetGeometry();
    const center = cx - unit * .235, radius = r + 34;
    let anchor = null;
    for (const item of list.children) {
      if (!wide) { item.style.transform = ""; continue; }
      const y = item.offsetTop - list.scrollTop + list.getBoundingClientRect().top + item.offsetHeight / 2;
      const x = Math.max(34, center + Math.sqrt(Math.max(0, radius * radius - (y - cy) * (y - cy))));
      item.style.transform = `translateX(${Math.round(x - item.offsetWidth / 2)}px)`;
      if (item.classList.contains("active")) anchor = { x: x + item.offsetWidth / 2 + 2, y };
    }
    if (!leash) return;
    const node = root.querySelector(".gw-node.origin")?.getBoundingClientRect();
    const scroll = root.querySelector(".gw-thread-scroll")?.getBoundingClientRect();
    const listBox = list.getBoundingClientRect();
    const shown = wide && anchor && node && scroll && node.top > scroll.top && node.bottom < scroll.bottom && anchor.y > listBox.top && anchor.y < listBox.bottom;
    leash.parentElement.setAttribute("viewBox", `0 0 ${innerWidth} ${innerHeight}`);
    if (!shown) { leash.setAttribute("d", ""); return; }
    const x2 = node.left - 3, y2 = node.top + node.height / 2, bend = (x2 - anchor.x) / 2;
    leash.setAttribute("d", `M${anchor.x} ${anchor.y}C${anchor.x + bend} ${anchor.y} ${x2 - bend} ${y2} ${x2} ${y2}`);
  }
  const queueDock = () => { if (!dockFrame) dockFrame = requestAnimationFrame(layoutDock); };
  rail.addEventListener("scroll", queueDock, { capture: true, passive: true });
  root.addEventListener("scroll", event => { if (event.target.classList?.contains("gw-thread-scroll")) queueDock(); }, { capture: true, passive: true });
  addEventListener("resize", () => { if (state.page === "git") { layoutOverview(); queueDock(); } });

  function render() {
    if (state.page !== "git") return;
    document.querySelector("#workspace-primary-action").disabled = Boolean(busy);
    const repositories = state.projects.filter(p => p.git).sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || a.name.localeCompare(b.name, "de"));
    if (!repositories.some(p => p.id === state.activeGitProjectId)) state.activeGitProjectId = repositories[0]?.id || null;
    const p = selected();
    const s = p ? session(p.id) : null;
    if (p && s.gitFingerprint !== JSON.stringify(p.git)) {
      s.gitFingerprint = JSON.stringify(p.git);
      invalidate(p.id);
      queueMicrotask(() => ensure(p.id));
    }
    const w = p ? data(p.id, "workspace") : null;
    const currentElement = (root.contains(document.activeElement) || rail.contains(document.activeElement)) ? document.activeElement : null;
    const focusKey = currentElement?.dataset?.focusKey;
    const selection = currentElement && typeof currentElement.selectionStart === "number" ? [currentElement.selectionStart, currentElement.selectionEnd] : null;
    const scrolls = [...root.querySelectorAll("[data-gw-scroll]"), ...rail.querySelectorAll("[data-gw-scroll]")].map(el => [el.dataset.gwScroll, el.scrollTop, el.scrollLeft]);
    const railHtml = repositoryRail(repositories);
    if (rail.__gwHtml !== railHtml) { rail.__gwHtml = railHtml; rail.innerHTML = railHtml; }
    const showOverview = view === "overview" || !repositories.length;
    const body = !state.projects.length ? empty("code-branch", "Dein Git-Arbeitsbereich", "Klone ein Repository oder aktiviere Git in einem vorhandenen Projekt.", button("Repository hinzufügen", "add", "", false, "primary"))
      : showOverview ? overviewView(repositories)
      : threadView(p, w) + `<section class="gw-stage">` + header(p, w) + guide(p, w) + (notice?.id === p.id ? `<div class="gw-notice ${notice.error ? "error" : "success"}" role="${notice.error ? "alert" : "status"}">${icon(notice.error ? "circle-exclamation" : "circle-check")}<span>${esc(notice.message)}</span>${button(icon("xmark"), "dismiss-notice", 'aria-label="Meldung schließen"', false, "icon ghost")}</div>` : "") + `<div class="gw-view" data-gw-scroll="view">${s.tab === "changes" ? changeView(p) : s.tab === "history" ? historyView(p) : s.tab === "branches" ? branchView(p, w) : s.tab === "stashes" ? stashView(p, w) : s.tab === "tags" ? tagsView(p, w) : settingsView(p, w)}</div></section><svg class="gw-dock-leash" aria-hidden="true"><path/></svg>`;
    document.body.classList.toggle("git-overview", showOverview);
    const html = `<div class="gw-shell ${showOverview ? "overview" : "repo"} ${menu ? "menu-open" : ""}"><main class="gw-main" aria-label="Git-Repository">${transfers.has("clone") ? `<div class="gw-notice progress" role="status">${icon("cloud-arrow-down")}<strong>Repository wird geklont</strong>${transferView("clone")}</div>` : ""}${body}</main></div>`;
    if (root.__gwHtml !== html) {
      root.__gwHtml = html;
      root.innerHTML = html;
      root.querySelectorAll("[data-width]").forEach(el => { el.style.width = `${el.dataset.width}%`; });
      layoutOverview();
      for (const [id, top, left] of scrolls) { const el = document.querySelector(`[data-gw-scroll="${id}"]`); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
      if (focusKey) { const el = document.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`); el?.focus({ preventScroll: true }); if (selection && el?.setSelectionRange) { try { el.setSelectionRange(...selection); } catch { /* search fields */ } } }
    }
    if (p && !data(p.id, "workspace") && !pendingReads.has(key(p.id, "workspace"))) queueMicrotask(() => ensure(p.id));
    setPlace?.(showOverview ? "read" : "desk");
    layoutDock();
    renderFetchDialog();
  }

  // Der Server meldet bis zu vier Stände pro Sekunde und Repository. Sichtbare Balken werden direkt aktualisiert,
  // neu gezeichnet wird nur, wenn ein Balken erscheint oder verschwindet.
  let progressFrame = 0;
  function progress({ ids, progress: value }) {
    const keys = ids.length ? ids : ["clone"];
    let changed = false;
    for (const key of keys) {
      if (value) transfers.set(key, value); else transfers.delete(key);
      const nodes = [root, fetchDialog].flatMap(surface => [...surface.querySelectorAll(`[data-gw-progress="${CSS.escape(key)}"]`)]);
      const shown = key === "clone" || view === "overview" || key === state.activeGitProjectId || fetchDialog.open;
      if (!value || !nodes.length) { changed ||= shown; continue; }
      for (const node of nodes) {
        node.classList.toggle("indeterminate", value.percent === null);
        if (value.percent === null) node.removeAttribute("aria-valuenow"); else node.setAttribute("aria-valuenow", value.percent);
        node.querySelector("i").style.width = `${value.percent ?? 100}%`;
        node.querySelector(".gw-progress-text").textContent = transferText(value);
      }
    }
    if (changed && !progressFrame) progressFrame = requestAnimationFrame(() => { progressFrame = 0; render(); });
  }

  async function run(action, payload = {}, id = selected()?.id) {
    if (busy || (!id && !["clone", "github-clone", "fetch-all"].includes(action))) return false;
    busy = { id, action }; notice = null; render();
    let success = false;
    try {
      const result = await api(action === "clone" ? "/api/git/clone" : action === "github-clone" ? "/api/git/github/clone" : action === "fetch-all" ? "/api/git/fetch-all" : base(id) + action, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      if (result.project) { const i = state.projects.findIndex(p => p.id === result.project.id); if (i >= 0) state.projects[i] = result.project; }
      if (result.projects) state.projects = result.projects;
      if (["commit", "amend", "commit-files", "amend-files"].includes(action)) { Object.assign(session(id), { summary: "", description: "", amend: false, commit: null }); saveDraft(id); }
      if (["checkout", "checkout-remote", "create-branch"].includes(action)) Object.assign(session(id), { commit: null, file: null, comparison: null, amend: false, branchQuery: "" });
      if (action === "init") selectRepository(id);
      if (action === "clone" || action === "github-clone") { const p = state.projects.find(p => p.relativePath === payload.name); if (p) selectRepository(p.id); }
      notice = { id: action === "fetch-all" ? null : id || state.activeGitProjectId, message: result.message, error: Boolean(result.failed) };
      success = true;
    } catch (error) {
      notice = { id: action === "fetch-all" ? null : id || state.activeGitProjectId, message: error.message, error: true };
      // Failed merges/rebases may have created conflicts; refresh before presenting recovery actions.
      if (id && action !== "init") {
        try { const result = await api(base(id) + "refresh", { method: "POST" }); const i = state.projects.findIndex(p => p.id === id); if (i >= 0) state.projects[i] = result.project; } catch { /* retain original action error */ }
      }
    } finally {
      if (notice) activity.unshift({ ...notice, time: new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) });
      if (activity.length > 100) activity.length = 100;
      busy = null;
      transfers.clear();
      if (id) invalidate(id);
      if (action === "fetch-all") { cache.clear(); pendingReads.clear(); }
      renderApp();
      ensure(state.activeGitProjectId);
    }
    return success;
  }
  async function runEach(action, ids, label) {
    let done = 0; let failed = 0;
    for (const id of ids) { (await run(action, {}, id)) ? done += 1 : failed += 1; }
    notice = { id: null, message: `${label}: ${plural(done, "Repository", "Repositories")} erledigt${failed ? `, ${failed} fehlgeschlagen` : ""}.`, error: failed > 0 };
    render();
  }

  const dialog = document.createElement("dialog");
  dialog.className = "gw-dialog";
  document.body.append(dialog);
  let dialogAction = null;
  let dialogOrigin = null;
  function modal(title, description, body, submit, execute, danger = false) {
    dialogOrigin = document.activeElement;
    dialogAction = execute;
    dialog.innerHTML = `<form><header><span class="gw-modal-glyph ${danger ? "danger" : ""}">${icon(danger ? "triangle-exclamation" : "code-branch")}</span><div><h2 id="gw-dialog-title">${esc(title)}</h2><p>${esc(description)}</p></div><button type="button" class="wb-btn icon ghost" data-dialog-close aria-label="Dialog schließen">${icon("xmark")}</button></header><div class="gw-dialog-body">${body}<p class="gw-dialog-error" role="alert" hidden></p></div><footer><button type="button" class="wb-btn" data-dialog-close>Abbrechen</button><button type="submit" class="wb-btn ${danger ? "gw-danger" : "primary"}">${esc(submit)}</button></footer></form>`;
    dialog.setAttribute("aria-labelledby", "gw-dialog-title");
    if (!dialog.open) dialog.showModal();
    const input = dialog.querySelector("input:not([type=radio]):not([type=checkbox])"); if (input) input.focus();
  }
  dialog.addEventListener("click", event => { if (event.target === dialog || event.target.closest("[data-dialog-close]")) { if (!busy) dialog.close(); } });
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => { dialogAction = null; if (dialogOrigin?.isConnected) dialogOrigin.focus(); });
  dialog.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !dialogAction) return;
    const payload = Object.fromEntries(new FormData(event.target));
    const controls = [...dialog.querySelectorAll("button, input, select, textarea")];
    controls.forEach(el => { el.disabled = true; });
    try {
      if (await dialogAction(payload)) { dialog.close(); return; }
      const error = dialog.querySelector(".gw-dialog-error"); error.hidden = false; error.textContent = notice?.message || "Die Aktion konnte nicht ausgeführt werden.";
    } catch (error) { const el = dialog.querySelector(".gw-dialog-error"); el.hidden = false; el.textContent = error.message; }
    finally { controls.forEach(el => { el.disabled = false; }); }
  });
  const confirm = (title, description, action, payload, label = "Bestätigen", danger = false, extra = "") => {
    const id = selected()?.id;
    modal(title, description, extra, label, form => run(action, { ...payload, ...form }, id), danger);
  };
  // „Alle holen“ hat einen eigenen Dialog: Er zeigt den Lauf live, lässt sich jederzeit schließen und wieder öffnen.
  const fetchDialog = document.createElement("dialog");
  fetchDialog.className = "gw-dialog gw-fetch-dialog";
  fetchDialog.setAttribute("aria-labelledby", "gw-fetch-title");
  document.body.append(fetchDialog);
  const fetchRunning = () => busy?.action === "fetch-all" || Boolean(fetchRun && fetchRun.phase !== "done");
  const fetchDone = run => run.entries.filter(e => !["waiting", "fetching"].includes(e.state)).length;
  function fetchAllButton(repositories) {
    const running = fetchRunning();
    const label = running ? `${icon("spinner fa-spin")} ${fetchRun?.entries.length ? `Hole ${fetchDone(fetchRun)} / ${fetchRun.entries.length}` : "Alle holen"}` : `${icon("arrows-rotate")} Alle holen`;
    // Während des Laufs bleibt der Knopf aktiv und öffnet den Fortschritt wieder.
    return `<button type="button" class="wb-btn" data-gw="fetch-all" title="${running ? "Fortschritt anzeigen" : "Fetch für jedes Repository mit Remote"}" ${!running && (busy || !repositories.some(p => p.git.remoteName)) ? "disabled" : ""}>${label}</button>`;
  }
  const refChange = c => {
    if (c.kind === "tag") return c.change === "new" ? `${icon("tag")} Neues Tag <b>${esc(c.name)}</b>` : c.change === "deleted" ? `${icon("tag")} Tag <b>${esc(c.name)}</b> entfernt` : `${icon("tag")} Tag <b>${esc(c.name)}</b> verschoben`;
    if (c.change === "new") return `${icon("code-branch")} Neuer Branch <b>${esc(c.name)}</b>`;
    if (c.change === "deleted") return `${icon("code-branch")} Branch <b>${esc(c.name)}</b> gelöscht`;
    if (c.change === "forced") return `${icon("triangle-exclamation")} <b>${esc(c.name)}</b> neu geschrieben (Force-Push)${c.commits ? `, ${plural(c.commits, "Commit", "Commits")}` : ""}`;
    return `${icon("arrow-down")} <b>${esc(c.name)}</b> · ${c.commits === null ? "aktualisiert" : plural(c.commits, "neuer Commit", "neue Commits")}`;
  };
  const seconds = ms => (ms / 1000).toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  function fetchDialogView() {
    const run = fetchRun;
    const entries = run?.entries || [];
    const by = value => entries.filter(e => e.state === value);
    const running = fetchRunning();
    const total = entries.length;
    const done = run ? fetchDone(run) : 0;
    const [fetching, updated, failed, skipped, current, waiting] = ["fetching", "updated", "failed", "skipped", "current", "waiting"].map(by);
    const verified = current.filter(e => e.verified).length;
    const elapsed = run?.finishedAt ? new Date(run.finishedAt) - new Date(run.startedAt) : null;
    const status = fetchError ? esc(fetchError)
      : !run || (running && !total) ? "Wird gestartet …"
      : run.phase === "checking" ? `Vergleiche ${plural(total, "Repository", "Repositories")} mit dem Stand auf GitHub …`
      : running ? `${done} von ${total} erledigt${fetching.length ? ` · ${fetching.length} ${fetching.length === 1 ? "wird" : "werden"} geholt` : ""}`
      : `Fertig in ${seconds(elapsed)} s · ${updated.length ? plural(updated.length, "Repository", "Repositories") + " mit Neuigkeiten" : "keine Neuigkeiten"}${failed.length ? ` · ${failed.length} fehlgeschlagen` : ""}`;
    const percent = run?.phase === "checking" || !total ? null : Math.round(done / total * 100);
    const project = e => state.projects.find(p => e.ids.includes(p.id));
    const open = e => `<button type="button" class="wb-btn sm ghost" data-gw="repository" data-id="${esc(e.ids[0])}">Öffnen</button>`;
    const pull = e => { const p = project(e); return p?.git?.behind && p.git.upstream && !p.git.ahead ? button(`${icon("arrow-down")} Pull`, "ov-action", `data-id="${p.id}" data-action="pull" title="${plural(p.git.behind, "Commit", "Commits")} übernehmen"`, false, "sm primary") : ""; };
    const row = (e, tone, glyph, detail, actions = "") => `<li class="gw-fetch-row tone-${tone}"><span class="gw-fetch-glyph">${icon(glyph)}</span><strong>${esc(e.name)}</strong><span class="gw-fetch-actions">${e.ms !== null && e.state !== "fetching" ? `<small>${seconds(e.ms)} s</small>` : ""}${actions}</span>${detail ? `<div class="gw-fetch-detail">${detail}</div>` : ""}</li>`;
    const section = (title, rows) => rows ? `<section class="gw-fetch-section"><h3>${title}</h3><ul class="gw-fetch-list">${rows}</ul></section>` : "";
    const body = [
      section("Wird geholt", fetching.map(e => row(e, "info", "spinner fa-spin", transfers.has(e.ids[0]) ? transferView(e.ids[0]) : '<span class="gw-muted">Verbinde mit dem Remote …</span>')).join("")),
      section("Neuigkeiten", updated.map(e => row(e, "ok", "cloud-arrow-down", `<ul class="gw-fetch-changes">${e.changes.map(c => `<li>${refChange(c)}</li>`).join("")}</ul>`, pull(e) + open(e))).join("")),
      section("Fehlgeschlagen", failed.map(e => row(e, "danger", "circle-exclamation", esc(e.error || ""), open(e))).join("")),
      section("Übersprungen", skipped.map(e => row(e, "warn", "hourglass-half", "Dort läuft gerade eine andere Git-Aktion.")).join("")),
      current.length ? `<details class="gw-fetch-current" ${fetchCurrentOpen ? "open" : ""}><summary>${icon("circle-check")} ${plural(current.length, "Repository ist", "Repositories sind")} schon aktuell${verified ? `<small>${verified === current.length ? "alle" : verified} per GitHub-Abgleich, ohne Fetch</small>` : ""}</summary><ul class="gw-fetch-names">${current.map(e => `<li><button type="button" data-gw="repository" data-id="${esc(e.ids[0])}" title="${e.verified ? "Per GitHub-Abgleich bestätigt" : "Geholt, nichts Neues"}">${esc(e.name)}</button></li>`).join("")}</ul></details>` : "",
      running && waiting.length && run?.phase !== "checking" ? `<p class="gw-fetch-waiting">${plural(waiting.length, "Repository wartet", "Repositories warten")} …</p>` : ""
    ].join("");
    return `<header><span class="gw-modal-glyph ${failed.length || fetchError ? "danger" : ""}">${icon(running ? "arrows-rotate fa-spin" : failed.length || fetchError ? "triangle-exclamation" : "circle-check")}</span><div><h2 id="gw-fetch-title">Alle Repositories holen</h2><p role="status">${status}</p></div><button type="button" class="wb-btn icon ghost" data-fetch-close aria-label="Dialog schließen">${icon("xmark")}</button></header>
      <div class="gw-fetch-overall"><span class="gw-progress ${percent === null && running ? "indeterminate" : ""}" role="progressbar" aria-label="Gesamtfortschritt" aria-valuemin="0" aria-valuemax="100" ${percent === null ? "" : `aria-valuenow="${percent}"`}><span class="gw-progress-track"><i data-width="${running ? percent ?? 100 : 100}"></i></span></span></div>
      <div class="gw-fetch-body" data-fetch-scroll>${body || `<p class="gw-fetch-waiting">${fetchError ? "Es wurde nichts geholt." : "Repositories werden gesammelt …"}</p>`}</div>
      <footer>${running ? '<button type="button" class="wb-btn" data-fetch-close>Im Hintergrund weiterlaufen lassen</button>' : `<button type="button" class="wb-btn" data-gw="fetch-all-again">${icon("arrows-rotate")} Nochmal holen</button><button type="button" class="wb-btn primary" data-fetch-close>Fertig</button>`}</footer>`;
  }
  function renderFetchDialog() {
    if (!fetchDialog.open) return;
    const html = fetchDialogView();
    if (fetchDialog.__gwHtml === html) return;
    const scroll = fetchDialog.querySelector("[data-fetch-scroll]")?.scrollTop || 0;
    // Der Inhalt wird bei jedem Zwischenstand ersetzt; der Fokus bleibt im Dialog, zuletzt auf dem Schließen-Knopf der Fußzeile.
    const hadFocus = fetchDialog.contains(document.activeElement);
    fetchDialog.__gwHtml = html;
    fetchDialog.innerHTML = html;
    fetchDialog.querySelectorAll("[data-width]").forEach(el => { el.style.width = `${el.dataset.width}%`; });
    const body = fetchDialog.querySelector("[data-fetch-scroll]"); if (body) body.scrollTop = scroll;
    if (hadFocus) fetchDialog.querySelector("footer [data-fetch-close]")?.focus({ preventScroll: true });
  }
  function openFetchDialog() {
    fetchDialog.__gwHtml = null;
    if (!fetchDialog.open) fetchDialog.showModal();
    renderFetchDialog();
    fetchDialog.querySelector("footer [data-fetch-close]")?.focus();
  }
  async function fetchAll() {
    const running = fetchRunning();
    if (!running) { fetchRun = null; fetchError = null; fetchCurrentOpen = false; }
    openFetchDialog();
    if (running || busy) return;
    busy = { id: null, action: "fetch-all" }; notice = null; render();
    try {
      const result = await api("/api/git/fetch-all", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      fetchRun = result.run;
      if (result.projects) state.projects = result.projects;
      activity.unshift({ id: null, message: result.message, error: Boolean(result.failed), time: new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" }) });
      if (!fetchDialog.open && result.failed) notice = { id: null, message: result.message, error: true };
      loadGitHubStatus(true);
    } catch (error) {
      fetchError = error.message;
      if (!fetchDialog.open) notice = { id: null, message: error.message, error: true };
    } finally {
      if (activity.length > 100) activity.length = 100;
      busy = null;
      transfers.clear(); cache.clear(); pendingReads.clear();
      renderApp();
      ensure(state.activeGitProjectId);
    }
  }
  fetchDialog.addEventListener("toggle", event => { if (event.target.matches(".gw-fetch-current")) fetchCurrentOpen = event.target.open; }, true);
  fetchDialog.addEventListener("click", event => {
    if (event.target === fetchDialog || event.target.closest("[data-fetch-close]")) { fetchDialog.close(); return; }
    const target = event.target.closest("[data-gw]");
    if (!target || target.disabled) return;
    if (target.dataset.gw === "fetch-all-again") { fetchAll(); return; }
    if (target.dataset.gw === "repository") fetchDialog.close();
    interact(target).catch(error => toast(error.message, "error"));
  });
  // The GitHub list comes from the locally signed-in GitHub CLI; cloning runs through gh so private repositories work without extra setup.
  // remoteUrl ist die Web-Adresse des Remotes. Ein Index pro Abgleich spart
  // wiederholte Durchläufe über den Workspace bei großen GitHub-Konten.
  function githubWorkspaceNames() {
    const names = new Set();
    for (const project of state.projects) {
      const match = project.git?.remoteUrl?.match(/^https?:\/\/github\.com\/([^/]+\/[^/]+?)(?:\.git)?\/?$/i);
      if (match) names.add(match[1].toLowerCase());
    }
    return names;
  }
  function githubList() {
    if (githubLoading && !github) return `<p class="gw-github-note">${icon("spinner fa-spin")} GitHub-Repositories werden geladen …</p>`;
    if (!github) return "";
    if (!github.available) return `<p class="gw-github-note">${icon("circle-info")} ${esc(github.hint || "GitHub ist nicht verfügbar.")}</p>`;
    const q = githubQuery.trim().toLocaleLowerCase();
    const rows = github.repositories.filter(r => `${r.nameWithOwner} ${r.description}`.toLocaleLowerCase().includes(q));
    if (!rows.length) return `<p class="gw-github-note">${github.repositories.length ? "Kein Repository passt zur Suche." : "Dieses Konto hat noch keine Repositories."}</p>`;
    const local = githubWorkspaceNames();
    return rows.slice(0, 60).map(r => { const existing = local.has(r.nameWithOwner.toLowerCase()); return `<button type="button" class="gw-menu-row gw-menu-main ${existing ? "current" : ""}" data-gw="github-clone" data-repo="${esc(r.nameWithOwner)}" data-name="${esc(r.name)}" ${existing ? 'title="Liegt bereits im Workspace"' : ""}>${icon(r.isPrivate ? "lock" : "book")}<span><strong>${esc(r.nameWithOwner)}</strong><small>${r.description ? esc(r.description) + " · " : ""}${r.isFork ? "Fork · " : ""}${r.pushedAt ? `Push ${ago(r.pushedAt)}` : ""}</small></span>${existing ? `<span class="gw-chip tone-ok">im Workspace</span>` : `<small>${esc(r.defaultBranch || "")}</small>`}</button>`; }).join("") + (rows.length > 60 ? `<p class="gw-github-note">${rows.length - 60} weitere. Suche eingrenzen.</p>` : "");
  }
  function refreshGithubList() {
    const list = dialog.querySelector(".gw-github-list"); if (list) list.innerHTML = githubList();
    const account = dialog.querySelector(".gw-github-account"); if (account) account.textContent = github?.available ? `als ${github.account}` : githubLoading ? "lädt …" : "";
  }
  async function loadGithub(force = false) {
    if (githubLoading || (github && !force)) return;
    githubLoading = true; if (force) github = null; refreshGithubList();
    try { github = await api("/api/git/github/repositories"); }
    catch (error) { github = { available: false, account: null, repositories: [], hint: error.message }; }
    finally { githubLoading = false; refreshGithubList(); }
  }
  function addRepository() {
    const options = state.projects.filter(p => !p.git);
    modal("Repository hinzufügen", "Aus deinem GitHub-Konto, per URL oder als neues Git in einem vorhandenen Projekt.", `<section class="gw-github"><header>${icon("cloud-arrow-down")}<strong>Von GitHub klonen</strong><small class="gw-github-account"></small>${button(icon("rotate"), "github-refresh", 'aria-label="GitHub-Liste neu laden" title="Liste neu laden"', false, "icon ghost")}</header><label class="gw-search">${icon("magnifying-glass")}<input type="search" data-gh-search aria-label="GitHub-Repositories durchsuchen" placeholder="GitHub-Repository suchen …" value="${esc(githubQuery)}"></label><div class="gw-github-list">${githubList()}</div></section>
      <div class="gw-dialog-divider">Oder per URL klonen</div>` + field("Repository-URL", "url", "", 'placeholder="https://github.com/name/repository.git" required') + field("Neuer Ordnername", "name", "", 'placeholder="mein-projekt" required pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]*"') + (options.length ? `<div class="gw-dialog-divider">Oder Git in einem vorhandenen Projekt aktivieren</div><div class="gw-init-list">${options.map(p => button(esc(p.name) + " · Git anlegen", "init-dialog", `data-id="${p.id}"`)).join("")}</div>` : ""), "Per URL klonen", payload => run("clone", payload));
    dialog.querySelector("[data-gh-search]")?.focus();
    loadGithub();
  }
  dialog.addEventListener("input", event => { if (event.target.matches("[data-gh-search]")) { githubQuery = event.target.value; refreshGithubList(); } });
  function openMenu(value) {
    menu = menu === value ? null : value; menuQuery = "";
    const p = selected(); if (p && menu === "branch") session(p.id).branchQuery = "";
    render();
    root.querySelector(".gw-popover input")?.focus();
  }
  async function interact(target) {
    const action = target.dataset.gw;
    const p = selected();
    const s = p ? session(p.id) : null;
    const w = p ? data(p.id, "workspace") : null;
    if (action === "menu") { openMenu(target.dataset.value); return; }
    if (action === "add") { addRepository(); return; }
    if (action === "github-refresh") { loadGithub(true); return; }
    if (action === "github-clone") {
      const repo = target.dataset.repo;
      const existing = github?.repositories?.find(r => r.nameWithOwner === repo);
      if (githubWorkspaceNames().has(repo.toLowerCase())) { toast("Dieses Repository liegt schon im Workspace."); return; }
      modal("Von GitHub klonen", `${repo} wird mit der Anmeldung der GitHub CLI in den Workspace geklont.`, field("Ordnername im Workspace", "name", target.dataset.name, 'required pattern="[a-zA-Z0-9][a-zA-Z0-9._\\-]*" maxlength="100"') + `<code class="gw-confirm-target">${esc(existing?.url || `https://github.com/${repo}`)}</code>`, "Klonen", form => run("github-clone", { repo, name: form.name })); return;
    }
    if (action === "init-dialog") {
      const project = state.projects.find(p => p.id === target.dataset.id);
      modal("Git-Repository anlegen", `Git im Projekt „${project.name}“ initialisieren. Dateien werden anschließend als neue Änderungen angezeigt.`, "", "Git anlegen", () => run("init", {}, project.id)); return;
    }
    if (action === "overview") { view = "overview"; localStorage.setItem("devhub_git_view", view); render(); return; }
    if (action === "ov-filter") {
      overviewFilter = target.dataset.value;
      root.querySelector(".gw-overview-projects").scrollTop = 0;
      render();
      return;
    }
    if (action === "ov-action") { await run(target.dataset.action, {}, target.dataset.id); return; }
    if (action === "fetch-all") { await fetchAll(); return; }
    if (action === "push-all") {
      const targets = state.projects.filter(x => x.git?.remoteName && x.git.branch && x.git.lastCommit && (x.git.ahead || !x.git.upstream) && !x.git.behind);
      modal("Repositories pushen", `${plural(targets.length, "Repository wird", "Repositories werden")} nacheinander zum Remote übertragen.`, `<ul class="gw-dialog-list">${targets.map(x => `<li><strong>${esc(x.name)}</strong><small>${esc(x.git.branch)} · ${x.git.upstream ? plural(x.git.ahead, "Commit", "Commits") : "veröffentlichen"}</small></li>`).join("")}</ul>`, "Alle pushen", async () => { dialog.close(); await runEach("push", targets.map(x => x.id), "Push"); return true; }); return;
    }
    if (action === "repository" || action === "cleanup-branches") {
      selectRepository(target.dataset.id);
      if (action === "cleanup-branches") session(target.dataset.id).tab = "branches";
      else if (target.closest(".gw-need") && target.classList.contains("wb-btn")) session(target.dataset.id).tab = "changes";
      render();
      ensure(state.activeGitProjectId);
      return;
    }
    if (action === "dismiss-notice") { notice = null; render(); return; }
    if (!p) return;
    if (action === "dismiss-guide") { dismissedGuides.add(target.dataset.value); localStorage.setItem("devhub_git_guides", JSON.stringify([...dismissedGuides])); render(); return; }
    if (action === "tab") { s.tab = target.dataset.value; if (s.tab !== "branches") s.branchQuery = ""; render(); ensure(p.id); return; }
    if (action === "fold") { const dir = target.dataset.dir; s.collapsed.has(dir) ? s.collapsed.delete(dir) : s.collapsed.add(dir); render(); return; }
    if (action === "advanced-mode" || action === "simple-mode") { s.advanced = action === "advanced-mode"; s.scope = "working"; s.file = null; render(); ensure(p.id); return; }
    if (action === "toggle-include") { const path = target.dataset.path; s.excluded.has(path) ? s.excluded.delete(path) : s.excluded.add(path); render(); return; }
    if (action === "scope") { s.scope = target.dataset.value; s.file = null; render(); ensure(p.id); return; }
    if (action === "file") { s.file = target.dataset.path; render(); ensure(p.id); return; }
    if (action === "wrap") { s.wrap = !s.wrap; render(); return; }
    if (["editor", "terminal", "folder"].includes(action)) { projectAction(p.id, action); return; }
    if (action === "copy-file" || action === "copy-hash") { await navigator.clipboard.writeText(action === "copy-file" ? s.file : s.commit); toast("Kopiert."); return; }
    if (action === "commit-detail") { s.tab = "history"; s.commit = target.dataset.hash; s.historyFile = ""; render(); ensure(p.id); return; }
    if (action === "calm-commit") { Object.assign(s, { tab: "history", commit: target.dataset.hash, historyFile: "", historyQuery: "", historyAll: false }); render(); ensure(p.id); return; }
    if (action === "stage-file" || action === "unstage-file") { await run(action === "stage-file" ? "stage-files" : "unstage-files", { files: [target.dataset.path] }); return; }
    if (action === "hunk") {
      const section = data(p.id, `diff:${s.advanced ? "index" : "all"}:${s.file}`)?.sections?.find(section => section.scope === s.scope);
      if (section) await run(s.scope === "staged" ? "unstage-hunk" : "stage-hunk", { file: s.file, fingerprint: section.fingerprint, hunk: Number(target.dataset.index) }); return;
    }
    if (["refresh", "fetch", "pull", "push", "stage-all", "unstage-all", "continue"].includes(action)) { await run(action); return; }
    if (action === "pull-method") { await run("pull", { method: target.dataset.value }); return; }
    if (action === "pull-dialog") {
      modal("Remote-Stand übernehmen", `„${p.git.branch}“ ist ${p.git.ahead} ${p.git.ahead === 1 ? "Commit" : "Commits"} voraus und ${p.git.behind} zurück. Wie sollen beide Stränge zusammenkommen?`, `<label class="gw-choice"><input type="radio" name="method" value="rebase" checked><span><strong>Rebase</strong><small>Deine ${plural(p.git.ahead, "Commit wird", "Commits werden")} auf den Remote-Stand gesetzt. Gerader Verlauf, kein Merge-Commit. Empfohlen, solange du die Commits noch nicht geteilt hast.</small></span></label><label class="gw-choice"><input type="radio" name="method" value="merge"><span><strong>Merge</strong><small>Beide Stränge bleiben erhalten und werden mit einem Merge-Commit verbunden.</small></span></label>${p.git.dirty ? '<p class="gw-warning">Du hast offene Änderungen. Committe oder sichere sie zuerst im Stash, sonst lehnt Git den Vorgang ab.</p>' : ""}`, "Pull ausführen", form => run("pull", { method: form.method }, p.id)); return;
    }
    if (["checkout", "checkout-remote"].includes(action)) { await run(action, { branch: target.dataset.branch }); return; }
    if (action === "create-branch-now") { await run("create-branch", { branch: target.dataset.branch }); return; }
    if (action === "suggest") {
      const original = s.summary; target.disabled = true;
      try { const result = await api(base(p.id) + (s.advanced ? "commit-message" : "suggest-files"), s.advanced ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: includedFiles(p).map(f => f.path) }) }); if (s.summary === original) { s.summary = result.message; saveDraft(p.id); render(); } } finally { target.disabled = false; } return;
    }
    if (action === "file-menu") {
      const file = target.dataset.path;
      const parts = file.split("/"); const folders = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
      modal("Zu .gitignore hinzufügen", "Dateien oder Ordner von zukünftigen Änderungen ausschließen.", `<label class="gw-field"><span>Ignorieren</span><select name="folder"><option value="">Datei: ${esc(file)}</option>${folders.reverse().map(folder => `<option value="${esc(folder)}">Ordner: ${esc(folder)}/</option>`).join("")}</select></label><label class="gw-choice"><input type="checkbox" name="untrack"><span><strong>Bereits versionierte Dateien aus Git entfernen</strong><small>Lokale Dateien bleiben erhalten. Ohne diese Option wirkt .gitignore nur auf noch nicht versionierte Dateien.</small></span></label>`, "Ignorieren", form => run("ignore", { file, folder: form.folder, untrack: form.untrack === "on" }, p.id)); return;
    }
    if (action === "discard") {
      const path = target.dataset.path;
      const trash = state.capabilities?.trash;
      const support = trash?.available !== false;
      confirm("Änderungen verwerfen?", "Die Datei wird auf den letzten Commit zurückgesetzt. Auch ihre Vormerkung wird entfernt.", "discard-files", { files: [path] }, "Änderungen verwerfen", true, `<code class="gw-confirm-target">${esc(path)}</code><p class="gw-warning">Änderungen an versionierten Dateien gehen verloren. Neue Dateien werden ${support ? "in den Papierkorb verschoben" : "endgültig gelöscht"}.</p>`); return;
    }
    if (action === "resolve-dialog") {
      const path = target.dataset.path; const side = target.dataset.side; const rebase = w?.operation === "rebase";
      const label = side === "ours" ? (rebase ? "Stand des Ziel-Branch behalten" : `Meine Version (${p.git.branch || "HEAD"}) behalten`) : (rebase ? "Meinen Commit übernehmen" : "Eingehende Version übernehmen");
      confirm(label + "?", "Die Datei wird komplett auf diese Version gesetzt und als gelöst vorgemerkt. Die andere Seite dieser Datei geht für diesen Vorgang verloren.", "resolve-file", { file: path, side }, label, false, `<code class="gw-confirm-target">${esc(path)}</code><p class="gw-warning">Brauchst du Teile aus beiden Versionen, löse den Konflikt stattdessen im Editor.</p>`); return;
    }
    if (action === "create-branch-dialog") { confirm("Neuer Branch", `Erstellt einen Branch vom aktuellen Stand (${p.git.branch || "HEAD"}) und wechselt zu ihm.`, "create-branch", {}, "Branch erstellen", false, field("Branch-Name", "branch", s.branchQuery.trim(), 'required placeholder="feature/meine-aenderung" maxlength="100"')); return; }
    if (action === "rename-branch-dialog") { confirm("Branch umbenennen", `Lokalen Branch „${target.dataset.branch}“ umbenennen.`, "rename-branch", { branch: target.dataset.branch }, "Umbenennen", false, field("Neuer Name", "name", target.dataset.branch, 'required maxlength="100"')); return; }
    if (action === "cleanup-dialog") {
      const picked = (data(p.id, "workspace")?.branches || []).filter(b => b.stale && cleanupChosen(s, b));
      const unmerged = picked.filter(b => !b.mergedInto).length;
      confirm(`${plural(picked.length, "Branch", "Branches")} löschen?`, `${picked.map(b => `„${b.name}“`).join(", ")} lokal löschen. ${unmerged ? `${plural(unmerged, "Branch ist", "Branches sind")} nicht gemergt, ${unmerged === 1 ? "seine" : "ihre"} Commits sind danach nur noch über das Reflog erreichbar.` : "Alle sind bereits gemergt, es geht nichts verloren."}`, "delete-branches", { branches: picked.map(b => b.name) }, "Löschen", true); return;
    }
    if (action === "delete-branch-dialog") { confirm("Branch löschen?", `„${target.dataset.branch}“ lokal löschen. Git schützt Branches mit noch nicht integrierten Commits.`, "delete-branch", { branch: target.dataset.branch }, "Branch löschen", true); return; }
    if (action === "integrate-dialog") {
      const branch = target.dataset.branch;
      modal("Branch integrieren", `Änderungen aus „${branch}“ in „${p.git.branch}“ übernehmen.`, `<label class="gw-choice"><input type="radio" name="method" value="merge" checked><span><strong>Merge</strong><small>Verläufe zusammenführen. Bestehende Commits bleiben erhalten.</small></span></label><label class="gw-choice"><input type="radio" name="method" value="rebase"><span><strong>Rebase</strong><small>Eigene Commits auf den Quellbranch setzen. Nur für unveröffentlichte Arbeit verwenden.</small></span></label>`, "Integrieren", form => run(form.method, { branch }, p.id)); return;
    }
    if (action === "compare") { s.comparison = target.dataset.branch; s.tab = "branches"; render(); await read(p.id, `compare:${s.comparison}`, `compare?branch=${encodeURIComponent(s.comparison)}`, true); render(); return; }
    if (action === "close-comparison") { s.comparison = null; render(); return; }
    if (action === "confirm-abort") { confirm("Vorgang abbrechen?", `Den laufenden ${operationName(w?.operation)} abbrechen. Der Stand von vor dem Vorgang wird wiederhergestellt, bisherige Konfliktauflösungen gehen verloren.`, "abort", {}, "Vorgang abbrechen", true); return; }
    if (action === "stash-save-dialog") { confirm("Änderungen zwischenspeichern", "Sichert versionierte Änderungen und neue Dateien. Ignorierte Dateien bleiben unberührt.", "stash-save", {}, "Im Stash sichern", false, field("Beschreibung", "message", "", 'placeholder="Woran arbeitest du gerade?" maxlength="200"')); return; }
    if (action.startsWith("stash-")) {
      const stash = w?.stashes?.find(stash => stash.hash === target.dataset.hash); if (!stash) return;
      if (action === "stash-detail") { s.stash = stash.hash; render(); ensure(p.id); return; }
      if (action === "stash-drop-dialog") { confirm("Stash löschen?", "Dieser gespeicherte Zwischenstand wird aus der Stash-Liste entfernt und kann in DevHub nicht wiederhergestellt werden.", "stash-drop", { stash: stash.ref, hash: stash.hash }, "Stash löschen", true, `<code class="gw-confirm-target">${esc(stash.subject)}</code>`); return; }
      modal("Stash anwenden", stash.subject, `<label class="gw-choice"><input type="radio" name="method" value="stash-apply" checked><span><strong>Anwenden & behalten</strong><small>Änderungen wiederherstellen und die Sicherung behalten.</small></span></label><label class="gw-choice"><input type="radio" name="method" value="stash-pop"><span><strong>Anwenden & entfernen</strong><small>Die Sicherung wird nach erfolgreicher Anwendung entfernt.</small></span></label>`, "Stash anwenden", form => run(form.method, { stash: stash.ref, hash: stash.hash }, p.id)); return;
    }
    if (action === "create-tag-dialog") { confirm("Tag erstellen", `Annotiertes Tag auf ${target.dataset.hash?.slice(0, 7) || "dem aktuellen Commit"} anlegen.`, "create-tag", { ...(target.dataset.hash ? { hash: target.dataset.hash } : {}) }, "Tag erstellen", false, field("Tag-Name", "name", "", 'required placeholder="v1.0.0" maxlength="100"') + field("Beschreibung", "message", "", 'placeholder="Release-Beschreibung" maxlength="2000"')); return; }
    if (action === "delete-tag-dialog") { confirm("Lokales Tag löschen?", `„${target.dataset.name}“ lokal entfernen. Ein bereits veröffentlichtes Remote-Tag bleibt bestehen.`, "delete-tag", { name: target.dataset.name }, "Tag löschen", true); return; }
    if (action === "push-tag-dialog") { confirm("Tag veröffentlichen", `„${target.dataset.name}“ zum gewählten Remote übertragen.`, "push-tag", { name: target.dataset.name }, "Veröffentlichen", false, `<label class="gw-field"><span>Remote</span><select name="remote">${w.remotes.map(r => `<option>${esc(r.name)}</option>`).join("")}</select></label>`); return; }
    if (action === "remote-add-dialog" || action === "remote-edit-dialog") {
      const remote = w?.remotes?.find(r => r.name === target.dataset.name);
      confirm(remote ? "Remote bearbeiten" : "Remote hinzufügen", "HTTPS, SSH und absolute lokale Repository-Pfade werden unterstützt.", remote ? "remote-set-url" : "remote-add", {}, "Speichern", false, field("Remote-Name", "remote", remote?.name || "origin", `required maxlength="100" ${remote ? "readonly" : ""}`) + field("Repository-URL", "url", remote?.url || "", 'required placeholder="https://github.com/name/repository.git" maxlength="2000"')); return;
    }
    if (action === "remote-remove-dialog") { confirm("Remote entfernen?", `Die lokale Verbindung zu „${target.dataset.name}“ und ihre Tracking-Referenzen entfernen. Das Repository auf dem Server bleibt bestehen.`, "remote-remove", { remote: target.dataset.name }, "Remote entfernen", true); return; }
    if (action === "undo-dialog") { confirm("Letzten Commit zurücknehmen?", "Der Commit wird lokal zurückgenommen. Seine Änderungen bleiben für einen neuen Commit vorgemerkt. Veröffentlichte Commits werden geschützt.", "undo-commit", {}, "Commit zurücknehmen", false, `<code class="gw-confirm-target">${esc(p.git.lastCommit.subject)}</code>`); return; }
    if (action === "revert-dialog" || action === "cherry-pick-dialog") { const revert = action === "revert-dialog"; confirm(revert ? "Commit rückgängig machen" : "Commit übernehmen", revert ? "Erstellt einen neuen Commit, der die Änderungen des gewählten Commits rückgängig macht. Der bestehende Verlauf bleibt erhalten." : `Übernimmt die Änderungen dieses Commits als neuen Commit auf „${p.git.branch || "HEAD"}“.`, revert ? "revert" : "cherry-pick", { hash: target.dataset.hash }, revert ? "Revert erstellen" : "Cherry-pick ausführen", false, `<code class="gw-confirm-target">${esc(target.dataset.hash)}</code>`); return; }
    if (action === "history-more") {
      const resource = `history:${s.historyQuery}:${s.historyAll}`;
      const previous = data(p.id, resource);
      if (!previous?.hasMore || pendingReads.has(key(p.id, "history-more"))) return;
      pendingReads.set(key(p.id, "history-more"), true); render();
      try { const next = await api(base(p.id) + `history?offset=${previous.commits.length}&query=${encodeURIComponent(s.historyQuery)}&all=${s.historyAll}`); if (data(p.id, resource) === previous) cache.set(key(p.id, resource), { commits: [...previous.commits, ...next.commits], hasMore: next.hasMore }); }
      finally { pendingReads.delete(key(p.id, "history-more")); render(); } return;
    }
  }
  for (const surface of [root, rail]) surface.addEventListener("click", event => {
    const target = event.target.closest("[data-gw]");
    if (target && !target.disabled) {
      event.stopPropagation();
      if (target.dataset.gw !== "menu" && menu) menu = null;
      interact(target).catch(error => toast(error.message, "error"));
    } else if (menu && !event.target.closest(".gw-popover")) { menu = null; render(); }
  });
  document.addEventListener("click", event => { if (menu && !root.contains(event.target) && !dialog.contains(event.target)) { menu = null; render(); } });
  dialog.addEventListener("click", event => { const target = event.target.closest("[data-gw]"); if (target && !target.disabled) interact(target).catch(error => toast(error.message, "error")); });
  for (const surface of [root, rail]) surface.addEventListener("input", event => {
    const kind = event.target.dataset.gwInput;
    const p = selected(); if (!kind) return;
    if (kind === "menuQuery") { menuQuery = event.target.value; render(); return; }
    if (!p) return;
    const s = session(p.id);
    if (kind === "includeFile") { event.target.checked ? s.excluded.delete(event.target.dataset.path) : s.excluded.add(event.target.dataset.path); render(); return; }
    if (kind === "cleanupBranch") { const name = event.target.dataset.branch; s.cleanupToggled.has(name) ? s.cleanupToggled.delete(name) : s.cleanupToggled.add(name); render(); return; }
    if (kind === "selectAll") { s.excluded = new Set(event.target.checked ? [] : p.git.files.map(f => f.path)); render(); return; }
    if (["summary", "description"].includes(kind)) { s[kind] = event.target.value; saveDraft(p.id); refreshComposer(p); return; }
    if (["amend", "historyAll"].includes(kind)) {
      s[kind] = event.target.checked;
      if (kind === "amend" && s.amend && !s.summary) { s.summary = p.git.lastCommit?.subject || ""; saveDraft(p.id); }
      if (kind === "historyAll") s.commit = null;
      render(); ensure(p.id); return;
    }
    s[kind] = event.target.value;
    if (kind === "historyQuery") { clearTimeout(searchTimer); searchTimer = setTimeout(() => { s.commit = null; render(); ensure(p.id); }, 250); }
    else { render(); ensure(p.id); }
  });
  root.addEventListener("submit", event => {
    const form = event.target.closest("[data-gw-form]"); if (!form) return;
    event.preventDefault(); event.stopPropagation();
    const p = selected(); if (!p) return;
    if (form.dataset.gwForm === "commit") { const s = session(p.id); if (!form.querySelector('[type="submit"]').disabled) run(s.advanced ? (s.amend ? "amend" : "commit") : (s.amend ? "amend-files" : "commit-files"), { message: s.summary, description: s.description, ...(!s.advanced ? { files: includedFiles(p).map(f => f.path) } : {}) }); }
    else if (form.dataset.gwForm === "identity") run("identity", Object.fromEntries(new FormData(form)));
  });
  root.addEventListener("keydown", event => {
    if (event.key === "Escape" && menu) { event.preventDefault(); menu = null; render(); root.querySelector('[data-gw="menu"][data-value="branch"]')?.focus(); return; }
    if (event.key === "Enter" && event.target.dataset?.gwInput === "branchQuery" && menu === "branch") { event.preventDefault(); const first = root.querySelector(".gw-popover-branch .gw-menu-main:not(:disabled)"); if (first) { menu = null; interact(first).catch(error => toast(error.message, "error")); } return; }
    if (event.key === "Enter" && event.target.dataset?.gwInput === "menuQuery" && menu === "repo") { event.preventDefault(); const first = root.querySelector(".gw-popover-repo .gw-menu-row:not(.current)") || root.querySelector(".gw-popover-repo .gw-menu-row"); if (first) { menu = null; interact(first).catch(error => toast(error.message, "error")); } return; }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && event.target.closest(".gw-composer")) { event.preventDefault(); root.querySelector(".gw-commit-submit")?.click(); }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "r") { event.preventDefault(); if (!busy) run("refresh"); }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "b" && selected() && view === "repo") { event.preventDefault(); openMenu("branch"); }
    const file = event.target.closest('.gw-file > button[data-gw="file"]');
    if (file && ["ArrowDown", "ArrowUp"].includes(event.key)) { event.preventDefault(); const files = [...root.querySelectorAll('.gw-file > button[data-gw="file"]')]; const next = files[files.indexOf(file) + (event.key === "ArrowDown" ? 1 : -1)]; if (next) { const path = next.dataset.path; interact(next).then(() => root.querySelector(`.gw-file > button[data-path="${CSS.escape(path)}"]`)?.focus()); } }
  });
  return {
    render, load: ensure, progress, selectRepository,
    // Ort des Himmels: in der Übersicht steht der Planet als origin in der Mitte der Bahnen, sonst liegt er zurückgenommen links.
    place: () => view === "overview" || !state.projects.some(p => p.git) ? "read" : "desk",
    layout: () => { layoutOverview(); layoutDock(); },
    fetchAllProgress: snapshot => { fetchRun = snapshot; render(); },
    openAddRepository: () => { if (!busy) addRepository(); },
    // Für die Befehlspalette und die Projektliste: GitHub-Repositories des angemeldeten Kontos und der Klon-Dialog.
    githubRepositories: async () => { await loadGithub(); return github; },
    missingRepositories(repositories) {
      const local = githubWorkspaceNames();
      return repositories.filter((repo) => !local.has(repo.nameWithOwner.toLowerCase()));
    },
    openGithubClone: (repo, name) => { if (!busy) interact({ dataset: { gw: "github-clone", repo, name } }).catch(error => toast(error.message, "error")); }
  };
}
