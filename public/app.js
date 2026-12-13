import { createGitWorkspace } from "./git-workspace.js";
import { afterSnapshot, createLogViewer } from "./log-viewer.js";
import { highlight, projectKeywords, rankProjects, searchWords } from "./search.js";
import { createPalette } from "./palette.js";
import { createLauncher, categoryTones } from "./launcher.js";
import { planetGeometry } from "./launcher-scene.js";

const storedFavorites = JSON.parse(localStorage.getItem("devhub_favorites") || "[]");
const storedRecent = JSON.parse(localStorage.getItem("devhub_recent") || "[]");
const state = {
  token: "",
  root: "",
  projects: [],
  stack: null,
  capabilities: null,
  page: location.hash === "#git" ? "git" : "projects",
  filter: "all",
  technology: null,
  category: localStorage.getItem("devhub_category") || null,
  query: "",
  gitQuery: "",
  activeGitProjectId: localStorage.getItem("devhub_git_project") || null,
  sort: localStorage.getItem("devhub_sort") || "smart",
  // Projekte stehen auf Bahnen um den Planeten, solange nicht die Liste gewählt ist.
  launcher: localStorage.getItem("devhub_launcher") !== "0",
  group: localStorage.getItem("devhub_group") === "category" ? "category" : "none",
  favorites: new Set(Array.isArray(storedFavorites) ? storedFavorites : []),
  recent: Array.isArray(storedRecent) ? storedRecent : [],
  selectedProjectId: localStorage.getItem("devhub_selected_project") || null,
  panelOpen: false,
  logTails: new Map(),
  stackPending: null,
  github: null,
  githubLoading: false
};

const elements = {
  projectsPage: document.querySelector("#projects-page"), gitPage: document.querySelector("#git-page"),
  grid: document.querySelector("#project-grid"), empty: document.querySelector("#empty-state"),
  emptyTitle: document.querySelector("#empty-title"), emptyMessage: document.querySelector("#empty-message"), emptyAction: document.querySelector("#empty-action"),
  rootLabel: document.querySelector("#drive-label"), rootPath: document.querySelector("#workspace-path"), workspaceSettings: document.querySelector("#workspace-settings"),
  workspaceDialog: document.querySelector("#workspace-dialog"), workspaceForm: document.querySelector("#workspace-form"), workspaceInput: document.querySelector("#workspace-input"),
  workspaceBrowse: document.querySelector("#workspace-browse"), workspaceSave: document.querySelector("#workspace-save"),
  groupToggle: document.querySelector("#group-toggle"),
  resultCount: document.querySelector("#result-count"), resultTotal: document.querySelector("#result-total"), allCount: document.querySelector("#all-count"),
  favoriteCount: document.querySelector("#favorite-count"), recentCount: document.querySelector("#recent-count"), runningFilterCount: document.querySelector("#running-filter-count"),
  attentionCount: document.querySelector("#attention-count"), gitRepositoryCount: document.querySelector("#git-repository-count"),
  scanStatus: document.querySelector("#scan-status"), search: document.querySelector("#search"), sort: document.querySelector("#sort"), rescan: document.querySelector("#rescan"),
  techSelect: document.querySelector("#tech-select"), categorySelect: document.querySelector("#category-select"), categorySelectWrap: document.querySelector("#category-select-wrap"),
  resetFilters: document.querySelector("#reset-filters"), panel: document.querySelector("#project-panel"), remote: document.querySelector("#remote-repos"),
  svc: document.querySelector("#svc"), svcPill: document.querySelector("#svc-pill"), svcName: document.querySelector("#svc-name"), svcState: document.querySelector("#svc-state"),
  svcPanel: document.querySelector("#svc-panel"), attention: document.querySelector("#attention"),
  toastRegion: document.querySelector("#toast-region")
};

const isMac = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
document.querySelector("#palette-shortcut").textContent = isMac ? "⌘K" : "Strg K";
document.querySelector("#palette-editor-key").textContent = isMac ? "⌘" : "Strg";
document.querySelector("#palette-browser-key").textContent = isMac ? "⌥" : "Alt";

// Dichte der Liste
function applyDensity(compact) {
  document.body.classList.toggle("wb-compact", compact);
  const button = document.querySelector("#density-toggle");
  button.setAttribute("aria-pressed", String(compact));
  button.classList.toggle("active", compact);
}
applyDensity(localStorage.getItem("devhub_density") === "compact");
document.querySelector("#density-toggle").addEventListener("click", () => {
  const compact = !document.body.classList.contains("wb-compact");
  localStorage.setItem("devhub_density", compact ? "compact" : "comfortable");
  applyDensity(compact);
});

const statusLabels = { stopped: "bereit", starting: "startet", running: "läuft", stopping: "stoppt", error: "Fehler" };

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character]);
}

function projectIsRunning(project) {
  return project.launchers.some((launcher) => ["starting", "running", "stopping"].includes(launcher.runtime.status));
}

function activeLauncher(project) {
  return project.launchers.find((launcher) => ["starting", "running", "stopping"].includes(launcher.runtime.status));
}

// Teilskripte (z. B. dev:php unter einem concurrently-dev) startet ihr Hauptstarter mit, sie erscheinen nur als Teile.
function topLaunchers(project) {
  return project.launchers.filter((launcher) => !launcher.parentId);
}

// Installationen (npm install, composer install …) für Ordner, deren Abhängigkeiten fehlen oder veraltet sind.
const busyStatuses = ["starting", "running", "stopping"];
function activeInstaller(project) {
  return project.installers?.find((installer) => busyStatuses.includes(installer.runtime.status)) || null;
}
// Eine fehlende Installation wird nur zur Hauptaktion, wenn sie den Ordner des bevorzugten Starters betrifft.
// Ein Nebenordner wie design/promo-film ohne node_modules verdrängt "Starten" also nicht.
function blockingInstaller(project) {
  const preferred = topLaunchers(project).find((launcher) => launcher.preferred) || topLaunchers(project)[0];
  const covers = (installer, cwd) => installer.relativeCwd === "." || cwd === installer.relativeCwd || cwd.startsWith(`${installer.relativeCwd}/`);
  return project.installers?.find((installer) => installer.state === "missing" && (preferred ? covers(installer, preferred.relativeCwd) : installer.relativeCwd === ".")) || null;
}
const lockfileNames = { npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock", bun: "bun.lock", composer: "composer.lock" };
function installerReason(installer) {
  if (installer.state === "outdated") return `${lockfileNames[installer.manager] || "Lockfile"} ist neuer als die Installation`;
  return `${installer.manager === "composer" ? "vendor" : "node_modules"} fehlt${installer.relativeCwd === "." ? "" : ` in ${installer.relativeCwd}`}`;
}

function preferredLauncher(project) {
  const top = topLaunchers(project);
  return activeLauncher(project) || top.find((launcher) => launcher.preferred) || top[0] || null;
}

function launcherParts(launcher) {
  if (!launcher.parts?.length) return "";
  const parentRunning = ["starting", "running"].includes(launcher.runtime.status);
  return `<div class="wb-parts" aria-label="Startet mit">${launcher.parts.map((part) => {
    const child = part.launcherId ? findLauncher(part.launcherId)?.launcher : null;
    const on = parentRunning || ["starting", "running"].includes(child?.runtime.status);
    return `<span class="wb-part ${on ? "on" : ""}" title="${escapeHtml(part.script)}${part.port ? ` · Port ${part.port}` : ""}">${escapeHtml(part.script)}${part.port ? `<b>${part.port}</b>` : ""}</span>`;
  }).join("")}</div>`;
}

function runtimePort(launcher) {
  if (!launcher?.runtime?.url) return null;
  try {
    const url = new URL(launcher.runtime.url);
    return `:${url.port || (url.protocol === "https:" ? "443" : "80")}`;
  } catch { return null; }
}

function projectAttentionReasons(project) {
  const reasons = [];
  const failed = project.launchers.filter((launcher) => launcher.runtime.status === "error").length;
  const conflicts = project.git ? gitConflictCount(project.git) : 0;
  if (failed) reasons.push({ kind: "error", label: `${failed} Prozess${failed === 1 ? "" : "e"} fehlgeschlagen` });
  if (conflicts) reasons.push({ kind: "conflict", label: `${conflicts} Git-Konflikt${conflicts === 1 ? "" : "e"}` });
  if (project.git?.behind) reasons.push({ kind: "behind", label: `${project.git.behind} Commit${project.git.behind === 1 ? "" : "s"} zurück` });
  if (project.git?.ahead) reasons.push({ kind: "ahead", label: `${project.git.ahead} Push ausstehend` });
  if (project.git?.dirty && !conflicts) {
    const changed = project.git.changedFiles ?? project.git.files?.length ?? 0;
    reasons.push({ kind: "changes", label: `${changed} offene Änderung${changed === 1 ? "" : "en"}` });
  }
  return reasons;
}

function projectState(project) {
  const launcher = activeLauncher(project);
  const attention = projectAttentionReasons(project);
  if (attention[0]?.kind === "error") return { kind: "error", label: "Prozessfehler" };
  if (project.isSelf) return { kind: "running", label: "diese Instanz" };
  if (launcher) return { kind: "running", label: `läuft${runtimePort(launcher) ? ` · ${runtimePort(launcher)}` : ""}` };
  if (attention[0]) return { kind: attention[0].kind, label: attention[0].label };
  if (!topLaunchers(project).length) return { kind: "folder", label: "kein Starter" };
  return { kind: "ready", label: "bereit" };
}

function findLauncher(id) {
  for (const project of state.projects) {
    const launcher = project.launchers.find((item) => item.id === id) || project.installers?.find((item) => item.id === id) || project.tasks?.find((item) => item.id === id);
    if (launcher) return { project, launcher };
  }
  return null;
}

function relativeTime(isoDate) {
  const delta = Date.now() - new Date(isoDate).getTime();
  const minutes = Math.max(0, Math.floor(delta / 60_000));
  if (minutes < 1) return "gerade geändert";
  if (minutes < 60) return `vor ${minutes} Min. geändert`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std. geändert`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "gestern geändert";
  if (days < 30) return `vor ${days} Tagen`;
  const months = Math.round(days / 30);
  if (months < 12) return `vor ${months} Mon.`;
  return `vor ${Math.round(months / 12)} J.`;
}

function dateTime(isoDate) {
  if (!isoDate) return "unbekannt";
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(isoDate));
}

function projectPath(project) {
  const separator = state.root.includes("\\") ? "\\" : "/";
  return `${state.root.replace(/[\\/]+$/, "")}${separator}${project.relativePath.replaceAll("/", separator)}`;
}

function setWorkspaceRoot(root) {
  state.root = root;
  const normalized = root.replace(/[\\/]+$/, "");
  const drive = normalized.match(/^[a-z]:$/i)?.[0];
  const name = drive || normalized.split(/[\\/]/).filter(Boolean).at(-1) || root;
  elements.rootLabel.textContent = name;
  elements.rootPath.textContent = root;
  elements.workspaceSettings.title = `Workspace wechseln · ${root}`;
  elements.workspaceInput.value = root;
}

function runningBrowserUrl(project) {
  return project.launchers.find((launcher) => launcher.runtime.status === "running" && launcher.runtime.url)?.runtime.url || null;
}

function browserUrl(project) {
  return runningBrowserUrl(project) || (state.stack?.webServer ? project.defaultUrl : null);
}

function markRecent(projectId) {
  if (state.recent[0] === projectId) return;
  state.recent = [projectId, ...state.recent.filter((id) => id !== projectId)].slice(0, 16);
  localStorage.setItem("devhub_recent", JSON.stringify(state.recent));
  renderRecentCount();
}

function renderRecentCount() {
  const recent = state.projects.filter((project) => state.recent.includes(project.id)).length;
  elements.recentCount.textContent = recent;
  document.querySelector('[data-quick-filter="recent"] b').textContent = recent;
  document.querySelector("#view-recent").hidden = !recent && state.filter !== "recent";
}

function categoryLabel(categoryPath) {
  return state.projects.find((project) => project.categoryPath === categoryPath)?.category || categoryPath;
}

function setCategoryFilter(categoryPath) {
  state.category = categoryPath;
  if (categoryPath) localStorage.setItem("devhub_category", categoryPath);
  else localStorage.removeItem("devhub_category");
  render(false);
}

function getVisibleProjects(words) {
  const projects = state.projects.filter((project) =>
    (!placeFilters[state.filter] || placeFilters[state.filter](project))
    && (!state.category || project.categoryPath === state.category)
    && (!state.technology || project.technologies.includes(state.technology))
  );
  // Bei „Empfohlen“ hat die Relevanz Vorrang. Die anderen Sortierungen bleiben
  // auch während der Suche ausdrücklich alphabetisch oder chronologisch.
  if (state.sort === "smart") return rankProjects(projects.sort(smartOrder), words);
  return rankProjects(projects, words).sort((a, b) => {
    if (state.sort === "name") return a.name.localeCompare(b.name, "de");
    if (state.sort === "modified") return new Date(b.modifiedAt) - new Date(a.modifiedAt);
    if (state.sort === "opened") return recentIndex(a) - recentIndex(b) || a.name.localeCompare(b.name, "de");
    return smartOrder(a, b);
  });
}

function recentIndex(project) {
  const index = state.recent.indexOf(project.id);
  return index < 0 ? 999 : index;
}

// Empfohlene Reihenfolge: Laufendes, Favoriten, zuletzt Geöffnetes, dann zuletzt Geändertes.
function smartOrder(a, b) {
  return Number(projectIsRunning(b)) - Number(projectIsRunning(a))
    || Number(state.favorites.has(b.id)) - Number(state.favorites.has(a.id))
    || recentIndex(a) - recentIndex(b)
    || new Date(b.modifiedAt) - new Date(a.modifiedAt);
}

function gitConflictCount(git) {
  const conflictStates = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);
  return git.files?.filter((file) => conflictStates.has(`${file.indexStatus}${file.worktreeStatus}`)).length || 0;
}

function favoriteIcon(active) {
  return `<i class="${active ? "fa-solid" : "fa-regular"} fa-star favorite-icon" aria-hidden="true"></i>`;
}

function gitStatusPresentation(git) {
  const conflicts = gitConflictCount(git);
  const changed = git.changedFiles ?? git.files?.length ?? (git.staged + git.unstaged + git.untracked);
  if (conflicts) return { kind: "conflict", label: `${conflicts} Konflikt${conflicts === 1 ? "" : "e"}`, title: "Git-Konflikte müssen vor einem Commit gelöst werden" };
  if (git.dirty) return { kind: "changes", label: `${changed}${git.filesTruncated ? "+" : ""} Änderung${changed === 1 ? "" : "en"}`, title: `${changed} Dateien mit offenen Änderungen` };
  if (git.ahead || git.behind) return { kind: git.behind ? "behind" : "ahead", label: `${git.ahead ? `↑${git.ahead}` : ""}${git.ahead && git.behind ? " · " : ""}${git.behind ? `↓${git.behind}` : ""}`, title: "Abstand zum Upstream" };
  return { kind: "clean", label: "sauber", title: "Keine lokalen Git-Änderungen" };
}

function renderPatch(patch) {
  if (!patch) return '<div class="diff-empty">Für diese Änderung hat Git keinen Text-Patch erzeugt.</div>';
  const sourceLines = patch.replace(/\r\n/g, "\n").split("\n");
  const limited = sourceLines.slice(0, 2500);
  let oldLine = null;
  let newLine = null;
  const html = limited.map((line) => {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      return `<div class="diff-line hunk"><span></span><span></span><code>${escapeHtml(line)}</code></div>`;
    }
    let type = "meta";
    let oldNumber = "";
    let newNumber = "";
    if (line.startsWith("+") && !line.startsWith("+++")) {
      type = "addition"; newNumber = newLine ?? ""; if (newLine !== null) newLine += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      type = "deletion"; oldNumber = oldLine ?? ""; if (oldLine !== null) oldLine += 1;
    } else if (line.startsWith(" ")) {
      type = "context"; oldNumber = oldLine ?? ""; newNumber = newLine ?? ""; if (oldLine !== null) oldLine += 1; if (newLine !== null) newLine += 1;
    }
    return `<div class="diff-line ${type}"><span>${oldNumber}</span><span>${newNumber}</span><code>${escapeHtml(line || " ")}</code></div>`;
  }).join("");
  return html + (sourceLines.length > limited.length ? '<div class="diff-limit-note">Darstellung nach 2.500 Zeilen gekürzt.</div>' : "");
}

function shortAgo(isoDate) {
  if (!isoDate) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 60_000));
  if (minutes < 1) return "gerade eben";
  if (minutes < 60) return `vor ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "gestern";
  if (days < 30) return `vor ${days} Tagen`;
  const months = Math.round(days / 30);
  return months < 12 ? `vor ${months} Mon.` : `vor ${Math.round(months / 12)} J.`;
}

function sinceTime(isoDate) {
  if (!isoDate) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 60_000));
  if (minutes < 1) return "gerade gestartet";
  if (minutes < 60) return `seit ${minutes} Min.`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `seit ${hours} Std.` : `seit ${Math.floor(hours / 24)} ${Math.floor(hours / 24) === 1 ? "Tag" : "Tagen"}`;
}

