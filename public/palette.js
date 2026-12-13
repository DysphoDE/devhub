import { highlight, searchScore, searchWords } from "./search.js";

const pageSize = 40;

// Erst alle Treffer ermitteln. Die Übersicht reserviert je Bereich einige Plätze,
// die Einzelansichten lassen sich ohne erneute Suche schrittweise erweitern.
export function paletteGroups(items, words, scope = "Alle", limit = pageSize) {
  const overview = scope === "Alle";
  const groups = new Map();
  for (const item of items) {
    if (!overview && item.group !== scope) continue;
    if (overview && !words.length && !["Projekte", "Befehle"].includes(item.group)) continue;
    const score = searchScore(item.label, `${item.hint || ""} ${item.keywords || ""}`, words);
    if (score < 0) continue;
    if (!groups.has(item.group)) groups.set(item.group, []);
    groups.get(item.group).push({ item, score });
  }
  return [...groups].map(([name, matches]) => {
    matches.sort((a, b) => b.score - a.score || (b.item.rank || 0) - (a.item.rank || 0));
    const max = overview ? (words.length ? 6 : 4) : limit;
    return { name, score: matches[0].score, count: matches.length, items: matches.slice(0, max).map(({ item }) => item) };
  }).sort((a, b) => b.score - a.score || Number(b.name === "Projekte") - Number(a.name === "Projekte"));
}

export function createPalette({ items, escapeHtml: esc, projectIcon, onOpen }) {
  const dialog = document.querySelector("#palette");
  const input = document.querySelector("#palette-input");
  const scopes = document.querySelector("#palette-scopes");
  const list = document.querySelector("#palette-list");
  const submit = document.querySelector("#palette-submit");
  const editor = document.querySelector("#palette-editor-key").parentElement;
  const browser = document.querySelector("#palette-browser-key").parentElement;
  let catalog = [];
  let scope = "Alle";
  let limit = pageSize;
  let results = [];
  let active = -1;

  function select(index, scroll = true) {
    const previous = list.querySelector(".active");
    previous?.classList.remove("active");
    previous?.setAttribute("aria-selected", "false");
    active = index;
    const item = results[index];
    submit.closest("footer").hidden = !item;
    if (!item) {
      input.removeAttribute("aria-activedescendant");
      return;
    }
    const row = list.querySelector(`#palette-item-${active}`);
    row.classList.add("active");
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    submit.textContent = item.more ? "Mehr anzeigen" : item.project ? "Station öffnen" : "Ausführen";
    editor.hidden = !item.editor;
    browser.hidden = !item.browser;
    if (scroll) row.scrollIntoView({ block: "nearest" });
  }

  function render({ previous, index = 0 } = {}) {
    const words = searchWords(input.value);
    const groups = paletteGroups(catalog, words, scope, limit);
    results = [];
    function row(item) {
      const i = results.push(item) - 1;
      const icon = item.project ? projectIcon(item.project) : `<i class="fa-solid fa-${esc(item.icon)}" aria-hidden="true"></i>`;
      const star = item.favorite ? '<i class="fa-solid fa-star launcher-star" aria-label="Favorit"></i>' : "";
      return `<button type="button" class="wb-palette-item${item.more ? " more" : ""}" id="palette-item-${i}" role="option" aria-selected="false" data-palette-index="${i}" tabindex="-1">
        ${icon}<span class="wb-palette-label">${star}${item.more ? esc(item.label) : highlight(item.label, words, esc)}</span>
        ${item.hint ? `<small class="${item.running ? "live" : ""}">${highlight(item.hint, words, esc)}</small>` : ""}</button>`;
    }
    list.innerHTML = groups.map(({ name, count, items }) => {
      const label = scope === "Alle" ? `Alle ${count} ${name === "GitHub" ? "Repositories" : name} anzeigen` : `Weitere anzeigen (${count - items.length})`;
      const more = count > items.length ? { more: name, icon: "arrow-right", label } : null;
      return `<p class="wb-palette-group" role="presentation">${name === "GitHub" ? "Von GitHub klonen" : name} <span>${count}</span></p>${items.map(row).join("")}${more ? row(more) : ""}`;
    }).join("") || `<p class="wb-palette-empty">${words.length ? `Keine Treffer für „${esc(input.value.trim())}“.` : "Keine Einträge in diesem Bereich."}</p>`;
    if (previous) {
      index = results.findIndex((entry) => entry.projectId === previous.projectId && entry.group === previous.group && entry.label === previous.label);
    } else if (!index) list.scrollTop = 0;
    select(results.length ? index : -1);
  }

  function search(nextScope) {
    scope = nextScope;
    limit = pageSize;
    for (const button of scopes.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.scope === scope));
    render();
  }

  function execute(index, modifier = null) {
    const item = results[index];
    if (!item) return;
    if (item.more) {
      if (scope === "Alle") search(item.more);
      else { limit += pageSize; render({ index }); }
      input.focus();
      return;
    }
    const action = modifier === "editor" ? item.editor : modifier === "browser" ? item.browser : item.run;
    if (!action) return;
    dialog.close();
    action();
  }

  function refreshCatalog() {
    catalog = items();
    scopes.querySelector('[data-scope="GitHub"]').hidden = !catalog.some((item) => item.group === "GitHub");
  }

  function open(initialScope = "Alle") {
    input.value = "";
    onOpen?.();
    refreshCatalog();
    search(initialScope);
    if (!dialog.open) dialog.showModal();
    input.focus();
  }

  input.addEventListener("input", () => { limit = pageSize; render(); });
  input.addEventListener("keydown", (event) => {
    if (event.isComposing || !results.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown" ? active + 1 : Math.max(0, active) - 1;
      select((next + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      execute(active, event.metaKey || event.ctrlKey ? "editor" : event.altKey ? "browser" : null);
    }
  });
  scopes.addEventListener("click", (event) => {
    const button = event.target.closest("[data-scope]");
    if (button) { search(button.dataset.scope); input.focus(); }
  });
  list.addEventListener("click", (event) => {
    const button = event.target.closest("[data-palette-index]");
    if (button) execute(Number(button.dataset.paletteIndex));
  });
  list.addEventListener("mousemove", (event) => {
    const button = event.target.closest("[data-palette-index]");
    if (button && Number(button.dataset.paletteIndex) !== active) select(Number(button.dataset.paletteIndex), false);
  });
  document.querySelector("#palette-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { if (!dialog.open) { catalog = []; results = []; list.replaceChildren(); } });

  return { open, refresh() {
    if (!dialog.open) return;
    refreshCatalog();
    render({ previous: results[active] });
  } };
}
