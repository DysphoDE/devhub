import assert from "node:assert/strict";
import test from "node:test";
import { afterSnapshot, logFilter } from "../public/log-viewer.js";

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

test("die Protokollsuche markiert wörtliche Treffer und maskiert die gesamte Ausgabe", () => {
  const match = logFilter("[a.]", false, escapeHtml);
  const entry = { stream: "stdout", text: "<b>[A.] & [a.]</b>" };
  assert.deepEqual(match(entry), { hits: 2, html: "&lt;b&gt;<mark>[A.]</mark> &amp; <mark>[a.]</mark>&lt;/b&gt;" });
  assert.equal(match({ ...entry, text: "abc" }), null);
  assert.deepEqual(logFilter("<b>", false, escapeHtml)(entry), { hits: 1, html: "<mark>&lt;b&gt;</mark>[A.] &amp; [a.]&lt;/b&gt;" });
});

test("der stderr-Filter ist mit und ohne Suchbegriff wirksam", () => {
  const entry = { stream: "stderr", text: "Fehler & Warnungen" };
  const filter = logFilter("fehler", true, escapeHtml);
  assert.equal(filter(entry).hits, 1);
  assert.equal(filter({ ...entry, stream: "stdout" }), null);
  assert.equal(filter({ ...entry, text: "OK" }), null);
  assert.deepEqual(logFilter("", true, escapeHtml)(entry), { hits: 0, html: "Fehler &amp; Warnungen" });
});

test("beim Öffnen werden frühe und verspätete Live-Zeilen nur einmal übernommen", () => {
  const first = { stream: "system", timestamp: "2026-01-01T10:00:00.001Z", text: "Start" };
  const line = { stream: "stdout", timestamp: "2026-01-01T10:00:00.002Z", text: "OK" };
  const accept = afterSnapshot([first, line, line]);
  assert.deepEqual([{ ...line }].filter(accept), []);
  assert.equal(accept({ ...line }), false);
  assert.equal(accept({ ...line }), true);
  assert.equal(accept({ ...line, timestamp: "2026-01-01T10:00:00.003Z" }), true);
  assert.equal(afterSnapshot([line])({ ...line, stream: "stderr" }), true);
  assert.equal(afterSnapshot([])(line), true);
});
