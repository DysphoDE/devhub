import assert from "node:assert/strict";
import test from "node:test";
import { paletteGroups } from "../public/palette.js";
import { searchWords } from "../public/search.js";

const projects = Array.from({ length: 100 }, (_, i) => ({ group: "Projekte", label: `Studio-${i}`, rank: i }));
const repos = Array.from({ length: 100 }, (_, i) => ({ group: "GitHub", label: `team/karte-${i} klonen` }));
const command = { group: "Befehle", label: "Hintergrund wählen", keywords: "Motiv" };
const action = { group: "Aktionen", label: "Studio-2 stoppen", keywords: "5173" };
const catalog = [...projects, action, command, ...repos];

test("die Startansicht reserviert auch neben vielen Projekten Platz für Befehle", () => {
  const groups = paletteGroups(catalog, []);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].count, 100);
  assert.equal(groups[0].items[0], projects[99]);
  assert.deepEqual(groups[1].items, [command]);
  assert.deepEqual(paletteGroups(catalog, [], "Aktionen")[0].items, [action]);
});

test("die Palette durchsucht alle Einträge vor der Begrenzung der Anzeige", () => {
  assert.deepEqual(paletteGroups(catalog, searchWords("Karte-98"))[0].items, [repos[98]]);
  assert.equal(paletteGroups(catalog, [], "GitHub")[0].items.length, 40);
  assert.equal(paletteGroups(catalog, [], "GitHub", 80)[0].items.length, 80);
  assert.deepEqual(paletteGroups(catalog, ["studio"], "Befehle"), []);
  assert.deepEqual(paletteGroups(catalog, ["waehlen"], "Befehle")[0].items, [command]);
});

test("Projektnamen führen zur Station und gezielte Suchen direkt zur Aktion", () => {
  const project = { group: "Projekte", label: "Studio-2", keywords: "5173" };
  const items = [{ ...action, rank: 6 }, project];
  assert.equal(paletteGroups(items, ["studio-2"])[0].items[0], project);
  assert.equal(paletteGroups(items, ["5173"])[0].items[0], project);
  assert.equal(paletteGroups(items, ["5173", "stoppen"])[0].name, "Aktionen");
  assert.equal(paletteGroups(catalog, ["studio-2"])[0].items[0], projects[2]);
});
