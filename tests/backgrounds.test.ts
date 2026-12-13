import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createScene, knownWorld } from "../public/launcher-scene.js";

test("jedes auswählbare Motiv hat einen Shader und eine lokale WebP-Vorschau", async () => {
  const html = await readFile(new URL("../public/index.html", import.meta.url), "utf8");
  const names = [...html.matchAll(/name="background" value="([^"]+)"/g)].map((match) => match[1]);
  assert.ok(names.includes("orbit"));
  assert.equal(new Set(names).size, names.length);
  for (const name of names) {
    assert.equal(knownWorld(name), name);
    const poster = await readFile(new URL(`../public/backgrounds/${name}.webp`, import.meta.url));
    assert.equal(poster.toString("ascii", 8, 12), "WEBP");
  }
  assert.equal(knownWorld("toString"), "orbit");
  assert.equal(knownWorld(null), "orbit");
  assert.equal(createScene({ getContext: () => null }), null);
});

test("der Himmel schläft ein, wacht bei Eingabe auf und lässt Standbild und Liste ruhen", (t) => {
  // 120-Hz-Bildschirm mit virtueller Uhr. Wir zählen Bilder, ohne auf eine echte GPU zu warten.
  let now = 0, id = 0, frames = 0;
  const events = new Map<string, () => void>();
  const pending = new Map<number, { at: number; run: (time: number) => void }>();
  const schedule = (run: (time: number) => void, delay: number) => {
    pending.set(++id, { at: now + delay, run });
    return id;
  };
  function advance(ms: number) {
    const end = now + ms;
    while (pending.size) {
      const [key, next] = [...pending].sort((a, b) => a[1].at - b[1].at)[0];
      if (next.at > end) break;
      pending.delete(key);
      now = next.at;
      next.run(now);
    }
    now = end;
  }

  const noop = () => {};
  const globals = {
    innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1,
    document: { hidden: false, hasFocus: () => true, documentElement: { classList: { remove: noop } } },
    performance: { now: () => now },
    addEventListener: (type: string, handler: () => void) => events.set(type, handler),
    requestAnimationFrame: (cb: (time: number) => void) => schedule(cb, (Math.floor(now * .12 + .0001) + 1) / .12 - now),
    cancelAnimationFrame: (key: number) => pending.delete(key),
    setTimeout: schedule, clearTimeout: (key: number) => pending.delete(key)
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  // Alpenglühen hat bei 1:1-Auflösung genau einen Zeichenaufruf pro Bild.
  const gl = new Proxy({
    LINK_STATUS: 1, getShaderParameter: () => true, getProgramParameter: (_: unknown, key: number) => key === 1,
    drawArrays: () => frames++, readPixels: () => assert.fail("Synchrones Auslesen im Animationspfad")
  }, { get: (target, key) => Reflect.get(target, key) ?? noop });
  const canvas = { classList: { add: noop, remove: noop }, addEventListener: noop, getContext: () => gl };
  const scene = createScene(canvas, { world: "peaks" });
  scene.start({ intro: true });
  advance(5000);
  assert.ok(frames >= 140 && frames <= 155);
  advance(15500);
  assert.ok(frames >= 310 && frames <= 340);
  assert.equal(pending.size, 0);
  events.get("pointermove")!();
  advance(100);
  assert.ok(pending.size);
  scene.place("read");
  advance(4500);
  events.get("wheel")!();
  assert.equal(pending.size, 0);
  scene.place("orbit");
  scene.world("jade");
  scene.world("peaks");
  scene.setCalm(true);
  const still = frames;
  scene.pointer(50, 50);
  scene.pulse();
  events.get("keydown")!();
  advance(500);
  assert.equal(frames, still);
  assert.equal(pending.size, 0);
  scene.stop();
  scene.world("neon");
  assert.equal(frames, still);
});