const displayUrl = (url) => String(url || "").replace(/^https?:\/\//, "").replace(/\/$/, "");

// Die Adresse, unter der Laragon, Herd oder Valet das Projekt ausliefert. Ist der Webserver aus, bleibt sie sichtbar, aber gedämpft.
function domainLink(project, extraClass = "") {
  if (!project.defaultUrl) return "";
  const label = displayUrl(project.defaultUrl);
  const secure = project.defaultUrl.startsWith("https:") ? '<i class="fa-solid fa-lock" aria-hidden="true"></i>' : '<i class="fa-solid fa-globe" aria-hidden="true"></i>';
  if (webOnline()) return `<a class="wb-domain ${extraClass}" href="${escapeHtml(project.defaultUrl)}" data-open-id="${project.id}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(label)} im Browser öffnen">${secure}${escapeHtml(label)}</a>`;
  return `<span class="wb-domain off ${extraClass}" title="${escapeHtml(state.stack?.webServerName || "Der Webserver")} ist aus, die Adresse antwortet gerade nicht">${secure}${escapeHtml(label)}</span>`;
}

function rowAction(project) {
  if (project.isSelf) return '<span class="wb-quiet">läuft bereits</span>';
  const launcher = activeLauncher(project);
  if (launcher) {
    const status = launcher.runtime.status;
    if (status === "starting" || status === "stopping") return `<button type="button" class="wb-btn" disabled><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>${status === "starting" ? "startet …" : "stoppt …"}</button>`;
    const url = launcher.runtime.url;
    return `${url ? `<a class="wb-btn run" href="${escapeHtml(url)}" data-open-id="${project.id}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>Öffnen</a>` : ""}<button type="button" class="wb-btn ${url ? "icon" : ""}" data-launcher-action="stop" data-id="${launcher.id}" aria-label="${escapeHtml(launcher.name)} stoppen" title="${escapeHtml(launcher.name)} stoppen"><i class="fa-solid fa-stop" aria-hidden="true"></i>${url ? "" : "Stoppen"}</button>`;
  }
  const installing = activeInstaller(project);
  if (installing) return `<button type="button" class="wb-btn" disabled><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>${escapeHtml(installing.command)} …</button>`;
  // Ohne Abhängigkeiten scheitert jeder Starter und meist auch die Adresse, die Installation ist dann der nächste Schritt.
  const missing = blockingInstaller(project);
  if (missing) return `<button type="button" class="wb-btn primary" data-launcher-action="start" data-id="${missing.id}" title="Abhängigkeiten fehlen · ${escapeHtml(installerReason(missing))}"><i class="fa-solid fa-download" aria-hidden="true"></i>${escapeHtml(missing.command)}</button>`;
  const preferred = preferredLauncher(project);
  // Liefert der lokale Webserver das Projekt aus, ist die Adresse der Hauptweg. Ein Starter (etwa Vite für Assets) rückt daneben.
  if (project.defaultUrl && webOnline()) {
    const start = preferred ? `<button type="button" class="wb-btn icon" data-launcher-action="start" data-id="${preferred.id}" aria-label="${escapeHtml(preferred.name)} starten" title="${escapeHtml(preferred.name)} starten · ${escapeHtml(preferred.command)}"><i class="fa-solid fa-play" aria-hidden="true"></i></button>` : "";
    return `<a class="wb-btn primary" href="${escapeHtml(project.defaultUrl)}" data-open-id="${project.id}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(displayUrl(project.defaultUrl))} öffnen"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>Öffnen</a>${start}`;
  }
  if (preferred) return `<button type="button" class="wb-btn primary" data-launcher-action="start" data-id="${preferred.id}" title="${escapeHtml(preferred.name)} starten · ${escapeHtml(preferred.command)}"><i class="fa-solid fa-play" aria-hidden="true"></i>Starten</button>`;
  return `<button type="button" class="wb-btn" data-project-action="folder" data-project-id="${project.id}"><i class="fa-regular fa-folder-open" aria-hidden="true"></i>Ordner</button>`;
}

// Bausteine einer Listenzeile: Zustand, Git, Adresse, Zeit und die eine Hauptaktion.
function projectBits(project) {
  const launcher = activeLauncher(project);
  const installing = activeInstaller(project);
  const task = project.tasks?.find((item) => busyStatuses.includes(item.runtime.status));
  const failed = [...project.launchers, ...(project.installers || [])].find((item) => item.runtime.status === "error");
  const outdated = project.installers?.find((item) => item.state === "outdated");
  const status = project.isSelf ? "self" : launcher?.runtime.status === "running" ? "run" : launcher || installing || task ? "busy" : failed ? "error" : "";
  const statusTitle = { self: "DevHub selbst", run: "läuft", busy: "wird gestartet oder gestoppt", error: "Starter abgebrochen" }[status] || "bereit";
  const live = project.isSelf ? `<span class="wb-live">diese Instanz · ${escapeHtml(location.host)}</span>`
    : launcher ? `<span class="wb-live">${escapeHtml(launcher.name)}${launcher.runtime.url ? ` · ${escapeHtml(displayUrl(launcher.runtime.url))}` : ` · ${statusLabels[launcher.runtime.status]}`}</span>`
    : installing ? `<span class="wb-live">${escapeHtml(installing.command)} läuft …</span>`
    : task ? `<span class="wb-live">${escapeHtml(task.command)} läuft …</span>`
    : failed ? `<span class="wb-live error">${escapeHtml(failed.name)} · abgebrochen</span>`
    : outdated ? `<span class="wb-live warn" title="${escapeHtml(installerReason(outdated))}">Abhängigkeiten veraltet</span>` : "";
  const git = project.git ? gitStatusPresentation(project.git) : null;
  const gitHtml = `<span class="wb-git">${git ? `<i class="fa-solid fa-code-branch" aria-hidden="true"></i><code>${escapeHtml(project.git.branch || "detached")}</code><span class="wb-git-state ${git.kind}" title="${escapeHtml(git.title)}">${escapeHtml(git.label)}</span>` : '<span class="wb-quiet">kein Git</span>'}</span>`;
  const last = project.git?.lastCommit;
  const commit = last ? `<span class="wb-commit-line" title="${escapeHtml(last.subject)} · ${escapeHtml(last.hash)} · ${escapeHtml(shortAgo(last.date))}">${escapeHtml(last.subject)}</span>` : "";
  const when = `<span class="wb-when" title="${escapeHtml(dateTime(project.modifiedAt))}">${shortAgo(project.modifiedAt)}</span>`;
  const favorite = state.favorites.has(project.id) ? ' <i class="fa-solid fa-star wb-fav" aria-label="Favorit"></i>' : "";
  return { status, statusTitle, gitHtml, commit, when, favorite, live, domain: domainLink(project), action: rowAction(project) };
}

// Die Liste setzt alle Projekte auf eine einzige Bahn: jede Zeile beginnt dort, wo die Bahn auf ihrer Höhe verläuft
// (layoutList). Das gewählte Projekt klappt in der Zeile auf und zeigt seine Aktionen; die Station öffnet der Knopf
// darin oder ein Doppelklick.
function projectRow(project, words) {
  const bits = projectBits(project);
  const focus = project.id === state.listFocus;
  const naming = launcher.naming(project);
  const tool = (name, label) => state.capabilities?.[name]?.available ? `<button type="button" class="wb-btn" data-project-action="${name}" data-project-id="${project.id}">${label}</button>` : "";
  const favorite = state.favorites.has(project.id);
  const favoriteLabel = favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen";
  const actions = focus ? `<span class="wb-row-act">${bits.action}
      <button type="button" class="wb-btn" data-open-details="${project.id}">Station</button>${tool("editor", "Editor")}${tool("terminal", "Terminal")}
      ${project.git ? `<button type="button" class="wb-btn" data-open-git-workspace="${project.id}">Git</button>` : ""}
      ${bits.action.includes('data-project-action="folder"') ? "" : `<button type="button" class="wb-btn ghost" data-project-action="folder" data-project-id="${project.id}">Ordner</button>`}
      <button type="button" class="wb-btn icon wb-star" data-favorite="${project.id}" aria-pressed="${favorite}" title="${favoriteLabel}" aria-label="${favoriteLabel}">${favoriteIcon(favorite)}</button></span>` : "";
  // Das gewählte Projekt hängt mit einem Knoten an der Bahn, wie ein Repository an der Leine.
  const node = focus ? '<i class="wb-row-node" aria-hidden="true"></i>' : "";
  return `<article class="wb-row ${focus ? "focus" : ""} ${bits.status}" data-project="${project.id}" tabindex="0" role="button" aria-pressed="${focus}" aria-label="${escapeHtml(project.name)}" title="${bits.statusTitle}">
    ${launcher.icon(project, focus ? " big" : "")}
    <span class="wb-row-name"><strong>${highlight(naming.title, words, escapeHtml)}${bits.favorite}</strong><small>${highlight(naming.sub || project.relativePath, words, escapeHtml)}</small></span>
    <span class="wb-git-cell">${bits.gitHtml}${focus ? bits.commit : ""}</span>
    <span class="wb-row-live">${bits.domain}${bits.live}</span>${bits.when}${actions}${node}
  </article>`;
}

// Knoten auf der Bahn: nach „Zuletzt bearbeitet“ sortiert teilt die Zeit die Liste.
function listMark(project) {
  const date = new Date(project.modifiedAt), now = new Date();
  const day = (value) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((day(now) - day(date)) / 86_400_000);
  if (days <= 0) return "Heute";
  if (days < 7) return "Diese Woche";
  if (date.getFullYear() === now.getFullYear()) return date.toLocaleDateString("de-DE", { month: "long" });
  return String(date.getFullYear());
}

const LOG_TAIL = 6;
function rememberLogLine(launcherId, entry) {
  const tail = state.logTails.get(launcherId) || [];
  tail.push(entry);
  if (tail.length > LOG_TAIL) tail.splice(0, tail.length - LOG_TAIL);
  state.logTails.set(launcherId, tail);
  if (!state.panelOpen && !launcher.menuProjectId) return;
  const project = findLauncher(launcherId)?.project;
  if (state.panelOpen && project?.id === state.selectedProjectId) schedulePanelRender();
  if (project) notifyLauncherMenu(project.id);
}

let panelFrame = 0;
function schedulePanelRender() {
  if (panelFrame) return;
  panelFrame = requestAnimationFrame(() => { panelFrame = 0; renderPanel(); });
}

// Für Starter, die schon vor dem Öffnen der Seite liefen, holt DevHub die letzten Zeilen einmal nach.
async function loadMissingLogTails(projectId = state.selectedProjectId) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) return;
  for (const launcher of [...project.launchers, ...(project.installers || []), ...(project.tasks || [])].filter((item) => item.runtime.status !== "stopped" && !state.logTails.has(item.id))) {
    const live = [];
    state.logTails.set(launcher.id, live);
    try {
      const data = await api(`/api/launchers/${launcher.id}/logs`);
      // Während die Vorschau lädt, können bereits neue Zeilen eintreffen.
      const additional = live.filter(afterSnapshot(data.logs));
      state.logTails.set(launcher.id, data.logs.concat(additional).slice(-LOG_TAIL));
      if (state.panelOpen && state.selectedProjectId === project.id) schedulePanelRender();
      notifyLauncherMenu(project.id);
    } catch { if (!live.length) state.logTails.delete(launcher.id); }
  }
}

