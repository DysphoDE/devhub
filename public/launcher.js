// Startrampe: alle Projekte als Sternbild um den Planeten im Hintergrund. Sie ist die Projektansicht „Bahnen“;
// der Himmel dahinter gehört der ganzen App und bleibt auch hinter Liste, Station und Git-Zentrale stehen.
// Ein Klick öffnet das Aktionsmenü, Tippen filtert, Enter öffnet das Menü des ersten Treffers.
// Daten und Aktionen liefert app.js (model, action); hier liegen Layout, Bewegung, Menü und Tastatur.
// Den Himmel selbst rechnet launcher-scene.js.
import { planetGeometry, limbX as planetLimbX } from "./launcher-scene.js";
import { setupBackground } from "./background-picker.js";
import { highlight, rankProjects, searchWords } from "./search.js";

// Farben der Gruppen, in der Reihenfolge der Kategorien. Liste und Karten nutzen dieselbe Folge.
export const categoryTones = ["teal", "amber", "rose", "blue", "green", "orange", "cyan"];

export function createLauncher({
  projects, everything, findProject, isFavorite, query, onQuery, onReset, onWorkspace, signals, total,
  heading, categoryGroups, action, model, onMenuOpen, details, escapeHtml: esc, modKeyLabel
}) {
  const root = document.querySelector("#launcher");
  const atlas = document.querySelector("#launcher-atlas");
  const input = document.querySelector("#launcher-input");
  const status = document.querySelector("#launcher-status");
  const count = document.querySelector("#launcher-count");
  const intro = root.querySelector(".launcher-intro");
  const title = intro.querySelector("h1");
  document.querySelector("#launcher-mod-key").textContent = modKeyLabel;

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wide = matchMedia("(min-width: 1181px)");
  const sheet = matchMedia("(max-width: 720px)");

  let lastHtml = "";
  let entrance = false;
  let active = false;
  let leaving = 0;
  let opened = false;

  // ───── Himmel ─────
  // Ohne WebGL2 bleibt das Vorschaubild (.no-gl) an derselben Stelle.
  // Welche Welt er zeigt, wählt der Knopf „Hintergrund wählen“ (background-picker.js).
  const canvas = document.querySelector("#sky-scene");
  const scene = setupBackground(canvas, calm);
  let planet = planetGeometry();

  function measure() {
    planet = planetGeometry();
    const style = document.documentElement.style;
    style.setProperty("--planet-x", `${planet.cx.toFixed(1)}px`);
    style.setProperty("--sky-width", `${planet.unit.toFixed(1)}px`);
  }
  measure();
  scene?.start();

  // x-Position des Planetenrands auf Höhe y (Viewport-Pixel).
  const limbX = (y) => planetLimbX(y, planet);

  // ───── Hilfen ─────
  const stackGroups = [
    { key: "web", label: "Web", tone: "cyan", kinds: ["HTML", "Static", "PHP-Seite"] },
    { key: "php", label: "PHP", tone: "teal", kinds: ["PHP", "Laravel", "Symfony"] },
    { key: "js", label: "JavaScript", tone: "blue", kinds: ["React", "Vue", "Next.js", "Node.js", "Svelte", "Astro"] },
    { key: "py", label: "Python", tone: "amber", kinds: ["Python"] }
  ];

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
      || project.installers?.find((installer) => ["starting", "running", "stopping"].includes(installer.runtime.status))
      || project.tasks?.find((task) => ["starting", "running", "stopping"].includes(task.runtime.status));
    if (busy) return ["busy", "arbeitet …"];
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

  function icon(project, title, dot, size = "") {
    const ring = dot === "run" || dot === "busy" ? `<span class="launcher-ring ${dot}" aria-hidden="true"></span>` : "";
    const mark = dot ? `<span class="launcher-dot ${dot}" aria-hidden="true"></span>` : "";
    if (project.iconUrl) {
      const raster = /\.(png|jpe?g|webp)$/i.test(decodeURIComponent(project.iconUrl.split("?v=")[1] || ""));
      return `<span class="launcher-icon${raster ? " raster" : ""}${size}">${ring}<img src="${esc(project.iconUrl)}" alt="" draggable="false">${mark}</span>`;
    }
    return `<span class="launcher-icon initials tone-${hash(project.relativePath) % 6}${size}" aria-hidden="true">${ring}<span>${esc(initials(title))}</span>${mark}</span>`;
  }

  function item(project, words) {
    const { title, sub } = titleParts(project);
    const [dot, dotLabel] = state(project);
    const star = isFavorite(project.id) ? '<i class="fa-solid fa-star launcher-star" aria-hidden="true"></i>' : "";
    const live = project.launchers.find((entry) => entry.runtime.status === "running");
    const detail = live ? host(live.runtime.url) || live.name : sub;
    return `<li><button type="button" class="launcher-item" data-launch="${esc(project.id)}" aria-haspopup="dialog" aria-label="${esc([project.name, star && "Favorit", dotLabel].filter(Boolean).join(" · "))}">
      ${icon(project, title, dot)}<span class="launcher-text"><span class="launcher-name">${star}${highlight(title, words, esc)}</span><span class="launcher-sub${live ? " live" : ""}">${highlight(detail, words, esc)}</span></span>
    </button></li>`;
  }

  function groupsFor(list) {
    const categories = categoryGroups(list);
    if (categories) return categories.map((group, index) => ({ ...group, tone: categoryTones[index % categoryTones.length] }));
    const groups = stackGroups.map((group) => ({ ...group, items: [] }));
    const rest = { key: "rest", label: "Sonstiges", tone: "rose", items: [] };
    for (const project of list) (groups.find((group) => group.kinds.includes(project.kind)) || rest).items.push(project);
    // Große Gruppen zuerst: das Layout setzt sie auf die erste Bahn, nah am Planeten.
    return [...groups, rest].filter((group) => group.items.length).sort((a, b) => b.items.length - a.items.length);
  }

  // ───── Layout: Gruppen auf Bahnen um den Planeten ─────
  // Die Gruppen stehen nicht im Raster, sondern übereinander auf Bahnen, die den Planetenrand nachzeichnen:
  // die erste dicht am Rand, jede weitere außen davor. Jede Zeile rückt so weit ein, wie ihre Bahn es vorgibt.
  // Grundmaße bei Skalierung 1; das Layout wählt die größte Skalierung, bei der alles ohne Scrollen passt,
  // und geht dafür auch etwas unter 1. Reicht selbst das nicht, scrollt die Seite in Grundgröße.
  const BASE = { col: 212, colGap: 10, ringGap: 40, maxRingGap: 120, groupGap: 26, maxGroupGap: 74, label: 38, item: 58, margin: 60 };
  const L = { top: 92, bottom: 64, right: 44 };
  const MAX_SCALE = 1.6;
  const MIN_SCALE = .86;
  const RING_COLS = 4;
  const MAX_COLS = 16;

  const scaled = (factor) => Object.fromEntries(Object.entries(BASE).map(([key, value]) => [key, value * factor]));
  const planWidth = (cols, rings) => cols * BASE.col + (cols - rings) * BASE.colGap + (rings - 1) * BASE.ringGap;

  // Eine Bahn: die Gruppen from..to übereinander, jede mit bis zu cols Spalten. Höhe in Grundmaßen.
  function ringOf(groups, from, to, cols) {
    const entries = [];
    let height = 0;
    let waste = 0;
    for (let index = from; index < to; index += 1) {
      const lines = Math.ceil(groups[index].count / cols);
      height += (entries.length ? BASE.groupGap : 0) + BASE.label + lines * BASE.item;
      waste += cols * lines - groups[index].count;
      entries.push({ group: groups[index], lines, cols: Math.min(cols, groups[index].count) });
    }
    return { entries, cols, height, waste };
  }

  // Verteilt die Gruppen in ihrer Reihenfolge auf Bahnen. Für jede Zahl von Spalten und Bahnen bleibt die
  // Aufteilung mit der niedrigsten höchsten Bahn; am Ende gewinnt die, die sich am größten zeigen lässt.
  function arrange(groups, width, height) {
    const total = groups.length;
    const table = Array.from({ length: total + 1 }, () => new Map());
    table[0].set(0, { tall: 0, waste: 0, rings: [] });
    for (let end = 1; end <= total; end += 1) {
      for (let start = end - 1; start >= 0; start -= 1) {
        const most = Math.max(...groups.slice(start, end).map((group) => group.count));
        for (let cols = 1; cols <= Math.min(RING_COLS, most); cols += 1) {
          const ring = ringOf(groups, start, end, cols);
          for (const [key, before] of table[start]) {
            const sum = (key >> 5) + cols;
            if (sum > MAX_COLS) continue;
            const next = sum << 5 | (key & 31) + 1;
            const tall = Math.max(before.tall, ring.height);
            const waste = before.waste + ring.waste;
            const slot = table[end].get(next);
            if (!slot || tall < slot.tall - .5 || (tall < slot.tall + .5 && waste < slot.waste)) table[end].set(next, { tall, waste, rings: [...before.rings, ring] });
          }
        }
      }
    }
    let best = null;
    for (const [key, plan] of table[total]) {
      const span = planWidth(key >> 5, key & 31);
      const scale = Math.min(MAX_SCALE, height / plan.tall, width / (span + BASE.margin));
      // Passt es nicht in die Höhe, scrollt die Seite; zu breit darf es nie werden.
      const fits = scale >= MIN_SCALE;
      if (!fits && span + BASE.margin > width) continue;
      // Mehrspaltige Bahnen wirken wie ein Raster: sie müssen sich durch spürbar mehr Größe lohnen.
      const grid = plan.rings.reduce((sum, ring) => sum + ring.cols - 1, 0);
      const candidate = { ...plan, span, cols: key >> 5, fits, scale: fits ? scale : 1, rank: scale * (1 - .035 * grid) };
      if (!best || betterPlan(candidate, best)) best = candidate;
    }
    return best || { ...table[total].get(1 << 5 | 1), span: BASE.col, cols: 1, fits: false, scale: 1 };
  }

  function betterPlan(a, b) {
    if (a.fits !== b.fits) return a.fits;
    if (!a.fits) return a.tall < b.tall;
    if (Math.abs(a.rank - b.rank) > .015) return a.rank > b.rank;
    if (a.waste !== b.waste) return a.waste < b.waste;
    return a.cols < b.cols;
  }

  // x-Position einer Bahn mit Radius radius auf Höhe y. Unterhalb des Fensters (Scrollen) läuft sie gerade weiter.
  function arcX(radius, y) {
    const dy = Math.min(Math.max(y, L.top), innerHeight - L.bottom) - planet.cy;
    return planet.cx + Math.sqrt(Math.max(0, radius * radius - dy * dy));
  }

  function layout() {
    if (atlas.querySelector(".launcher-signals")) { layoutSignals(); return; }
    const sections = [...atlas.querySelectorAll(".launcher-group")];
    if (!wide.matches || !sections.length) {
      atlas.classList.remove("placed");
      drawOrbits([]);
      atlas.style.height = "";
      atlas.style.removeProperty("--ls");
      for (const section of sections) {
        section.style.left = ""; section.style.top = ""; section.style.width = "";
        section.querySelector(".launcher-items").style.gridTemplateColumns = "";
        for (const line of section.querySelectorAll("li")) line.style.left = "";
      }
      return;
    }
    atlas.classList.add("placed");
    const groups = sections.map((section) => ({ section, count: section.querySelectorAll(".launcher-item").length }));
    const right = innerWidth - L.right;
    const height = innerHeight - L.top - L.bottom;
    const rim = planet.cx + planet.r;
    const plan = arrange(groups, right - rim, height);
    const factor = plan.scale;
    const D = scaled(factor);
    atlas.style.setProperty("--ls", factor.toFixed(3));
    const atlasTop = atlas.getBoundingClientRect().top + root.scrollTop;

    // Freie Breite weitet die Abstände zwischen den Bahnen, bis zu einer Obergrenze.
    const spare = Math.max(0, right - rim - D.margin - plan.span * factor);
    const ringGap = plan.rings.length > 1 ? Math.min(D.maxRingGap, D.ringGap + spare / (plan.rings.length - 1) * .6) : 0;
    let radius = Math.min(planet.r + D.margin, right - planet.cx - plan.span * factor);
    let bottom = 0;
    const paths = [];
    for (const ring of plan.rings) {
      const path = { radius: radius - 15 * factor, nodes: [] };
      paths.push(path);
      // Freie Höhe: die Bahn sitzt mittig am Planeten, ihre Gruppen rücken etwas auseinander.
      const free = Math.max(0, height - ring.height * factor);
      const steps = ring.entries.length - 1;
      const groupGap = D.groupGap + (steps ? Math.min(D.maxGroupGap - D.groupGap, free / steps * .5) : 0);
      let y = L.top + (free - (groupGap - D.groupGap) * steps) / 2;
      for (const entry of ring.entries) {
        const section = entry.group.section;
        const left = arcX(radius, y + D.label * .36);
        section.style.left = `${left.toFixed(1)}px`;
        section.style.top = `${(y - atlasTop).toFixed(1)}px`;
        section.style.width = `${entry.cols * D.col + (entry.cols - 1) * D.colGap}px`;
        section.querySelector(".launcher-items").style.gridTemplateColumns = `repeat(${entry.cols}, ${D.col.toFixed(1)}px)`;
        section.querySelectorAll("li").forEach((line, index) => {
          const middle = y + D.label + Math.floor(index / entry.cols) * D.item + (D.item - D.colGap) / 2;
          line.style.left = `${(arcX(radius, middle) - left).toFixed(1)}px`;
        });
        float(section, factor);
        path.nodes.push({ x: arcX(path.radius, y + D.label * .36), y: y + D.label * .36, tone: getComputedStyle(section).getPropertyValue("--tone").trim() });
        y += D.label + entry.lines * D.item + groupGap;
      }
      bottom = Math.max(bottom, y - groupGap);
      radius += ring.cols * D.col + (ring.cols - 1) * D.colGap + ringGap;
    }
    atlas.style.height = `${Math.max(0, Math.round(bottom + L.bottom - atlasTop))}px`;
    // Muss die Seite scrollen, bleiben die Bahnen weg: sie stehen fest am Planeten, die Gruppen nicht.
    drawOrbits(plan.fits ? paths : []);
  }

  // ───── Aufmerksamkeit: was dich braucht, steht als Karte auf der innersten Bahn ─────
  // Alle übrigen Projekte bleiben als gedimmte Symbole auf den äußeren Bahnen sichtbar.
  const CARD = { width: 440, height: 112, gap: 26, ring: 56 };
  const QUIET = { size: 32, step: 52, ring: 62 };
  let signalActs = new Map();

  function signalsMarkup(list, words, quiet) {
    signalActs = new Map();
    const cards = list.map((signal) => {
      const project = signal.project;
      const key = project?.id || "stack";
      if (signal.action) signalActs.set(key, signal.action.run);
      const mark = project ? icon(project, titleParts(project).title, state(project)[0]) : `<span class="launcher-signal-glyph" aria-hidden="true">${fa(signal.icon || "triangle-exclamation")}</span>`;
      const text = `<span class="launcher-signal-text"><span class="launcher-signal-kind">${esc(signal.kind)}</span><b>${project ? highlight(titleParts(project).title, words, esc) : esc(signal.title)}</b><small>${esc(signal.text)}</small></span>`;
      const main = project
        ? `<button type="button" class="launcher-signal-main" data-launch="${esc(project.id)}" aria-haspopup="dialog" aria-label="${esc(`${project.name} · ${signal.kind}`)}">${mark}${text}</button>`
        : `<div class="launcher-signal-main">${mark}${text}</div>`;
      const act = signal.action ? `<button type="button" class="launcher-signal-act" data-signal="${esc(key)}" ${signal.action.busy ? "disabled" : ""}>${esc(signal.action.label)}</button>` : "";
      // Die Farbe kommt über eine Klasse: Inline-Stile im Markup lässt die Content-Security-Policy nicht zu.
      return `<article class="launcher-signal tone-${esc(signal.tone)}">${main}${act}</article>`;
    }).join("");
    const rest = quiet.map((project) => `<button type="button" class="launcher-quiet" data-launch="${esc(project.id)}" aria-haspopup="dialog" title="${esc(project.name)}" aria-label="${esc(project.name)}">${icon(project, titleParts(project).title, "")}</button>`).join("");
    const note = quiet.length ? `<p class="launcher-quiet-note">${quiet.length === 1 ? "1 Projekt ist ruhig" : `${quiet.length} Projekte sind ruhig`}</p>` : "";
    const others = rest ? `<div class="launcher-others">${note}${rest}</div>` : "";
    return `<div class="launcher-signals">${cards}</div>${others}`;
  }

  function layoutSignals() {
    const cards = [...atlas.querySelectorAll(".launcher-signal")];
    const quiet = [...atlas.querySelectorAll(".launcher-quiet")];
    atlas.style.removeProperty("--ls");
    const right = innerWidth - L.right;
    const height = innerHeight - L.top - L.bottom;
    let radius = planet.r + BASE.margin;
    const perRing = Math.max(1, Math.floor((height + CARD.gap) / (CARD.height + CARD.gap)));
    const perQuiet = Math.max(1, Math.floor(height / QUIET.step));
    const cardWidth = Math.ceil(cards.length / perRing) * (CARD.width + CARD.ring);
    const quietWidth = Math.ceil(quiet.length / perQuiet) * QUIET.ring;
    // Bei zu vielen Karten würde die nächste Bahn rechts aus dem Fenster fallen.
    // Dann erhalten auch die ruhigen Projekte einen Platz im scrollbaren Raster.
    if (!wide.matches || planet.cx + radius + cardWidth + quietWidth > right) {
      atlas.classList.remove("placed");
      atlas.style.height = "";
      drawOrbits([]);
      for (const node of [...cards, ...quiet]) { node.style.left = ""; node.style.top = ""; }
      return;
    }
    atlas.classList.add("placed");
    const atlasTop = atlas.getBoundingClientRect().top + root.scrollTop;
    const paths = [];
    let bottom = 0;
    for (let start = 0; start < cards.length; start += perRing) {
      const ring = cards.slice(start, start + perRing);
      let y = L.top + Math.max(0, (height - ring.length * (CARD.height + CARD.gap) + CARD.gap) / 2);
      const path = { radius: radius - 15, nodes: [] };
      for (const node of ring) {
        const middle = y + CARD.height / 2;
        node.style.left = `${arcX(radius, middle).toFixed(1)}px`;
        node.style.top = `${(y - atlasTop).toFixed(1)}px`;
        path.nodes.push({ x: arcX(path.radius, middle), y: middle, tone: getComputedStyle(node).getPropertyValue("--tone").trim() });
        y += CARD.height + CARD.gap;
      }
      paths.push(path);
      bottom = Math.max(bottom, y - CARD.gap);
      radius += CARD.width + CARD.ring;
    }
    let placed = 0;
    while (placed < quiet.length) {
      const ring = quiet.slice(placed, placed + perQuiet);
      let y = L.top + (height - ring.length * QUIET.step) / 2 + (QUIET.step - QUIET.size) / 2;
      paths.push({ radius: radius + QUIET.size / 2, nodes: [] });
      for (const node of ring) {
        node.style.left = `${arcX(radius, y + QUIET.size / 2).toFixed(1)}px`;
        node.style.top = `${(y - atlasTop).toFixed(1)}px`;
        y += QUIET.step;
      }
      placed += ring.length;
      radius += QUIET.ring;
    }
    atlas.style.height = `${Math.max(0, Math.round(bottom + L.bottom - atlasTop))}px`;
    drawOrbits(bottom + L.bottom <= innerHeight ? paths : []);
  }

  // Feine Umlaufbahnen hinter den Gruppen: ein Kreis je Bahn um den Planeten, ein Punkt je Gruppe.
  // Die Elemente bleiben bestehen, damit Radius und Lage beim Filtern weich wechseln (CSS).
  const SVG = "http://www.w3.org/2000/svg";
  const orbits = document.createElementNS(SVG, "svg");
  orbits.setAttribute("class", "launcher-orbits");
  orbits.setAttribute("aria-hidden", "true");
  const orbitLines = orbits.appendChild(document.createElementNS(SVG, "g"));
  const orbitNodes = orbits.appendChild(document.createElementNS(SVG, "g"));
  atlas.before(orbits);

  function drawOrbits(paths) {
    const pool = (parent, name, total) => {
      while (parent.childElementCount > total) parent.lastElementChild.remove();
      while (parent.childElementCount < total) parent.appendChild(document.createElementNS(SVG, "circle")).setAttribute("class", name);
      return [...parent.children];
    };
    pool(orbitLines, "launcher-orbit", paths.length).forEach((circle, index) => {
      circle.setAttribute("cx", planet.cx.toFixed(1));
      circle.setAttribute("cy", planet.cy.toFixed(1));
      circle.setAttribute("r", paths[index].radius.toFixed(1));
    });
    const nodes = paths.flatMap((path) => path.nodes);
    pool(orbitNodes, "launcher-node", nodes.length).forEach((circle, index) => {
      circle.setAttribute("cx", nodes[index].x.toFixed(1));
      circle.setAttribute("cy", nodes[index].y.toFixed(1));
      circle.style.setProperty("--tone", nodes[index].tone || "#ffffff");
    });
  }

  // Jede Gruppe schwebt als Ganzes ruhig auf und ab, in eigenem Takt; innen bleibt alles in Reihe.
  function float(section, factor) {
    const seed = hash(section.dataset.group);
    section.style.setProperty("--float-time", `${(7 + (seed % 40) / 10).toFixed(1)}s`);
    section.style.setProperty("--float-delay", `-${((seed >> 3) % 80) / 10}s`);
    section.style.setProperty("--float-y", `${(4 * factor).toFixed(1)}px`);
  }

  // ───── Bewegung ─────
  const EASE = "cubic-bezier(.16, 1, .3, 1)";

  function snapshot() {
    const rects = new Map();
    for (const node of atlas.querySelectorAll("[data-launch], [data-group]")) {
      rects.set(node.dataset.launch ? `i:${node.dataset.launch}` : `g:${node.dataset.group}`, { rect: node.getBoundingClientRect(), node });
    }
    return rects;
  }

  function animateChange(before) {
    if (calm.matches) return;
    const atlasRect = atlas.getBoundingClientRect();
    const seen = new Set();
    for (const node of atlas.querySelectorAll("[data-launch], [data-group]")) {
      const key = node.dataset.launch ? `i:${node.dataset.launch}` : `g:${node.dataset.group}`;
      seen.add(key);
      const old = before.get(key);
      const rect = node.getBoundingClientRect();
      if (old) {
        const dx = old.rect.left - rect.left;
        const dy = old.rect.top - rect.top;
        if (Math.abs(dx) > .5 || Math.abs(dy) > .5) node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 520, easing: EASE });
      } else {
        node.animate([{ opacity: 0, transform: "scale(.85)", filter: "blur(4px)" }, { opacity: 1, transform: "none", filter: "blur(0)" }], { duration: 420, delay: 90, easing: EASE, fill: "backwards" });
      }
    }
    // Weggefilterte Projekte blenden an ihrer alten Stelle aus.
    for (const [key, { rect, node }] of before) {
      if (seen.has(key) || !key.startsWith("i:")) continue;
      const ghost = node.cloneNode(true);
      ghost.inert = true;
      delete ghost.dataset.launch;
      ghost.classList.add("launcher-ghost");
      ghost.style.left = `${rect.left - atlasRect.left}px`;
      ghost.style.top = `${rect.top - atlasRect.top}px`;
      ghost.style.width = `${rect.width}px`;
      atlas.append(ghost);
      ghost.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.8) translateY(6px)", filter: "blur(4px)" }], { duration: 300, easing: "ease-out", fill: "forwards" })
        .finished.then(() => ghost.remove(), () => ghost.remove());
    }
  }

  // Beim Öffnen laufen die Projekte als Welle vom Planeten aus ein.
  function animateEntrance() {
    if (calm.matches) return;
    let index = 0;
    for (const node of atlas.querySelectorAll("[data-group], [data-launch]")) {
      const rect = node.getBoundingClientRect();
      const distance = Math.max(0, rect.left - limbX(rect.top + rect.height / 2)) / innerWidth;
      const delay = 260 + distance * 900 + (index % 7) * 22;
      index += 1;
      node.animate([
        { opacity: 0, transform: "translateX(-34px) scale(.82)", filter: "blur(8px)" },
        { opacity: 1, transform: "none", filter: "blur(0)" }
      ], { duration: 900, delay, easing: EASE, fill: "backwards" });
    }
  }

  // Kopf, linke Spalte und Himmel blenden über CSS ein (.arriving), unabhängig davon, ob schon Projekte da sind.
  let arriving = 0;
  function arrive() {
    if (calm.matches) return;
    root.classList.remove("arriving");
    canvas.classList.remove("arriving");
    void root.offsetWidth;
    root.classList.add("arriving");
    canvas.classList.add("arriving");
    clearTimeout(arriving);
    arriving = setTimeout(() => { root.classList.remove("arriving"); canvas.classList.remove("arriving"); }, 2800);
  }

  // Zeiger: der Himmel verschiebt sich leicht, die Fäden weichen aus, das Projekt darunter bekommt ein Glanzlicht.
  let pointerFrame = 0;
  let pointerEvent = null;
  root.addEventListener("pointermove", (event) => {
    pointerEvent = event;
    if (pointerFrame || event.pointerType === "touch") return;
    pointerFrame = requestAnimationFrame(() => {
      pointerFrame = 0;
      scene?.pointer(pointerEvent.clientX, pointerEvent.clientY);
      const target = pointerEvent.target.closest?.(".launcher-item, .launcher-menu");
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty("--mx", `${(pointerEvent.clientX - rect.left).toFixed(1)}px`);
      target.style.setProperty("--my", `${(pointerEvent.clientY - rect.top).toFixed(1)}px`);
    });
  });
  root.addEventListener("pointerleave", () => scene?.pointerLeft());

  // Start aus der Startrampe: eine Lichtwelle läuft durch die Fäden, das Symbol sendet einen Ring aus.
  function launchEffect(node) {
    scene?.pulse(1);
    const iconNode = node?.querySelector(".launcher-icon");
    if (!iconNode || calm.matches) return;
    const ring = document.createElement("span");
    ring.className = "launcher-burst";
    iconNode.append(ring);
    ring.animate([{ opacity: .9, transform: "scale(1)" }, { opacity: 0, transform: "scale(2.6)" }], { duration: 700, easing: EASE })
      .finished.then(() => ring.remove(), () => ring.remove());
  }

  // ───── Zeichnen ─────
  function emptyView(message) {
    const hasProjects = total() > 0;
    return `<div class="launcher-empty">
      <div class="empty-glyph" aria-hidden="true"><span></span></div>
      <p>${esc(message)}</p>
      <button type="button" class="wb-btn" data-launcher-reset>${hasProjects ? "Alle Projekte zeigen" : "Workspace auswählen"}</button>
    </div>`;
  }

  function render() {
    if (!active) return;
    if (input.value !== query()) input.value = query();
    const words = searchWords(input.value);
    const all = projects();
    const visible = rankProjects(all, words);
    const firstId = words.length ? visible[0]?.id : null;
    let html;
    if (title.textContent !== heading()) {
      title.textContent = heading();
      root.scrollTop = 0;
    }
    const signalList = signals?.() || null;
    if (signalList) {
      const byProject = new Map(signalList.map((signal) => [signal.project?.id, signal]));
      const shown = words.length ? visible.map((project) => byProject.get(project.id)).filter(Boolean) : signalList;
      html = shown.length ? signalsMarkup(shown, words, words.length ? [] : everything().filter((project) => !byProject.has(project.id)))
        : emptyView(words.length ? `Nichts gefunden für „${input.value.trim()}“.` : "Alles ruhig. Gerade braucht dich nichts.");
    }
    else if (!all.length) {
      const current = root.querySelector('[data-quick-filter][aria-pressed="true"]')?.dataset.quickFilter;
      const hints = { favorites: "Mit dem Stern im Projektmenü legst du Favoriten an.", running: "Gerade läuft kein Projekt.", recent: "Hier erscheinen deine zuletzt geöffneten Projekte." };
      html = emptyView(!total() ? "Noch keine Projekte im Workspace." : hints[current] || "Hier ist gerade nichts.");
    }
    else if (!visible.length) html = emptyView(`Nichts gefunden für „${input.value.trim()}“.`);
    else {
      const groups = groupsFor(visible);
      // Bei einer Suche steht der erste Treffer auch optisch vorn: seine Gruppe zuerst.
      if (firstId) groups.sort((a, b) => Number(b.items.some((project) => project.id === firstId)) - Number(a.items.some((project) => project.id === firstId)));
      html = groups.map((group) => `<section class="launcher-group tone-${group.tone}" data-group="${esc(group.key)}">
        <h2 class="launcher-label"><span>${esc(group.label)}</span><small>${group.items.length}</small></h2>
        <ul class="launcher-items">${group.items.map((project) => item(project, words)).join("")}</ul>
      </section>`).join("");
    }
    if (html !== lastHtml) {
      // Die Welle wartet, bis Projekte da sind (beim Laden der Seite kommen sie erst nach dem Öffnen).
      const wave = entrance && visible.length > 0;
      const before = wave || calm.matches ? new Map() : snapshot();
      const focused = atlas.contains(document.activeElement) ? document.activeElement.dataset : null;
      atlas.innerHTML = html;
      lastHtml = html;
      layout();
      if (focused) {
        const key = focused.signal ? "signal" : "launch";
        const target = focused[key] && atlas.querySelector(`[data-${key}="${CSS.escape(focused[key])}"]:enabled`);
        (target || input).focus({ preventScroll: true });
      }
      if (wave) { animateEntrance(); entrance = false; }
      else animateChange(before);
    }
    atlas.querySelectorAll("[data-launch].first").forEach((node) => node.classList.remove("first"));
    if (firstId) atlas.querySelector(`[data-launch="${CSS.escape(firstId)}"]`)?.classList.add("first");
    count.textContent = words.length ? `${visible.length} von ${all.length}` : "";
    renderStatus(all);
    refreshMenu();
  }

  function renderStatus(all) {
    const running = all.filter((project) => project.launchers.some((launcher) => launcher.runtime.status === "running")).length;
    const dirty = all.filter((project) => project.git?.changedFiles).length;
    const ahead = all.filter((project) => project.git?.ahead).length;
    const part = (kind, value, label) => value ? `<span class="${kind}"><i></i><b>${value}</b> ${label}</span>` : "";
    const size = all.length === total() ? (all.length === 1 ? "1 Projekt" : `${all.length} Projekte`) : `${all.length} von ${total()} Projekten`;
    const html = `<span>${size}</span>${part("dirty", dirty, "geändert")}${part("ahead", ahead, "ungepusht")}`;
    if (status.innerHTML !== html) status.innerHTML = html;
    // Laufende Projekte bringen mehr Licht in die Fäden.
    scene?.energy(running / 3);
  }

  // ───── Aktionsmenü ─────
  const pop = document.createElement("div");
  pop.className = "launcher-menu";
  pop.setAttribute("role", "dialog");
  pop.hidden = true;
  root.append(pop);
  let menuProjectId = null;
  let menuAnchor = null;
  let menuHtml = "";
  let acts = new Map();

  const keyLabel = (key) => key.toUpperCase();

  function sparkline(activity) {
    const values = activity.slice(-30);
    const max = Math.max(1, ...values);
    const width = 3;
    const gap = 2;
    const bars = values.map((value, index) => {
      const height = value ? Math.max(3, Math.round((value / max) * 26)) : 1.5;
      return `<rect x="${index * (width + gap)}" y="${28 - height}" width="${width}" height="${height}" rx="1.2" class="${value ? "on" : "off"}"/>`;
    }).join("");
    const total = values.reduce((sum, value) => sum + value, 0);
    return `<svg class="lm-spark" viewBox="0 0 ${values.length * (width + gap) - gap} 28" preserveAspectRatio="none" aria-label="${total} Commits in 30 Tagen" role="img">${bars}</svg>`;
  }

  function button(act, run, inner, { cls = "", title = "", keep = false, label = "", disabled = false } = {}) {
    acts.set(act, { run, keep });
    return `<button type="button" class="${cls}" data-act="${esc(act)}" ${title ? `title="${esc(title)}"` : ""} ${label ? `aria-label="${esc(label)}"` : ""} ${disabled ? "disabled" : ""} tabindex="-1">${inner}</button>`;
  }

  const fa = (name, regular = false, extra = "") => `<i class="fa-${regular ? "regular" : "solid"} fa-${name}${extra}" aria-hidden="true"></i>`;

  function starterCard(starter) {
    const running = starter.status === "running";
    const busy = starter.status === "starting" || starter.status === "stopping";
    const actsHtml = busy
      ? `<span class="lm-spin">${fa("spinner", false, " fa-spin")}</span>`
      : running
        ? `${starter.open ? button(`s:open:${starter.id}`, starter.open, fa("arrow-up-right-from-square"), { cls: "lm-mini", title: `${starter.url} öffnen`, label: "Öffnen" }) : ""}
           ${button(`s:restart:${starter.id}`, starter.restart, fa("rotate-right"), { cls: "lm-mini", title: "Neu starten", label: "Neu starten", keep: true })}
           ${button(`s:log:${starter.id}`, starter.showLog, fa("align-left"), { cls: "lm-mini", title: "Protokoll", label: "Protokoll" })}
           ${button(`s:stop:${starter.id}`, starter.stop, fa("stop"), { cls: "lm-mini stop", title: "Stoppen", label: `${starter.name} stoppen`, keep: true })}`
        : `${starter.log || starter.error ? button(`s:log:${starter.id}`, starter.showLog, fa("align-left"), { cls: "lm-mini", title: "Protokoll", label: "Protokoll" }) : ""}
           ${button(`s:start:${starter.id}`, starter.start, fa("play"), { cls: "lm-mini play", title: `${starter.command} starten`, label: `${starter.name} starten`, keep: true })}`;
    const live = running
      ? `<span class="lm-live">${starter.url ? `${esc(starter.url)} · ` : ""}${esc(starter.since)}</span>`
      : starter.status === "starting" ? '<span class="lm-live">startet …</span>'
      : starter.status === "stopping" ? '<span class="lm-live">stoppt …</span>'
      : starter.error ? `<span class="lm-live error">${esc(starter.error)}</span>` : "";
    const log = starter.log && (running || busy) ? `<code class="lm-log ${esc(starter.log.stream || "")}">${esc(starter.log.text)}</code>` : "";
    const parts = starter.parts.length ? `<span class="lm-parts">${starter.parts.map((part) => `<span>${esc(part)}</span>`).join("")}</span>` : "";
    return `<div class="lm-starter is-${esc(starter.status)}">
      <span class="lm-state" aria-hidden="true"></span>
      <div class="lm-starter-main"><b>${esc(starter.name)}</b><code>${esc(starter.command)}</code>${parts}${live}${log}</div>
      <div class="lm-starter-acts">${actsHtml}</div>
    </div>`;
  }

  function menuMarkup(project) {
    const data = model(project);
    acts = new Map();
    const { title, sub } = titleParts(project);
    const [dot, dotLabel] = state(project);
    const chips = [
      dot ? `<span class="lm-chip ${dot}"><i class="lm-chip-dot"></i>${esc(dotLabel)}</span>` : "",
      data.url ? `<span class="lm-chip${data.webOffline ? " off" : ""}" title="${data.webOffline ? "Webserver ist aus" : ""}">${fa("globe")}${esc(data.url)}</span>` : "",
      `<span class="lm-chip quiet">${fa("clock", true)}${esc(data.when)}</span>`
    ].join("");

    const primary = button("primary", data.primary.run, `
      <span class="lm-cta-ico">${fa(data.primary.icon, data.primary.icon === "folder-open")}</span>
      <span class="lm-cta-text"><b>${esc(data.primary.label)}</b>${data.primary.hint ? `<small>${esc(data.primary.hint)}</small>` : ""}</span>
      <kbd>↵</kbd>`, { cls: "lm-cta" });

    const quick = [...data.quick.map((entry) => button(`q:${entry.id}`, entry.run, `
        <span class="lm-tile-ico">${fa(entry.icon, entry.regular)}</span><span class="lm-tile-label">${esc(entry.label)}</span><kbd>${keyLabel(entry.key)}</kbd>`,
        { cls: "lm-tile", title: entry.title, label: entry.title })),
      button("q:favorite", data.toggleFavorite, `
        <span class="lm-tile-ico">${fa("star", !data.favorite)}</span><span class="lm-tile-label">${data.favorite ? "Favorit" : "Merken"}</span><kbd>S</kbd>`,
        { cls: `lm-tile${data.favorite ? " fav" : ""}`, title: data.favorite ? "Aus Favoriten entfernen" : "Zu Favoriten", keep: true })];
    data.quick.forEach((entry) => acts.get(`q:${entry.id}`).key = entry.key);
    acts.get("q:favorite").key = "s";

    const blocks = [];
    if (data.starters.length || data.installers.length) {
      const installers = data.installers.map((installer) => `<div class="lm-starter is-install${installer.missing ? " missing" : ""}">
        <span class="lm-state" aria-hidden="true"></span>
        <div class="lm-starter-main"><b>${esc(installer.command)}</b><span class="lm-live ${installer.missing ? "warn" : ""}">${esc(installer.reason)}</span></div>
        <div class="lm-starter-acts">${installer.busy ? `<span class="lm-spin">${fa("spinner", false, " fa-spin")}</span>` : button(`i:${installer.id}`, installer.run, fa("download"), { cls: "lm-mini play", title: `${installer.command} ausführen`, label: `${installer.command} ausführen`, keep: true })}</div>
      </div>`).join("");
      blocks.push(`<section class="lm-block"><h3>Starter<small>${data.starters.length + data.installers.length}</small></h3>${installers}${data.starters.map(starterCard).join("")}</section>`);
    }
    if (data.scripts.length) {
      blocks.push(`<section class="lm-block"><h3>Skripte<small>${data.scripts.length}</small></h3><div class="lm-scripts">${data.scripts.map((script) => {
        const result = script.busy ? '<span class="lm-result busy">läuft …</span>'
          : script.last ? `<span class="lm-result ${script.last.outcome === "success" ? "ok" : script.last.outcome === "failed" ? "bad" : ""}">${fa(script.last.outcome === "success" ? "check" : script.last.outcome === "failed" ? "xmark" : "ban")}${esc([script.last.ago, script.last.duration].filter(Boolean).join(" · "))}</span>`
          : "";
        const run = script.busy
          ? button(`t:stop:${script.id}`, script.stop, fa("stop"), { cls: "lm-mini stop", title: "Abbrechen", label: `${script.name} abbrechen`, keep: true })
          : button(`t:run:${script.id}`, script.run, fa("play"), { cls: "lm-mini play", title: script.command, label: `${script.name} ausführen`, keep: true });
        return `<div class="lm-script"><span class="lm-script-name" title="${esc(script.command)}">${esc(script.name)}</span>${result}${run}</div>`;
      }).join("")}</div></section>`);
    }
    if (data.git) {
      const git = data.git;
      blocks.push(`<section class="lm-block">${button("git", git.run, `
        <span class="lm-git-head"><span class="lm-branch">${fa("code-branch")}${esc(git.branch)}</span><span class="lm-git-state ${esc(git.kind)}">${esc(git.label)}</span>${git.stale ? `<span class="lm-git-stale">${git.stale} alte Branches</span>` : ""}</span>
        ${git.commit ? `<span class="lm-commit"><span>${esc(git.commit.subject)}</span><small>${esc(git.commit.hash)} · ${esc(git.commit.ago)}</small></span>` : ""}
        ${git.activity.length ? `<span class="lm-activity">${sparkline(git.activity)}<small>30 Tage</small></span>` : ""}`, { cls: "lm-git", title: "In der Git-Zentrale öffnen" })}</section>`);
    }

    return `<span class="lm-caret" aria-hidden="true"></span>
      <div class="lm-glow" aria-hidden="true"></div>
      <div class="lm-shine" aria-hidden="true"></div>
      <header class="lm-hero">
        ${icon(project, title, dot, " big")}
        <div class="lm-title"><strong>${esc(title)}</strong><span>${esc(sub)}</span><div class="lm-chips">${chips}</div></div>
        <button type="button" class="lm-close" data-menu-close aria-label="Menü schließen" tabindex="-1">${fa("xmark")}</button>
      </header>
      <div class="lm-actions">${primary}<div class="lm-quick">${quick.join("")}</div></div>
      ${blocks.length ? `<div class="lm-scroll">${blocks.join("")}</div>` : ""}
      <footer class="lm-foot"><span><kbd>↑</kbd><kbd>↓</kbd> wählen</span><span><kbd>E</kbd><kbd>T</kbd><kbd>G</kbd> … direkt</span><span><kbd>esc</kbd> schließen</span></footer>`;
  }

  function focusAct(act) {
    const target = (act && pop.querySelector(`[data-act="${CSS.escape(act)}"]:not([disabled])`)) || pop.querySelector("[data-act]:not([disabled])");
    target?.focus({ preventScroll: true });
  }

  function placeMenu() {
    pop.classList.toggle("sheet", sheet.matches);
    if (sheet.matches || !menuAnchor?.isConnected) { pop.style.left = ""; pop.style.top = ""; return; }
    const gap = 16;
    const margin = 14;
    const rect = (menuAnchor.querySelector(".launcher-icon") || menuAnchor).getBoundingClientRect();
    const itemRect = (menuAnchor.closest(".launcher-signal") || menuAnchor).getBoundingClientRect();
    const width = pop.offsetWidth;
    const height = pop.offsetHeight;
    let side = "right";
    let left = itemRect.right + gap;
    if (left + width > innerWidth - margin) { left = itemRect.left - width - gap; side = "left"; }
    if (left < margin) { left = Math.min(Math.max(margin, itemRect.left), innerWidth - width - margin); side = "below"; }
    let top = side === "below" ? itemRect.bottom + gap : rect.top + rect.height / 2 - 46;
    top = Math.max(margin, Math.min(top, innerHeight - height - margin));
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
    pop.dataset.side = side;
    const caret = pop.querySelector(".lm-caret");
    if (caret) {
      if (side === "below") { caret.style.left = `${Math.round(Math.min(width - 28, Math.max(18, rect.left + rect.width / 2 - left - 7)))}px`; caret.style.top = ""; }
      else { caret.style.top = `${Math.round(Math.min(height - 28, Math.max(18, rect.top + rect.height / 2 - top - 7)))}px`; caret.style.left = ""; }
    }
    // Das Menü wächst aus dem Symbol heraus.
    const originY = Math.min(height, Math.max(0, rect.top + rect.height / 2 - top));
    pop.style.transformOrigin = side === "below" ? `${Math.round(rect.left + rect.width / 2 - left)}px 0` : `${side === "right" ? 0 : width}px ${Math.round(originY)}px`;
  }

  function openMenu(projectId, anchor, { focus = true } = {}) {
    const project = findProject(projectId);
    if (!project) return;
    if (menuProjectId === projectId && !pop.hidden) { closeMenu(); return; }
    atlas.querySelectorAll(".launcher-item.menu-open").forEach((node) => node.classList.remove("menu-open"));
    root.classList.add("menu-active");
    menuProjectId = projectId;
    menuAnchor = anchor;
    anchor?.classList.add("menu-open");
    const tone = anchor ? getComputedStyle(anchor).getPropertyValue("--tone").trim() : "";
    if (tone) pop.style.setProperty("--tone", tone);
    else pop.style.removeProperty("--tone");
    scene?.focus(tone || "");
    scene?.pulse(.45);
    menuHtml = menuMarkup(project);
    pop.innerHTML = menuHtml;
    pop.setAttribute("aria-label", `Aktionen für ${project.name}`);
    pop.hidden = false;
    placeMenu();
    if (!calm.matches) {
      const from = { right: "translateX(-18px)", left: "translateX(18px)", below: "translateY(-12px)" }[pop.dataset.side] || "translateY(28px)";
      pop.animate([{ opacity: 0, transform: `${from} scale(.92)`, filter: "blur(8px)" }, { opacity: 1, transform: "none", filter: "blur(0)" }], { duration: 420, easing: EASE });
      pop.querySelectorAll(".lm-cta, .lm-tile, .lm-block").forEach((node, index) => {
        node.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: 60 + index * 28, easing: EASE, fill: "backwards" });
      });
    }
    if (focus) focusAct("primary");
    onMenuOpen?.(project);
  }

  function closeMenu({ restoreFocus = true } = {}) {
    if (!menuProjectId) return;
    const anchorId = menuProjectId;
    const finish = () => {
      pop.hidden = true;
      pop.innerHTML = "";
    };
    root.classList.remove("menu-active");
    scene?.focus(null);
    menuAnchor?.classList.remove("menu-open");
    menuProjectId = null;
    menuHtml = "";
    acts = new Map();
    if (calm.matches) finish();
    else pop.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.97)", filter: "blur(4px)" }], { duration: 160, easing: "ease-in" }).finished.then(() => { if (!menuProjectId) finish(); }, finish);
    if (restoreFocus && active) {
      const anchor = atlas.querySelector(`[data-launch="${CSS.escape(anchorId || "")}"]`);
      (anchor || input).focus({ preventScroll: true });
    }
    menuAnchor = null;
  }

  // Live: Starter läuft jetzt, neue Log-Zeile, Favorit gesetzt … Das offene Menü zeichnet sich neu und behält den Fokus.
  function refreshMenu() {
    if (!menuProjectId) return;
    const project = findProject(menuProjectId);
    const anchor = atlas.querySelector(`[data-launch="${CSS.escape(menuProjectId)}"]`);
    if (!project || !anchor) { closeMenu({ restoreFocus: pop.contains(document.activeElement) }); return; }
    const moved = anchor !== menuAnchor;
    if (moved) { menuAnchor = anchor; anchor.classList.add("menu-open"); }
    const html = menuMarkup(project);
    if (html === menuHtml) { if (moved) placeMenu(); return; }
    const focused = document.activeElement?.closest?.("[data-act]")?.dataset.act;
    const scroll = pop.querySelector(".lm-scroll")?.scrollTop || 0;
    menuHtml = html;
    pop.innerHTML = html;
    const area = pop.querySelector(".lm-scroll");
    if (area) area.scrollTop = scroll;
    placeMenu();
    if (focused) focusAct(focused);
  }

  function activate(act) {
    const entry = acts.get(act);
    if (!entry) return;
    if (act === "primary" || /^(s:start|s:restart|i|t:run):/.test(act)) launchEffect(menuAnchor);
    if (!entry.keep) closeMenu({ restoreFocus: false });
    entry.run();
  }

  function shortcut(key) {
    for (const [act, entry] of acts) if (entry.key === key) { activate(act); return true; }
    return false;
  }

  pop.addEventListener("click", (event) => {
    if (event.target.closest("[data-menu-close]")) { closeMenu(); return; }
    const target = event.target.closest("[data-act]");
    if (target && !target.disabled) activate(target.dataset.act);
  });
  pop.addEventListener("pointermove", (event) => {
    const target = event.target.closest("[data-act]:not([disabled])");
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
  });
  pop.addEventListener("keydown", (event) => {
    const focusable = [...pop.querySelectorAll("[data-act]:not([disabled])")];
    const current = focusable.indexOf(document.activeElement);
    const inTiles = document.activeElement?.classList.contains("lm-tile");
    let move = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (!move && inTiles) move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (event.key === "Tab") move = event.shiftKey ? -1 : 1;
    if (move) {
      event.preventDefault();
      // Hoch/runter überspringt die Kachelreihe als Ganzes.
      let next = (current + move + focusable.length) % focusable.length;
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && inTiles) {
        while (focusable[next]?.classList.contains("lm-tile") && next !== current) next = (next + move + focusable.length) % focusable.length;
      }
      focusable[next]?.focus();
      return;
    }
    if (event.key === "Home") { event.preventDefault(); focusable[0]?.focus(); return; }
    if (event.key === "End") { event.preventDefault(); focusable.at(-1)?.focus(); return; }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey && shortcut(event.key.toLowerCase())) event.preventDefault();
  });
  document.addEventListener("pointerdown", (event) => {
    if (pop.hidden || !menuProjectId || pop.contains(event.target) || event.target.closest?.("[data-launch]") || event.target.closest?.("dialog")) return;
    closeMenu({ restoreFocus: false });
  });
  // Neben einem Projekt verankert verliert das Menü beim Scrollen den Bezug; das Blatt von unten bleibt stehen.
  root.addEventListener("scroll", () => { if (!sheet.matches) closeMenu({ restoreFocus: false }); }, { passive: true });

  let resizeFrame = 0;
  addEventListener("resize", () => {
    if (resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      measure();
      scene?.resize();
      if (!active) return;
      closeMenu({ restoreFocus: false });
      layout();
    });
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) scene?.stop();
    else scene?.start();
  });

  // ───── Tastatur in der Übersicht ─────
  // Pfeiltasten wandern zum nächsten Projekt in dieser Richtung, egal in welcher Gruppe es liegt.
  function spatial(from, key) {
    const origin = from.getBoundingClientRect();
    const ox = origin.left + origin.width / 2;
    const oy = origin.top + origin.height / 2;
    let best = null;
    for (const node of atlas.querySelectorAll("[data-launch]")) {
      if (node === from) continue;
      const rect = node.getBoundingClientRect();
      const dx = rect.left + rect.width / 2 - ox;
      const dy = rect.top + rect.height / 2 - oy;
      const [main, cross] = key === "ArrowRight" ? [dx, dy] : key === "ArrowLeft" ? [-dx, dy] : key === "ArrowDown" ? [dy, dx] : [-dy, dx];
      if (main <= 4) continue;
      const score = main + Math.abs(cross) * 2.2;
      if (!best || score < best.score) best = { node, score };
    }
    return best?.node || null;
  }

  function runPrimary(projectId) {
    const project = findProject(projectId);
    if (!project) return;
    launchEffect(atlas.querySelector(`[data-launch="${CSS.escape(projectId)}"]`));
    action(project).run();
  }

  atlas.addEventListener("click", (event) => {
    if (event.target.closest("[data-launcher-reset]")) {
      if (!total()) onWorkspace();
      else { onReset(); input.focus({ preventScroll: true }); }
      return;
    }
    const signal = event.target.closest("[data-signal]");
    if (signal) { signalActs.get(signal.dataset.signal)?.(); return; }
    const target = event.target.closest("[data-launch]");
    if (!target || target.classList.contains("launcher-ghost")) return;
    if (event.altKey) { const project = findProject(target.dataset.launch); if (project) details(project); return; }
    if (event.metaKey || event.ctrlKey) { runPrimary(target.dataset.launch); return; }
    // Per Tastatur geöffnet springt der Fokus ins Menü, mit der Maus bleibt er beim Projekt.
    openMenu(target.dataset.launch, target, { focus: event.detail === 0 });
  });
  atlas.addEventListener("contextmenu", (event) => {
    const target = event.target.closest("[data-launch]");
    if (!target) return;
    event.preventDefault();
    if (menuProjectId !== target.dataset.launch) openMenu(target.dataset.launch, target, { focus: false });
  });
  atlas.addEventListener("keydown", (event) => {
    const target = event.target.closest("[data-launch]");
    if (!target || !event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const next = spatial(target, event.key);
    if (next) { closeMenu({ restoreFocus: false }); next.focus(); }
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") input.focus();
  });
  function search() {
    closeMenu({ restoreFocus: false });
    onQuery(input.value);
    root.scrollTop = 0;
    render();
  }
  input.addEventListener("input", search);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      const target = atlas.querySelector("[data-launch].first") || atlas.querySelector("[data-launch]:not(.launcher-quiet)");
      if (!target) return;
      event.preventDefault();
      const id = target.dataset.launch;
      if (event.metaKey || event.ctrlKey) { runPrimary(id); return; }
      openMenu(id, target);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowRight" && input.selectionStart === input.value.length) {
      event.preventDefault();
      (atlas.querySelector("[data-launch].first") || atlas.querySelector("[data-launch], [data-signal]:enabled, [data-launcher-reset]"))?.focus();
    }
  });
  // Tippen irgendwo landet im Suchfeld, / springt hinein. Bei offenem Menü lösen Buchstaben dessen Kürzel aus.
  root.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape" && menuProjectId && !pop.contains(event.target)) { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.key === "Escape" && input.value) {
      event.preventDefault();
      input.value = "";
      search();
      input.focus({ preventScroll: true });
      return;
    }
    if (event.target === input || pop.contains(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (menuProjectId && event.key.length === 1 && shortcut(event.key.toLowerCase())) { event.preventDefault(); return; }
    if (event.key === "/") { event.preventDefault(); input.focus(); return; }
    if (event.key.length === 1 && /\S/.test(event.key)) input.focus();
  });
  return {
    open() {
      clearTimeout(leaving);
      active = true;
      root.classList.remove("leaving");
      root.inert = false;
      root.hidden = false;
      document.body.classList.add("launcher-open");
      lastHtml = "";
      entrance = true;
      measure();
      // Das Licht geht nur beim ersten Öffnen auf; beim Zurückkehren von einem anderen Ort steht der Himmel schon.
      scene?.start({ intro: !opened });
      opened = true;
      arrive();
      render();
      input.focus({ preventScroll: true });
    },
    // Die Bahnen blenden aus und geben Liste, Karten oder die Git-Zentrale frei.
    close() {
      if (!active) return;
      active = false;
      closeMenu({ restoreFocus: false });
      const finish = () => {
        root.hidden = true;
        root.inert = false;
        root.classList.remove("leaving", "arriving");
        canvas.classList.remove("arriving");
        document.body.classList.remove("launcher-open");
      };
      clearTimeout(leaving);
      clearTimeout(arriving);
      if (calm.matches) { finish(); return; }
      root.inert = true;
      root.classList.add("leaving");
      leaving = setTimeout(finish, 240);
    },
    render,
    refreshMenu,
    // Ort des Himmels: "orbit" für die Bahnen, "read" für Liste und Git-Übersicht (Planet steht, Licht zurückgenommen),
    // "work" hinter Glasflächen und "desk" im Repository (Planet links). covered: ein anderer Ort liegt über den Bahnen.
    place(name, covered = false) {
      scene?.place(name);
      document.documentElement.dataset.place = name;
      if (covered) closeMenu({ restoreFocus: false });
      if (active) root.inert = covered;
    },
    // Dasselbe Symbol wie auf den Bahnen, für Liste, Karten und (groß) die Projekt-Station.
    naming: titleParts,
    icon: (project, size = " big") => icon(project, titleParts(project).title, state(project)[0], size),
    get isOpen() { return active; },
    get menuProjectId() { return menuProjectId; }
  };
}
