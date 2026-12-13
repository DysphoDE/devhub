// Wie der ProcessManager behalten wir nur die letzten 600 Zeilen.
const LIMIT = 600;
const clock = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

// Live-Ereignisse aus der ersten Antwort können vor oder nach ihr ankommen.
// Jede Übereinstimmung nur einmal verbrauchen, auch bei gleicher Millisekunde.
export function afterSnapshot(snapshot) {
  let next = 0;
  return (entry) => {
    while (next < snapshot.length && snapshot[next].timestamp < entry.timestamp) next++;
    for (let i = next; i < snapshot.length && snapshot[i].timestamp === entry.timestamp; i++) {
      if (snapshot[i].stream === entry.stream && snapshot[i].text === entry.text) {
        next = i + 1;
        return false;
      }
    }
    return true;
  };
}

// Den Originaltext durchsuchen und erst beim Ausgeben maskieren, damit auch < und & Treffer sind.
export function logFilter(query, errorsOnly, escapeHtml) {
  const pattern = query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu") : null;
  return ({ stream, text }) => {
    if (errorsOnly && stream !== "stderr") return null;
    if (!pattern) return { html: escapeHtml(text), hits: 0 };
    let html = "", end = 0, hits = 0;
    for (const match of text.matchAll(pattern)) {
      html += escapeHtml(text.slice(end, match.index)) + "<mark>" + escapeHtml(match[0]) + "</mark>";
      end = match.index + match[0].length;
      hits++;
    }
    return hits ? { html: html + escapeHtml(text.slice(end)), hits } : null;
  };
}