function runBox(launcher) {
  const status = launcher.runtime.status;
  const busy = status === "starting" || status === "stopping";
  const failed = status === "error";
  const tail = state.logTails.get(launcher.id) || [];
  const lines = tail.length ? tail.map((entry) => `<span class="${escapeHtml(entry.stream)}">${escapeHtml(entry.text)}</span>`).join("\n") : '<span class="wb-quiet">Noch keine Ausgabe.</span>';
  const log = `<pre class="wb-log" aria-label="Letzte Ausgabe">${lines}</pre>`;
  const url = launcher.runtime.url;
  const tool = (action, icon, label) => `<button type="button" class="wb-btn icon ghost" data-launcher-action="${action}" data-id="${launcher.id}" ${busy ? "disabled" : ""} aria-label="${label}" title="${label}"><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;
  return `<div class="wb-runbox ${status}">
    <div class="wb-runbox-head"><span class="wb-status ${status === "running" ? "run" : failed ? "error" : "busy"}"></span><strong>${escapeHtml(launcher.name)}</strong><small>${status === "running" ? sinceTime(launcher.runtime.startedAt) : failed ? "abgebrochen" : statusLabels[status]}</small>
      <span class="wb-runbox-tools">${failed ? "" : tool("restart", "fa-rotate-right", "Neu starten") + tool("stop", "fa-stop", "Stoppen")}<button type="button" class="wb-btn icon ghost" data-log="${launcher.id}" aria-label="Ganzes Log" title="Ganzes Log"><i class="fa-solid fa-scroll" aria-hidden="true"></i></button></span></div>
    ${launcher.runtime.message && failed ? `<p class="wb-runbox-error">${escapeHtml(launcher.runtime.message)}</p>` : ""}
    ${launcherParts(launcher)}
    ${failed ? log : `<details class="wb-runbox-output" data-key="out:${launcher.id}" open><summary>Ausgabe</summary>${log}</details>`}
    ${url && status === "running" ? `<div class="wb-runbox-actions"><a class="wb-btn run" href="${escapeHtml(url)}" data-open-id="${launcher.projectId}" target="_blank" rel="noopener noreferrer"><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>${escapeHtml(displayUrl(url))}</a></div>` : ""}
    ${failed ? `<div class="wb-runbox-actions"><button type="button" class="wb-btn primary" data-launcher-action="start" data-id="${launcher.id}"><i class="fa-solid fa-play" aria-hidden="true"></i>Erneut starten</button></div>` : ""}
  </div>`;
}

function starterRow(launcher, preferred) {
  const status = launcher.runtime.status;
  const action = status === "running" ? '<span class="wb-quiet">läuft</span>'
    : status === "starting" || status === "stopping" ? `<span class="wb-quiet"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> ${statusLabels[status]}</span>`
    : `<button type="button" class="wb-btn ${preferred ? "primary" : ""}" data-launcher-action="start" data-id="${launcher.id}" title="${escapeHtml(launcher.command)}"><i class="fa-solid fa-play" aria-hidden="true"></i>Starten</button>`;
  return `<div class="wb-starter"><div><strong>${escapeHtml(launcher.name)}</strong><code>${escapeHtml(launcher.command)}${launcher.port ? ` · Port ${launcher.port}` : ""}${launcher.parts?.length ? ` · startet ${launcher.parts.length} Teile` : ""}</code></div><div class="wb-starter-act">${action}</div></div>`;
}

function panelBlock(label, body) {
  return `<section class="wb-panel-block"><span class="wb-label">${label}</span>${body}</section>`;
}

// Aufgaben sind Skripte, die einmal laufen und sich beenden. Das Symbol richtet sich nach dem Skriptnamen.
const buildScript = /(^|:)(build|compile|bundle)/i;
const taskIcons = [[buildScript, "fa-hammer"], [/test|spec|e2e/i, "fa-flask"], [/lint|format|prettier|check|typecheck|stylelint/i, "fa-broom"], [/deploy|release|publish/i, "fa-rocket"], [/watch/i, "fa-eye"]];
function taskIcon(task) {
  const script = task.name.split(" · ").at(-1);
  return taskIcons.find(([pattern]) => pattern.test(script))?.[1] || "fa-terminal";
}
const isBuildTask = (task) => buildScript.test(task.name.split(" · ").at(-1));

function formatDuration(ms) {
  if (ms < 1000) return "< 1 s";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return seconds % 60 ? `${minutes} Min. ${seconds % 60} s` : `${minutes} Min.`;
}

// Der Server liefert den gespeicherten letzten Lauf. Endet ein Lauf, während die Seite offen ist, steht das Ergebnis schon im Laufzeitstatus.
function taskLastRun(task) {
  const runtime = task.runtime;
  if (runtime.stoppedAt && ["stopped", "error"].includes(runtime.status)) {
    return { startedAt: runtime.startedAt, finishedAt: runtime.stoppedAt, exitCode: runtime.exitCode, outcome: runtime.exitCode === 0 ? "success" : runtime.status === "error" ? "failed" : "cancelled" };
  }
  return task.lastRun || null;
}

function lastRunMeta(task) {
  const run = taskLastRun(task);
  if (!run) return '<span class="wb-script-meta"></span>';
  const ago = shortAgo(run.finishedAt);
  const duration = run.startedAt ? formatDuration(new Date(run.finishedAt) - new Date(run.startedAt)) : "";
  const [tone, icon, text] = run.outcome === "success" ? ["ok", "fa-check", [ago, duration].filter(Boolean).join(" · ")]
    : run.outcome === "failed" ? ["bad", "fa-xmark", `${ago} · ${run.exitCode === null ? "fehlgeschlagen" : `Code ${run.exitCode}`}`]
    : ["", "fa-ban", `${ago} · abgebrochen`];
  const content = `<i class="fa-solid ${icon}" aria-hidden="true"></i>${escapeHtml(text)}`;
  // Das Log des Laufs hält nur der laufende DevHub-Prozess, nach einem Neustart bleibt allein das Ergebnis.
  return task.runtime.stoppedAt
    ? `<button type="button" class="wb-script-meta ${tone}" data-log="${task.id}" title="Log des letzten Laufs öffnen · ${escapeHtml(dateTime(run.finishedAt))}">${content}</button>`
    : `<span class="wb-script-meta ${tone}" title="${escapeHtml(dateTime(run.finishedAt))}">${content}</span>`;
}

function scriptRow(launcher, isTask) {
  const status = launcher.runtime.status;
  const where = launcher.relativeCwd === "." ? "" : ` in ${launcher.relativeCwd}`;
  if (isTask && busyStatuses.includes(status)) {
    const tail = (state.logTails.get(launcher.id) || []).slice(-3);
    const lines = tail.length ? tail.map((entry) => `<span class="${escapeHtml(entry.stream)}">${escapeHtml(entry.text)}</span>`).join("\n") : '<span class="wb-quiet">Wartet auf Ausgabe …</span>';
    const elapsed = launcher.runtime.startedAt ? ` · ${formatDuration(Date.now() - new Date(launcher.runtime.startedAt))}` : "";
    return `<div class="wb-script running" title="${escapeHtml(launcher.command + where)}">
      <div class="wb-script-head"><i class="fa-solid fa-spinner fa-spin wb-script-icon" aria-hidden="true"></i><span class="wb-script-name">${escapeHtml(launcher.name)} <small>${status === "stopping" ? "wird abgebrochen" : "läuft"}${elapsed}</small></span>
        <button type="button" class="wb-btn sm" data-launcher-action="stop" data-id="${launcher.id}" ${status === "stopping" ? "disabled" : ""}>Abbrechen</button>
        <button type="button" class="wb-btn icon ghost sm" data-log="${launcher.id}" aria-label="Ganzes Log" title="Ganzes Log"><i class="fa-solid fa-scroll" aria-hidden="true"></i></button></div>
      <pre class="wb-log" aria-label="Letzte Ausgabe">${lines}</pre>
    </div>`;
  }
  const failed = isTask && taskLastRun(launcher)?.outcome === "failed";
  const meta = isTask ? lastRunMeta(launcher) : `<span class="wb-script-meta">${launcher.port ? `Port ${launcher.port}` : ""}</span>`;
  const verb = isTask ? "ausführen" : "starten";
  return `<div class="wb-script ${failed ? "failed" : ""}" title="${escapeHtml(launcher.command + where)}">
    <i class="fa-solid ${isTask ? taskIcon(launcher) : "fa-circle-play"} wb-script-icon" aria-hidden="true"></i><span class="wb-script-name">${escapeHtml(launcher.name)}</span>${meta}
    <button type="button" class="wb-script-play" data-launcher-action="start" data-id="${launcher.id}" aria-label="${escapeHtml(launcher.name)} ${verb}" title="${escapeHtml(launcher.command)} ${verb}"><i class="fa-solid fa-play" aria-hidden="true"></i></button>
  </div>`;
}

const visibleScriptRows = 6;

// Weitere Starter und alle Aufgaben in einer dichten Liste. Build-Skripte stehen oben, der Rest in der Reihenfolge der package.json.
function scriptList(project, preferred) {
  const tasks = [...(project.tasks || [])].sort((a, b) => Number(isBuildTask(b)) - Number(isBuildTask(a)));
  const starters = topLaunchers(project).filter((launcher) => launcher !== preferred && launcher.runtime.status === "stopped");
  const rows = [...tasks.map((task) => ({ launcher: task, task: true })), ...starters.map((launcher) => ({ launcher, task: false }))];
  const children = project.launchers.filter((launcher) => launcher.parentId && launcher.runtime.status === "stopped");
  if (!rows.length && !children.length) return "";
  const overflow = rows.length > visibleScriptRows + 1 ? rows.slice(visibleScriptRows) : [];
  const shown = overflow.length ? rows.slice(0, visibleScriptRows) : rows;
  const overflowBusy = overflow.some((row) => busyStatuses.includes(row.launcher.runtime.status));
  const more = overflow.length ? `<details class="wb-scripts-more" data-key="more:${project.id}" ${overflowBusy ? "open data-force-open" : ""}><summary><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>${overflow.length} weitere Skripte</summary>${overflow.map((row) => scriptRow(row.launcher, row.task)).join("")}</details>` : "";
  const parent = topLaunchers(project).find((launcher) => launcher.parts?.length);
  const childList = children.length ? `<details class="wb-scripts-more" data-key="parts:${project.id}"><summary><i class="fa-solid fa-chevron-right" aria-hidden="true"></i>Teile von ${escapeHtml(parent?.name || "dev")} einzeln<b>${children.length}</b></summary><p class="wb-hint">${escapeHtml(parent?.name || "Der Hauptstarter")} startet diese Skripte bereits mit. Einzeln brauchst du sie nur zur Fehlersuche.</p>${children.map((launcher) => scriptRow(launcher, false)).join("")}</details>` : "";
  const prefixes = new Set([...rows.map((row) => row.launcher), ...children].map((launcher) => launcher.kind === "package-script" ? launcher.command.replace(/\s+\S+$/, "") : null));
  const hint = prefixes.size === 1 && !prefixes.has(null) ? `<small>${escapeHtml([...prefixes][0])} …</small>` : "";
  return `<section class="wb-panel-block"><span class="wb-label wb-label-row">Skripte${hint}</span><div class="wb-scripts">${shown.map((row) => scriptRow(row.launcher, row.task)).join("")}${more}${childList}</div></section>`;
}

function dependencyNotice(project, installers) {
  const missing = installers.some((installer) => installer.state === "missing");
  const detail = installers.map((installer) => `${installer.manager}${installer.relativeCwd === "." ? "" : ` in ${installer.relativeCwd}`}: ${installer.state === "missing" ? "fehlt" : "veraltet"}`).join(" · ");
  const commands = installers.map((installer) => `${installer.command}${installer.relativeCwd === "." ? "" : ` in ${installer.relativeCwd}`}`).join(", ");
  return `<div class="wb-deps" role="status"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><div><strong>Abhängigkeiten ${missing ? "fehlen" : "veraltet"}</strong><span>${escapeHtml(detail)}</span></div><button type="button" class="wb-btn" data-install-all="${project.id}" title="${escapeHtml(commands)} ausführen"><i class="fa-solid fa-download" aria-hidden="true"></i>Installieren</button></div>`;
}

function gitLine(project) {
  const git = project.git;
  if (!git) return `<p class="wb-hint">Kein Git-Repository. In der Git-Zentrale kannst du eines anlegen.</p><div class="wb-inline-actions"><button type="button" class="wb-btn" data-open-git-workspace="${project.id}">Zur Git-Zentrale</button></div>`;
  const presentation = gitStatusPresentation(git);
  const remote = git.remoteUrl ? displayUrl(git.remoteUrl).replace(/\.git$/, "") : null;
  const title = ["In der Git-Zentrale öffnen", git.lastCommit?.hash, remote].filter(Boolean).join(" · ");
  return `<button type="button" class="wb-gitline" data-open-git-workspace="${project.id}" title="${escapeHtml(title)}">
    <span class="wb-gitline-main"><span class="wb-gitline-meta"><i class="fa-solid fa-code-branch" aria-hidden="true"></i><code>${escapeHtml(git.branch || "detached")}</code><span class="wb-git-state ${presentation.kind}">${escapeHtml(presentation.label)}</span>${git.lastCommit ? `<span>· ${shortAgo(git.lastCommit.date)}</span>` : ""}</span>
    <span class="wb-gitline-subject">${git.lastCommit ? escapeHtml(git.lastCommit.subject) : "Noch kein Commit."}</span></span>
    <span class="wb-gitline-go">Git-Zentrale<i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
  </button>`;
}

function projectPanelHtml(project) {
  const favorite = state.favorites.has(project.id);
  const editorName = state.capabilities?.editor.name || "Editor";
  const blocks = [];
  const quick = [];
  if (project.defaultUrl) {
    const web = webOnline();
    const stack = state.stack;
    const label = displayUrl(project.defaultUrl);
    const served = `Ausgeliefert von ${stack?.name || "deinem Stack"}${stack?.webServerName ? ` über ${stack.webServerName}` : ""}${project.defaultUrl.startsWith("https:") ? " mit HTTPS" : ""}`;
    const open = web
      ? `<a class="wb-btn primary wb-addr-open" href="${escapeHtml(project.defaultUrl)}" data-open-id="${project.id}" target="_blank" rel="noopener noreferrer" title="${escapeHtml(served)}"><i class="fa-solid ${project.defaultUrl.startsWith("https:") ? "fa-lock" : "fa-globe"}" aria-hidden="true"></i><span>${escapeHtml(label)}</span><i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>`
      : `<span class="wb-addr-open off"><i class="fa-solid fa-globe" aria-hidden="true"></i><span>${escapeHtml(label)}</span></span>`;
    quick.push(`<div class="wb-addr-row">${open}<button type="button" class="wb-btn icon ghost" data-copy-value="${escapeHtml(project.defaultUrl)}" data-copy-label="Adresse kopiert." aria-label="Adresse kopieren" title="Adresse kopieren"><i class="fa-regular fa-copy" aria-hidden="true"></i></button></div>`);
    if (!web) quick.push(`<p class="wb-hint wb-addr-warn">${escapeHtml(stack?.webServerName || "Der Webserver")} ist aus, die Adresse antwortet gerade nicht.</p>${stackAction("start") ? `<button type="button" class="wb-btn" data-stack-action="start" ${state.stackPending ? "disabled" : ""}>Dienste starten</button>` : ""}`);
  }
  const editor = state.capabilities?.editor.available;
  const terminal = state.capabilities?.terminal.available;
  quick.push(`<div class="wb-open-bar" role="group" aria-label="Öffnen in">
    <button type="button" data-project-action="editor" data-project-id="${project.id}" ${editor ? "" : "disabled"} title="${editor ? `In ${escapeHtml(editorName)} öffnen` : "Kein Editor gefunden"}"><i class="fa-solid fa-code" aria-hidden="true"></i><span>${escapeHtml(editor ? editorName : "Editor")}</span></button>
    <button type="button" data-project-action="terminal" data-project-id="${project.id}" ${terminal ? "" : "disabled"} title="Im Terminal öffnen"><i class="fa-solid fa-terminal" aria-hidden="true"></i><span>Terminal</span></button>
    <button type="button" data-project-action="folder" data-project-id="${project.id}" title="Im Ordner zeigen"><i class="fa-regular fa-folder-open" aria-hidden="true"></i><span>Ordner</span></button>
    <button type="button" data-copy-path="${project.id}" title="Pfad kopieren"><i class="fa-regular fa-copy" aria-hidden="true"></i><span>Pfad</span></button>
  </div>`);
  blocks.push(`<div class="wb-panel-quick">${quick.join("")}</div>`);

  const idleInstallers = (project.installers || []).filter((item) => item.runtime.status === "stopped");
  if (idleInstallers.length) blocks.push(dependencyNotice(project, idleInstallers));
  if (project.isSelf) blocks.push(panelBlock("Läuft", `<div class="wb-runbox running"><div class="wb-runbox-head"><span class="wb-status self"></span><strong>Diese DevHub-Instanz</strong><small>${escapeHtml(location.host)}</small></div><p class="wb-hint">DevHub bietet sich nicht selbst zum Starten an, weil es bereits läuft.</p></div>`));
  for (const launcher of [...(project.installers || []), ...project.launchers].filter((item) => item.runtime.status !== "stopped")) blocks.push(panelBlock(launcher.runtime.status === "error" ? "Abgebrochen" : "Läuft", runBox(launcher)));

  const top = topLaunchers(project);
  const preferred = top.find((launcher) => launcher.preferred) || top[0] || null;
  if (preferred?.runtime.status === "stopped") blocks.push(panelBlock("Starten", starterRow(preferred, true)));
  const scripts = scriptList(project, preferred);
  if (scripts) blocks.push(scripts);
  else if (!top.length && !project.isSelf) blocks.push(panelBlock("Starten", '<p class="wb-hint">Kein Starter erkannt. Editor, Terminal und Ordner stehen trotzdem bereit.</p>'));

  blocks.push(panelBlock("Git", gitLine(project)));
  blocks.push(`<p class="wb-facts"><span>${escapeHtml(project.technologies.join(" · "))}</span><span>${project.fileCount.toLocaleString("de-DE")} Dateien · zuletzt geändert ${escapeHtml(dateTime(project.modifiedAt))}</span></p>`);
  const presentation = projectState(project);
  const chipTone = { running: "run", error: "error", conflict: "error", changes: "dirty", ahead: "ahead", behind: "ahead" }[presentation.kind] || "quiet";
  const chips = [`<span class="lm-chip ${chipTone}"><i class="lm-chip-dot"></i>${escapeHtml(presentation.label)}</span>`,
    project.git ? `<span class="lm-chip"><i class="fa-solid fa-code-branch" aria-hidden="true"></i>${escapeHtml(project.git.branch || "detached")}</span>` : "",
    `<span class="lm-chip quiet"><i class="fa-regular fa-clock" aria-hidden="true"></i>${escapeHtml(shortAgo(project.modifiedAt))}</span>`].join("");
  const [head, ...rest] = blocks;
  // Wie auf den Bahnen: der Name groß, der Zusatz hinter dem Gedankenstrich darunter.
  const naming = launcher.naming(project);
  const description = project.descriptionAuto || !project.description ? (naming.title === project.name ? "" : naming.sub) : project.description;
  return `<div class="st-hero">
      <div class="st-bar">
        <button type="button" class="st-back" data-close-panel title="Zurück zur Übersicht"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i>Zurück<kbd>esc</kbd></button>
        <button type="button" class="wb-btn icon ghost ${favorite ? "on" : ""}" data-favorite="${project.id}" aria-pressed="${favorite}" aria-label="${favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}" title="${favorite ? "Aus Favoriten entfernen" : "Zu Favoriten hinzufügen"}">${favoriteIcon(favorite)}</button>
      </div>
      ${launcher.icon(project)}
      <header class="wb-panel-head"><div><h2>${escapeHtml(naming.title)}</h2><code>${escapeHtml(projectPath(project))}</code></div></header>
      ${description ? `<p class="wb-panel-desc">${escapeHtml(description)}</p>` : ""}
      <div class="lm-chips">${chips}</div>
      ${head}
      ${rest.at(-1)}
    </div>
    <div class="st-cols">${rest.slice(0, -1).join("")}</div>`;
}

// Die Projekt-Station: ein eigener Ort über der Übersicht, mit allem, was ein Projekt zeigt und kann.
function renderPanel() {
  const project = state.projects.find((item) => item.id === state.selectedProjectId);
  if (!project) state.panelOpen = false;
  const opening = elements.panel.hidden || elements.panel.dataset.projectId !== project?.id;
  elements.panel.hidden = !state.panelOpen;
  document.body.classList.toggle("station-open", state.panelOpen);
  if (!state.panelOpen) return;
  elements.panel.dataset.projectId = project.id;
  const html = projectPanelHtml(project);
  if (opening || elements.panel.__devhubHtml !== html) {
    const scroll = opening ? 0 : elements.panel.scrollTop;
    // Auf- und zugeklappte Bereiche bleiben beim Neuzeichnen so, wie der Nutzer sie verlassen hat.
    const expanded = new Map((opening ? [] : [...elements.panel.querySelectorAll("details[data-key]")]).map((details) => [details.dataset.key, details.open]));
    const focus = !opening && elements.panel.contains(document.activeElement) ? document.activeElement : null;
    elements.panel.__devhubHtml = html;
    elements.panel.innerHTML = html;
    elements.panel.querySelectorAll("details[data-key]:not([data-force-open])").forEach((details) => {
      if (expanded.has(details.dataset.key)) details.open = expanded.get(details.dataset.key);
    });
    if (focus) {
      // Bei neuer Ausgabe darf die Tastatur nicht aus der Station herausfallen.
      const replacement = [...elements.panel.querySelectorAll("button, a, summary")].find((node) =>
        node.isEqualNode(focus) && node.closest("details")?.dataset.key === focus.closest("details")?.dataset.key);
      (replacement || elements.panel.querySelector("[data-close-panel]"))?.focus({ preventScroll: true });
    }
    elements.panel.scrollTop = scroll;
  }
}

function renderRemote() {
  const github = state.github;
  const missing = github?.available && state.page === "projects" && !state.query && state.filter === "all"
    ? gitWorkspace.missingRepositories(github.repositories).sort((a, b) => new Date(b.pushedAt || 0) - new Date(a.pushedAt || 0))
    : [];
  elements.remote.hidden = !missing.length;
  if (!missing.length) return;
  const shown = missing.slice(0, 8);
  const html = `<header><strong>Auf GitHub, nicht im Workspace</strong><span>${missing.length} ${missing.length === 1 ? "Repository" : "Repositories"} von ${escapeHtml(github.account || "GitHub")}</span></header>
    <div class="wb-remote-list">${shown.map((repo) => `<span class="wb-remote-repo" title="${escapeHtml(repo.description || repo.nameWithOwner)}"><i class="fa-solid ${repo.isPrivate ? "fa-lock" : "fa-book"}" aria-hidden="true"></i><span>${escapeHtml(repo.name)}</span><button type="button" data-clone-repo="${escapeHtml(repo.nameWithOwner)}" data-clone-name="${escapeHtml(repo.name)}">Klonen</button></span>`).join("")}${missing.length > shown.length ? `<button type="button" class="wb-remote-more" data-github-more>${missing.length - shown.length} weitere</button>` : ""}</div>`;
  if (elements.remote.__devhubHtml !== html) { elements.remote.__devhubHtml = html; elements.remote.innerHTML = html; }
}

function renderGitPage() {
  gitWorkspace.render();
}

// Namen der Filter, wie sie am Reiter „Projekte“ stehen; „alle“ hat keinen.
const FILTER_NAMES = { attention: "Aufmerksamkeit", running: "Läuft", favorites: "Favoriten", recent: "Zuletzt geöffnet" };

const smallHeader = matchMedia("(max-width: 540px)");
smallHeader.addEventListener("change", renderWorkspaceNavigation);
function renderWorkspaceNavigation() {
  const gitActive = state.page === "git";
  document.body.classList.toggle("git-page-active", gitActive);
  elements.projectsPage.hidden = gitActive;
  elements.gitPage.hidden = !gitActive;
  document.querySelector("#sidebar-git-repositories").hidden = !gitActive;
  document.querySelectorAll("[data-page]").forEach((button) => {
    const active = button.dataset.page === "git" ? gitActive : !gitActive && button.dataset.filter === state.filter;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  // Der Reiter „Projekte“ steht für die ganze Seite, mit welchem Filter auch immer; welcher gilt, nennt sein Zusatz.
  const projectsTab = document.querySelector("#place-projects");
  projectsTab.classList.toggle("active", !gitActive);
  projectsTab.setAttribute("aria-pressed", String(!gitActive));
  document.querySelector("#place-filter").textContent = gitActive ? "" : FILTER_NAMES[state.filter] || "";
  const searchLabel = gitActive ? "Repositories durchsuchen" : "Projekte durchsuchen";
  document.querySelector("#workspace-search-label").textContent = searchLabel;
  elements.search.placeholder = gitActive && smallHeader.matches ? "Suche" : `${searchLabel} …`;
  document.querySelector("#workspace-primary-action").hidden = !gitActive;
}

function loadActiveGitSurface(force = false) {
  if (state.page === "git" && state.activeGitProjectId) gitWorkspace.load(state.activeGitProjectId, force);
}

function setWorkspacePage(page, projectId = null) {
  const nextPage = page === "git" ? "git" : "projects";
  if (projectId) gitWorkspace.selectRepository(projectId);
  state.page = nextPage;
  state.panelOpen = false;
  elements.search.value = nextPage === "git" ? state.gitQuery : state.query;
  history.replaceState(null, "", nextPage === "git" ? "#git" : location.pathname + location.search);
  render(false);
  loadActiveGitSurface();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openGitWorkspace(projectId) {
  setWorkspacePage("git", projectId);
}

// Die Station liegt über der aktuellen Seite. Beim Schließen bleiben Suchtext,
// Git-Auswahl und Scrollposition so erhalten, wie sie beim Öffnen waren.
function openProjectDetails(projectId) {
  if (!state.projects.some((project) => project.id === projectId)) return;
  state.selectedProjectId = projectId;
  state.panelOpen = true;
  localStorage.setItem("devhub_selected_project", projectId);
  render(false);
  elements.panel.querySelector("[data-close-panel]")?.focus({ preventScroll: true });
  loadMissingLogTails();
}

function closeProjectPanel() {
  const id = CSS.escape(state.selectedProjectId || "");
  state.panelOpen = false;
  render(false);
  const target = state.page === "git" ? document.querySelector("#palette-open")
    : launcher.isOpen ? document.querySelector(`#launcher [data-launch="${id}"]`) || document.querySelector("#launcher-input")
    : elements.grid.querySelector(`[data-project="${id}"]`) || elements.search;
  target?.focus({ preventScroll: true });
}

