import assert from "node:assert/strict";
import test from "node:test";
import { fold, highlight, projectKeywords, rankProjects, searchScore, searchWords } from "../public/search.js";

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

test("die Suche ignoriert Großschreibung, Akzente und Pfadtrenner", () => {
  assert.deepEqual(searchWords("  STRAẞE   Crème\tWeb\\App "), ["strasse", "creme", "web/app"]);
  assert.deepEqual(searchWords(" \n\t "), []);
  assert.equal(fold("MÜNCHEN"), fold("Mu\u0308nchen"));
  for (const query of ["münchen", "munchen", "muenchen"]) {
    assert.ok(searchScore("München", "", searchWords(query)) > 0);
  }
  assert.equal(searchScore("Vulkan", "", ["vue"]), -1);
});

test("alle Wörter müssen im Namen oder den Metadaten vorkommen", () => {
  const project = {
    name: "Karte", description: "Liefergebiete", kind: "Laravel", technologies: ["React"],
    category: "Produkte", categoryPath: "Kunden/Planung", relativePath: "web/app",
    git: { branch: "feature/route" }, defaultUrl: "https://karte.test",
    launchers: [{ name: "Frontend", command: "npm run dev", relativeCwd: "resources/ui", port: 5173,
      parts: [{ script: "dev:api", port: 8000 }], runtime: { url: "http://localhost:3001" } }]
  };
  const keywords = projectKeywords(project);
  const query = "Karte React web\\app :5173 localhost:3001 dev:api :8000 feature/route Laravel " +
    "Frontend npm resources/ui karte.test kunden/planung Liefergebiete Produkte";
  assert.ok(searchScore(project.name, keywords, searchWords(query)) > 0);
  assert.equal(searchScore(project.name, keywords, searchWords(query + " unbekannt")), -1);
  assert.equal(searchScore(project.name, keywords, []), 0);
});

test("Name vor Wortanfang, Teiltreffer und Metadaten, bei Gleichstand bleibt die Reihenfolge", () => {
  const projects = [
    { name: "Uno", description: "Hub" }, { name: "DevHub" }, { name: "Zwei", kind: "Hub" },
    { name: "Dev-Hub" }, { name: "Hub One" }, { name: "Hub" }, { name: "Ohne" }
  ];
  const original = [...projects];
  assert.deepEqual(rankProjects(projects, ["hub"]).map(({ name }: { name: string }) => name),
    ["Hub", "Hub One", "Dev-Hub", "DevHub", "Uno", "Zwei"]);
  assert.deepEqual(rankProjects(projects, []), original);
  assert.deepEqual(projects, original);
  assert.ok(searchScore("Dev Hub", "", ["dev", "hub"]) > searchScore("Dev Hub Tools", "", ["dev", "hub"]));
});

test("Markierungen erhalten Unicode-Zeichen, überlappende Treffer und maskiertes HTML", () => {
  assert.equal(highlight("Straße & Café", ["ss", "cafe"], escapeHtml), "Stra<mark>ß</mark>e &amp; <mark>Café</mark>");
  assert.equal(highlight("Straße: Mu\u0308nchen", ["muenchen"], escapeHtml), "Straße: <mark>Mu\u0308nchen</mark>");
  assert.equal(highlight("Cafe\u0301", ["e"], escapeHtml), "Caf<mark>e\u0301</mark>");
  assert.equal(highlight("🏔️ <Test> test", ["test", "est"], escapeHtml), "🏔️ &lt;<mark>Test</mark>&gt; <mark>test</mark>");
  assert.equal(highlight("<i>Hallo</i>", ["<i>"], escapeHtml), "<mark>&lt;i&gt;</mark>Hallo&lt;/i&gt;");
  assert.equal(highlight("x < y", [], escapeHtml), "x &lt; y");
});
