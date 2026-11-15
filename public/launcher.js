// Startrampe: alle Projekte als Sternbild um den Planeten im Hintergrund.
// Ein Klick öffnet das Aktionsmenü, Tippen filtert, Enter öffnet das Menü des ersten Treffers.
// Daten und Aktionen liefert app.js (model, action); hier liegen Layout, Bewegung, Menü und Tastatur.
export function createLauncher({ projects, categoryGroups, action, model, onMenuOpen, details, escapeHtml: esc, onClose, modKeyLabel }) {
  const root = document.querySelector("#launcher");
  const atlas = document.querySelector("#launcher-atlas");
  const input = document.querySelector("#launcher-input");
  const status = document.querySelector("#launcher-status");
  const count = document.querySelector("#launcher-count");
  const intro = root.querySelector(".launcher-intro");
  document.querySelector("#launcher-mod-key").textContent = modKeyLabel;

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const wide = matchMedia("(min-width: 1181px)");
  const sheet = matchMedia("(max-width: 720px)");

  let lastHtml = "";
  let firstId = null;
  let entrance = false;

  // ───── Geometrie des Hintergrunds ─────
  // bg.jpg liegt mit cover links an. Der leuchtende Planetenrand, gemessen als Anteil der Bildbreite
  // je Anteil der Bildhöhe (unterhalb von 76 % fortgesetzt, dort verdecken Lichtfäden die Kante).
  const IMAGE = { width: 2048, height: 1152 };
  const LIMB = [[0, .15], [.04, .184], [.08, .211], [.12, .233], [.16, .25], [.2, .265], [.24, .277], [.28, .288], [.32, .295], [.36, .302],
    [.4, .305], [.44, .309], [.48, .31], [.52, .31], [.56, .308], [.6, .303], [.64, .297], [.68, .289], [.72, .279], [.76, .266],
    [.8, .25], [.84, .233], [.88, .205], [.92, .175], [.96, .14], [1, .1]];

  // Die Himmelsfläche ragt 16 px über jeden Rand (Parallaxe); das Bild liegt links an der Fensterkante.
  function imageBox() {
    const bleed = 16;
    const scale = Math.max((innerWidth + bleed * 2) / IMAGE.width, (innerHeight + bleed * 2) / IMAGE.height);
    const height = IMAGE.height * scale;
    return { width: IMAGE.width * scale, height, top: -bleed + (innerHeight + bleed * 2 - height) / 2 };
  }

  // x-Position des Planetenrands auf Höhe y (Viewport-Pixel).
  function limbX(y) {
    const box = imageBox();
    const f = Math.min(1, Math.max(0, (y - box.top) / box.height));
    const index = Math.min(LIMB.length - 2, Math.floor(f / .04));
    const [f0, x0] = LIMB[index];
    const [f1, x1] = LIMB[index + 1];
    return (x0 + (x1 - x0) * ((f - f0) / (f1 - f0))) * box.width;
  }

  // ───── Hilfen ─────
  const stackGroups = [
    { key: "web", label: "Web", tone: "violet", kinds: ["HTML", "Static", "PHP-Seite"] },
    { key: "php", label: "PHP", tone: "teal", kinds: ["PHP", "Laravel", "Symfony"] },
    { key: "js", label: "JavaScript", tone: "blue", kinds: ["React", "Vue", "Next.js", "Node.js", "Svelte", "Astro"] },
    { key: "py", label: "Python", tone: "amber", kinds: ["Python"] }
  ];
  const categoryTones = ["violet", "teal", "amber", "rose", "blue", "green", "orange"];

  const fold = (value) => String(value ?? "").toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
  const stripEmoji = (value) => String(value).replace(/^[\p{Extended_Pictographic}️‍\s]+/u, "").trim() || String(value);
  const host = (url) => { try { return new URL(url).host; } catch { return ""; } };
  const findProject = (id) => projects().find((candidate) => candidate.id === id) || null;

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

  // Treffer im Namen hervorheben. Nur wenn das Falten die Länge nicht ändert (ß), sonst ohne Markierung.
  function highlight(text, words) {
    if (!words.length) return esc(text);
    const folded = fold(text);
    if (folded.length !== text.length) return esc(text);
    const marks = new Array(text.length).fill(false);
    for (const word of words) {
      const index = folded.indexOf(word);
      if (index >= 0) for (let i = index; i < index + word.length; i += 1) marks[i] = true;
    }
    let html = "";
    let open = false;
    for (let i = 0; i < text.length; i += 1) {
      if (marks[i] && !open) { html += "<mark>"; open = true; }
      if (!marks[i] && open) { html += "</mark>"; open = false; }
      html += esc(text[i]);
    }
    return open ? `${html}</mark>` : html;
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
    return `<li><button type="button" class="launcher-item" data-launch="${esc(project.id)}" aria-haspopup="menu" aria-label="${esc([project.name, dotLabel].filter(Boolean).join(" · "))}">
      ${icon(project, title, dot)}<span class="launcher-text"><span class="launcher-name">${highlight(title, words)}</span><span class="launcher-sub">${esc(sub)}</span></span>
    </button></li>`;
  }

  function groupsFor(list) {
    const categories = categoryGroups(list);
    if (categories) return categories.map((group, index) => ({ ...group, tone: categoryTones[index % categoryTones.length] }));
    const groups = stackGroups.map((group) => ({ ...group, items: [] }));
    const rest = { key: "rest", label: "Sonstiges", tone: "rose", items: [] };
    for (const project of list) (groups.find((group) => group.kinds.includes(project.kind)) || rest).items.push(project);
    // Große Gruppen zuerst: das Layout packt sie in die erste Reihe, nah am Planeten.
    return [...groups, rest].filter((group) => group.items.length).sort((a, b) => b.items.length - a.items.length);
  }

  function matches(project, words) {
    if (!words.length) return true;
    const haystack = fold([project.name, project.description, project.kind, project.relativePath, project.category, host(project.defaultUrl), ...project.technologies].join(" "));
    return words.every((word) => haystack.includes(word));
  }

  // ───── Layout: Gruppen in Reihen um den Planeten ─────
  // Grundmaße bei Skalierung 1. Das Layout probiert größere Skalierungen und nimmt die größte, die passt.
  const BASE = { col: 212, colGap: 10, groupGap: 52, maxGroupGap: 130, rowGap: 46, label: 38, item: 58, margin: 60 };
  const L = { top: 92, bottom: 64, right: 44 };
  const SCALES = [1.6, 1.5, 1.42, 1.35, 1.28, 1.22, 1.16, 1.1, 1.05, 1];

  const scaled = (factor) => Object.fromEntries(Object.entries(BASE).map(([key, value]) => [key, value * factor]));

  const groupLines = (count, cols) => Math.ceil(count / cols);

  // Packt Gruppen in Reihen mit höchstens k Gruppen. Spalten bekommt immer die höchste Gruppe der Reihe,
  // solange das die Reihe flacher macht und in die Breite passt. Wertet leere Felder und Überhöhe.
  function pack(groups, k, width, height, D) {
    const rows = [];
    let index = 0;
    while (index < groups.length) {
      const row = { groups: [], width: 0 };
      while (index < groups.length && row.groups.length < k) {
        const need = (row.groups.length ? D.groupGap : 0) + D.col;
        if (row.groups.length && row.width + need > width) break;
        row.groups.push({ group: groups[index], cols: 1 });
        row.width += need;
        index += 1;
      }
      for (;;) {
        const tall = Math.max(...row.groups.map((entry) => Math.ceil(entry.group.items.length / entry.cols)));
        const top = row.groups.filter((entry) => Math.ceil(entry.group.items.length / entry.cols) === tall);
        if (top.some((entry) => entry.cols >= entry.group.items.length)) break;
        const extra = top.length * (D.col + D.colGap);
        if (row.width + extra > width) break;
        top.forEach((entry) => { entry.cols += 1; });
        row.width += extra;
      }
      row.lines = Math.max(...row.groups.map((entry) => groupLines(entry.group.items.length, entry.cols)));
      row.height = D.label + row.lines * D.item;
      rows.push(row);
    }
    const total = rows.reduce((sum, row) => sum + row.height, 0) + (rows.length - 1) * D.rowGap;
    const waste = rows.reduce((sum, row) => sum + row.groups.reduce((part, entry) => part + entry.cols * Math.ceil(row.lines) - entry.group.items.length, 0), 0);
    const overflow = Math.max(0, total - height) / D.item;
    const tooWide = rows.some((row) => row.width > width);
    return { rows, total, fits: total <= height && !tooWide, score: waste + overflow * 4 + rows.length * .6 + (tooWide ? 100 : 0) };
  }

  function bestPack(groups, width, height, D) {
    let best = null;
    for (let k = 1; k <= groups.length; k += 1) {
      const candidate = pack(groups, k, width, height, D);
      if (!best || candidate.score < best.score - .01) best = candidate;
    }
    return best;
  }

  // Engster Planetenrand im Höhenbereich einer Reihe, dazu Abstand zur linken Spalte, wo sie danebenliegt.
  function leftEdge(top, bottom, scroll, margin = BASE.margin) {
    let edge = 0;
    for (let y = top; y <= bottom; y += 12) edge = Math.max(edge, limbX(y - scroll));
    edge += margin;
    const box = intro.getBoundingClientRect();
    if (bottom - scroll > box.top - 24 && top - scroll < box.bottom + 24) edge = Math.max(edge, box.right + 56);
    return edge;
  }

  function layout() {
    const sections = [...atlas.querySelectorAll(".launcher-group")];
    if (!wide.matches || !sections.length) {
      atlas.classList.remove("placed");
      atlas.style.height = "";
      atlas.style.removeProperty("--ls");
      for (const section of sections) {
        section.style.left = ""; section.style.top = ""; section.style.width = "";
        section.querySelector(".launcher-items").style.gridTemplateColumns = "";
      }
      return;
    }
    atlas.classList.add("placed");
    const groups = sections.map((section) => ({ section, items: section.querySelectorAll(".launcher-item") }));
    const right = innerWidth - L.right;
    const middle = innerHeight / 2;
    const height = innerHeight - L.top - L.bottom;
    // Größte Skalierung, bei der alles ohne Scrollen passt; sonst die kleinste.
    let factor = 1;
    let D = scaled(1);
    let best = null;
    for (const candidate of SCALES) {
      const dims = scaled(candidate);
      const width = right - leftEdge(middle - 120, middle + 120, 0, dims.margin);
      const result = bestPack(groups, width, height, dims);
      if (result.fits || candidate === 1) { factor = candidate; D = dims; best = result; break; }
    }
    atlas.style.setProperty("--ls", factor.toFixed(3));
    const atlasTop = atlas.getBoundingClientRect().top + root.scrollTop;
    let y = Math.max(L.top, L.top + (height - best.total) / 2);
    for (const row of best.rows) {
      const left = Math.min(leftEdge(y, y + row.height, root.scrollTop, D.margin), right - row.width);
      // Freie Breite weitet die Abstände zwischen den Gruppen, bis zu einer Obergrenze.
      const spare = right - left - row.width;
      const gap = row.groups.length > 1 ? Math.min(D.maxGroupGap, D.groupGap + spare / (row.groups.length - 1) * .5) : 0;
      let x = left;
      for (const entry of row.groups) {
        const groupWidth = entry.cols * D.col + (entry.cols - 1) * D.colGap;
        const section = entry.group.section;
        section.style.left = `${Math.round(x)}px`;
        section.style.top = `${Math.round(y - atlasTop)}px`;
        section.style.width = `${groupWidth}px`;
        section.querySelector(".launcher-items").style.gridTemplateColumns = `repeat(${entry.cols}, ${Math.round(D.col)}px)`;
        float(section, factor);
        x += groupWidth + gap;
      }
      y += row.height + D.rowGap;
    }
    atlas.style.height = `${Math.max(0, Math.round(y - D.rowGap + L.bottom - atlasTop))}px`;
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
    root.classList.remove("arriving");
    void root.offsetWidth;
    root.classList.add("arriving");
    clearTimeout(animateEntrance.timer);
    animateEntrance.timer = setTimeout(() => root.classList.remove("arriving"), 2200);
  }

  // ───── Lichtpartikel entlang der Bänder ─────
  const flow = (() => {
    const canvas = document.createElement("canvas");
    canvas.className = "launcher-flow";
    canvas.setAttribute("aria-hidden", "true");
    root.querySelector(".launcher-sky").after(canvas);
    const context = canvas.getContext("2d");
    // Farben der Bänder von oben nach unten, wie im Bild.
    const palette = [[196, 120, 255], [150, 110, 255], [96, 150, 255], [70, 205, 255], [70, 235, 190], [170, 240, 100], [255, 205, 90], [255, 150, 80], [255, 110, 120]];
    let particles = [];
    let frame = 0;
    let last = 0;
    let ratio = 1;

    function resize() {
      ratio = Math.min(2, devicePixelRatio || 1);
      canvas.width = Math.round(innerWidth * ratio);
      canvas.height = Math.round(innerHeight * ratio);
    }

    function spawn(age = 0) {
      const box = imageBox();
      const f = .16 + Math.random() * .68;
      const y = box.top + box.height * f;
      const x = limbX(y) - 6;
      const color = palette[Math.min(palette.length - 1, Math.floor(((f - .16) / .68) * palette.length))];
      const speed = 38 + Math.random() * 90;
      return {
        x, y, x0: x, y0: y, color, speed,
        slope: (f - .5) * .42 + (Math.random() - .5) * .12,
        amp: 4 + Math.random() * 16, freq: .003 + Math.random() * .005, phase: Math.random() * 6.28,
        size: .7 + Math.random() * 1.5, tail: 26 + Math.random() * 70,
        life: age, span: (innerWidth - x) / speed * (.45 + Math.random() * .55)
      };
    }

    function pathY(p, x) {
      return p.y0 + (x - p.x0) * p.slope + Math.sin(x * p.freq + p.phase) * p.amp;
    }

    function tick(now) {
      frame = requestAnimationFrame(tick);
      const dt = Math.min(.05, (now - last) / 1000 || 0);
      last = now;
      const target = Math.round(Math.min(90, innerWidth / 22));
      while (particles.length < target) particles.push(spawn(Math.random() * 4));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, innerWidth, innerHeight);
      context.globalCompositeOperation = "lighter";
      particles = particles.filter((p) => {
        p.life += dt;
        p.x += p.speed * dt;
        if (p.life > p.span || p.x > innerWidth + 40) return false;
        const fade = Math.min(1, p.life / .8, (p.span - p.life) / 1.2);
        const y = pathY(p, p.x);
        const tx = p.x - p.tail;
        const gradient = context.createLinearGradient(tx, pathY(p, tx), p.x, y);
        const [r, g, b] = p.color;
        gradient.addColorStop(0, `rgba(${r},${g},${b},0)`);
        gradient.addColorStop(1, `rgba(${r},${g},${b},${.55 * fade})`);
        context.strokeStyle = gradient;
        context.lineWidth = p.size;
        context.beginPath();
        context.moveTo(tx, pathY(p, tx));
        context.quadraticCurveTo(p.x - p.tail / 2, pathY(p, p.x - p.tail / 2), p.x, y);
        context.stroke();
        context.fillStyle = `rgba(${Math.min(255, r + 60)},${Math.min(255, g + 60)},${Math.min(255, b + 60)},${.9 * fade})`;
        context.beginPath();
        context.arc(p.x, y, p.size * 1.1, 0, 6.283);
        context.fill();
        return true;
      });
    }

    return {
      start() {
        if (frame || calm.matches || document.hidden || root.hidden) return;
        resize();
        last = performance.now();
        frame = requestAnimationFrame(tick);
      },
      stop() {
        cancelAnimationFrame(frame);
        frame = 0;
        context.clearRect(0, 0, canvas.width, canvas.height);
      },
      resize() { if (frame) resize(); }
    };
  })();

  // Der Hintergrund folgt sanft dem Zeiger.
  let parallaxFrame = 0;
  root.addEventListener("pointermove", (event) => {
    if (calm.matches || parallaxFrame) return;
    parallaxFrame = requestAnimationFrame(() => {
      parallaxFrame = 0;
      root.style.setProperty("--px", (event.clientX / innerWidth - .5).toFixed(3));
      root.style.setProperty("--py", (event.clientY / innerHeight - .5).toFixed(3));
    });
  });

  // ───── Zeichnen ─────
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
      html = groups.map((group) => `<section class="launcher-group tone-${group.tone}" data-group="${esc(group.key)}">
        <h2 class="launcher-label"><span>${esc(group.label)}</span><small>${group.items.length}</small></h2>
        <ul class="launcher-items">${group.items.map((project) => item(project, words)).join("")}</ul>
      </section>`).join("");
    }
    if (html !== lastHtml) {
      const before = entrance ? new Map() : snapshot();
      atlas.innerHTML = html;
      lastHtml = html;
      layout();
      if (entrance) animateEntrance();
      else animateChange(before);
      entrance = false;
    }
    atlas.querySelectorAll(".launcher-item.first").forEach((node) => node.classList.remove("first"));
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
    const html = `<span>${all.length} Projekte</span>${part("run", running, running === 1 ? "läuft" : "laufen")}${part("dirty", dirty, "mit Änderungen")}${part("ahead", ahead, "ungepusht")}`;
    if (status.innerHTML !== html) status.innerHTML = html;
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
    const itemRect = menuAnchor.getBoundingClientRect();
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
    menuHtml = menuMarkup(project);
    pop.innerHTML = menuHtml;
    pop.setAttribute("aria-label", `Aktionen für ${project.name}`);
    pop.hidden = false;
    placeMenu();
    if (!calm.matches) {
      const from = { right: "translateX(-14px)", left: "translateX(14px)", below: "translateY(-10px)" }[pop.dataset.side] || "translateY(24px)";
      pop.animate([{ opacity: 0, transform: `${from} scale(.96)`, filter: "blur(6px)" }, { opacity: 1, transform: "none", filter: "blur(0)" }], { duration: 340, easing: EASE });
      pop.querySelectorAll(".lm-cta, .lm-tile, .lm-block").forEach((node, index) => {
        node.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: 60 + index * 28, easing: EASE, fill: "backwards" });
      });
    }
    if (focus) focusAct("primary");
    onMenuOpen?.(project);
  }

  function closeMenu({ restoreFocus = true } = {}) {
    if (pop.hidden) return;
    const anchorId = menuProjectId;
    const finish = () => {
      pop.hidden = true;
      pop.innerHTML = "";
    };
    root.classList.remove("menu-active");
    menuAnchor?.classList.remove("menu-open");
    menuProjectId = null;
    menuHtml = "";
    acts = new Map();
    if (calm.matches) finish();
    else pop.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(.97)", filter: "blur(4px)" }], { duration: 160, easing: "ease-in" }).finished.then(() => { if (!menuProjectId) finish(); }, finish);
    if (restoreFocus && !root.hidden) {
      const anchor = atlas.querySelector(`[data-launch="${CSS.escape(anchorId || "")}"]`);
      (anchor || input).focus({ preventScroll: true });
    }
    menuAnchor = null;
  }

  // Live: Starter läuft jetzt, neue Log-Zeile, Favorit gesetzt … Das offene Menü zeichnet sich neu und behält den Fokus.
  function refreshMenu() {
    if (!menuProjectId) return;
    const project = findProject(menuProjectId);
    if (!project) { closeMenu({ restoreFocus: false }); return; }
    const anchor = atlas.querySelector(`[data-launch="${CSS.escape(menuProjectId)}"]`);
    if (anchor && anchor !== menuAnchor) { menuAnchor = anchor; anchor.classList.add("menu-open"); }
    const html = menuMarkup(project);
    if (html === menuHtml) return;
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
    if (root.hidden || resizeFrame) return;
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = 0;
      closeMenu({ restoreFocus: false });
      layout();
      flow.resize();
    });
  });
  document.addEventListener("visibilitychange", () => (document.hidden ? flow.stop() : flow.start()));
  calm.addEventListener?.("change", () => (calm.matches ? flow.stop() : flow.start()));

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
    if (project) action(project).run();
  }

  atlas.addEventListener("click", (event) => {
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
  input.addEventListener("input", () => { closeMenu({ restoreFocus: false }); render(); });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (firstId || (!input.value && atlas.querySelector("[data-launch]")))) {
      event.preventDefault();
      const id = firstId || atlas.querySelector("[data-launch]").dataset.launch;
      if (event.metaKey || event.ctrlKey) { runPrimary(id); return; }
      openMenu(id, atlas.querySelector(`[data-launch="${CSS.escape(id)}"]`));
      return;
    }
    if (event.key === "Escape" && input.value) { event.preventDefault(); input.value = ""; render(); }
    if (event.key === "ArrowDown" || event.key === "ArrowRight" && input.selectionStart === input.value.length) {
      event.preventDefault();
      (atlas.querySelector(".launcher-item.first") || atlas.querySelector(".launcher-item"))?.focus();
    }
  });
  // Tippen irgendwo landet im Suchfeld, / springt hinein. Bei offenem Menü lösen Buchstaben dessen Kürzel aus.
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menuProjectId && !pop.contains(event.target)) { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (event.target === input || pop.contains(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (menuProjectId && event.key.length === 1 && shortcut(event.key.toLowerCase())) { event.preventDefault(); return; }
    if (event.key === "/") { event.preventDefault(); input.focus(); return; }
    if (event.key.length === 1 && /\S/.test(event.key)) input.focus();
  });
  document.querySelector("#launcher-close").addEventListener("click", onClose);

  return {
    open() {
      root.hidden = false;
      document.body.classList.add("launcher-open");
      lastHtml = "";
      entrance = true;
      render();
      flow.start();
      input.focus({ preventScroll: true });
    },
    close() {
      closeMenu({ restoreFocus: false });
      flow.stop();
      root.hidden = true;
      document.body.classList.remove("launcher-open");
    },
    render,
    refreshMenu,
    get isOpen() { return !root.hidden; },
    get menuProjectId() { return menuProjectId; }
  };
}