export function createLogViewer({ api, findLauncher, runLauncher, statusLabels, escapeHtml, toast }) {
  const dialog = document.querySelector("#log-dialog");
  const output = dialog.querySelector("#log-output");
  const input = dialog.querySelector("#log-filter");
  const stderr = dialog.querySelector("#log-stderr");
  const restart = dialog.querySelector("#restart-log");
  const copy = dialog.querySelector("#copy-log");
  const clear = dialog.querySelector("#clear-log");
  const jump = dialog.querySelector("#log-jump");
  const count = dialog.querySelector("#log-count");
  const state = dialog.querySelector("#log-state");
  const notice = dialog.querySelector("#log-notice");
  let session = null;
  let rows = [];
  let queue = [];
  let frame = 0;
  let follow = true;
  let noticeTimer = 0;

  function notify(message, error = false) {
    if (!dialog.open) { toast(message, error ? "error" : "success"); return; }
    // Der globale Toast liegt hinter dem modalen Dialog.
    clearTimeout(noticeTimer);
    notice.textContent = message;
    notice.classList.toggle("error", error);
    notice.hidden = false;
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 2500);
  }

  function update(id, runtime) {
    if (session?.id !== id) return;
    state.textContent = statusLabels[runtime.status] || runtime.status;
    state.dataset.status = runtime.status;
    restart.disabled = ["starting", "stopping"].includes(runtime.status);
  }

  function toEnd() {
    follow = true;
    jump.hidden = true;
    output.scrollTop = output.scrollHeight;
  }

  output.addEventListener("scroll", () => {
    follow = output.scrollHeight - output.clientHeight - output.scrollTop <= 8;
    jump.hidden = follow;
  }, { passive: true });

  function line(entry, filter) {
    const match = filter(entry);
    if (!match) return { entry };
    const time = clock.format(new Date(entry.timestamp));
    const node = document.createElement("span");
    node.className = "log-line " + entry.stream;
    node.innerHTML = `<span class="log-time">${time}</span><span>${match.html}</span>`;
    return { entry, node, time, hits: match.hits };
  }

  // Pro Bild nur neue Zeilen anhängen, damit Auswahl und Leseposition erhalten bleiben.
  function flush() {
    frame = 0;
    const removed = rows.splice(0, Math.max(0, rows.length + queue.length - LIMIT));
    if (removed.length) {
      const height = follow ? 0 : output.scrollHeight;
      for (const row of removed) row.node?.remove();
      if (!follow) output.scrollTop -= height - output.scrollHeight;
    }
    const query = input.value.trim();
    const errorsOnly = stderr.getAttribute("aria-pressed") === "true";
    const filter = logFilter(query, errorsOnly, escapeHtml);
    const fragment = document.createDocumentFragment();
    for (const entry of queue) {
      const row = line(entry, filter);
      rows.push(row);
      if (row.node) fragment.append(row.node);
    }
    queue = [];
    const visible = rows.filter((row) => row.node);
    const total = rows.length + (rows.length === 1 ? " Zeile" : " Zeilen");
    const hits = visible.reduce((n, row) => n + row.hits, 0);
    count.textContent = query ? hits + " Treffer · " + visible.length + " von " + total
      : errorsOnly ? visible.length + " von " + total : total;
    clear.disabled = !rows.length && !session.loading;
    copy.disabled = !visible.length;
    if (visible.length) {
      output.querySelector(".log-placeholder")?.remove();
      output.append(fragment);
    } else {
      const empty = document.createElement("span");
      empty.className = "log-placeholder";
      empty.textContent = rows.length ? "Keine passenden Zeilen. Ändere den Filter."
        : session.loading ? "Protokoll wird geladen …" : session.empty;
      output.replaceChildren(empty);
    }
    if (follow) toEnd();
  }

  function buffer() {
    return rows.map(({ entry }) => entry).concat(queue).slice(-LIMIT);
  }

  function render(entries) {
    cancelAnimationFrame(frame);
    rows = [];
    queue = entries.slice(-LIMIT);
    output.replaceChildren();
    follow = true;
    flush();
  }

  function append(id, entry) {
    if (session?.id !== id || !dialog.open || session.accept?.(entry) === false) return;
    queue.push(entry);
    if (queue.length > LIMIT) queue.shift();
    if (!frame) frame = requestAnimationFrame(flush);
  }

  async function open(id) {
    const found = findLauncher(id);
    if (!found) return;
    const current = { id, loading: true, empty: "Noch keine Ausgabe. Starte den Prozess, um Logs zu sehen." };
    session = current;
    const { project, launcher } = found;
    dialog.querySelector("#log-title").textContent = project.name + " / " + launcher.name;
    const command = dialog.querySelector("#log-command");
    command.textContent = command.title = [launcher.relativeCwd, launcher.command].filter((part) => part && part !== ".").join(" · ");
    update(id, launcher.runtime);
    input.value = "";
    stderr.setAttribute("aria-pressed", "false");
    notice.hidden = true;
    render([]);
    if (!dialog.open) dialog.showModal();
    try {
      const { logs } = await api(`/api/launchers/${id}/logs`);
      if (current !== session || !current.loading || !dialog.open) return;
      current.loading = false;
      current.accept = afterSnapshot(logs);
      render(logs.concat(buffer().filter(current.accept)));
    } catch (error) {
      if (current !== session || !current.loading || !dialog.open) return;
      current.loading = false;
      current.empty = "Protokoll konnte nicht geladen werden.";
      render(buffer());
      notify(error.message, true);
    }
  }

  input.addEventListener("input", () => render(buffer()));
  stderr.addEventListener("click", () => {
    stderr.setAttribute("aria-pressed", String(stderr.getAttribute("aria-pressed") !== "true"));
    render(buffer());
  });
  copy.addEventListener("click", async () => {
    const text = rows.filter((row) => row.node).map(({ time, entry }) => time + "  " + entry.text).join("\n");
    try {
      await navigator.clipboard.writeText(text);
      notify("Sichtbare Zeilen kopiert.");
    } catch { notify("Kopieren war nicht möglich.", true); }
  });
  clear.addEventListener("click", () => {
    session.loading = false;
    session.empty = "Ansicht geleert. Neue Ausgaben erscheinen weiterhin live.";
    render([]);
  });
  restart.addEventListener("click", async () => {
    const current = session;
    restart.disabled = true;
    await runLauncher(current.id, "restart");
    const found = findLauncher(current.id);
    if (found && current === session) update(current.id, found.launcher.runtime);
  });
  jump.addEventListener("click", () => { toEnd(); output.focus({ preventScroll: true }); });
  dialog.querySelector("#close-log").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    session = null;
    cancelAnimationFrame(frame);
    clearTimeout(noticeTimer);
    frame = 0;
    rows = [];
    queue = [];
    output.replaceChildren();
  });
  return { open, append, update };
}
