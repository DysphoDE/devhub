// Suche in Liste, Bahnen und Palette. Für Pfade gelten beide Verzeichnistrenner.
function normalized(value, expandUmlauts) {
  let text = String(value ?? "").toLowerCase().normalize("NFD");
  if (expandUmlauts) text = text.replace(/([aou])\u0308/g, "$1e");
  return text.replace(/\p{M}/gu, "").replace(/ß/g, "ss").replace(/\\/g, "/");
}

export function fold(text) {
  return normalized(text, false);
}

export function searchWords(query) {
  return fold(query).split(/\s+/).filter(Boolean);
}

export function projectKeywords(project) {
  const fields = [project.description, project.kind, project.category, project.categoryPath,
    project.relativePath, project.git?.branch, project.defaultUrl, ...(project.technologies ?? [])];
  for (const launcher of project.launchers ?? []) {
    fields.push(launcher.name, launcher.command, launcher.relativeCwd, launcher.runtime?.url);
    if (launcher.port) fields.push(`:${launcher.port}`);
    for (const part of launcher.parts ?? []) fields.push(part.script, part.port ? `:${part.port}` : "");
  }
  return fields.filter(Boolean).join(" ");
}

function titleScore(title, word) {
  if (title.startsWith(word)) return 40;
  let index = title.indexOf(word);
  if (index < 0) return 0;
  while (index >= 0) {
    if (!/[\p{L}\p{N}]$/u.test(title.slice(0, index))) return 24;
    index = title.indexOf(word, index + 1);
  }
  return 12;
}

// „München“ ist auch als „Munchen“ und „Muenchen“ auffindbar. Das e in
// echten Buchstabenfolgen wie „Vue“ bleibt erhalten.
const umlautQuery = (word) => /[aou]e/.test(word);
const hasUmlauts = (value) => /[ÄÖÜäöü]|[aou]\u0308/i.test(value);

export function searchScore(label, keywords, words) {
  if (!words.length) return 0;
  const title = fold(label).trim().replace(/\s+/g, " ");
  const alias = words.some(umlautQuery) && hasUmlauts(label) ? normalized(label, true).trim().replace(/\s+/g, " ") : "";
  const query = words.join(" ");
  if (title === query || alias === query) return 60 * words.length;
  let score = 0, metadata, expanded;
  for (const word of words) {
    const points = Math.max(titleScore(title, word), alias && umlautQuery(word) ? titleScore(alias, word) : 0);
    if (points) { score += points; continue; }
    metadata ??= fold(keywords);
    if (!metadata.includes(word)) {
      if (!umlautQuery(word) || !hasUmlauts(keywords)) return -1;
      expanded ??= normalized(keywords, true);
      if (!expanded.includes(word)) return -1;
    }
    score += 2;
  }
  return score;
}

export function rankProjects(projects, words) {
  if (!words.length) return [...projects];
  return projects.map((project) => ({ project, score: searchScore(project.name, projectKeywords(project), words) }))
    .filter((hit) => hit.score >= 0)
    .sort((a, b) => b.score - a.score)
    .map((hit) => hit.project);
}

// Nur die Originalzeichen ausgeben und jeden Abschnitt vor dem Einfügen escapen.
// ß wird zu zwei Suchzeichen, ein kombinierter Akzent zu keinem. Daher bei
// Längenänderungen Treffer auf die ursprünglichen Zeichen zurückführen.
export function highlight(text, words, esc) {
  const source = String(text ?? "");
  if (!words.length) return esc(source);
  const marks = new Uint8Array(source.length);
  for (const expand of [false, true]) {
    if (expand && (!words.some(umlautQuery) || !hasUmlauts(source))) break;
    const value = normalized(source, expand);
    const hits = new Uint8Array(value.length);
    for (const word of words) {
      if (!word || (expand && !umlautQuery(word))) continue;
      for (let at = value.indexOf(word); at >= 0; at = value.indexOf(word, at + word.length)) {
        hits.fill(1, at, at + word.length);
      }
    }
    if (!hits.includes(1)) continue;
    if (value.length === source.length && !/\p{M}/u.test(source)) {
      for (let i = 0; i < hits.length; i++) marks[i] |= hits[i];
      continue;
    }
    let offset = 0;
    for (const { index, 0: character } of source.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
      const end = offset + normalized(character, expand).length;
      if (hits.subarray(offset, end).includes(1)) marks.fill(1, index, index + character.length);
      offset = end;
    }
  }
  let html = "";
  for (let start = 0, end = 0; start < source.length; start = end) {
    while (end < source.length && marks[end] === marks[start]) end++;
    const chunk = esc(source.slice(start, end));
    html += marks[start] ? `<mark>${chunk}</mark>` : chunk;
  }
  return html;
}