function renderStats() {
  const count = (filter) => state.projects.filter(filter).length;
  const running = count(projectIsRunning);
  const attention = count((project) => projectAttentionReasons(project).length > 0) + Number(stackNeedsAttention());
  const favorites = count((project) => state.favorites.has(project.id));
  renderRecentCount();
  elements.allCount.textContent = state.projects.length;
  elements.gitRepositoryCount.textContent = count((project) => project.git);
  elements.runningFilterCount.textContent = running;
  elements.attentionCount.textContent = attention;
  elements.favoriteCount.textContent = favorites || "";
  const counts = { running, favorites };
  for (const button of document.querySelectorAll("[data-quick-filter]")) {
    const key = button.dataset.quickFilter;
    button.setAttribute("aria-pressed", String(key === state.filter));
    if (key in counts) button.querySelector("b").textContent = counts[key];
  }
  // Ansichten ohne Inhalt verschwinden, die aktive Ansicht bleibt sichtbar.
  document.querySelector("#view-running").hidden = !running && state.filter !== "running";
  document.querySelector("#view-attention").hidden = !attention && state.filter !== "attention";
}

function renderFilterSelects() {
  const techCounts = new Map();
  state.projects.forEach((project) => project.technologies.forEach((technology) => techCounts.set(technology, (techCounts.get(technology) || 0) + 1)));
  const techOptions = '<option value="">Alle Technologien</option>' + [...techCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "de"))
    .map(([technology, total]) => `<option value="${escapeHtml(technology)}">${escapeHtml(technology)} · ${total}</option>`).join("");
  if (elements.techSelect.__devhubHtml !== techOptions) { elements.techSelect.__devhubHtml = techOptions; elements.techSelect.innerHTML = techOptions; }
  elements.techSelect.value = state.technology || "";
  elements.techSelect.classList.toggle("active", Boolean(state.technology));
  const categoryCounts = new Map();
  for (const project of state.projects) if (project.categoryPath) categoryCounts.set(project.categoryPath, (categoryCounts.get(project.categoryPath) || 0) + 1);
  const categories = [...categoryCounts.entries()].sort((a, b) => categoryLabel(a[0]).localeCompare(categoryLabel(b[0]), "de"));
  elements.categorySelectWrap.hidden = categories.length === 0;
  const categoryOptions = '<option value="">Alle Kategorien</option>' + categories.map(([categoryPath, total]) => `<option value="${escapeHtml(categoryPath)}">${escapeHtml(categoryLabel(categoryPath))} · ${total}</option>`).join("");
  if (elements.categorySelect.__devhubHtml !== categoryOptions) { elements.categorySelect.__devhubHtml = categoryOptions; elements.categorySelect.innerHTML = categoryOptions; }
  elements.categorySelect.value = state.category || "";
  elements.categorySelect.classList.toggle("active", Boolean(state.category));
}

function stackAction(id) {
  return state.stack?.actions?.find((action) => action.id === id) || null;
}

function hostList(urls) {
  const hosts = urls.map((url) => { try { return new URL(url).host; } catch { return url; } });
  if (hosts.length <= 2) return hosts.join(" und ");
  return `${hosts.slice(0, 2).join(", ")} und ${hosts.length - 2} weitere`;
}

// Projekte, deren Adresse der lokale Webserver ausliefert. Ist er aus, sind genau diese nicht erreichbar.
function stackNeedsAttention() {
  return Boolean(state.stack?.installed && !webOnline() && state.projects.some((project) => project.defaultUrl));
}

function stackDependentProjects() {
  return state.projects.filter((project) => project.defaultUrl);
}

function runningLaunchers() {
  return state.projects.flatMap((project) => project.launchers
    .filter((launcher) => launcher.runtime.status === "running")
    .map((launcher) => ({ project, launcher })));
}

function servicePanelHtml() {
  const stack = state.stack;
  if (!stack) return '<p class="wb-svc-note">Dienste werden geprüft …</p>';
  const running = runningLaunchers();
  const runningList = running.length ? `<div class="wb-svc-block"><span class="wb-label">Laufende Starter</span>${running.map(({ project, launcher }) => `<div class="wb-svc-route"><button type="button" data-open-details="${project.id}">${escapeHtml(project.name)}<small>${escapeHtml(launcher.name)}</small></button>${launcher.runtime.url ? `<a href="${escapeHtml(launcher.runtime.url)}" data-open-id="${project.id}" target="_blank" rel="noopener noreferrer">${escapeHtml(runtimePort(launcher) || "öffnen")} <i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i></a>` : ""}</div>`).join("")}</div>` : "";
  if (!stack.installed) {
    return `<div class="wb-svc-head"><i class="fa-solid fa-server" aria-hidden="true"></i><strong>Kein lokaler Stack</strong></div>
      <p class="wb-svc-note">DevHub hat weder Laragon noch Herd noch Valet gefunden. Projekte mit eigenem Starter laufen trotzdem.</p>${runningList}`;
  }
  const web = webOnline();
  const rows = [
    [stack.webServerName || "Webserver", web ? "läuft" : "aus", web],
    ["Datenbank", stack.database || "nicht aktiv", Boolean(stack.database)],
    ...(stack.mail ? [["Mail", "aktiv", true]] : []),
    [`${stack.name}-App`, stack.appRunning ? "geöffnet" : "geschlossen", stack.appRunning]
  ];
  const dependent = stackDependentProjects();
  const why = web
    ? (dependent.length ? `${dependent.length === 1 ? "Die lokale Adresse ist" : `Alle ${dependent.length} lokalen Adressen sind`} erreichbar.` : `${stack.webServerName || "Der Webserver"} läuft.`)
    : dependent.length ? `Ohne ${escapeHtml(stack.webServerName || "Webserver")} ${dependent.length === 1 ? "ist" : "sind"} ${escapeHtml(hostList(dependent.map((project) => project.defaultUrl)))} nicht erreichbar.`
    : "Kein Projekt braucht gerade den Webserver.";
  const toggle = stackAction(web ? "stop" : "start");
  const open = stackAction("open");
  const reload = stackAction("reload");
  const pending = state.stackPending;
  return `<div class="wb-svc-head"><i class="fa-solid fa-server" aria-hidden="true"></i><strong>${escapeHtml(stack.name)}</strong><small>${stack.sites ? `${stack.sites} ${stack.sites === 1 ? "Site" : "Sites"}${stack.tld ? ` unter .${escapeHtml(stack.tld)}` : ""}` : "keine Sites"}</small></div>
    <div class="wb-svc-list">${rows.map(([name, label, on]) => `<div class="wb-svc-row"><i class="wb-dot ${on ? "on" : ""}" aria-hidden="true"></i><span>${escapeHtml(name)}</span><small>${escapeHtml(label)}</small></div>`).join("")}</div>
    <p class="wb-svc-note">${why}</p>
    <div class="wb-svc-actions">
      ${toggle ? `<button type="button" class="wb-btn ${web ? "" : "primary"}" data-stack-action="${web ? "stop" : "start"}" title="${escapeHtml(toggle.description)}" ${pending ? "disabled" : ""}>${pending === "start" || pending === "stop" ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>' : ""}${web ? "Dienste stoppen" : "Dienste starten"}</button>` : ""}
      ${reload ? `<button type="button" class="wb-btn" data-stack-action="reload" title="${escapeHtml(reload.description)}" ${pending ? "disabled" : ""}>Neu starten</button>` : ""}
      ${open ? `<button type="button" class="wb-btn" data-stack-action="open" title="${escapeHtml(open.description)}" ${pending ? "disabled" : ""}>${escapeHtml(stack.name)} öffnen</button>` : ""}
    </div>${toggle?.description && !web ? `<p class="wb-svc-foot">${escapeHtml(toggle.description)}</p>` : ""}${runningList}`;
}

function renderServices() {
  const stack = state.stack;
  const web = webOnline();
  const tone = !stack ? "" : !stack.installed ? "none" : web ? "ok" : stackDependentProjects().length ? "warn" : "idle";
  elements.svcPill.dataset.tone = tone;
  elements.svcName.textContent = !stack ? "Dienste" : stack.installed ? stack.name : "Kein Stack";
  elements.svcState.textContent = !stack ? "werden geprüft" : !stack.installed ? "nur eigene Starter" : web ? "läuft" : `${stack.webServerName || "Webserver"} aus`;
  elements.svcPill.title = !stack ? "" : stack.installed ? `${stack.name}: ${web ? `${stack.webServerName} läuft` : `${stack.webServerName} ist aus`}` : "Kein lokaler Stack erkannt";
  if (!elements.svcPanel.hidden) {
    const html = servicePanelHtml();
    if (elements.svcPanel.__devhubHtml !== html) { elements.svcPanel.__devhubHtml = html; elements.svcPanel.innerHTML = html; }
  }
  renderAttention();
}

function renderAttention() {
  const stack = state.stack;
  const items = [];
  const dependent = stackDependentProjects();
  if (stackNeedsAttention() && state.page === "projects") {
    const start = stackAction("start");
    items.push(`<div class="wb-attention-item warn"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><p><b>${escapeHtml(stack.webServerName || "Der Webserver")} ist aus.</b> Deshalb ${dependent.length === 1 ? "ist" : "sind"} ${escapeHtml(hostList(dependent.map((project) => project.defaultUrl)))} gerade nicht erreichbar.</p>${start ? `<button type="button" class="wb-btn primary" data-stack-action="start" ${state.stackPending ? "disabled" : ""}>${state.stackPending === "start" ? '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i>' : ""}Dienste starten</button>` : ""}</div>`);
  }
  const failed = state.projects.flatMap((project) => project.launchers.filter((launcher) => launcher.runtime.status === "error").map((launcher) => ({ project, launcher })));
  if (failed.length) {
    const first = failed[0];
    items.push(`<div class="wb-attention-item danger"><i class="fa-solid fa-circle-exclamation" aria-hidden="true"></i><p><b>${failed.length === 1 ? "Ein Starter ist" : `${failed.length} Starter sind`} abgebrochen.</b> ${escapeHtml(first.project.name)} · ${escapeHtml(first.launcher.name)}${first.launcher.runtime.message ? `: ${escapeHtml(first.launcher.runtime.message)}` : ""}</p><button type="button" class="wb-btn" data-log="${first.launcher.id}">Log ansehen</button></div>`);
  }
  const html = items.join("");
  if (elements.attention.__devhubHtml !== html) { elements.attention.__devhubHtml = html; elements.attention.innerHTML = html; }
  elements.attention.hidden = !items.length;
}

function setServicePanel(open) {
  elements.svcPanel.hidden = !open;
  elements.svcPill.setAttribute("aria-expanded", String(open));
  if (open) { elements.svcPanel.__devhubHtml = null; renderServices(); }
}

const cardTemplate = document.createElement("template");

// Projekte ohne Kategorieordner liegen direkt im Workspace und bekommen eine eigene Sammelgruppe am Ende.
const UNCATEGORIZED_GROUP = "\u0000root";

function projectGroups(projects) {
  const groups = new Map();
  for (const project of projects) {
    const key = project.categoryPath || UNCATEGORIZED_GROUP;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(project);
  }
  return [...groups.entries()]
    .map(([key, items]) => ({ key, label: key === UNCATEGORIZED_GROUP ? "Ohne Kategorie" : categoryLabel(key), items }))
    .sort((a, b) => Number(a.key === UNCATEGORIZED_GROUP) - Number(b.key === UNCATEGORIZED_GROUP) || a.label.localeCompare(b.label, "de"));
}

// Die Gruppe trägt dieselbe farbige Pille wie auf den Bahnen.
function groupHeading(group, tone) {
  const filterable = group.key !== UNCATEGORIZED_GROUP;
  const title = filterable ? `Nur „${group.label}“ anzeigen` : "Projekte direkt im Workspace";
  return `<div class="group-heading tone-${tone}" ${filterable ? `data-group-filter="${escapeHtml(group.key)}"` : ""} title="${escapeHtml(title)}" role="${filterable ? "button" : "presentation"}" ${filterable ? 'tabindex="0"' : ""}>
    <span class="launcher-label"><span>${escapeHtml(group.label)}</span><small>${group.items.length}</small></span>
  </div>`;
}

function gridEntries(projects, words) {
  const entries = [];
  if (state.group !== "category") {
    const marks = state.sort === "modified";
    let last = null;
    for (const project of projects) {
      const mark = marks ? listMark(project) : null;
      if (mark && mark !== last) entries.push({ key: `mark:${mark}`, html: `<div class="list-mark"><i></i><span>${escapeHtml(mark)}</span></div>` });
      last = mark;
      entries.push({ key: `project:${project.id}`, html: projectRow(project, words) });
    }
    return entries;
  }
  projectGroups(projects).forEach((group, index) => {
    entries.push({ key: `group:${group.key}`, html: groupHeading(group, categoryTones[index % categoryTones.length]) });
    for (const project of group.items) entries.push({ key: `project:${project.id}`, html: projectRow(project, words) });
  });
  return entries;
}

function syncProjectGrid(projects, words) {
  const grid = elements.grid;
  const existing = new Map();
  for (const child of grid.children) {
    if (child.dataset.gridKey) existing.set(child.dataset.gridKey, child);
  }
  const desired = [];
  for (const { key, html } of gridEntries(projects, words)) {
    const current = existing.get(key);
    existing.delete(key);
    if (current && current.__devhubHtml === html) {
      desired.push(current);
      continue;
    }
    cardTemplate.innerHTML = html;
    const fresh = cardTemplate.content.firstElementChild;
    fresh.remove();
    fresh.dataset.gridKey = key;
    fresh.__devhubHtml = html;
    if (current) {
      fresh.classList.add("card-refresh");
      current.replaceWith(fresh);
    }
    desired.push(fresh);
  }
  for (const stale of existing.values()) stale.remove();
  let cursor = grid.firstElementChild;
  for (const node of desired) {
    if (node === cursor) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    if (node.isConnected) node.classList.add("card-refresh");
    grid.insertBefore(node, cursor);
  }
}

// Die Suche wandert in der Liste auf den Planeten und sonst zurück in die Kopfzeile.
const searchLabel = document.querySelector("#search").closest(".global-search");
const searchHome = searchLabel.nextElementSibling;
const listSlot = document.querySelector("#list-search-slot");
function placeSearch(list) {
  if (list === (searchLabel.parentElement === listSlot)) return;
  const focused = document.activeElement === searchLabel.querySelector("input");
  if (list) listSlot.append(searchLabel); else searchHome.before(searchLabel);
  if (focused) searchLabel.querySelector("input").focus({ preventScroll: true });
}

// Setzt jede Zeile der Liste an die Bahn: --x ist die Stelle, an der die Bahn auf Höhe der Zeile verläuft.
// Beim Scrollen wandern die Zeilen an der Bahn entlang. In schmalen Fenstern steht die Liste gerade.
const listScroller = document.querySelector("#project-split");
const listOrbit = document.querySelector(".list-orbit");
let listFrame = 0;
function layoutList() {
  listFrame = 0;
  if (!document.body.classList.contains("list-open")) return;
  const wide = innerWidth >= 1181;
  const { cx, cy, r } = planetGeometry();
  const arc = (radius, y) => Math.abs(y - cy) < radius ? cx + Math.sqrt(radius * radius - (y - cy) * (y - cy)) : 0;
  const reach = (radius, top, bottom) => Math.max(arc(radius, top), arc(radius, bottom), top < cy && bottom > cy ? cx + radius : 0);
  const nodes = [...elements.grid.parentElement.children].filter((node) => node !== elements.grid && !node.hidden).concat([...elements.grid.children]);
  const rects = nodes.map((node) => node.getBoundingClientRect());
  nodes.forEach((node, index) => {
    // Der Knoten eines Zeitabschnitts sitzt auf der Bahn, auf Höhe der Zeile darunter.
    const mark = node.classList.contains("list-mark");
    if (mark) { rects[index] = { top: rects[index].top + 24, bottom: rects[index].top + 24 }; }
    const radius = mark ? r + 50 : r + 72;
    const x = wide ? Math.max(24, Math.round(reach(radius, rects[index].top, rects[index].bottom))) : 0;
    node.style.setProperty("--x", `${x}px`);
    // --o: Abstand von der Zeile zurück zur Bahn, für Knoten und Leine des gewählten Projekts.
    if (node.classList.contains("focus")) node.style.setProperty("--o", `${Math.max(0, x - Math.round(arc(r + 50, (rects[index].top + rects[index].bottom) / 2)))}px`);
  });
  const orbit = r + 50;
  Object.assign(listOrbit.style, { left: `${cx - orbit}px`, top: `${cy - orbit}px`, width: `${orbit * 2}px`, height: `${orbit * 2}px` });
}
const queueListLayout = () => { if (!listFrame) listFrame = requestAnimationFrame(layoutList); };
listScroller.addEventListener("scroll", queueListLayout, { passive: true });
addEventListener("resize", queueListLayout);

function focusListRow(projectId) {
  if (state.listFocus !== projectId) { state.listFocus = projectId; render(false); }
  const row = elements.grid.querySelector(`[data-project="${CSS.escape(projectId)}"]`);
  row?.scrollIntoView({ block: "nearest" });
  row?.focus({ preventScroll: true });
  queueListLayout();
}

// Nur die sichtbare Liste aufbauen. Der Startbildschirm und die Git-Zentrale
// brauchen bei Live-Aktualisierungen keine zweite Kopie aller Projektzeilen.
function renderProjectList() {
  const words = searchWords(state.query);
  const projects = getVisibleProjects(words);
  const filtered = Boolean(state.query.trim() || state.technology || state.category || state.filter !== "all");
  elements.resultCount.textContent = projects.length;
  elements.resultTotal.textContent = state.projects.length;
  elements.resultCount.closest(".result-label").hidden = !filtered;
  elements.resetFilters.hidden = !filtered;
  if (!projects.some((project) => project.id === state.listFocus)) state.listFocus = projects[0]?.id ?? null;
  document.querySelectorAll("#list-sorts [data-sort]").forEach((button) => { const active = button.dataset.sort === state.sort; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
  elements.grid.classList.toggle("grouped", state.group === "category");
  elements.groupToggle.classList.toggle("active", state.group === "category");
  elements.groupToggle.setAttribute("aria-pressed", String(state.group === "category"));
  syncProjectGrid(projects, words);
  elements.grid.hidden = projects.length === 0;
  elements.empty.hidden = projects.length !== 0;
  const noWorkspaceProjects = state.projects.length === 0;
  elements.emptyTitle.textContent = noWorkspaceProjects ? "Keine Projektordner erkannt" : "Keine passenden Projekte";
  elements.emptyMessage.textContent = noWorkspaceProjects ? "Wähle den Ordner aus, der deine Projekt- oder Kategorieordner enthält, oder prüfe die Leserechte." : "Ändere Suche, Ansicht, Kategorie oder Technologie-Filter.";
  elements.emptyAction.textContent = noWorkspaceProjects ? "Workspace auswählen" : "Filter zurücksetzen";
  renderFilterSelects();
  renderRemote();
}

function render(preserveFocus = true) {
  const activeElement = document.activeElement;
  const focusedRow = preserveFocus && elements.grid.contains(activeElement) ? activeElement.closest("[data-project]") : null;
  const focusKey = preserveFocus ? activeElement?.dataset?.focusKey : null;
  const focusSelection = focusKey && typeof activeElement.selectionStart === "number"
    ? [activeElement.selectionStart, activeElement.selectionEnd, activeElement.selectionDirection || "none"]
    : null;
  // Eine umbenannte oder verschobene Kategorie darf die Liste nicht dauerhaft leer filtern.
  if (state.category && state.projects.length && !state.projects.some((project) => project.categoryPath === state.category)) {
    state.category = null;
    localStorage.removeItem("devhub_category");
  }
  if (state.technology && !state.projects.some((project) => project.technologies.includes(state.technology))) state.technology = null;
  const list = !state.launcher && state.page === "projects";
  document.body.classList.toggle("list-open", list);
  placeSearch(list);
  if (list) renderProjectList();
  renderStats();
  palette.refresh();
  renderServices();
  renderPanel();
  renderGitPage();
  renderWorkspaceNavigation();
  document.querySelectorAll("[data-view]").forEach((button) => { const active = (button.dataset.view === "launcher") === state.launcher; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
  const orbit = state.launcher && state.page === "projects";
  if (orbit !== launcher.isOpen) { if (orbit) launcher.open(); else launcher.close(); }
  // Bahnen und Liste stehen um den Planeten, alles andere liegt vor dem zurückgenommenen Himmel.
  launcher.place(state.panelOpen ? "work" : orbit ? "orbit" : list ? "read" : gitWorkspace.place(), state.panelOpen);
  layoutList();
  if (launcher.isOpen) launcher.render();
  // Live-Updates können die Zeile ersetzen oder verschieben. Dieselbe Aktion bleibt erreichbar.
  if (list && focusedRow && document.activeElement !== activeElement) {
    const row = elements.grid.querySelector(`[data-project="${CSS.escape(focusedRow.dataset.project)}"]`);
    const target = row && focusedRow !== activeElement && [...row.querySelectorAll("a, button:enabled")].find((button) =>
      button.className === activeElement.className && Object.keys(activeElement.dataset).every((key) => button.dataset[key] === activeElement.dataset[key]));
    (target || row || elements.search).focus({ preventScroll: true });
  }
  if (focusKey) {
    const target = document.querySelector(`[data-focus-key="${CSS.escape(focusKey)}"]`);
    if (target) {
      target.focus({ preventScroll: true });
      if (focusSelection && typeof target.setSelectionRange === "function") {
        try { target.setSelectionRange(focusSelection[0], focusSelection[1], focusSelection[2]); } catch { /* Elementtyp ohne Auswahl */ }
      }
    }
  }
}

function toast(message, type = "success") {
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.textContent = message;
  if (type === "error") node.setAttribute("role", "alert");
  elements.toastRegion.append(node);
  setTimeout(() => node.remove(), type === "error" ? 6500 : 3800);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.method && options.method !== "GET" ? { "X-DevHub-Token": state.token } : {}), ...(options.headers || {}) } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

async function bootstrap() {
  try {
    const data = await api("/api/bootstrap");
    Object.assign(state, { token: data.token, projects: data.projects, stack: data.stack, capabilities: data.capabilities });
    setWorkspaceRoot(data.root);
    elements.workspaceBrowse.hidden = !data.capabilities.folderPicker;
    elements.sort.value = state.sort;
    render(false);
    loadActiveGitSurface();
    setTimeout(connectEvents, 1000);
    setTimeout(loadGithubRepositories, 1500);
    // Dienste (Webserver, Datenbank) nur abfragen, solange DevHub sichtbar ist; der Server startet dafür jedes Mal tasklist.
    setInterval(() => { if (!document.hidden) refreshStack(); }, 8000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshStack(); });
  } catch (error) {
    elements.scanStatus.textContent = "Verbindung fehlgeschlagen";
    toast(error.message, "error");
  }
}

async function rescan() {
  elements.rescan.classList.add("loading"); elements.rescan.disabled = true; elements.rescan.setAttribute("aria-busy", "true");
  elements.scanStatus.textContent = `${state.root} wird analysiert …`;
  try {
    const data = await api("/api/rescan", { method: "POST" });
    state.projects = data.projects;
    render(false);
    loadActiveGitSurface(true);
    elements.scanStatus.textContent = "Gerade aktualisiert";
    toast(`${state.projects.length} Projekte neu eingelesen.`);
  } catch (error) { elements.scanStatus.textContent = "Einlesen fehlgeschlagen"; toast(error.message, "error"); }
  finally { elements.rescan.classList.remove("loading"); elements.rescan.disabled = false; elements.rescan.removeAttribute("aria-busy"); }
}

function openWorkspaceSettings() {
  elements.workspaceInput.value = state.root;
  elements.workspaceDialog.showModal();
  setTimeout(() => { elements.workspaceInput.focus(); elements.workspaceInput.select(); }, 0);
}

async function pickWorkspace() {
  elements.workspaceBrowse.disabled = true;
  elements.workspaceBrowse.textContent = "Auswahl läuft …";
  try {
    const data = await api("/api/settings/workspace/pick", { method: "POST" });
    if (data.root) elements.workspaceInput.value = data.root;
  } catch (error) {
    toast(error.message, "error");
  } finally {
    elements.workspaceBrowse.disabled = false;
    elements.workspaceBrowse.textContent = "Ordner wählen";
  }
}

async function saveWorkspace(event) {
  event.preventDefault();
  const root = elements.workspaceInput.value.trim();
  if (!root || root === state.root) {
    elements.workspaceDialog.close();
    return;
  }
  elements.workspaceSave.disabled = true;
  elements.workspaceSave.textContent = "Workspace wird eingelesen …";
  try {
    const data = await api("/api/settings/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ root })
    });
    setWorkspaceRoot(data.root);
    state.projects = data.projects;
    state.activeGitProjectId = null;
    state.selectedProjectId = null;
    state.panelOpen = false;
    elements.workspaceDialog.close();
    render(false);
    loadActiveGitSurface();
    elements.scanStatus.textContent = "Workspace aktualisiert";
    toast(`Workspace gewechselt: ${data.root}`);
  } catch (error) {
    toast(error.message, "error");
    elements.workspaceInput.focus();
  } finally {
    elements.workspaceSave.disabled = false;
    elements.workspaceSave.textContent = "Speichern & einlesen";
  }
}

async function refreshStack() {
  try {
    const before = webOnline();
    state.stack = (await api("/api/stack/status")).stack;
    if (before !== webOnline()) render(); else renderServices();
  } catch { /* next poll retries */ }
}

function webOnline() {
  return Boolean(state.stack?.webServer);
}

async function runStackAction(action) {
  if (state.stackPending) return;
  state.stackPending = action;
  renderServices();
  try {
    const data = await api(`/api/stack/${action}`, { method: "POST" });
    state.stack = data.stack;
    toast(data.message);
    if (action === "reload") setTimeout(rescan, 1100);
    if (action === "start" || action === "stop") setTimeout(refreshStack, 2500);
  } catch (error) { toast(error.message, "error"); }
  finally { state.stackPending = null; render(); }
}

async function runProjectAction(projectId, action) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) return;
  try {
    const data = await api(`/api/projects/${projectId}/${action}`, { method: "POST" });
    markRecent(projectId); toast(data.message);
  } catch (error) { toast(error.message, "error"); }
}

async function runLauncher(id, action) {
  const found = findLauncher(id);
  if (!found) return;
  const oldStatus = found.launcher.runtime.status;
  found.launcher.runtime.status = action === "stop" ? "stopping" : "starting";
  markRecent(found.project.id); render();
  try {
    const data = await api(`/api/launchers/${id}/${action}`, { method: "POST" });
    found.launcher.runtime = data.runtime;
    toast(action === "stop" ? `${found.launcher.name} wird gestoppt.` : action === "restart" ? `${found.launcher.name} wurde neu gestartet.` : `${found.launcher.name} gestartet.`);
  } catch (error) { found.launcher.runtime.status = oldStatus === "running" ? "running" : "error"; found.launcher.runtime.message = error.message; toast(error.message, "error"); }
  render();
}

// Startet alle offenen Installationen eines Projekts, etwa npm install und composer install, nebeneinander.
function installDependencies(projectId) {
  const project = state.projects.find((item) => item.id === projectId);
  for (const installer of (project?.installers || []).filter((item) => item.runtime.status === "stopped")) runLauncher(installer.id, "start");
}

// Läuft eine Aufgabe im geöffneten Projekt, zählt die Laufzeit im Detailbereich auch ohne neue Ausgabe weiter.
setInterval(() => {
  if (document.hidden || !state.panelOpen) return;
  const project = state.projects.find((item) => item.id === state.selectedProjectId);
  if (project?.tasks?.some((task) => task.runtime.status === "running")) schedulePanelRender();
}, 1000);

function updateRuntime(launcherId, runtime) {
  const found = findLauncher(launcherId);
  if (!found) return;
  const wasBusy = busyStatuses.includes(found.launcher.runtime.status);
  found.launcher.runtime = runtime;
  if (found.launcher.kind === "install" && wasBusy) {
    if (runtime.status === "stopped") toast(`${found.launcher.command} für ${found.project.name} abgeschlossen.`);
    if (runtime.status === "error") toast(`${found.launcher.command} für ${found.project.name} ist fehlgeschlagen. Details stehen im Log.`, "error");
  }
  if (found.project.tasks?.includes(found.launcher) && wasBusy) {
    const run = taskLastRun(found.launcher);
    const duration = run?.startedAt ? ` in ${formatDuration(new Date(run.finishedAt) - new Date(run.startedAt))}` : "";
    if (run?.outcome === "success") toast(`${found.launcher.name} für ${found.project.name} fertig${duration}.`);
    if (run?.outcome === "failed") toast(`${found.launcher.name} für ${found.project.name} ist fehlgeschlagen. Details stehen im Log.`, "error");
  }
  render();
  logViewer.update(launcherId, runtime);
}

function connectEvents() {
  const events = new EventSource("/api/events");
  events.addEventListener("runtime", (event) => { const data = JSON.parse(event.data); updateRuntime(data.launcherId, data.runtime); });
  events.addEventListener("log", (event) => {
    const data = JSON.parse(event.data);
    logViewer.append(data.launcherId, data.entry);
    rememberLogLine(data.launcherId, data.entry);
  });
  events.addEventListener("projects", (event) => {
    state.projects = JSON.parse(event.data).projects;
    render();
    loadActiveGitSurface(true);
    elements.scanStatus.textContent = "Automatisch aktualisiert";
  });
  events.addEventListener("git-progress", (event) => gitWorkspace.progress(JSON.parse(event.data)));
  events.addEventListener("git-fetch-all", (event) => gitWorkspace.fetchAllProgress(JSON.parse(event.data)));
  events.addEventListener("workspace", (event) => { const data = JSON.parse(event.data); setWorkspaceRoot(data.root); state.projects = data.projects; render(false); });
  events.onopen = () => { elements.scanStatus.textContent = "Live verbunden"; };
  events.onerror = () => { elements.scanStatus.textContent = "Live-Verbindung wird wiederhergestellt …"; };
}

const logViewer = createLogViewer({ api, findLauncher, runLauncher, statusLabels, escapeHtml, toast });
const openLogs = (id) => logViewer.open(id);

function resetFilters() {
  state.filter = "all"; state.technology = null; state.query = ""; elements.search.value = "";
  state.listFocus = null;
  listScroller.scrollTop = 0;
  state.category = null; localStorage.removeItem("devhub_category");
  document.querySelectorAll(".side-link").forEach((button) => { const active = button.dataset.filter === "all"; button.classList.toggle("active", active); button.setAttribute("aria-pressed", String(active)); });
  render(false);
}

function setViewFilter(filter) {
  state.filter = filter;
  state.listFocus = null;
  listScroller.scrollTop = 0;
  state.page = "projects";
  state.panelOpen = false;
  elements.search.value = state.query;
  history.replaceState(null, "", location.pathname + location.search);
  render(false);
}

function copyToClipboard(value, successMessage) {
  navigator.clipboard.writeText(value).then(() => toast(successMessage)).catch(() => toast("Kopieren war nicht möglich.", "error"));
}

function toggleFavorite(id) {
  if (state.favorites.has(id)) state.favorites.delete(id);
  else state.favorites.add(id);
  localStorage.setItem("devhub_favorites", JSON.stringify([...state.favorites]));
  render();
}

function handleProjectInteraction(event) {
  const gitWorkspaceLink = event.target.closest("[data-open-git-workspace]");
  if (gitWorkspaceLink) { openGitWorkspace(gitWorkspaceLink.dataset.openGitWorkspace); return; }
  const details = event.target.closest("[data-open-details]");
  if (details) { openProjectDetails(details.dataset.openDetails); return; }
  if (event.target.closest("[data-close-panel]")) { closeProjectPanel(); return; }
  const favorite = event.target.closest("[data-favorite]");
  if (favorite) { toggleFavorite(favorite.dataset.favorite); return; }
  const launcherAction = event.target.closest("[data-launcher-action]");
  if (launcherAction?.dataset.id) { runLauncher(launcherAction.dataset.id, launcherAction.dataset.launcherAction); return; }
  const projectAction = event.target.closest("[data-project-action]");
  if (projectAction) { runProjectAction(projectAction.dataset.projectId, projectAction.dataset.projectAction); return; }
  const log = event.target.closest("[data-log]"); if (log) { openLogs(log.dataset.log); return; }
  const installAll = event.target.closest("[data-install-all]");
  if (installAll) { installDependencies(installAll.dataset.installAll); return; }
  const copy = event.target.closest("[data-copy-path]");
  if (copy) { const project = state.projects.find((item) => item.id === copy.dataset.copyPath); if (project) copyToClipboard(projectPath(project), "Projektpfad kopiert."); return; }
  const copyValue = event.target.closest("[data-copy-value]");
  if (copyValue) { copyToClipboard(copyValue.dataset.copyValue, copyValue.dataset.copyLabel || "Kopiert."); return; }
  const clone = event.target.closest("[data-clone-repo]");
  if (clone) { gitWorkspace.openGithubClone(clone.dataset.cloneRepo, clone.dataset.cloneName); return; }
  if (event.target.closest("[data-github-more]")) { palette.open("GitHub"); return; }
  const opened = event.target.closest("[data-open-id]"); if (opened) { markRecent(opened.dataset.openId); return; }
  if (event.target.closest("a, button, input, select, textarea, summary")) return;
  const card = event.target.closest("[data-project]");
  if (!card) return;
  focusListRow(card.dataset.project);
}

elements.grid.addEventListener("click", (event) => {
  const heading = event.target.closest("[data-group-filter]");
  if (heading) { setCategoryFilter(state.category === heading.dataset.groupFilter ? null : heading.dataset.groupFilter); return; }
  handleProjectInteraction(event);
});
elements.gitPage.addEventListener("click", (event) => {
  if (event.target.closest("[data-rescan-workspace]")) { rescan(); return; }
  handleProjectInteraction(event);
});
elements.grid.addEventListener("keydown", (event) => {
  const heading = event.target.closest("[data-group-filter]");
  if (heading && event.target === heading && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    setCategoryFilter(state.category === heading.dataset.groupFilter ? null : heading.dataset.groupFilter);
    return;
  }
  const card = event.target.closest("[data-project]");
  if (card && event.target === card && (event.key === "Enter" || event.key === " ")) {
    event.preventDefault();
    // In der Liste löst die Eingabetaste die Hauptaktion des gewählten Projekts aus.
    const primary = card.classList.contains("wb-row") ? card.querySelector(".wb-row-act .wb-btn.primary") : null;
    if (primary) primary.click();
    else if (card.classList.contains("wb-row") && !card.classList.contains("focus")) focusListRow(card.dataset.project);
    else openProjectDetails(card.dataset.project);
    return;
  }
  // Pfeiltasten wandern durch die Zeilen und nehmen den Detailbereich mit.
  if (card && event.target === card && ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
    const rows = [...elements.grid.querySelectorAll("[data-project]")];
    if (["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    const next = rows[rows.indexOf(card) + (event.key === "ArrowDown" ? 1 : -1)];
    if (next) { event.preventDefault(); focusListRow(next.dataset.project); }
  }
});
elements.grid.addEventListener("dblclick", (event) => {
  const row = event.target.closest(".wb-row");
  if (row && !event.target.closest("a, button")) openProjectDetails(row.dataset.project);
});
document.querySelector("#list-sorts").addEventListener("click", (event) => {
  const button = event.target.closest("[data-sort]"); if (!button) return;
  state.sort = button.dataset.sort; elements.sort.value = state.sort; localStorage.setItem("devhub_sort", state.sort);
  listScroller.scrollTop = 0;
  render(false);
});
elements.panel.addEventListener("click", handleProjectInteraction);
elements.remote.addEventListener("click", handleProjectInteraction);
elements.attention.addEventListener("click", handleProjectInteraction);

document.querySelector("#view-filters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-page]"); if (!button) return;
  if (button.dataset.filter) setViewFilter(button.dataset.filter);
  else setWorkspacePage(button.dataset.page);
});
elements.techSelect.addEventListener("change", () => { state.technology = elements.techSelect.value || null; render(false); });
elements.categorySelect.addEventListener("change", () => setCategoryFilter(elements.categorySelect.value || null));
elements.resetFilters.addEventListener("click", resetFilters);
elements.search.addEventListener("input", () => {
  if (state.page === "git") state.gitQuery = elements.search.value;
  else {
    state.query = elements.search.value;
    state.listFocus = null;
    listScroller.scrollTop = 0;
  }
  render(false);
});
elements.search.addEventListener("keydown", (event) => {
  if (state.page !== "projects" || event.isComposing || !state.listFocus) return;
  if (event.key === "ArrowDown" || event.key === "Enter") {
    event.preventDefault();
    focusListRow(state.listFocus);
  }
});
elements.sort.addEventListener("change", () => { state.sort = elements.sort.value; localStorage.setItem("devhub_sort", state.sort); render(false); });
document.querySelector(".view-switch").addEventListener("click", (event) => {
  const button = event.target.closest("[data-view]");
  if (!button) return;
  setLauncher(button.dataset.view === "launcher");
});
document.querySelector("#launcher-quick").addEventListener("click", (event) => {
  const button = event.target.closest("[data-quick-filter]");
  if (!button) return;
  const filter = button.dataset.quickFilter;
  setViewFilter(state.filter === filter ? "all" : filter);
});
elements.groupToggle.addEventListener("click", () => { state.group = state.group === "category" ? "none" : "category"; localStorage.setItem("devhub_group", state.group); render(false); });
elements.rescan.addEventListener("click", rescan); elements.emptyAction.addEventListener("click", () => state.projects.length ? resetFilters() : openWorkspaceSettings());
elements.workspaceSettings.addEventListener("click", openWorkspaceSettings);
document.querySelector("#workspace-primary-action").addEventListener("click", () => {
  if (state.page === "git") gitWorkspace.openAddRepository();
  else openWorkspaceSettings();
});
elements.workspaceBrowse.addEventListener("click", pickWorkspace);
elements.workspaceForm.addEventListener("submit", saveWorkspace);
document.querySelector("#workspace-close").addEventListener("click", () => elements.workspaceDialog.close());
document.querySelector("#workspace-cancel").addEventListener("click", () => elements.workspaceDialog.close());
elements.workspaceDialog.addEventListener("click", (event) => { if (event.target === elements.workspaceDialog) elements.workspaceDialog.close(); });
elements.svcPill.addEventListener("click", () => setServicePanel(elements.svcPanel.hidden));
document.addEventListener("click", (event) => {
  const stackButton = event.target.closest("[data-stack-action]");
  if (stackButton && !stackButton.disabled) { runStackAction(stackButton.dataset.stackAction); return; }
  // Die Dienste stehen im Workspace-Menü; sie schließen mit ihm (setHeaderMenu), nicht bei jedem Klick daneben.
  if (!elements.svcPanel.hidden && !hubMore.contains(event.target)) setServicePanel(false);
  for (const entry of headerMenus) if (!entry.menu.hidden && !entry.menu.contains(event.target) && !entry.button.contains(event.target)) setHeaderMenu(entry, false);
});

// ───── Aufklappmenüs der Kopfzeile ─────
// Zwei Menüs: die Filter am Reiter „Projekte“ und das Workspace-Menü (Workspace, lokale Dienste, Hintergrund).
// Es ist höchstens eines offen; ein Klick daneben, Escape oder eine Wahl darin schließt es.
const hubMore = document.querySelector("#hub-more");
const headerMenus = [
  { button: document.querySelector("#filter-open"), menu: document.querySelector("#filter-menu") },
  // Mit dem Workspace-Menü klappen die lokalen Dienste auf: ihr Zustand ist das, was man dort am häufigsten sucht.
  { button: document.querySelector("#hub-menu-open"), menu: document.querySelector("#hub-menu"), onToggle: setServicePanel }
];
const menuRows = (entry) => [...entry.menu.querySelectorAll("button:not([disabled]), a[href]")].filter((row) => row.offsetParent);
function setHeaderMenu(entry, open) {
  if (entry.menu.hidden === !open) return;
  entry.menu.hidden = !open;
  entry.button.setAttribute("aria-expanded", String(open));
  entry.onToggle?.(open);
}
for (const entry of headerMenus) {
  entry.button.addEventListener("click", (event) => {
    const open = entry.menu.hidden;
    for (const other of headerMenus) setHeaderMenu(other, other === entry && open);
    // Mit der Tastatur geöffnet, steht der Fokus gleich auf der ersten Zeile.
    if (open && event.detail === 0) menuRows(entry)[0]?.focus();
  });
  entry.menu.addEventListener("click", (event) => {
    if (event.target.closest("[data-page], [data-closes-menu], [data-open-details]")) setHeaderMenu(entry, false);
  });
  entry.menu.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = menuRows(entry);
    if (!rows.length) return;
    event.preventDefault();
    const at = rows.indexOf(document.activeElement);
    rows[(at + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length].focus();
  });
}
elements.svcPanel.addEventListener("click", (event) => {
  const details = event.target.closest("[data-open-details]");
  if (details) { setServicePanel(false); openProjectDetails(details.dataset.openDetails); return; }
  const opened = event.target.closest("[data-open-id]");
  if (opened) markRecent(opened.dataset.openId);
});
document.addEventListener("keydown", (event) => {
  const openMenu = headerMenus.find((entry) => !entry.menu.hidden);
  if (event.key === "Escape" && openMenu && !document.querySelector("dialog[open]")) { setHeaderMenu(openMenu, false); openMenu.button.focus(); return; }
  if (document.querySelector("dialog[open]")) return;
  if (event.key === "Escape" && !elements.svcPanel.hidden) { setServicePanel(false); elements.svcPill.focus(); return; }
  if (event.key === "Escape" && !elements.panel.hidden) { closeProjectPanel(); return; }
  if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === "k") { event.preventDefault(); palette.open(); return; }
  if (!state.panelOpen && event.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) { event.preventDefault(); (launcher.isOpen ? document.querySelector("#launcher-input") : elements.search).focus(); }
});

const gitWorkspace = createGitWorkspace({ root: elements.gitPage, state, api, renderApp: () => render(false), renderPatch, escapeHtml, toast, projectAction: runProjectAction, rescan,
  projectIcon: (project) => launcher.icon(project, ""),
  projectTitle: (project) => launcher.naming(project).title,
  setPlace: (name) => { if (state.page === "git" && !state.panelOpen) launcher.place(name, false); } });

// Einträge der Befehlspalette: zuerst Projekte mit ihren häufigsten Aktionen, dann allgemeine Befehle,
// zuletzt Repositories aus dem GitHub-Konto, die noch nicht im Workspace liegen.
function paletteItems() {
  const items = [];
  const editorName = state.capabilities?.editor.name || "Editor";
  for (const project of state.projects) {
    const keywords = projectKeywords(project);
    const url = browserUrl(project);
    const openEditor = state.capabilities?.editor.available ? () => runProjectAction(project.id, "editor") : null;
    const openBrowser = url ? () => { markRecent(project.id); window.open(url, "_blank", "noopener"); } : null;
    const favorite = state.favorites.has(project.id);
    const running = projectIsRunning(project);
    const rank = Number(running) * 3 + Number(favorite) * 2 + Math.max(0, 16 - recentIndex(project)) / 4;
    const base = { group: "Aktionen", projectId: project.id, keywords, editor: openEditor, browser: openBrowser, rank };
    items.push({ ...base, group: "Projekte", project, favorite, running, label: project.name,
      hint: running ? projectState(project).label : project.relativePath, run: () => openProjectDetails(project.id) });
    const starters = topLaunchers(project);
    for (const launcher of starters) {
      if (launcher.runtime.status === "stopping") continue;
      const running = ["starting", "running"].includes(launcher.runtime.status);
      const single = starters.length === 1;
      items.push({ ...base, icon: running ? "stop" : "play", label: `${project.name}${single ? "" : ` · ${launcher.name}`} ${running ? "stoppen" : "starten"}`, hint: launcher.command, keywords: `${keywords} ${launcher.name}`, run: () => runLauncher(launcher.id, running ? "stop" : "start") });
    }
    for (const entry of [...project.launchers, ...(project.tasks || []), ...(project.installers || [])]) {
      if (entry.runtime.status === "stopped" && !entry.runtime.startedAt && !entry.runtime.stoppedAt) continue;
      items.push({ ...base, icon: "terminal", label: `${project.name} · ${entry.name} · Log ansehen`, hint: entry.command,
        keywords: `${keywords} protokoll ausgabe`, run: () => openLogs(entry.id) });
    }
    items.push({ ...base, icon: "star", label: `${project.name} ${favorite ? "aus Favoriten entfernen" : "zu Favoriten hinzufügen"}`, run: () => toggleFavorite(project.id) });
    for (const task of project.tasks || []) items.push({ ...base, icon: busyStatuses.includes(task.runtime.status) ? "stop" : "play", label: `${project.name}: ${task.name} ${busyStatuses.includes(task.runtime.status) ? "abbrechen" : "ausführen"}`, hint: task.command, keywords: `${keywords} ${task.name} skript aufgabe`, run: () => runLauncher(task.id, busyStatuses.includes(task.runtime.status) ? "stop" : "start") });
    for (const installer of project.installers || []) if (!busyStatuses.includes(installer.runtime.status)) items.push({ ...base, icon: "download", label: `${project.name}: ${installer.command}`, hint: installerReason(installer), keywords: `${keywords} installieren abhängigkeiten ${installer.manager}`, run: () => runLauncher(installer.id, "start"), rank: base.rank + 1 });
    if (url) items.push({ ...base, icon: "arrow-up-right-from-square", label: `${project.name} im Browser öffnen`, hint: url.replace(/^https?:\/\//, "").replace(/\/$/, ""), run: openBrowser });
    if (openEditor) items.push({ ...base, icon: "code", label: `${project.name} in ${editorName} öffnen`, hint: "", run: openEditor });
    if (state.capabilities?.terminal.available) items.push({ ...base, icon: "terminal", label: `${project.name} im Terminal öffnen`, hint: "", run: () => runProjectAction(project.id, "terminal") });
    items.push({ ...base, icon: "folder", label: `${project.name} im Ordner zeigen`, hint: "", run: () => runProjectAction(project.id, "folder") });
    if (project.git) items.push({ ...base, icon: "code-branch", label: `${project.name} in der Git-Zentrale`, hint: project.git.dirty ? `${project.git.changedFiles} geändert` : project.git.branch || "", run: () => openGitWorkspace(project.id) });
  }
  const command = (icon, label, hint, run, keywords = "") => items.push({ group: "Befehle", icon, label, hint, run, keywords });
  if (state.launcher) command("list", "Projekte als Liste", "Sortieren, filtern, gruppieren", () => { setWorkspacePage("projects"); setLauncher(false); }, "klassisch tabelle zeilen");
  else command("circle-nodes", "Projekte auf Bahnen", "Alle Projekte um den Planeten", () => { setWorkspacePage("projects"); setLauncher(true); }, "launcher startrampe übersicht planet");
  command("images", "Hintergrund wählen", "Motiv und Bewegung", () => document.querySelector("#background-open").click(), "himmel aussehen animation design");
  command("code-branch", "Git-Zentrale öffnen", "", () => setWorkspacePage("git"), "repositories");
  command("house", "Projekte anzeigen", "", () => setWorkspacePage("projects"));
  command("rotate", "Workspace neu einlesen", state.root, rescan, "scan aktualisieren");
  command("folder-tree", "Workspace wechseln …", state.root, openWorkspaceSettings, "ordner");
  command("plus", "Repository klonen oder anlegen …", "", () => { setWorkspacePage("git"); gitWorkspace.openAddRepository(); }, "github git clone");
  command("bars", document.body.classList.contains("wb-compact") ? "Liste mit normalem Abstand" : "Liste kompakt", "", () => document.querySelector("#density-toggle").click(), "dichte zeilen abstand");
  const stack = state.stack;
  if (stack?.installed) {
    const web = webOnline();
    if (stackAction(web ? "stop" : "start")) command(web ? "power-off" : "play", web ? `${stack.name}-Dienste stoppen` : `${stack.name}-Dienste starten`, stackAction(web ? "stop" : "start").description, () => runStackAction(web ? "stop" : "start"), "nginx apache webserver dienste");
    if (stackAction("reload")) command("arrows-rotate", `${stack.name}-Dienste neu starten`, "", () => runStackAction("reload"), "nginx apache webserver");
    if (stackAction("open")) command("up-right-from-square", `${stack.name} öffnen`, "", () => runStackAction("open"));
  }
  const running = state.projects.flatMap((project) => project.launchers).filter((launcher) => ["starting", "running"].includes(launcher.runtime.status));
  if (running.length) command("stop", "Alle laufenden Starter stoppen", `${running.length} ${running.length === 1 ? "läuft" : "laufen"}`, () => running.forEach((launcher) => runLauncher(launcher.id, "stop")));
  if (state.github?.available) {
    for (const repo of gitWorkspace.missingRepositories(state.github.repositories)) {
      items.push({ group: "GitHub", icon: "cloud-arrow-down", label: `${repo.nameWithOwner} klonen`, hint: repo.isPrivate ? "privat" : "öffentlich", keywords: `${repo.nameWithOwner} ${repo.description || ""} github`, run: () => { setWorkspacePage("git"); gitWorkspace.openGithubClone(repo.nameWithOwner, repo.name); } });
    }
  }
  return items;
}

async function loadGithubRepositories() {
  if (state.githubLoading || state.github) return;
  state.githubLoading = true;
  try { state.github = await gitWorkspace.githubRepositories(); }
  catch { state.github = { available: false, repositories: [] }; }
  finally { state.githubLoading = false; render(); }
}

const palette = createPalette({ items: paletteItems, escapeHtml, projectIcon: (project) => launcher.icon(project, ""), onOpen: loadGithubRepositories });
document.querySelector("#palette-open").addEventListener("click", () => palette.open());

// Hauptaktion eines Projekts in der Startrampe. Sie folgt rowAction, stoppt aber nie etwas:
// Ein laufender Starter ohne Adresse und alles, was gerade startet, öffnet stattdessen die Details.
function launcherAction(project) {
  const details = { id: "details", label: "Details zeigen", run: () => showLauncherDetails(project) };
  const openUrl = (url) => ({ id: `url:${url}`, label: `${displayUrl(url)} öffnen`, run: () => { markRecent(project.id); window.open(url, "_blank", "noopener"); } });
  if (project.isSelf) return details;
  const active = activeLauncher(project);
  if (active) return active.runtime.status === "running" && active.runtime.url ? openUrl(active.runtime.url) : details;
  if (activeInstaller(project)) return details;
  const missing = blockingInstaller(project);
  if (missing) return { id: `start:${missing.id}`, label: `${missing.command} ausführen`, run: () => runLauncher(missing.id, "start") };
  if (project.defaultUrl && webOnline()) return openUrl(project.defaultUrl);
  const preferred = preferredLauncher(project);
  if (preferred) return { id: `start:${preferred.id}`, label: `${preferred.name} starten`, run: () => runLauncher(preferred.id, "start") };
  return { id: "folder", label: "Ordner öffnen", run: () => runProjectAction(project.id, "folder") };
}

// Alles, was das Aktionsmenü der Startrampe über ein Projekt zeigt und tun kann.
// Die Darstellung liegt in launcher.js; hier stehen nur Daten und Aktionen.
function launcherModel(project) {
  const primary = launcherAction(project);
  const openUrl = (url) => () => { markRecent(project.id); window.open(url, "_blank", "noopener"); };
  const lastLine = (id) => {
    const tail = state.logTails.get(id) || [];
    const line = [...tail].reverse().find((entry) => String(entry.text || "").trim());
    return line ? { text: String(line.text).trim().slice(0, 160), stream: line.stream } : null;
  };

  const starters = topLaunchers(project).map((launcher) => {
    const status = launcher.runtime.status;
    return {
      id: launcher.id, name: launcher.name, command: launcher.command, status,
      url: launcher.runtime.url ? displayUrl(launcher.runtime.url) : null,
      since: status === "running" ? sinceTime(launcher.runtime.startedAt) : "",
      port: launcher.port, parts: (launcher.parts || []).map((part) => part.script),
      log: status !== "stopped" ? lastLine(launcher.id) : null,
      error: status === "error" ? (launcher.runtime.message || "abgebrochen") : null,
      open: status === "running" && launcher.runtime.url ? openUrl(launcher.runtime.url) : null,
      start: () => runLauncher(launcher.id, "start"),
      stop: () => runLauncher(launcher.id, "stop"),
      restart: () => runLauncher(launcher.id, "restart"),
      showLog: () => openLogs(launcher.id)
    };
  });

  const installers = (project.installers || []).map((installer) => ({
    id: installer.id, command: installer.command, reason: installerReason(installer), missing: installer.state === "missing",
    busy: busyStatuses.includes(installer.runtime.status), run: () => runLauncher(installer.id, "start")
  }));

  const scripts = (project.tasks || []).map((task) => {
    const last = taskLastRun(task);
    return {
      id: task.id, name: task.name, command: task.command, busy: busyStatuses.includes(task.runtime.status),
      last: last ? { outcome: last.outcome, ago: shortAgo(last.finishedAt), duration: last.startedAt ? formatDuration(new Date(last.finishedAt) - new Date(last.startedAt)) : "" } : null,
      run: () => runLauncher(task.id, "start"), stop: () => runLauncher(task.id, "stop"), showLog: () => openLogs(task.id)
    };
  });

  const editorName = state.capabilities?.editor.name || "Editor";
  const quick = [];
  const web = project.defaultUrl && webOnline();
  if (web) quick.push({ id: "browser", key: "b", icon: "globe", label: "Browser", title: displayUrl(project.defaultUrl), run: openUrl(project.defaultUrl) });
  if (state.capabilities?.editor.available) quick.push({ id: "editor", key: "e", icon: "code", label: editorName.split(" ")[0], title: `In ${editorName} öffnen`, run: () => runProjectAction(project.id, "editor") });
  if (state.capabilities?.terminal.available) quick.push({ id: "terminal", key: "t", icon: "terminal", label: "Terminal", title: `In ${state.capabilities.terminal.name || "Terminal"} öffnen`, run: () => runProjectAction(project.id, "terminal") });
  quick.push({ id: "folder", key: "f", icon: "folder-open", regular: true, label: isMac ? "Finder" : "Ordner", title: "Im Ordner zeigen", run: () => runProjectAction(project.id, "folder") });
  if (project.git) quick.push({ id: "git", key: "g", icon: "code-branch", label: "Git", title: "In der Git-Zentrale öffnen", run: () => openGitWorkspace(project.id) });
  quick.push({ id: "copy", key: "c", icon: "copy", regular: true, label: "Pfad", title: projectPath(project), run: () => copyToClipboard(projectPath(project), "Projektpfad kopiert.") });
  quick.push({ id: "details", key: "d", icon: "sliders", label: "Station", title: "Alles zu diesem Projekt", run: () => showLauncherDetails(project) });

  let git = null;
  if (project.git) {
    const presentation = gitStatusPresentation(project.git);
    const last = project.git.lastCommit;
    git = {
      branch: project.git.branch || "detached", kind: presentation.kind, label: presentation.label,
      commit: last ? { subject: last.subject, ago: shortAgo(last.date), hash: last.hash } : null,
      activity: Array.isArray(project.git.activity) ? project.git.activity : [],
      stale: project.git.staleBranches?.length || 0,
      run: () => openGitWorkspace(project.id)
    };
  }

  const favorite = state.favorites.has(project.id);
  return {
    primary: { ...primary, icon: primary.id.startsWith("url:") ? "arrow-up-right-from-square" : primary.id.startsWith("start:") ? (installers.some((item) => primary.id === `start:${item.id}`) ? "download" : "play") : primary.id === "folder" ? "folder-open" : "sliders",
      hint: primary.id.startsWith("url:") ? primary.id.slice(4).replace(/^https?:\/\//, "").replace(/\/$/, "") : primary.id.startsWith("start:") ? (findLauncher(primary.id.slice(6))?.launcher.command || "") : "" },
    url: browserUrl(project) ? displayUrl(browserUrl(project)) : project.defaultUrl ? displayUrl(project.defaultUrl) : null,
    webOffline: Boolean(project.defaultUrl && !webOnline()),
    path: project.relativePath, technologies: project.technologies, when: shortAgo(project.modifiedAt),
    starters, installers, scripts, quick, git, favorite, isSelf: project.isSelf,
    toggleFavorite: () => toggleFavorite(project.id)
  };
}

function notifyLauncherMenu(projectId) {
  // Wird erst nach bootstrap() aufgerufen, dann existiert die Startrampe schon.
  if (launcher.menuProjectId === projectId) launcher.refreshMenu();
}

function showLauncherDetails(project) {
  openProjectDetails(project.id);
}

// Bahnen an oder aus; render() öffnet und schließt die Startrampe passend zu Seite und Ansicht.
function setLauncher(open) {
  state.panelOpen = false;
  state.launcher = open;
  state.listFocus = null;
  localStorage.setItem("devhub_launcher", open ? "1" : "0");
  render(false);
}

const placeFilters = {
  favorites: (project) => state.favorites.has(project.id),
  recent: (project) => state.recent.includes(project.id),
  running: projectIsRunning,
  attention: (project) => projectAttentionReasons(project).length > 0
};
// Aufmerksamkeit: je Anlass eine Karte mit dem nächsten Schritt. Zuerst die Dienste, dann die Projekte.
function attentionSignals() {
  const list = [];
  const stack = state.stack;
  const dependent = stackDependentProjects();
  if (stackNeedsAttention()) {
    list.push({ kind: "Dienste", tone: "amber", icon: "power-off", title: `${stack.webServerName || "Der Webserver"} ist aus`,
      text: `${dependent.length === 1 ? "1 Projekt ist" : `${dependent.length} Projekte sind`} über ${stack.name} gerade nicht erreichbar.`,
      action: stackAction("start") ? { label: "Dienste starten", busy: Boolean(state.stackPending), run: () => runStackAction("start") } : null });
  }
  const kinds = {
    error: ["Starter abgebrochen", "rose"], conflict: ["Git-Konflikt", "rose"], behind: ["Commits zum Holen", "blue"],
    ahead: ["Nicht gepusht", "blue"], changes: ["Offene Änderungen", "amber"]
  };
  for (const project of [...state.projects].sort(smartOrder)) {
    const reasons = projectAttentionReasons(project);
    if (!reasons.length) continue;
    const [kind, tone] = kinds[reasons[0].kind];
    const failed = project.launchers.find((launcher) => launcher.runtime.status === "error");
    const action = reasons[0].kind === "error" && failed ? { label: "Log ansehen", run: () => openLogs(failed.id) }
      : { label: reasons[0].kind === "conflict" ? "Konflikte lösen" : reasons[0].kind === "changes" ? "Ansehen" : "Zur Git-Zentrale", run: () => openGitWorkspace(project.id) };
    list.push({ project, kind, tone, text: reasons.map((reason) => reason.label).join(" · "), action });
  }
  return list;
}

const placeHeadings = { all: "Woran arbeitest du?", attention: "Was braucht dich?", running: "Was läuft gerade?", favorites: "Deine Favoriten", recent: "Zuletzt geöffnet" };

const launcher = createLauncher({
  // Der Ort in der Kopfzeile (Favoriten, Aufmerksamkeit …) bestimmt, welche Projekte auf den Bahnen stehen.
  projects: () => state.projects.filter(placeFilters[state.filter] || (() => true)).sort(state.filter === "recent" ? (a, b) => recentIndex(a) - recentIndex(b) : smartOrder),
  findProject: (id) => state.projects.find((project) => project.id === id),
  isFavorite: (id) => state.favorites.has(id),
  query: () => state.query,
  onQuery: (value) => { state.query = elements.search.value = value; },
  onReset: resetFilters,
  onWorkspace: openWorkspaceSettings,
  everything: () => [...state.projects].sort(smartOrder),
  signals: () => state.filter === "attention" ? attentionSignals() : null,
  total: () => state.projects.length,
  heading: () => placeHeadings[state.filter] || placeHeadings.all,
  // Kategorieordner haben Vorrang; ohne sie gruppiert die Startrampe selbst nach Stack.
  categoryGroups: (projects) => projects.some((project) => project.categoryPath) ? projectGroups(projects) : null,
  action: launcherAction,
  model: launcherModel,
  onMenuOpen: (project) => loadMissingLogTails(project.id),
  details: showLauncherDetails,
  escapeHtml,
  modKeyLabel: isMac ? "⌘" : "Strg"
});
if (state.launcher && state.page === "projects") launcher.open();

bootstrap();
